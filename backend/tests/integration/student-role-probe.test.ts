/**
 * Student role probe: what can a student account reach inside its own school?
 *
 * The school gets one row of every model the routes refer to (row-factory.ts),
 * each carrying a marker string. A student of that school (signed in, student
 * access on, linked to its own unmarked Student row) then calls every route.
 * A 2xx carrying the marker means the student read school data that is not
 * theirs; a changed row means the student wrote it.
 *
 * Shared school data a student is meant to see (notices, the timetable, the
 * school's name) is listed in STUDENT_READABLE with the reason. Everything
 * else must refuse a student. New routes are probed automatically.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import supertest from 'supertest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../../src/index';
import { env } from '../../src/config/env';
import { prisma } from '../../src/config/database';
import { RowFactory } from '../support/row-factory';
import { ROUTE_PARAMS, NOT_ID_ROUTES, OWN_INSTITUTION } from '../support/route-params';
import { createTestInstitution, createTestUser, createTestSession, cleanupTestData } from '../setup';

const MARKER = `STU${Math.random().toString(36).slice(2, 7).toUpperCase()}`;

/** Routes that may show a student marked (school-wide) data, and why. */
export const STUDENT_READABLE: Array<[RegExp, string]> = [
    [/^GET \/auth\/me\/student$/, "the student's own profile, with their section and school names"],
    [/^GET \/auth\/me\/notices$/, 'published notices for students'],
    [/^GET \/academic\/my-class$/, "the student's own class and section"],
    [/^GET \/entitlements\/me$/, 'which modules the school has on (drives what the app shows)'],
    [/^GET \/social\/posts\/institution$/, "the school's Saathi feed"],
    [/^GET \/visionarium\/issues(\/:id)?$/, 'published magazine issues'],
    // The response carries the free-form `metadata` JSON. Nothing stores questions
    // or answers there today; if a feature ever does, strip it for students first.
    [/^GET \/visionarium\/test-series(\/:id)?$/, "the school's test series, which students take"],
];

/** Not probed: public by design, or not institution data. */
const SKIP = [
    /^\/health/, /^\/test-ping/, /^\/api\/auth\//, /\/webhooks\//, /^\/uploads\//, /\/verify\//,
    /\/onboard\/:token/, /\/upload-photo\/:token/, /\/portfolios\/public\//, /\/jobs\/:id\/stream/,
];

// 1x1 transparent PNG.
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64');

