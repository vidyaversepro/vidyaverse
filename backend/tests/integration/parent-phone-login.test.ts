/**
 * F4 Phase 2: parents sign in with a one-time code sent to their phone.
 * Real better-auth endpoints, real Postgres; only the WhatsApp sender is swapped
 * so the test can read the code.
 */
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import supertest from 'supertest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../../src/index';
import { env } from '../../src/config/env';
import { prisma } from '../../src/config/database';
import { setParentCodeSenderForTests, resetParentCodeLimits, parentStandInEmail } from '../../src/modules/guardians/parent-login';
import {
    createTestInstitution, createTestUser, createTestSession, createTestClass, createTestSection,
    createTestStudent, cleanupTestData,
} from '../setup';

/** A fresh, valid Indian mobile for this run: 9 then 9 random digits. */
const freshNumber = () => `9${String(Math.floor(Math.random() * 1e9)).padStart(9, '0')}`;

function cookiesFrom(res: { headers: Record<string, unknown> }): string {
    const raw = res.headers['set-cookie'] as string[] | string | undefined;
    const list = Array.isArray(raw) ? raw : raw ? [raw] : [];
    return list.map((c) => c.split(';')[0]).filter((c) => !c.endsWith('=')).join('; ');
}

describe('parent phone sign-in (F4 Phase 2)', () => {
    let app: FastifyInstance;
    let request: ReturnType<typeof supertest>;
    let schoolA: string;
    let schoolB: string;
    let schoolOff: string;
    let adminB: string;
    let studentB: string;
    const sent: Array<{ phone: string; code: string }> = [];
    const parentNumber = freshNumber();
    const parentPhone = `+91${parentNumber}`;
    const offNumber = freshNumber();
    const originalLimit = env.RATE_LIMIT_PER_MINUTE;
    let ip = 1;
    // Each call from its own address, so the per-IP limits don't mask the per-number ones.
    const from = () => `10.9.${Math.floor(ip / 250)}.${(ip++ % 250) + 1}`;

    const sendCode = (phoneNumber: string) =>
        request.post('/api/auth/phone-number/send-otp').set('x-forwarded-for', from()).send({ phoneNumber });
    const verify = (body: Record<string, unknown>) =>
        request.post('/api/auth/phone-number/verify').set('x-forwarded-for', from()).send(body);
    const lastCode = (phone: string) => [...sent].reverse().find((s) => s.phone === phone)?.code;
    /** Codes go out in the background, after the reply. */
    const settle = () => new Promise((r) => setTimeout(r, 300));
    const sendAndWait = async (phone: string) => { const res = await sendCode(phone); await settle(); return res; };

    async function schoolWithGuardian(tier: 'enterprise' | 'starter', number: string) {
        const id = (await createTestInstitution()).id;
        await prisma.institution.update({ where: { id }, data: { subscriptionTier: tier, subscriptionStatus: 'active' } });
        const section = await createTestSection((await createTestClass(id)).id);
        const student = await createTestStudent(id, section.id);
        const admin = (await createTestSession((await createTestUser(id, 'school_admin')).id)).cookie;
        const res = await request.patch(`/api/v1/student/${student.id}`).set('Cookie', admin).set('x-institution-id', id)
            .send({ contact: number, motherName: 'Sunita Devi' });
        expect(res.status).toBe(200);
        return { id, admin, studentId: student.id };
    }

    beforeAll(async () => {
        env.RATE_LIMIT_PER_MINUTE = 1_000_000;
        setParentCodeSenderForTests(async (phone, code) => { sent.push({ phone, code }); });
        app = await buildApp();
        await app.ready();
        request = supertest(app.server);

        schoolA = (await schoolWithGuardian('enterprise', parentNumber)).id;
        schoolOff = (await schoolWithGuardian('starter', offNumber)).id;
        // School B: the same parent is added later, by hand.
        schoolB = (await createTestInstitution()).id;
        await prisma.institution.update({ where: { id: schoolB }, data: { subscriptionTier: 'enterprise', subscriptionStatus: 'active' } });
        studentB = (await createTestStudent(schoolB, (await createTestSection((await createTestClass(schoolB)).id)).id)).id;
        adminB = (await createTestSession((await createTestUser(schoolB, 'school_admin')).id)).cookie;
    }, 120_000);

    beforeEach(async () => {
        for (const n of [parentNumber, offNumber]) await resetParentCodeLimits(`+91${n}`);
    });

    afterAll(async () => {
        env.RATE_LIMIT_PER_MINUTE = originalLimit;
        setParentCodeSenderForTests();
        await prisma.guardian.deleteMany({ where: { institutionId: { in: [schoolA, schoolB, schoolOff] } } });
        for (const id of [schoolA, schoolB, schoolOff]) await cleanupTestData(id);
        await prisma.user.deleteMany({ where: { phoneNumber: { in: [parentPhone, `+91${offNumber}`] } } });
        await app.close();
    }, 60_000);

    it('sends a code only to a guardian in a school with the Mobile App module, and replies the same to everyone', async () => {
        const unknown = `+91${freshNumber()}`;
        const replies = await Promise.all([sendCode(parentPhone), sendCode(unknown), sendCode(`+91${offNumber}`)]);
        await settle();
        expect(replies.map((r) => r.status)).toEqual([200, 200, 200]);
        expect(new Set(replies.map((r) => JSON.stringify(r.body))).size).toBe(1);
        expect(sent.map((s) => s.phone)).toEqual([parentPhone]);
        expect(lastCode(parentPhone)).toMatch(/^\d{6}$/);

        // A guess for a number that got no code fails exactly like a wrong code.
        const a = await verify({ phoneNumber: unknown, code: '123456' });
        const b = await verify({ phoneNumber: parentPhone, code: lastCode(parentPhone) === '123456' ? '654321' : '123456' });
        expect([a.status, b.status]).toEqual([400, 400]);
        expect(a.body.code).toBe(b.body.code);
        expect(await prisma.user.count({ where: { phoneNumber: unknown } })).toBe(0);
    });

    it('rejects numbers that are not Indian mobiles', async () => {
        for (const phoneNumber of ['9876543210', '+15551234567', '+9112345678', '+91987654321']) {
            const res = await sendCode(phoneNumber);
            expect(res.status).toBe(400);
            expect(res.body.code).toBe('INVALID_PHONE_NUMBER');
        }
    });

    it('the right code signs the parent in and makes a parent-only account', async () => {
        await sendAndWait(parentPhone);
        const res = await verify({ phoneNumber: parentPhone, code: lastCode(parentPhone) });
        expect(res.status).toBe(200);
        const cookie = cookiesFrom(res);
        expect(cookie).not.toBe('');

        const user = await prisma.user.findUniqueOrThrow({ where: { phoneNumber: parentPhone }, include: { institutionRoles: true, guardians: true } });
        expect(user.email).toBe(parentStandInEmail(parentPhone));
        expect(user.emailVerified).toBe(false);
        expect(user.name).toBe('Sunita Devi');
        expect(user.institutionRoles.map((m) => [m.institutionId, m.role])).toEqual([[schoolA, 'parent']]);
        expect(user.guardians.map((g) => g.institutionId)).toEqual([schoolA]);

        const perms = await request.get('/api/v1/auth/me/permissions').set('Cookie', cookie).set('x-institution-id', schoolA);
        expect(perms.body.data).toMatchObject({ role: 'parent', staff: false });
        const staffRoute = await request.get('/api/v1/student').set('Cookie', cookie).set('x-institution-id', schoolA);
        expect(staffRoute.body.error?.code).toBe('PARENT_NOT_ALLOWED');
        // No chat with school staff from a parent login (for now). The chat schema
        // wants a UUID user id, so this staff member is made with one.
        const staff = await prisma.user.create({ data: { email: `chat-${Date.now()}@test.local`, name: 'Teacher' } });
        await prisma.userInstitutionRole.create({ data: { userId: staff.id, institutionId: schoolA, role: 'teacher' } });
        const chat = await request.post('/api/v1/chat/conversations').set('Cookie', cookie)
            .send({ type: 'direct', participantUserIds: [staff.id] });
        expect(chat.status).toBe(403);

        // Signing in again uses the same account.
        await sendAndWait(parentPhone);
        expect((await verify({ phoneNumber: parentPhone, code: lastCode(parentPhone) })).status).toBe(200);
        expect(await prisma.user.count({ where: { phoneNumber: parentPhone } })).toBe(1);
    });

    it('a code works once and allows three tries', async () => {
        await sendAndWait(parentPhone);
        const code = lastCode(parentPhone)!;
        expect((await verify({ phoneNumber: parentPhone, code })).status).toBe(200);
        expect((await verify({ phoneNumber: parentPhone, code })).status).toBe(400);

        await sendAndWait(parentPhone);
        const good = lastCode(parentPhone)!;
        const wrong = good === '000000' ? '111111' : '000000';
        for (let i = 0; i < 3; i++) expect((await verify({ phoneNumber: parentPhone, code: wrong })).status).toBe(400);
        const locked = await verify({ phoneNumber: parentPhone, code: good });
        expect(locked.status).toBe(403);
    });

    it('limits codes per number, the same for known and unknown numbers', async () => {
        const unknown = `+91${freshNumber()}`;
        for (const phone of [parentPhone, unknown]) {
            for (let i = 0; i < 3; i++) expect((await sendCode(phone)).status).toBe(200);
            const fourth = await sendCode(phone);
            expect(fourth.status).toBe(429);
            expect(fourth.body.code).toBe('PARENT_CODE_LIMIT');
        }
        await resetParentCodeLimits(unknown);
    });

    it('phone password sign-in, phone password reset and adding a phone to an account are off', async () => {
        expect((await request.post('/api/auth/sign-in/phone-number').send({ phoneNumber: parentPhone, password: 'x' })).status).toBe(404);
        expect((await request.post('/api/auth/phone-number/request-password-reset').send({ phoneNumber: parentPhone })).status).toBe(404);
        expect((await request.post('/api/auth/phone-number/reset-password').send({ phoneNumber: parentPhone, otp: '1', newPassword: 'x' })).status).toBe(404);

        await sendAndWait(parentPhone);
        const code = lastCode(parentPhone);
        for (const extra of [{ updatePhoneNumber: true }, { name: 'Someone' }, { globalRole: 'super_admin' }]) {
            expect((await verify({ phoneNumber: parentPhone, code, ...extra })).status).toBe(400);
        }
    });

    it('a guardian added in another school joins the existing login at once', async () => {
        const added = await request.post(`/api/v1/guardians/student/${studentB}`).set('Cookie', adminB).set('x-institution-id', schoolB)
            .send({ firstName: 'Sunita', phone: parentNumber, role: 'mother' });
        expect(added.status).toBe(201);
        expect(added.body.data.hasLogin).toBe(true);
        const roles = await prisma.userInstitutionRole.findMany({ where: { user: { phoneNumber: parentPhone } }, select: { institutionId: true, role: true } });
        expect(roles.map((r) => r.institutionId).sort()).toEqual([schoolA, schoolB].sort());
        expect(roles.every((r) => r.role === 'parent')).toBe(true);
    });

    it('refuses a phone sign-in for an account that has become staff anywhere', async () => {
        const user = await prisma.user.findUniqueOrThrow({ where: { phoneNumber: parentPhone } });
        const m = await prisma.userInstitutionRole.update({ where: { userId_institutionId: { userId: user.id, institutionId: schoolB } }, data: { role: 'teacher' } });
        try {
            await sendAndWait(parentPhone);
            const res = await verify({ phoneNumber: parentPhone, code: lastCode(parentPhone) });
            expect(res.status).toBe(403);
            expect(res.body.code).toBe('PHONE_LOGIN_NOT_ALLOWED');
            expect(cookiesFrom(res)).not.toMatch(/session_token=/);
        } finally {
            await prisma.userInstitutionRole.update({ where: { id: m.id }, data: { role: 'parent' } });
        }
    });
});
