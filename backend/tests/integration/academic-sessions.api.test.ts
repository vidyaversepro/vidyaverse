/**
 * F1 session API: lifecycle (draft → active → current → closed → reopened →
 * archived), the locks on closed sessions, terms, calendar and working days.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../../src/index';
import { prisma } from '../../src/config/database';
import { clearSessionCache } from '../../src/modules/academic-sessions/resolve';
import { createTestInstitution, createTestUser, createTestSession, cleanupTestData } from '../setup';

describe('/api/v1/academic-sessions', () => {
    let app: FastifyInstance;
    let institutionId: string;
    let otherInstitutionId: string;
    let admin: string;
    let teacher: string;
    let outsider: string;

    beforeAll(async () => {
        app = (await buildApp()) as unknown as FastifyInstance;
        await app.ready();
        clearSessionCache();
        institutionId = (await createTestInstitution()).id;
        await prisma.institution.update({ where: { id: institutionId }, data: { academicYear: '2026-27' } });
        otherInstitutionId = (await createTestInstitution()).id;
        const c = async (inst: string, role: string) => (await createTestSession((await createTestUser(inst, role)).id)).cookie.split(';')[0];
        admin = await c(institutionId, 'school_admin');
        teacher = await c(institutionId, 'teacher');
        outsider = await c(otherInstitutionId, 'school_admin');
    }, 60_000);

    afterAll(async () => {
        await cleanupTestData(institutionId);
        await cleanupTestData(otherInstitutionId);
        await app.close();
    });

    const call = (method: string, url: string, cookie = admin, payload?: unknown, inst = institutionId) => app.inject({
        method: method as 'GET', url: `/api/v1/academic-sessions${url}`, headers: { cookie, 'x-institution-id': inst }, payload: payload as object,
    });

    let currentId: string;
    let nextId: string;

    it("lists the school's own year as its current session the first time", async () => {
        const res = await call('GET', '/');
        expect(res.statusCode).toBe(200);
        const rows = res.json().data;
        expect(rows).toHaveLength(1);
        expect(rows[0]).toMatchObject({ name: '2026-27', isCurrent: true, status: 'active' });
        currentId = rows[0].id;
        const cur = await call('GET', '/current', teacher);
        expect(cur.json().data.id).toBe(currentId);
    });

    it('creates a draft for next year; refuses overlaps, a second session in one year, and non-admins', async () => {
        const res = await call('POST', '/', admin, { startDate: '2027-04-01', endDate: '2028-03-31' });
        expect(res.statusCode).toBe(201);
        expect(res.json().data).toMatchObject({ name: '2027-2028', status: 'draft', isCurrent: false, weeklyOffDays: [0] });
        nextId = res.json().data.id;

        const sameYear = await call('POST', '/', admin, { startDate: '2027-06-01', endDate: '2028-05-31' });
        expect(sameYear.statusCode).toBe(409);
        const overlap = await call('POST', '/', admin, { startDate: '2028-01-01', endDate: '2028-12-31' });
        expect(overlap.statusCode).toBe(409);
        expect((await call('POST', '/', teacher, { startDate: '2030-04-01', endDate: '2031-03-31' })).statusCode).toBe(403);
        expect((await call('POST', '/', admin, { startDate: '2030-04-01', endDate: '2030-03-31' })).statusCode).toBe(422);
    });

    it("cannot see or touch another school's sessions", async () => {
        expect((await call('GET', `/${nextId}`, outsider, undefined, otherInstitutionId)).statusCode).toBe(404);
        expect((await call('POST', `/${nextId}/activate`, outsider, undefined, otherInstitutionId)).statusCode).toBe(404);
        // Naming our school with their cookie is refused by RBAC.
        expect((await call('GET', '/', outsider, undefined, institutionId)).statusCode).toBe(403);
    });

    it('sets terms inside the session, refusing overlaps and terms outside it', async () => {
        const ok = await call('PUT', `/${nextId}/terms`, admin, {
            terms: [
                { name: 'Term 2', startDate: '2027-10-01', endDate: '2028-03-31' },
                { name: 'Term 1', startDate: '2027-04-01', endDate: '2027-09-30' },
            ],
        });
        expect(ok.statusCode).toBe(200);
        expect(ok.json().data.map((t: { name: string; sequence: number }) => [t.sequence, t.name])).toEqual([[1, 'Term 1'], [2, 'Term 2']]);
        expect((await call('PUT', `/${nextId}/terms`, admin, { terms: [{ name: 'X', startDate: '2027-03-01', endDate: '2027-05-01' }] })).statusCode).toBe(400);
        expect((await call('PUT', `/${nextId}/terms`, admin, {
            terms: [{ name: 'A', startDate: '2027-04-01', endDate: '2027-10-01' }, { name: 'B', startDate: '2027-10-01', endDate: '2028-01-01' }],
        })).statusCode).toBe(400);
        // Shrinking the session past a term is refused.
        const shrink = await call('PATCH', `/${nextId}`, admin, { endDate: '2028-02-28' });
        expect(shrink.statusCode).toBe(409);
        expect(shrink.json().error.code).toBe('TERMS_OUTSIDE_SESSION');
    });

    it('counts working days from weekly offs, holidays and special working days', async () => {
        // 2027-04-01 (Thu) to 2027-04-14 (Wed): 14 days, Sundays 4th and 11th.
        await call('POST', `/${nextId}/calendar`, admin, {
            days: [
                { date: '2027-04-02', kind: 'holiday', title: 'Good Friday' },
                { date: '2027-04-11', kind: 'special_working', title: 'Make-up day' },
                { date: '2027-04-06', kind: 'exam', title: 'Unit test' },
            ],
        });
        const res = await call('GET', `/${nextId}/working-days?from=2027-04-01&to=2027-04-14`, teacher);
        expect(res.statusCode).toBe(200);
        expect(res.json().data).toMatchObject({ days: 14, weeklyOffs: 1, holidays: 1, specialWorkingDays: 1, workingDays: 12 });
        const cal = await call('GET', `/${nextId}/calendar?kind=holiday`, teacher);
        expect(cal.json().data).toHaveLength(1);
        expect((await call('POST', `/${nextId}/calendar`, admin, { days: [{ date: '2029-01-01', kind: 'holiday', title: 'x' }] })).statusCode).toBe(400);
    });

    it('moves the school to the new session: activate, set current, then close the old one', async () => {
        expect((await call('POST', `/${nextId}/current`)).statusCode).toBe(409); // still a draft
        expect((await call('POST', `/${nextId}/activate`)).statusCode).toBe(200);
        expect((await call('POST', `/${currentId}/close`)).statusCode).toBe(409); // still current
        const cur = await call('POST', `/${nextId}/current`);
        expect(cur.statusCode).toBe(200);
        expect(cur.json().data.isCurrent).toBe(true);
        const inst = await prisma.institution.findUniqueOrThrow({ where: { id: institutionId } });
        expect(inst.academicYear).toBe('2027-2028');
        expect(await prisma.academicSession.count({ where: { institutionId, isCurrent: true } })).toBe(1);

        const closed = await call('POST', `/${currentId}/close`);
        expect(closed.statusCode).toBe(200);
        expect(closed.json().data).toMatchObject({ status: 'closed' });
        expect(closed.json().data.closedAt).toBeTruthy();
    });

    it('locks a closed session; reopening needs a reason and is audited', async () => {
        const locked = await call('PATCH', `/${currentId}`, admin, { weeklyOffDays: [0, 6] });
        expect(locked.statusCode).toBe(409);
        expect(locked.json().error.code).toBe('SESSION_CLOSED');
        expect((await call('POST', `/${currentId}/reopen`, admin, { reason: 'fix' })).statusCode).toBe(422);
        expect((await call('POST', `/${currentId}/reopen`, teacher, { reason: 'Correcting Term 2 science marks' })).statusCode).toBe(403);
        const reopened = await call('POST', `/${currentId}/reopen`, admin, { reason: 'Correcting Term 2 science marks' });
        expect(reopened.statusCode).toBe(200);
        expect(reopened.json().data.status).toBe('active');
        await new Promise((r) => setTimeout(r, 200)); // logAudit is fire-and-forget
        const logs = await prisma.auditLog.findMany({ where: { entityId: currentId, action: 'academic_session.reopen' } });
        expect(logs).toHaveLength(1);
        expect((logs[0].changes as { reason: string }).reason).toBe('Correcting Term 2 science marks');
    });

    it('archives only a closed session', async () => {
        expect((await call('POST', `/${currentId}/archive`)).statusCode).toBe(409);
        expect((await call('POST', `/${currentId}/close`)).statusCode).toBe(200);
        const res = await call('POST', `/${currentId}/archive`);
        expect(res.statusCode).toBe(200);
        expect(res.json().data.status).toBe('archived');
        expect((await call('POST', `/${currentId}/reopen`, admin, { reason: 'Correcting Term 2 science marks' })).statusCode).toBe(409);
    });
});