describe('student role probe', () => {
    let app: FastifyInstance;
    let request: ReturnType<typeof supertest>;
    let institutionId: string;
    let cookie: string;
    let factory: RowFactory;
    const reads: string[] = [];
    const writes: string[] = [];
    const allowedReads: string[] = [];
    const serverErrors: string[] = [];
    const unmapped: string[] = [];
    let probed = 0;
    const originalLimit = env.RATE_LIMIT_PER_MINUTE;

    beforeAll(async () => {
        env.RATE_LIMIT_PER_MINUTE = 1_000_000;
        app = await buildApp();
        await app.ready();
        request = supertest(app.server);

        const inst = await createTestInstitution();
        institutionId = inst.id;
        const instRow = await prisma.institution.update({
            where: { id: institutionId },
            data: { subscriptionTier: 'enterprise', subscriptionStatus: 'active', name: `${MARKER} School`, address: `${MARKER} address` },
        });
        factory = new RowFactory(institutionId, MARKER, { Institution: instRow });
        const wanted = new Set<string>(['Student', 'Section']);
        for (const [, params] of ROUTE_PARAMS) {
            for (const src of Object.values(params)) {
                if (typeof src === 'string') wanted.add(src);
                else if (typeof src === 'object') wanted.add(src.model);
            }
        }
        for (const model of wanted) await factory.ensure(model);

        // The probing student: its own Student row carries no marker.
        const user = await createTestUser(institutionId, 'student');
        await prisma.userInstitutionRole.updateMany({ where: { userId: user.id, institutionId }, data: { studentAccessEnabled: true } });
        await prisma.student.create({
            data: { institutionId, sectionId: factory.get('Section')!.id, userId: user.id, name: 'Probe Student', customData: {}, admissionNumber: `PRB${Date.now()}` },
        });
        cookie = (await createTestSession(user.id)).cookie;
    }, 180_000);

    afterAll(async () => {
        env.RATE_LIMIT_PER_MINUTE = originalLimit;
        console.log(`STUDENT_ROLE_REPORT ${JSON.stringify({ probed, reads, writes, allowedReads, serverErrors, unmapped }, null, 2)}`);
        await cleanupTestData(institutionId);
        await app.close();
    }, 60_000);

    it('a student reaches no school data beyond what students are meant to see', async () => {
        const seen = new Set<string>();
        const routes = app.routeInventory.filter((r) => !seen.has(`${r.method} ${r.url}`) && seen.add(`${r.method} ${r.url}`));
        for (const route of routes) {
            if (!['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].includes(route.method)) continue;
            if (SKIP.some((re) => re.test(route.url)) || NOT_ID_ROUTES.some((re) => re.test(route.url))) continue;
            const path = route.url.replace(/^\/api\/v1|^\/api/, '');

            let url = route.url;
            const targets: string[] = [];
            let resolvable = true;
            if (url.includes('/:')) {
                const rule = ROUTE_PARAMS.find(([re]) => re.test(path));
                for (const [, param] of url.matchAll(/:([A-Za-z]+)/g)) {
                    const src = rule?.[1][param];
                    if (src === OWN_INSTITUTION || param === 'institutionId') { url = url.replace(`:${param}`, institutionId); continue; }
                    const model = typeof src === 'string' ? src : src?.model;
                    const row = model ? factory.get(model) : undefined;
                    if (!src || !row) { resolvable = false; break; }
                    url = url.replace(`:${param}`, encodeURIComponent(String(typeof src === 'object' ? row[src.field] : row.id)));
                    targets.push(model!);
                }
            }
            if (!resolvable) { unmapped.push(`${route.method} ${route.url}`); continue; }

            const watched = route.method === 'GET' ? [] : (targets.length ? targets : factory.models());
            const snapshot = async () => new Map(await Promise.all(watched.map(async (m) => [m, JSON.stringify(await factory.reload(m))] as const)));
            const before = await snapshot();

            let req = (request as any)[route.method.toLowerCase()](url)
                .set('Cookie', cookie).set('x-institution-id', institutionId)
                .set('X-Forwarded-For', `10.7.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}`);
            if (['POST', 'PATCH', 'PUT'].includes(route.method)) {
                req = /photo|assets|upload|import|zip|csv/.test(route.url)
                    ? req.attach('file', PNG, { filename: 'probe.png', contentType: 'image/png' })
                    : req.send({ institutionId });
            }
            const res = await req.timeout({ response: 8000, deadline: 10000 }).catch((err: { timeout?: number }) => {
                if (err.timeout) return { status: 0, text: '' };
                throw err;
            });
            probed++;
            const label = `${route.method} ${route.url} → ${res.status}`;
            if (res.status >= 500) serverErrors.push(`${label} ${(res.text ?? '').slice(0, 120)}`);
            if (res.status >= 200 && res.status < 300 && (res.text ?? '').includes(MARKER)) {
                const allowed = STUDENT_READABLE.find(([re]) => re.test(`${route.method} ${path}`));
                (allowed ? allowedReads : reads).push(allowed ? `${label} (${allowed[1]})` : label);
            }
            const after = await snapshot();
            for (const m of watched) if (after.get(m) !== before.get(m)) writes.push(`${label} changed ${m}`);
        }

        expect({ reads, writes }).toEqual({ reads: [], writes: [] });
    }, 900_000);

    // Every call the student app makes (frontend /student/* pages), so the rule
    // above never locks students out of their own features.
    it.each([
        '/api/v1/auth/me', '/api/v1/auth/me/student', '/api/v1/auth/me/attendance', '/api/v1/auth/me/timetable/today',
        '/api/v1/auth/me/notices?limit=5', '/api/v1/auth/me/documents', '/api/v1/entitlements/me',
        '/api/v1/social/posts/institution', '/api/v1/social/posts/class', '/api/v1/social/posts/me',
        '/api/v1/social/saathi-requests?direction=all', '/api/v1/social/saathis', '/api/v1/chat/conversations',
        '/api/v1/visionarium/articles?page=1&limit=12', '/api/v1/visionarium/test-series', '/api/v1/visionarium/submissions',
    ])('the student app can still call GET %s', async (url) => {
        const res = await request.get(url).set('Cookie', cookie).set('x-institution-id', institutionId);
        expect(res.status, res.text.slice(0, 200)).toBe(200);
    });

    it('a student sees their own invoices and nobody else’s', async () => {
        const own = await prisma.student.findFirst({ where: { institutionId, name: 'Probe Student' }, select: { id: true } });
        const mine = await request.get(`/api/v1/payments/student/${own!.id}`).set('Cookie', cookie).set('x-institution-id', institutionId);
        expect(mine.status).toBe(200);
        const theirs = await request.get(`/api/v1/payments/student/${factory.get('Student')!.id}`).set('Cookie', cookie).set('x-institution-id', institutionId);
        expect(theirs.status).toBe(403);
        expect(theirs.text).not.toContain(MARKER);
    });
});
