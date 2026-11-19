/**
 * H4 — contract snapshots for every GET route.
 *
 * One school is seeded with a row of every model (row-factory.ts). Each GET
 * route in the route inventory is called as that school's main_admin (or, if
 * refused, as one of its students) with the school's own ids, and the response
 * is reduced to its status and shape — keys and value types, not values
 * (shape.ts). The shapes are kept in tests/contracts/<module>.json.
 *
 * Fails when a recorded route disappears, changes status, loses a key or
 * changes a value's type. New keys are allowed (additive change) and listed.
 * New routes must be recorded:
 *
 *   UPDATE_CONTRACTS=1 pnpm run test:integration -- tests/integration/contracts.test.ts
 *
 * Review the diff of tests/contracts/ like code: a removed key there is an
 * API break for the frontend or the trio apps.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import supertest from 'supertest';
import { readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync } from 'node:fs';
import path from 'node:path';
import type { InstitutionType } from '@prisma/client';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../../src/index';
import { env } from '../../src/config/env';
import { prisma } from '../../src/config/database';
import { MODULE_REGISTRY } from '../../src/config/module-registry';
import { RowFactory } from '../support/row-factory';
import { ROUTE_PARAMS, NOT_ID_ROUTES, OWN_INSTITUTION } from '../support/route-params';
import { shapeOf, compareShapes, type Shape } from '../support/shape';
import { auth } from '../../src/lib/auth';
import { createTestInstitution, createTestUser, createTestSession, withOwnerBreakGlass } from '../setup';
import { fullDatamodel } from '../../src/lib/schema-meta';

const CONTRACT_DIR = path.join(process.cwd(), 'tests/contracts');
const UPDATE = process.env.UPDATE_CONTRACTS === '1';

/** Routes whose responses never settle into a contract: streams, catch-alls, files fetched by key. */
const SKIP = [/\*/, /\/progress$/, /\/stream$/, /\/events$/, /\/ws$/, /\/files\//];

/** Required query values that are not ids (ids are filled in automatically). */
const QUERY: Array<[RegExp, Record<string, string>]> = [
    [/\/biometric\/staff-attendance$/, { date: '2026-01-15' }],
    [/\/templates\/variables$/, { serviceType: 'id_card' }],
];

interface Contract { status: number; as: string; query?: string; contentType?: string; shape?: Shape }
type ModuleContracts = Record<string, Contract>;

const moduleOf = (url: string) => url.replace(/^\/api\/v1\/|^\/api\//, '').split('/')[0] || 'root';
const modelOfParam = (name: string) => name.replace(/Id$/, '').replace(/^./, (c) => c.toUpperCase());

describe('API contract snapshots (H4)', () => {
    let app: FastifyInstance;
    let request: ReturnType<typeof supertest>;
    let inst: string;
    let homeType: InstitutionType;
    let factory: RowFactory;
    const cookies: Record<string, string> = {};
    const current = new Map<string, ModuleContracts>();
    const report = { recorded: 0, skipped: [] as string[], breaking: [] as string[], additive: [] as string[], missing: [] as string[], removed: [] as string[] };
    const originalLimit = env.RATE_LIMIT_PER_MINUTE;

    beforeAll(async () => {
        env.RATE_LIMIT_PER_MINUTE = 1_000_000;
        app = await buildApp();
        await app.ready();
        request = supertest(app.server);

        // Every module on, so feature-gated routes answer rather than 403.
        const institution = await prisma.institution.update({
            where: { id: (await createTestInstitution()).id },
            data: { subscriptionTier: 'enterprise', featureOverrides: { grants: MODULE_REGISTRY.map((m) => m.key), revokes: [] } },
        });
        inst = institution.id;
        homeType = institution.institutionType;
        factory = new RowFactory(inst, `CT${Math.random().toString(36).slice(2, 7)}`, { Institution: institution });
        // Every model with a row in a school, so lists come back non-empty.
        for (const model of fullDatamodel().models) {
            if (model.fields.some((f) => f.name === 'institutionId')) await factory.ensure(model.name);
        }
        for (const [, params] of ROUTE_PARAMS) {
            for (const src of Object.values(params)) {
                if (typeof src === 'string') await factory.ensure(src);
                else if (typeof src === 'object') await factory.ensure(src.model);
            }
        }

        const admin = await createTestUser(inst, 'main_admin');
        cookies.main_admin = (await createTestSession(admin.id)).cookie;
        const studentUser = await createTestUser(inst, 'student');
        await prisma.userInstitutionRole.update({
            where: { userId_institutionId: { userId: studentUser.id, institutionId: inst } },
            data: { studentAccessEnabled: true },
        });
        const student = factory.get('Student');
        if (student) await prisma.student.update({ where: { id: student.id }, data: { userId: studentUser.id } });
        cookies.student = (await createTestSession(studentUser.id)).cookie;

        // Platform routes need the platform owner. The guard allows exactly one
        // address (SUPER_ADMIN_EMAIL), so this run names a throwaway one.
        const ownerEmail = `owner-${Math.random().toString(36).slice(2, 8)}@contracts.test`;
        const previousOwner = process.env.SUPER_ADMIN_EMAIL;
        process.env.SUPER_ADMIN_EMAIL = ownerEmail;
        try {
            // Signed up as an ordinary account, then promoted with the database
            // trigger's break-glass open (it refuses any new super_admin row).
            const owner = await auth.api.signUpEmail({ body: { email: ownerEmail, password: 'TestPassword123!', name: 'Contract Owner', globalRole: 'user' } });
            await withOwnerBreakGlass((tx) => tx.user.update({
                where: { id: owner.user.id },
                data: { globalRole: 'super_admin', emailVerified: true, isActive: true },
            }));
            cookies.super_admin = (await createTestSession(owner.user.id)).cookie;
        } finally {
            process.env.SUPER_ADMIN_EMAIL = previousOwner;
        }
    }, 180_000);

    afterAll(async () => {
        env.RATE_LIMIT_PER_MINUTE = originalLimit;
        console.log(`CONTRACT_REPORT ${JSON.stringify(report, null, 2)}`);
        // The factory's rows defeat cleanupTestData's fixed delete order; the
        // institution's cascade takes most of them, and the database is a
        // throwaway one.
        await prisma.institution.delete({ where: { id: inst } }).catch(() => undefined);
        await app.close();
    }, 60_000);

    /** The route's URL with this school's ids, or null if a parameter has no row. */
    function resolve(url: string): string | null {
        const params = [...url.matchAll(/:([A-Za-z]+)/g)].map((m) => m[1]);
        if (params.length === 0) return url;
        const rule = ROUTE_PARAMS.find(([re]) => re.test(url.replace(/^\/api\/v1|^\/api/, '')));
        let out = url;
        for (const param of params) {
            const src = rule?.[1][param] ?? modelOfParam(param);
            if (src === OWN_INSTITUTION || param === 'institutionId') { out = out.replace(`:${param}`, inst); continue; }
            const model = typeof src === 'string' ? src : src.model;
            const row = factory.get(model);
            if (!row) return null;
            out = out.replace(`:${param}`, encodeURIComponent(String(typeof src === 'object' ? row[src.field] : row.id)));
        }
        return out;
    }

    /**
     * Call a GET route; when it answers 400/422 naming a missing `somethingId`,
     * fill that from the seeded rows and try again.
     */
    async function call(url: string, who: string) {
        const query: Record<string, string> = { ...QUERY.find(([re]) => re.test(url))?.[1] };
        for (let attempt = 0; attempt < 4; attempt++) {
            const res = await request.get(url).query(query)
                .set('Cookie', cookies[who]).set('x-institution-id', inst)
                .set('X-Forwarded-For', `10.8.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}`)
                .timeout({ response: 8000, deadline: 10000 })
                .catch((err: { timeout?: number }) => { if (err.timeout) return null; throw err; });
            if (!res) return null;
            if (![400, 422].includes(res.status)) return { res, query };
            const named = [...new Set((res.text.match(/\b[a-z][A-Za-z]*Id\b/g) ?? []))].filter((n) => !(n in query));
            let filled = false;
            for (const name of named) {
                if (name === 'institutionId') { query[name] = inst; filled = true; continue; }
                const row = factory.get(modelOfParam(name));
                if (row) { query[name] = row.id; filled = true; }
            }
            if (!filled) return { res, query };
        }
        return null;
    }

    it('every GET route keeps its recorded contract', async () => {
        const seen = new Set<string>();
        const routes = app.routeInventory.filter((r) => r.method === 'GET' && !seen.has(r.url) && seen.add(r.url));

        for (const route of routes) {
            if (SKIP.some((re) => re.test(route.url)) || (route.url.includes('/:') && NOT_ID_ROUTES.some((re) => re.test(route.url)))) continue;
            const url = resolve(route.url);
            if (!url) { report.skipped.push(`${route.url} (no seed row)`); continue; }

            let result = await call(url, 'main_admin');
            let as = 'main_admin';
            // A module that does not apply to this institution type (placement
            // is for colleges, say): call it as an institution it applies to.
            const disabled = result?.res.status === 403 && /"([a-z_]+)" module is not enabled/.exec(String(result.res.body?.error?.message ?? ''))?.[1];
            const fitting = disabled ? MODULE_REGISTRY.find((m) => m.key === disabled)?.appliesTo[0] : undefined;
            if (fitting && fitting !== homeType) {
                await prisma.institution.update({ where: { id: inst }, data: { institutionType: fitting } });
                result = await call(url, 'main_admin');
                await prisma.institution.update({ where: { id: inst }, data: { institutionType: homeType } });
                as = `main_admin@${fitting}`;
            }
            // Student-only routes (the student portal, /auth/me/*) refuse or find
            // nothing for an admin; platform routes need the owner.
            for (const other of ['student', 'super_admin']) {
                if (!result || ![401, 403, 404].includes(result.res.status)) break;
                const retry = await call(url, other);
                if (retry && retry.res.status < 300) { result = retry; as = other; }
            }
            if (!result) { report.skipped.push(`${route.url} (timed out)`); continue; }

            const { res, query } = result;
            const contentType = String(res.headers['content-type'] ?? '').split(';')[0];
            const contract: Contract = { status: res.status, as };
            if (Object.keys(query).length) contract.query = Object.keys(query).sort().join(',');
            if (contentType === 'application/json') contract.shape = shapeOf(res.body);
            else contract.contentType = contentType;

            const mod = moduleOf(route.url);
            if (!current.has(mod)) current.set(mod, {});
            current.get(mod)![`GET ${route.url}`] = contract;
            report.recorded++;
        }

        for (const [mod, contracts] of current) {
            const file = path.join(CONTRACT_DIR, `${mod}.json`);
            const baseline: ModuleContracts = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {};

            for (const [key, contract] of Object.entries(contracts)) {
                const base = baseline[key];
                if (!base) { report.missing.push(key); continue; }
                if (base.status !== contract.status) report.breaking.push(`${key}: status ${base.status} → ${contract.status}`);
                if ((base.contentType ?? 'application/json') !== (contract.contentType ?? 'application/json')) {
                    report.breaking.push(`${key}: content-type ${base.contentType ?? 'application/json'} → ${contract.contentType ?? 'application/json'}`);
                }
                if (base.shape && contract.shape) {
                    const diff = compareShapes(base.shape, contract.shape);
                    report.breaking.push(...diff.breaking.map((d) => `${key} ${d}`));
                    report.additive.push(...diff.additive.map((d) => `${key} ${d}`));
                }
            }
            for (const key of Object.keys(baseline)) if (!(key in contracts)) report.removed.push(key);

            if (UPDATE) {
                mkdirSync(CONTRACT_DIR, { recursive: true });
                const sorted = Object.fromEntries(Object.entries(contracts).sort(([a], [b]) => a.localeCompare(b)));
                writeFileSync(file, `${JSON.stringify(sorted, null, 2)}\n`);
            }
        }

        // A module whose routes are all gone still has its file.
        if (existsSync(CONTRACT_DIR)) {
            for (const file of readdirSync(CONTRACT_DIR).filter((f) => f.endsWith('.json'))) {
                if (current.has(file.replace(/\.json$/, ''))) continue;
                report.removed.push(...Object.keys(JSON.parse(readFileSync(path.join(CONTRACT_DIR, file), 'utf8'))));
            }
        }

        if (UPDATE) return;
        expect(report.removed, 'routes with a contract that no longer exist').toEqual([]);
        expect(report.breaking, 'breaking changes to recorded contracts').toEqual([]);
        expect(report.missing, 'routes with no contract — record them with UPDATE_CONTRACTS=1').toEqual([]);
    }, 600_000);
});
