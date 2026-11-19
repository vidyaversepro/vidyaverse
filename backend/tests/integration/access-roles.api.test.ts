/**
 * F3: custom staff roles. Templates, the permission check that replaces route
 * role lists for members holding a custom role, and the guards that stop a
 * role from being a way to gain access.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import supertest from 'supertest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../../src/index';
import { prisma } from '../../src/config/database';
import { createTestInstitution, createTestUser, createTestSession, cleanupTestData } from '../setup';

describe('custom staff roles (F3)', () => {
    let app: FastifyInstance;
    let request: ReturnType<typeof supertest>;
    let inst: string;
    let otherInst: string;
    const u: Record<string, { id: string; cookie: string; membershipId: string }> = {};

    const as = (who: string) => ({
        get: (url: string) => request.get(url).set('Cookie', u[who].cookie).set('x-institution-id', inst),
        post: (url: string, body: object = {}) => request.post(url).set('Cookie', u[who].cookie).set('x-institution-id', inst).send(body),
        patch: (url: string, body: object = {}) => request.patch(url).set('Cookie', u[who].cookie).set('x-institution-id', inst).send(body),
        put: (url: string, body: object = {}) => request.put(url).set('Cookie', u[who].cookie).set('x-institution-id', inst).send(body),
    });
    const R = '/api/v1/access-roles';
    const roleId = async (key: string) => (await prisma.accessRole.findFirstOrThrow({ where: { institutionId: inst, key } })).id;
    const membershipRole = async (who: string) => (await prisma.userInstitutionRole.findUniqueOrThrow({ where: { id: u[who].membershipId } })).role;

    beforeAll(async () => {
        app = await buildApp();
        await app.ready();
        request = supertest(app.server);
        const school = await createTestInstitution();
        inst = school.id;
        await prisma.institution.update({ where: { id: inst }, data: { subscriptionTier: 'enterprise', subscriptionStatus: 'active' } });
        otherInst = (await createTestInstitution()).id;

        const people: Array<[string, string]> = [
            ['main', 'main_admin'], ['admin', 'school_admin'], ['teacher', 'teacher'],
            ['librarian', 'teacher'], ['accountant', 'teacher'], ['delegate', 'teacher'],
        ];
        for (const [who, role] of people) {
            const user = await createTestUser(inst, role);
            const m = await prisma.userInstitutionRole.findFirstOrThrow({ where: { userId: user.id, institutionId: inst } });
            u[who] = { id: user.id, cookie: (await createTestSession(user.id)).cookie, membershipId: m.id };
        }
    }, 240_000); // six sign-ups, each waiting on the sign-up mail

    afterAll(async () => {
        await cleanupTestData(inst);
        await cleanupTestData(otherInst);
        await app.close();
    });

    it('built-in roles: admins see roles, only the main admin changes them, teachers neither', async () => {
        const cat = await as('main').get(`${R}/catalog`);
        expect(cat.status).toBe(200);
        expect(cat.body.data.templates.map((t: { key: string }) => t.key)).toEqual(expect.arrayContaining([
            'principal', 'vice_principal', 'class_teacher', 'subject_teacher', 'accountant', 'librarian', 'transport_manager',
            'warden', 'receptionist', 'exam_controller', 'hod', 'registrar', 'dean', 'counsellor', 'nurse',
        ]));
        expect((await as('admin').get(R)).status).toBe(200);
        const adminCreate = await as('admin').post(R, { template: 'librarian', name: 'Librarian' });
        expect([adminCreate.status, adminCreate.body.error?.code]).toEqual([403, 'PERMISSION_DENIED']);
        const teacher = await as('teacher').get(R);
        expect([teacher.status, teacher.body.error?.code]).toEqual([403, 'PERMISSION_DENIED']);
    });

    it('the main admin clones templates; bad permissions are refused', async () => {
        const lib = await as('main').post(R, { template: 'librarian', name: 'Librarian' });
        expect(lib.status).toBe(201);
        expect(lib.body.data).toMatchObject({
            key: 'librarian', baseRole: 'school_admin', members: 0,
            permissions: ['classes.view', 'documents.view', 'library.manage', 'library.view', 'students.view'],
        });
        const acc = await as('main').post(R, { template: 'accountant', name: 'Accountant' });
        expect(acc.status).toBe(201);
        expect(acc.body.data.permissions).toEqual(expect.arrayContaining(['fees.view', 'fees.collect', 'fees.waive', 'finance.manage']));

        const unknown = await as('main').post(R, { name: 'Odd', baseRole: 'teacher', permissions: ['fees.steal'] });
        expect([unknown.status, unknown.body.error?.code]).toEqual([400, 'UNKNOWN_PERMISSION']);
        const none = await as('main').post(R, { name: 'Empty', baseRole: 'teacher', permissions: [] });
        expect([none.status, none.body.error?.code]).toEqual([400, 'NO_PERMISSIONS']);
        const second = await as('main').post(R, { name: 'Librarian', baseRole: 'teacher', permissions: ['library.view'] });
        expect(second.body.data.key).toBe('librarian_2');
    });

    it('assigning a role sets the membership to its base role and shows in /me/permissions', async () => {
        const res = await as('main').put(`${R}/members/${u.librarian.membershipId}`, { roleIds: [await roleId('librarian')] });
        expect(res.status).toBe(200);
        expect(res.body.data.customRoles.map((r: { key: string }) => r.key)).toEqual(['librarian']);
        expect(await membershipRole('librarian')).toBe('school_admin');

        const me = await as('librarian').get('/api/v1/auth/me/permissions');
        expect(me.body.data).toMatchObject({
            custom: true, staff: true, role: 'school_admin',
            permissions: ['classes.view', 'documents.view', 'library.manage', 'library.view', 'students.view'],
        });
        const legacy = await as('admin').get('/api/v1/auth/me/permissions');
        expect(legacy.body.data.custom).toBe(false);
        expect(legacy.body.data.permissions).toContain('fees.waive');
        expect(legacy.body.data.permissions).not.toContain('roles.manage');
    });

    it('a librarian reaches the library and the lists it needs, and is refused the rest, though their base role is school admin', async () => {
        expect((await as('librarian').get('/api/v1/library-cards')).status).toBe(200);
        expect((await as('librarian').get('/api/v1/student')).status).toBe(200);
        const write = await as('librarian').post('/api/v1/student', {});
        expect([write.status, write.body.error?.code]).toEqual([403, 'PERMISSION_DENIED']);
        for (const url of ['/api/v1/student/export', '/api/v1/payments/invoices', '/api/v1/hr/staff', '/api/v1/user', '/api/v1/access-roles']) {
            const res = await as('librarian').get(url);
            expect([url, res.status, res.body.error?.code]).toEqual([url, 403, 'PERMISSION_DENIED']);
        }
        expect((await as('librarian').get('/api/v1/auth/me')).status).toBe(200);
        expect((await as('librarian').get(`/api/v1/institution/${inst}`)).status).toBe(200);
    });

    it('an accountant (teacher before) uses admin-only fee routes; taking fees.waive away refuses concessions at once', async () => {
        await as('main').put(`${R}/members/${u.accountant.membershipId}`, { roleIds: [await roleId('accountant')] });
        expect((await as('accountant').get('/api/v1/payments/invoices')).status).toBe(200);
        // Past the permission and role checks: the handler's own validation answers.
        expect((await as('accountant').post('/api/v1/fees-advanced/concessions')).status).toBe(400);
        expect((await as('accountant').get('/api/v1/marksheets')).body.error?.code).toBe('PERMISSION_DENIED');

        const id = await roleId('accountant');
        const current = (await as('main').get(`${R}/${id}`)).body.data.permissions as string[];
        const upd = await as('main').patch(`${R}/${id}`, { permissions: current.filter((p) => p !== 'fees.waive') });
        expect(upd.status).toBe(200);
        const refused = await as('accountant').post('/api/v1/fees-advanced/concessions');
        expect([refused.status, refused.body.error?.code]).toEqual([403, 'PERMISSION_DENIED']);
    });

    it('main-admin-only routes stay main-admin-only, even for a role holding the permission', async () => {
        const principal = await as('main').post(R, { template: 'principal', name: 'Principal' });
        await as('main').put(`${R}/members/${u.admin.membershipId}`, { roleIds: [principal.body.data.id] });
        expect((await as('admin').get('/api/v1/student')).status).toBe(200);
        const res = await as('admin').patch(`/api/v1/institution/${inst}`, { name: 'Renamed' });
        expect(res.status).toBe(403);
        expect((await prisma.institution.findUniqueOrThrow({ where: { id: inst } })).name).not.toBe('Renamed');
    });

    it('a role manager cannot give what they do not hold, nor change their own roles', async () => {
        const mgr = await as('main').post(R, { name: 'Library head', baseRole: 'teacher', permissions: ['roles.view', 'roles.manage', 'library.view', 'library.manage'] });
        await as('main').put(`${R}/members/${u.delegate.membershipId}`, { roleIds: [mgr.body.data.id] });

        const wider = await as('delegate').post(R, { name: 'Fee clerk', baseRole: 'teacher', permissions: ['fees.view'] });
        expect([wider.status, wider.body.error?.code]).toEqual([403, 'PERMISSION_ESCALATION']);
        const ok = await as('delegate').post(R, { name: 'Library assistant', baseRole: 'teacher', permissions: ['library.view'] });
        expect(ok.status).toBe(201);
        // The accountant holds fees permissions the delegate lacks.
        const takeover = await as('delegate').put(`${R}/members/${u.accountant.membershipId}`, { roleIds: [ok.body.data.id] });
        expect([takeover.status, takeover.body.error?.code]).toEqual([403, 'PERMISSION_ESCALATION']);
        const own = await as('delegate').put(`${R}/members/${u.delegate.membershipId}`, { roleIds: [] });
        expect([own.status, own.body.error?.code]).toEqual([403, 'OWN_ROLES']);
        const editOwn = await as('delegate').patch(`${R}/${mgr.body.data.id}`, { name: 'Renamed' });
        expect([editOwn.status, editOwn.body.error?.code]).toEqual([403, 'OWN_ROLES']);
    });

    it('guards: no custom role for the main admin, no archiving a role in use, no roles from another school', async () => {
        const lib = await roleId('librarian');
        const main = await as('main').put(`${R}/members/${u.main.membershipId}`, { roleIds: [lib] });
        expect(main.status).toBe(403); // own membership
        const archive = await as('main').post(`${R}/${lib}/archive`);
        expect([archive.status, archive.body.error?.code]).toEqual([409, 'ROLE_IN_USE']);
        const unused = await roleId('librarian_2');
        expect((await as('main').post(`${R}/${unused}/archive`)).body.data.archivedAt).toBeTruthy();
        const giveArchived = await as('main').put(`${R}/members/${u.teacher.membershipId}`, { roleIds: [unused] });
        expect([giveArchived.status, giveArchived.body.error?.code]).toEqual([409, 'ROLE_ARCHIVED']);

        const foreign = await prisma.accessRole.create({
            data: { institutionId: otherInst, key: 'x', name: 'X', baseRole: 'teacher', permissions: { create: [{ permission: 'library.view' }] } },
        });
        expect((await as('main').put(`${R}/members/${u.teacher.membershipId}`, { roleIds: [foreign.id] })).status).toBe(404);
        expect((await as('main').get(`${R}/${foreign.id}`)).status).toBe(404);
    });

    it('taking the last custom role away leaves a plain teacher, not the wider base role', async () => {
        const res = await as('main').put(`${R}/members/${u.librarian.membershipId}`, { roleIds: [] });
        expect(res.body.data.customRoles).toEqual([]);
        expect(await membershipRole('librarian')).toBe('teacher');
        expect((await as('librarian').get('/api/v1/auth/me/permissions')).body.data.custom).toBe(false);
        // Back on the route role lists: library card generation is admins only.
        expect((await as('librarian').post('/api/v1/library-cards/generate', {})).status).toBe(403);
    });

    it('setting a built-in role with /user/assign-role ends custom roles', async () => {
        const res = await as('main').post('/api/v1/user/assign-role', { userId: u.accountant.id, institutionId: inst, role: 'teacher' });
        expect(res.status).toBe(200);
        expect(await prisma.accessRoleAssignment.count({ where: { membershipId: u.accountant.membershipId } })).toBe(0);
        expect(await membershipRole('accountant')).toBe('teacher');
        expect((await as('accountant').get('/api/v1/auth/me/permissions')).body.data.custom).toBe(false);
    });

    it('every change is audited', async () => {
        await new Promise((r) => setTimeout(r, 500)); // audit rows are written after the response
        const rows = await prisma.auditLog.findMany({ where: { institutionId: inst, entityType: 'access_role' }, select: { action: true } });
        expect(new Set(rows.map((r) => r.action))).toEqual(new Set(['access_role.create', 'access_role.update', 'access_role.assign', 'access_role.archive']));
    });
});
