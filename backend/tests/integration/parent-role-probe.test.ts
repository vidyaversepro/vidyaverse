/**
 * F4 Phase 3: a parent reaches their own children, in every school they are a
 * guardian in, and nothing else. Signs in through the real phone-code flow.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import supertest from 'supertest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../../src/index';
import { env } from '../../src/config/env';
import { prisma } from '../../src/config/database';
import { setParentCodeSenderForTests, resetParentCodeLimits } from '../../src/modules/guardians/parent-login';
import {
    createTestInstitution, createTestUser, createTestSession, createTestClass, createTestSection,
    createTestStudent, cleanupTestData,
} from '../setup';

const freshNumber = () => `9${String(Math.floor(Math.random() * 1e9)).padStart(9, '0')}`;
const DAY = 24 * 60 * 60 * 1000;

function cookiesFrom(res: { headers: Record<string, unknown> }): string {
    const raw = res.headers['set-cookie'] as string[] | string | undefined;
    const list = Array.isArray(raw) ? raw : raw ? [raw] : [];
    return list.map((c) => c.split(';')[0]).filter((c) => !c.endsWith('=')).join('; ');
}

const SUFFIXES = ['', '/attendance', '/timetable', '/homework', '/results', '/fees', '/notices', '/transport', '/hostel', '/documents'];

describe('parent role probe (F4 Phase 3)', () => {
    let app: FastifyInstance;
    let request: ReturnType<typeof supertest>;
    const schools: string[] = [];
    let parent = '';
    let teacherA = '';
    let adminA = '';
    let childA = '';     // school A, linked from the record
    let childB = '';     // school B, added by hand
    let strangerA = '';  // school A, not this parent's child
    let childOff = '';   // school without the Mobile App module
    let sectionA = '';
    let classA = '';
    let adminUserA = '';
    const number = freshNumber();
    const phone = `+91${number}`;
    const codes: string[] = [];
    const originalLimit = env.RATE_LIMIT_PER_MINUTE;

    const get = (url: string, cookie = parent) => request.get(`/api/v1/me/children${url}`).set('Cookie', cookie);

    async function school(tier: 'enterprise' | 'starter') {
        const id = (await createTestInstitution()).id;
        schools.push(id);
        await prisma.institution.update({ where: { id }, data: { subscriptionTier: tier, subscriptionStatus: 'active' } });
        const cls = await createTestClass(id);
        const section = await createTestSection(cls.id);
        const adminUser = await createTestUser(id, 'school_admin');
        return { id, classId: cls.id, sectionId: section.id, adminUser: adminUser.id, admin: (await createTestSession(adminUser.id)).cookie };
    }

    beforeAll(async () => {
        env.RATE_LIMIT_PER_MINUTE = 1_000_000;
        setParentCodeSenderForTests(async (_p, code) => { codes.push(code); });
        app = await buildApp();
        await app.ready();
        request = supertest(app.server);

        const a = await school('enterprise');
        const b = await school('enterprise');
        const off = await school('starter');
        adminA = a.admin; sectionA = a.sectionId; classA = a.classId; adminUserA = a.adminUser;
        teacherA = (await createTestSession((await createTestUser(a.id, 'teacher')).id)).cookie;

        childA = (await createTestStudent(a.id, a.sectionId)).id;
        strangerA = (await createTestStudent(a.id, a.sectionId)).id;
        childB = (await createTestStudent(b.id, b.sectionId)).id;
        childOff = (await createTestStudent(off.id, off.sectionId)).id;

        // A: the parent's number is on the record. B: added by hand. Off: on the record.
        await request.patch(`/api/v1/student/${childA}`).set('Cookie', a.admin).set('x-institution-id', a.id).send({ contact: number, fatherName: 'Ravi Kumar' }).expect(200);
        await request.patch(`/api/v1/student/${strangerA}`).set('Cookie', a.admin).set('x-institution-id', a.id).send({ contact: freshNumber() }).expect(200);
        await request.post(`/api/v1/guardians/student/${childB}`).set('Cookie', b.admin).set('x-institution-id', b.id).send({ firstName: 'Ravi', phone: number, role: 'father' }).expect(201);
        await request.patch(`/api/v1/student/${childOff}`).set('Cookie', off.admin).set('x-institution-id', off.id).send({ contact: number }).expect(200);

        await resetParentCodeLimits(phone);
        await request.post('/api/auth/phone-number/send-otp').send({ phoneNumber: phone }).expect(200);
        await new Promise((r) => setTimeout(r, 300));
        const signedIn = await request.post('/api/auth/phone-number/verify').send({ phoneNumber: phone, code: codes.at(-1) });
        expect(signedIn.status).toBe(200);
        parent = cookiesFrom(signedIn);

        // Data in school A.
        const session = await prisma.attendanceSession.create({ data: { institutionId: a.id, classId: classA, sectionId: sectionA, createdById: adminUserA, date: new Date(Date.now() - 2 * DAY), startTime: '09:00' } });
        await prisma.attendanceRecord.createMany({ data: [
            { sessionId: session.id, studentId: childA, status: 'absent', remarks: 'Unwell' },
            { sessionId: session.id, studentId: strangerA, status: 'present' },
        ] });
        const published = await prisma.assignment.create({ data: { institutionId: a.id, sectionId: sectionA, subjectName: 'Maths', title: 'Fractions sheet', status: 'published', dueDate: new Date(Date.now() + 3 * DAY) } });
        await prisma.assignment.create({ data: { institutionId: a.id, sectionId: sectionA, subjectName: 'Maths', title: 'Unpublished draft', status: 'draft' } });
        await prisma.assignmentSubmission.create({ data: { institutionId: a.id, assignmentId: published.id, studentId: strangerA, content: 'theirs' } });
        await prisma.notice.createMany({ data: [
            { institutionId: a.id, title: 'For parents', body: 'PTM on Saturday', audience: 'parents' },
            { institutionId: a.id, title: 'For everyone', body: 'Holiday', audience: 'all' },
            { institutionId: a.id, title: 'Staff only', body: 'Staff meeting', audience: 'staff' },
            { institutionId: a.id, title: 'Students only', body: 'Quiz', audience: 'students' },
            { institutionId: a.id, title: 'Draft', body: 'Not yet', audience: 'parents', status: 'draft' },
        ] });
        await prisma.feeInvoice.createMany({ data: [
            { institutionId: a.id, studentId: childA, invoiceNumber: `T-${Date.now()}-1`, amount: 5000, netAmount: 5000, paidAmount: 2000, status: 'partial', dueDate: new Date(Date.now() - 5 * DAY) },
            { institutionId: a.id, studentId: childA, invoiceNumber: `T-${Date.now()}-2`, amount: 900, netAmount: 900, status: 'cancelled', dueDate: new Date() },
            { institutionId: a.id, studentId: strangerA, invoiceNumber: `T-${Date.now()}-3`, amount: 7000, netAmount: 7000, status: 'unpaid', dueDate: new Date() },
        ] });
    }, 180_000);

    afterAll(async () => {
        env.RATE_LIMIT_PER_MINUTE = originalLimit;
        setParentCodeSenderForTests();
        await prisma.feeInvoice.deleteMany({ where: { institutionId: { in: schools } } });
        await prisma.notice.deleteMany({ where: { institutionId: { in: schools } } });
        await prisma.assignment.deleteMany({ where: { institutionId: { in: schools } } });
        await prisma.guardian.deleteMany({ where: { institutionId: { in: schools } } });
        for (const id of schools) await cleanupTestData(id);
        await prisma.user.deleteMany({ where: { phoneNumber: phone } });
        await app.close();
    }, 60_000);

    it('lists exactly the children in schools with the Mobile App module, across schools', async () => {
        const res = await get('');
        expect(res.status).toBe(200);
        expect(res.headers['cache-control']).toBe('private, no-store');
        const ids = (res.body.data as Array<{ id: string }>).map((c) => c.id).sort();
        expect(ids).toEqual([childA, childB].sort());
        const a = (res.body.data as Array<Record<string, any>>).find((c) => c.id === childA)!;
        expect(a).toMatchObject({ relation: 'father', isPrimary: true, school: { id: schools[0] } });
        expect(a).not.toHaveProperty('contact');
    });

    it('every per-child route opens for their children and is the same 404 for anyone else', async () => {
        for (const suffix of SUFFIXES) {
            for (const id of [childA, childB]) expect((await get(`/${id}${suffix}`)).status, `${suffix} ${id}`).toBe(200);
            for (const id of [strangerA, childOff, '00000000-0000-0000-0000-000000000000', 'not-an-id']) {
                const res = await get(`/${id}${suffix}`);
                expect(res.status, `${suffix} ${id}`).toBe(404);
                expect(res.body.error?.code).toBe('CHILD_NOT_FOUND');
            }
        }
    });

    it('staff and other users have no children here', async () => {
        for (const cookie of [teacherA, adminA]) {
            expect((await get('', cookie)).body.data).toEqual([]);
            expect((await get(`/${childA}`, cookie)).status).toBe(404);
        }
        expect((await request.get('/api/v1/me/children')).status).toBe(401);
    });

    it('shows only this child\'s data, and only what the school has published', async () => {
        const att = (await get(`/${childA}/attendance`)).body.data;
        expect(att.stats).toMatchObject({ total: 1, absent: 1, percent: 0 });
        expect(att.records[0]).toMatchObject({ status: 'absent', remarks: 'Unwell' });

        const hw = (await get(`/${childA}/homework`)).body.data as Array<Record<string, any>>;
        expect(hw.map((h) => h.title)).toEqual(['Fractions sheet']);
        expect(hw[0]).toMatchObject({ state: 'pending', submission: null });

        const notices = (await get(`/${childA}/notices`)).body.data as Array<{ title: string }>;
        expect(notices.map((n) => n.title).sort()).toEqual(['For everyone', 'For parents']);

        const fees = (await get(`/${childA}/fees`)).body.data;
        expect(fees.invoices).toHaveLength(1);
        expect(fees).toMatchObject({ totalDue: 3000, overdue: 1 });
        expect(fees.invoices[0]).not.toHaveProperty('gatewayOrderId');

        expect((await get(`/${childA}/transport`)).body.data).toBeNull();
        expect((await get(`/${childA}/attendance?from=2020-01-01&to=2026-01-01`)).status).toBe(400);
    });

    it('a number taken off the record stops working at once, before any sync', async () => {
        // Change the number without the save hooks (as if the sync had not run yet).
        await prisma.student.update({ where: { id: childA }, data: { contact: freshNumber() } });
        expect((await get(`/${childA}`)).status).toBe(404);
        expect((await get('')).body.data.map((c: { id: string }) => c.id)).toEqual([childB]);
        await prisma.student.update({ where: { id: childA }, data: { contact: number } });
        expect((await get(`/${childA}`)).status).toBe(200);
    });

    it('a child who has left the school drops out', async () => {
        await prisma.student.update({ where: { id: childB }, data: { status: 'transferred' } });
        expect((await get(`/${childB}/fees`)).status).toBe(404);
        await prisma.student.update({ where: { id: childB }, data: { status: 'active' } });
    });

    it('the Mobile App module going off closes that school at once', async () => {
        await prisma.institution.update({ where: { id: schools[1] }, data: { subscriptionTier: 'starter' } });
        try {
            expect((await get(`/${childB}`)).status).toBe(404);
            expect((await get('')).body.data.map((c: { id: string }) => c.id)).toEqual([childA]);
        } finally {
            await prisma.institution.update({ where: { id: schools[1] }, data: { subscriptionTier: 'enterprise' } });
        }
    });
});
