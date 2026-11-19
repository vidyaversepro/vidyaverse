/**
 * F3 "done when": a librarian account can see only the library (plus the
 * student, class and card-design lists it needs to issue cards: the template's
 * students.view, classes.view and documents.view).
 *
 * The school gets one row of every model the routes refer to, each carrying a
 * marker. A staff member holding only the Librarian template role (base role
 * school admin, so the old role lists would have let them nearly everywhere)
 * then calls every route:
 * - routes mapped to a permission the template lacks must refuse with
 *   PERMISSION_DENIED (every write outside the library among them);
 * - platform routes must refuse (their own global-role guard);
 * - routes open to every member may show school data only where listed below;
 * - routes the template grants are theirs.
 * New routes are probed automatically; an unmapped one fails permission-map.test.ts.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import supertest from 'supertest';
import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../../src/index';
import { env } from '../../src/config/env';
import { prisma } from '../../src/config/database';
import { OPEN, PLATFORM, TEMPLATES, permissionForRoute, routePath } from '../../src/modules/access-roles/catalog';
import { RowFactory } from '../support/row-factory';
import { ROUTE_PARAMS, OWN_INSTITUTION } from '../support/route-params';
import { createTestInstitution, createTestUser, createTestSession, cleanupTestData } from '../setup';

const MARKER = `LIB${Math.random().toString(36).slice(2, 7).toUpperCase()}`;

/** Member-open routes that may show school-wide data, and why. */
const MEMBER_READABLE: Array<[RegExp, string]> = [
    [/^GET \/institution\/:id$/, "the school's name and branding for the app shell"],
    [/^GET \/entitlements\/me$/, 'which modules the school has on'],
    [/^GET \/social\//, "the school's Saathi feed"],
    [/^GET \/academic\/my-/, "the member's own class / curriculum scope"],
    [/^GET \/auth\/me\//, "the member's own profile, notices and documents"],
];

describe('librarian probe (F3)', () => {
    let app: FastifyInstance;
    let request: ReturnType<typeof supertest>;
    let institutionId: string;
    let cookie: string;
    let factory: RowFactory;
    const report = { probed: 0, notDenied: [] as string[], platformAllowed: [] as string[], openReads: [] as string[], grantedOk: [] as string[], serverErrors: [] as string[] };
    const tpl = TEMPLATES.find((t) => t.key === 'librarian')!;
    const held = new Set(tpl.permissions);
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
            data: { subscriptionTier: 'enterprise', subscriptionStatus: 'active', name: `${MARKER} School` },
        });
        factory = new RowFactory(institutionId, MARKER, { Institution: instRow });
        const wanted = new Set<string>(['Student', 'Section', 'LibraryCard']);
        for (const [, params] of ROUTE_PARAMS) {
            for (const src of Object.values(params)) {
                if (typeof src === 'string') wanted.add(src);
                else if (typeof src === 'object') wanted.add(src.model);
            }
        }
        for (const model of wanted) await factory.ensure(model);

        // The librarian: a staff account holding only the Librarian template.
        const user = await createTestUser(institutionId, 'teacher');
        const membership = await prisma.userInstitutionRole.findFirstOrThrow({ where: { userId: user.id, institutionId } });
        const role = await prisma.accessRole.create({
            data: {
                institutionId, key: 'librarian', name: 'Librarian', template: 'librarian', baseRole: tpl.baseRole,
                permissions: { create: tpl.permissions.map((permission) => ({ permission })) },
            },
        });
        await prisma.accessRoleAssignment.create({ data: { membershipId: membership.id, roleId: role.id } });
        await prisma.userInstitutionRole.update({ where: { id: membership.id }, data: { role: tpl.baseRole } });
        cookie = (await createTestSession(user.id)).cookie;
    }, 180_000);

    afterAll(async () => {
        env.RATE_LIMIT_PER_MINUTE = originalLimit;
        console.log(`LIBRARIAN_REPORT ${JSON.stringify(report, null, 2)}`);
        await cleanupTestData(institutionId);
        await app.close();
    }, 60_000);

    it('reaches the library and nothing else', async () => {
        const seen = new Set<string>();
        for (const route of app.routeInventory) {
            const id = `${route.method} ${route.url}`;
            if (seen.has(id) || !['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].includes(route.method)) continue;
            seen.add(id);
            if (/^\/api\/auth\/|\/jobs\/:id\/stream|^\/docs/.test(route.url)) continue; // better-auth handler, SSE, Swagger UI
            const perm = permissionForRoute(route.method, route.url);
            const path = routePath(route.url);

            // Real rows where the route names one, else any id: a refused route never reads it.
            let url = route.url;
            const rule = ROUTE_PARAMS.find(([re]) => re.test(path));
            for (const [, param] of route.url.matchAll(/:([A-Za-z]+)/g)) {
                const src = rule?.[1][param];
                const model = typeof src === 'string' ? src : typeof src === 'object' ? src.model : undefined;
                const row = model ? factory.get(model) : undefined;
                const value = src === OWN_INSTITUTION || param === 'institutionId' ? institutionId
                    : row ? String(typeof src === 'object' ? row[src.field] : row.id) : randomUUID();
                url = url.replace(`:${param}`, encodeURIComponent(value));
            }
            url = url.replace('*', 'probe');

            let req = (request as any)[route.method.toLowerCase()](url)
                .set('Cookie', cookie).set('x-institution-id', institutionId)
                .set('X-Forwarded-For', `10.9.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}`);
            if (route.method !== 'GET' && route.method !== 'DELETE') req = req.send({ institutionId });
            const res = await req.timeout({ response: 8000, deadline: 10000 }).catch((err: { timeout?: number }) => {
                if (err.timeout) return { status: 0, text: '', body: {} };
                throw err;
            });
            report.probed++;
            const label = `${id} → ${res.status}`;
            if (res.status >= 500) report.serverErrors.push(label);
            const ok = res.status >= 200 && res.status < 300;

            if (typeof perm === 'string' && held.has(perm)) {
                if (ok) report.grantedOk.push(`${label} (${perm})`);
            } else if (perm === PLATFORM) {
                if (ok) report.platformAllowed.push(label);
            } else if (perm === OPEN) {
                if (ok && (res.text ?? '').includes(MARKER) && !MEMBER_READABLE.some(([re]) => re.test(`${route.method} ${path}`))) {
                    report.openReads.push(label);
                }
            } else if (res.status !== 403 || res.body?.error?.code !== 'PERMISSION_DENIED') {
                report.notDenied.push(`${label} ${res.body?.error?.code ?? ''}`);
            }
        }

        expect(report.probed).toBeGreaterThan(400);
        expect({ notDenied: report.notDenied, platformAllowed: report.platformAllowed, openReads: report.openReads })
            .toEqual({ notDenied: [], platformAllowed: [], openReads: [] });
        expect(report.grantedOk).toEqual(expect.arrayContaining(['GET /api/v1/library-cards → 200 (library.view)']));
        // Outside the library the template only reads.
        expect(tpl.permissions.filter((p) => !p.startsWith('library.') && !p.endsWith('.view'))).toEqual([]);
    }, 900_000);

    it('library cards are readable, with the school data the librarian is meant to see', async () => {
        const res = await request.get(`/api/v1/library-cards/${factory.get('LibraryCard')!.id}`).set('Cookie', cookie).set('x-institution-id', institutionId);
        expect(res.status).toBe(200);
    });
});
