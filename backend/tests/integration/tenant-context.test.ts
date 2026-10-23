/**
 * P1-5/6/7: how RBAC decides which institution a request is about.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import supertest from 'supertest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../../src/index';
import { prisma } from '../../src/config/database';
import { auth } from '../../src/lib/auth';
import { createTestInstitution, createTestUser, createTestSession, cleanupTestData } from '../setup';

describe('tenant context in RBAC', () => {
    let app: FastifyInstance;
    let request: ReturnType<typeof supertest>;
    let instA: string;
    let instB: string;
    let adminA: string;
    let supportCookie: string;
    let supportId: string;

    beforeAll(async () => {
        app = await buildApp();
        await app.ready();
        request = supertest(app.server);
        instA = (await createTestInstitution()).id;
        instB = (await createTestInstitution()).id;
        const a = await createTestUser(instA, 'school_admin');
        adminA = (await createTestSession(a.id)).cookie;

        const email = `support${Math.random().toString(36).slice(2, 8)}@example.com`;
        const res = await auth.api.signUpEmail({ body: { email, password: 'TestPassword123!', name: 'Support Agent', globalRole: 'user' } });
        supportId = res.user.id;
        await prisma.user.update({ where: { id: supportId }, data: { emailVerified: true, globalRole: 'support' } });
        supportCookie = (await createTestSession(supportId)).cookie;
    });

    afterAll(async () => {
        await prisma.user.delete({ where: { id: supportId } }).catch(() => undefined);
        await cleanupTestData(instA);
        await cleanupTestData(instB);
        await app.close();
    });

    it('accepts the same institution named in several places', async () => {
        const res = await request.get(`/api/v1/student?institutionId=${instA}`).set('Cookie', adminA).set('x-institution-id', instA);
        expect(res.status).toBe(200);
    });

    it('refuses a request that names two different institutions', async () => {
        const res = await request.get(`/api/v1/student?institutionId=${instA}`).set('Cookie', adminA).set('x-institution-id', instB);
        expect(res.status).toBe(400);
        expect(res.body.error.code).toBe('INSTITUTION_CONTEXT_CONFLICT');
    });

    it('refuses a conflict hidden behind the legacy header spelling', async () => {
        const res = await request.get('/api/v1/student').set('Cookie', adminA).set('x-institution-id', instA).set('institutionid', instB);
        expect(res.status).toBe(400);
    });

    it('a non-member gets a 403 that names no identifiers', async () => {
        const res = await request.get('/api/v1/student').set('Cookie', adminA).set('x-institution-id', instB);
        expect(res.status).toBe(403);
        expect(res.body.error.message).toBe('No access to this institution');
        expect(JSON.stringify(res.body)).not.toContain(instB);
    });

    it('support staff are not let into tenant routes that do not opt them in', async () => {
        for (const path of ['/api/v1/student', '/api/v1/hr/staff', '/api/v1/payments/invoices']) {
            const res = await request.get(path).set('Cookie', supportCookie).set('x-institution-id', instA);
            expect(res.status, path).toBe(403);
        }
    });

    it('support staff keep the platform routes that name them', async () => {
        const res = await request.get('/api/v1/institution').set('Cookie', supportCookie);
        expect(res.status).toBe(200);
    });
});
