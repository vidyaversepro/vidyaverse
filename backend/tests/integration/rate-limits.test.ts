/**
 * P1-8: rate limits are per real client and the per-route policy is applied.
 * Uses the real Redis store (REDIS_URL), so client addresses are randomised per
 * run — counters from a previous run within the same minute must not leak in.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import supertest from 'supertest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../../src/index';
import { env } from '../../src/config/env';
import { ROUTE_RATE_LIMITS, matchedRateLimitRules } from '../../src/config/rate-limits';
import { createTestInstitution, createTestUser, createTestSession, cleanupTestData } from '../setup';

const ip = () => `10.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}`;

describe('rate limiting', () => {
    let app: FastifyInstance;
    let request: ReturnType<typeof supertest>;
    let institutionId: string;
    let cookie: string;
    const originalLimit = env.RATE_LIMIT_PER_MINUTE;

    beforeAll(async () => {
        env.RATE_LIMIT_PER_MINUTE = 5; // read when the plugin is registered
        app = await buildApp();
        await app.ready();
        request = supertest(app.server);
        institutionId = (await createTestInstitution()).id;
        const user = await createTestUser(institutionId, 'school_admin');
        cookie = (await createTestSession(user.id)).cookie;
    });

    afterAll(async () => {
        env.RATE_LIMIT_PER_MINUTE = originalLimit;
        await cleanupTestData(institutionId);
        await app.close();
    });

    it('every rule in the policy table matches a registered route', () => {
        const unmatched = ROUTE_RATE_LIMITS.filter((r) => !matchedRateLimitRules.has(r)).map((r) => r.url.source);
        expect(unmatched).toEqual([]);
    });

    it('counts each client behind the proxy separately (trustProxy)', async () => {
        const a = ip();
        const b = ip();
        const statuses: number[] = [];
        for (let i = 0; i < 6; i++) statuses.push((await request.get('/health').set('X-Forwarded-For', a)).status);
        expect(statuses.slice(0, 5)).toEqual([200, 200, 200, 200, 200]);
        expect(statuses[5]).toBe(429);
        // A different client is unaffected — before the fix every request shared
        // Traefik's address and therefore one bucket.
        expect((await request.get('/health').set('X-Forwarded-For', b)).status).toBe(200);
    });

    it('a forged left-most X-Forwarded-For entry does not open a new bucket', async () => {
        const real = ip();
        for (let i = 0; i < 5; i++) await request.get('/health').set('X-Forwarded-For', real);
        // The attacker prepends a fresh address; the proxy-appended entry is still theirs.
        const res = await request.get('/health').set('X-Forwarded-For', `${ip()}, ${real}`);
        expect(res.status).toBe(429);
    });

    it('applies the per-route limit from the policy table', async () => {
        const client = ip();
        const statuses: number[] = [];
        for (let i = 0; i < 21; i++) {
            const res = await request.get(`/api/v1/certificates/verify/NOPE-${i}`)
                .set('Cookie', cookie).set('x-institution-id', institutionId).set('X-Forwarded-For', client);
            statuses.push(res.status);
        }
        expect(statuses.slice(0, 20).every((s) => s !== 429)).toBe(true);
        expect(statuses[20]).toBe(429);
    });
});
