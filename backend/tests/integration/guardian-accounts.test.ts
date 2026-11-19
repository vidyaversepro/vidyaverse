/**
 * F4 Phase 1: guardian rows follow the student record, staff manage guardians,
 * and the new parent role is closed everywhere except routes built for it, and
 * there only with the Mobile App module on.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import supertest from 'supertest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../../src/index';
import { env } from '../../src/config/env';
import { prisma } from '../../src/config/database';
import { syncAllGuardians } from '../../src/modules/guardians/guardian-sync';
import { resolveOidcClaims } from '../../src/modules/oidc/claims-resolver';
import {
    createTestInstitution, createTestUser, createTestSession, createTestClass, createTestSection,
    createTestStudent, cleanupTestData,
} from '../setup';

describe('guardian accounts (F4 Phase 1)', () => {
    let app: FastifyInstance;
    let request: ReturnType<typeof supertest>;
    let institutionId: string;
    let otherInstitutionId: string;
    let admin: string;
    let teacher: string;
    let parent: string;
    let parentUserId: string;
    let studentId: string;
    let otherStudentId: string;
    const originalLimit = env.RATE_LIMIT_PER_MINUTE;

    beforeAll(async () => {
        env.RATE_LIMIT_PER_MINUTE = 1_000_000;
        app = await buildApp();
        // A route built for parents, as Phase 3's routes will be.
        app.get('/api/v1/__test/parent-only', { preHandler: [app.authenticate, app.rbac({ parents: true })] }, async () => ({ ok: true }));
        await app.ready();
        request = supertest(app.server);

        institutionId = (await createTestInstitution()).id;
        otherInstitutionId = (await createTestInstitution()).id;
        await prisma.institution.update({ where: { id: institutionId }, data: { subscriptionTier: 'enterprise', subscriptionStatus: 'active' } });
        const section = await createTestSection((await createTestClass(institutionId)).id);
        studentId = (await createTestStudent(institutionId, section.id)).id;
        const otherSection = await createTestSection((await createTestClass(otherInstitutionId)).id);
        otherStudentId = (await createTestStudent(otherInstitutionId, otherSection.id)).id;

        admin = (await createTestSession((await createTestUser(institutionId, 'school_admin')).id)).cookie;
        teacher = (await createTestSession((await createTestUser(institutionId, 'teacher')).id)).cookie;
        const p = await createTestUser(institutionId, 'parent');
        parentUserId = p.id;
        parent = (await createTestSession(p.id)).cookie;
    }, 120_000);

    afterAll(async () => {
        env.RATE_LIMIT_PER_MINUTE = originalLimit;
        await prisma.guardian.deleteMany({ where: { institutionId: { in: [institutionId, otherInstitutionId] } } });
        await cleanupTestData(institutionId);
        await cleanupTestData(otherInstitutionId);
        await app.close();
    }, 60_000);

    const as = (cookie: string, method: 'get' | 'post' | 'patch' | 'delete', url: string, inst = institutionId) =>
        request[method](url).set('Cookie', cookie).set('x-institution-id', inst);
    const list = async () => (await as(admin, 'get', `/api/v1/guardians/student/${studentId}`)).body.data as Array<Record<string, any>>;

    it('saving the student record makes the guardians; changing a number moves the link', async () => {
        const res = await as(admin, 'patch', `/api/v1/student/${studentId}`)
            .send({ contact: '98765 43210', fatherName: 'Ramesh Kumar', guardianPhone: '9123456789', guardianName: 'Suresh', guardianRelation: 'Uncle' });
        expect(res.status).toBe(200);
        let rows = await list();
        expect(rows.map((r) => [r.phone, r.firstName, r.role, r.isPrimary, r.fromStudentRecord])).toEqual([
            ['+919876543210', 'Ramesh', 'father', true, true],
            ['+919123456789', 'Suresh', 'uncle', false, true],
        ]);

        // The school corrects the guardian number: the old number loses the child.
        await as(admin, 'patch', `/api/v1/student/${studentId}`).send({ guardianPhone: '9000000001' });
        rows = await list();
        expect(rows.map((r) => r.phone)).toEqual(['+919876543210', '+919000000001']);
    });

    it('admins add and remove guardians by hand; links from the record cannot be removed here', async () => {
        const added = await as(admin, 'post', `/api/v1/guardians/student/${studentId}`).send({ firstName: 'Sunita', phone: '+91 99999 00001', role: 'mother' });
        expect(added.status).toBe(201);
        expect(added.body.data).toMatchObject({ phone: '+919999900001', fromStudentRecord: false, isPrimary: false, hasLogin: false });
        expect((await as(admin, 'post', `/api/v1/guardians/student/${studentId}`).send({ firstName: 'X', phone: '9999900001' })).status).toBe(409);
        expect((await as(admin, 'post', `/api/v1/guardians/student/${studentId}`).send({ firstName: 'X', phone: '12345' })).status).toBe(422);

        // The nightly sync leaves the hand-added link alone.
        await syncAllGuardians({ institutionId });
        expect((await list()).map((r) => r.phone)).toContain('+919999900001');

        const auto = (await list()).find((r) => r.fromStudentRecord)!;
        const refused = await as(admin, 'delete', `/api/v1/guardians/links/${auto.linkId}`);
        expect(refused.status).toBe(409);
        expect(refused.body.error?.code).toBe('FROM_STUDENT_RECORD');

        const primary = await as(admin, 'patch', `/api/v1/guardians/links/${added.body.data.linkId}`).send({ isPrimary: true, notifyTransport: true });
        expect(primary.body.data).toMatchObject({ isPrimary: true, notify: { transport: true } });
        expect((await list()).filter((r) => r.isPrimary)).toHaveLength(1);

        expect((await as(admin, 'delete', `/api/v1/guardians/links/${added.body.data.linkId}`)).status).toBe(200);
        expect((await list()).map((r) => r.phone)).not.toContain('+919999900001');
    });

    it('teachers read, only admins change, and other schools see nothing', async () => {
        expect((await as(teacher, 'get', `/api/v1/guardians/student/${studentId}`)).status).toBe(200);
        expect((await as(teacher, 'post', `/api/v1/guardians/student/${studentId}`).send({ firstName: 'X', phone: '9999900002' })).status).toBe(403);
        expect((await as(admin, 'get', `/api/v1/guardians/student/${otherStudentId}`)).status).toBe(404);
    });

    it('the parent role is closed except where a route opts in, and needs the Mobile App module', async () => {
        const closed = await as(parent, 'get', `/api/v1/guardians/student/${studentId}`);
        expect(closed.status).toBe(403);
        expect(closed.body.error?.code).toBe('PARENT_NOT_ALLOWED');
        expect((await as(parent, 'get', '/api/v1/student')).body.error?.code).toBe('PARENT_NOT_ALLOWED');

        expect((await as(parent, 'get', '/api/v1/__test/parent-only')).status).toBe(200);
        await prisma.institution.update({ where: { id: institutionId }, data: { subscriptionTier: 'starter' } });
        const off = await as(parent, 'get', '/api/v1/__test/parent-only');
        await prisma.institution.update({ where: { id: institutionId }, data: { subscriptionTier: 'enterprise' } });
        expect(off.status).toBe(403);
        expect(off.body.error?.code).toBe('PARENT_PORTAL_OFF');
    });

    it('parents are not staff: no staff area, no staff list, no custom roles, not in OIDC claims', async () => {
        const perms = await as(parent, 'get', '/api/v1/auth/me/permissions');
        expect(perms.body.data).toMatchObject({ role: 'parent', staff: false, permissions: [] });

        const owner = await createTestUser(institutionId, 'main_admin');
        const ownerCookie = (await createTestSession(owner.id)).cookie;
        const members = await as(ownerCookie, 'get', '/api/v1/access-roles/members');
        expect(members.status).toBe(200);
        expect((members.body.data as Array<{ userId: string }>).map((m) => m.userId)).not.toContain(parentUserId);
        const membership = await prisma.userInstitutionRole.findFirstOrThrow({ where: { userId: parentUserId, institutionId } });
        const assign = await request.put(`/api/v1/access-roles/members/${membership.id}`)
            .set('Cookie', ownerCookie).set('x-institution-id', institutionId).send({ roleIds: [] });
        expect(assign.status).toBe(400);
        expect(assign.body.error?.code).toBe('NOT_STAFF');

        const user = await prisma.user.findUniqueOrThrow({ where: { id: parentUserId } });
        const claims = await resolveOidcClaims({ ...user, name: user.name ?? '' } as any, ['memberships'], { clientId: 't', name: 't' });
        expect(claims.memberships).toEqual([]);
    });
});
