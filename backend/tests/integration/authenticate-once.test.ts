/**
 * A request is authenticated once. The global wall, a module's own onRequest
 * hook and a route preHandler all call fastify.authenticate; before H8 each call
 * repeated the session lookup (and the MFA check), doubling session queries.
 */
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../../src/index';
import { auth } from '../../src/lib/auth';
import { createTestInstitution, createTestUser, createTestSession, cleanupTestData } from '../setup';

describe('fastify.authenticate runs the session lookup once per request', () => {
    let app: FastifyInstance;
    let institutionId: string;
    let cookie: string;

    beforeAll(async () => {
        app = (await buildApp()) as unknown as FastifyInstance;
        await app.ready();
        institutionId = (await createTestInstitution()).id;
        const user = await createTestUser(institutionId, 'teacher');
        cookie = (await createTestSession(user.id)).cookie.split(';')[0];
    });

    afterAll(async () => {
        vi.restoreAllMocks();
        await cleanupTestData(institutionId);
        await app.close();
    });

    it.each([
        ['wall + module hook', '/api/v1/payments/structures'],
        ['wall + route preHandler', '/api/v1/auth/me/institution-role'],
    ])('%s: one getSession', async (_label, url) => {
        const spy = vi.spyOn(auth.api, 'getSession');
        const res = await app.inject({ method: 'GET', url, headers: { cookie, 'x-institution-id': institutionId } });
        expect(res.statusCode).toBe(200);
        expect(spy).toHaveBeenCalledTimes(1);
        spy.mockRestore();
    });

    it('still refuses a request without a session, and does not carry one over between requests', async () => {
        expect((await app.inject({ method: 'GET', url: '/api/v1/payments/structures', headers: { cookie } })).statusCode).toBe(200);
        expect((await app.inject({ method: 'GET', url: '/api/v1/payments/structures' })).statusCode).toBe(401);
        expect((await app.inject({ method: 'GET', url: '/api/v1/auth/me/institution-role' })).statusCode).toBe(401);
    });
});
