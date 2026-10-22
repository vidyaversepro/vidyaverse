/**
 * P0-4 end to end: real better-auth endpoints, real Postgres, real HTTP.
 * TOTP codes are computed here from the enrolment URI with an independent
 * RFC 6238 implementation, so the test does not grade better-auth with itself.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import supertest from 'supertest';
import { createHmac } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../../src/index';
import { env } from '../../src/config/env';
import { prisma } from '../../src/config/database';
import { clearMfaRequirementCache, MFA_ENROLLMENT_REQUIRED } from '../../src/lib/mfa-policy';
import { createTestInstitution, createTestUser, createTestSession, cleanupTestData } from '../setup';

const PASSWORD = 'TestPassword123!'; // tests/setup.ts createTestUser

function base32Decode(input: string): Buffer {
    const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
    let bits = '';
    for (const ch of input.replace(/=+$/, '').toUpperCase()) bits += alphabet.indexOf(ch).toString(2).padStart(5, '0');
    const bytes: number[] = [];
    for (let i = 0; i + 8 <= bits.length; i += 8) bytes.push(parseInt(bits.slice(i, i + 8), 2));
    return Buffer.from(bytes);
}

function totp(secretBase32: string, at = Date.now(), period = 30, digits = 6): string {
    const counter = Buffer.alloc(8);
    counter.writeBigUInt64BE(BigInt(Math.floor(at / 1000 / period)));
    const mac = createHmac('sha1', base32Decode(secretBase32)).update(counter).digest();
    const offset = mac[mac.length - 1] & 0x0f;
    const value = (mac.readUInt32BE(offset) & 0x7fffffff) % 10 ** digits;
    return String(value).padStart(digits, '0');
}

/** Cookie header from a response's Set-Cookie list (name=value pairs only). */
function cookiesFrom(res: { headers: Record<string, unknown> }): string {
    const raw = res.headers['set-cookie'] as string[] | string | undefined;
    const list = Array.isArray(raw) ? raw : raw ? [raw] : [];
    return list.map((c) => c.split(';')[0]).filter((c) => !c.endsWith('=')).join('; ');
}

describe('admin two-factor authentication (P0-4)', () => {
    let app: FastifyInstance;
    let request: ReturnType<typeof supertest>;
    let institutionId: string;
    let adminEmail: string;
    let adminCookie: string;
    let teacherCookie: string;
    let secret = '';
    let backupCodes: string[] = [];

    beforeAll(async () => {
        env.MFA_ENFORCEMENT = 'enforce';
        clearMfaRequirementCache();
        app = await buildApp();
        await app.ready();
        request = supertest(app.server);
        institutionId = (await createTestInstitution()).id;
        const admin = await createTestUser(institutionId, 'school_admin');
        const teacher = await createTestUser(institutionId, 'teacher');
        adminEmail = admin.email;
        adminCookie = (await createTestSession(admin.id)).cookie;
        teacherCookie = (await createTestSession(teacher.id)).cookie;
    });

    afterAll(async () => {
        env.MFA_ENFORCEMENT = 'off';
        await cleanupTestData(institutionId);
        await app.close();
    });

    const listStudents = (cookie: string) =>
        request.get('/api/v1/student').set('Cookie', cookie).set('x-institution-id', institutionId);

    it('an unenrolled school admin is blocked with MFA_ENROLLMENT_REQUIRED', async () => {
        const res = await listStudents(adminCookie);
        expect(res.status).toBe(403);
        expect(res.body.error.code).toBe(MFA_ENROLLMENT_REQUIRED);
    });

    it('…but can still load what the SPA needs to show enrolment', async () => {
        const me = await request.get('/api/v1/auth/me').set('Cookie', adminCookie);
        expect(me.status).not.toBe(403);
        const session = await request.get('/api/auth/get-session').set('Cookie', adminCookie);
        expect(session.status).toBe(200);
        expect(session.body.user.twoFactorEnabled).toBe(false);
    });

    it('a teacher is not forced to enrol', async () => {
        expect((await listStudents(teacherCookie)).status).toBe(200);
    });

    it('enrolment needs the password, then a valid code', async () => {
        const wrongPw = await request.post('/api/auth/two-factor/enable').set('Cookie', adminCookie).send({ password: 'nope' });
        expect(wrongPw.status).toBe(400);

        const enable = await request.post('/api/auth/two-factor/enable').set('Cookie', adminCookie).send({ password: PASSWORD });
        expect(enable.status).toBe(200);
        expect(enable.body.totpURI).toMatch(/^otpauth:\/\/totp\/Vidyaverse%20Pro:/);
        secret = new URL(enable.body.totpURI).searchParams.get('secret')!;
        backupCodes = enable.body.backupCodes;
        expect(backupCodes.length).toBeGreaterThanOrEqual(8);

        // Not active until a code is verified
        expect((await listStudents(adminCookie)).status).toBe(403);

        const verify = await request.post('/api/auth/two-factor/verify-totp').set('Cookie', adminCookie).send({ code: totp(secret) });
        expect(verify.status).toBe(200);
        adminCookie = cookiesFrom(verify); // the plugin rotates the session on activation
        clearMfaRequirementCache();
        expect((await listStudents(adminCookie)).status).toBe(200);

        const row = await prisma.twoFactor.findFirst({ where: { user: { email: adminEmail } } });
        expect(row).not.toBeNull();
        expect(row!.secret).not.toContain(secret); // stored encrypted
    });

    it('signing in with the password alone yields no session, only a challenge', async () => {
        const res = await request.post('/api/auth/sign-in/email').send({ email: adminEmail, password: PASSWORD });
        expect(res.status).toBe(200);
        expect(res.body.twoFactorRedirect).toBe(true);
        const challenge = cookiesFrom(res);
        expect(challenge).toMatch(/two_factor/);
        expect((await listStudents(challenge)).status).toBe(401);

        const wrong = await request.post('/api/auth/two-factor/verify-totp').set('Cookie', challenge).send({ code: '000000' === totp(secret) ? '111111' : '000000' });
        expect(wrong.status).toBe(401);

        const ok = await request.post('/api/auth/two-factor/verify-totp').set('Cookie', challenge).send({ code: totp(secret) });
        expect(ok.status).toBe(200);
        expect((await listStudents(cookiesFrom(ok))).status).toBe(200);
    });

    it('a backup code works once', async () => {
        const signIn = async () => cookiesFrom(await request.post('/api/auth/sign-in/email').send({ email: adminEmail, password: PASSWORD }));
        const first = await request.post('/api/auth/two-factor/verify-backup-code').set('Cookie', await signIn()).send({ code: backupCodes[0] });
        expect(first.status).toBe(200);
        const reused = await request.post('/api/auth/two-factor/verify-backup-code').set('Cookie', await signIn()).send({ code: backupCodes[0] });
        expect(reused.status).toBe(401);
    });

    it.skipIf(!env.OIDC_ENABLED)('OIDC authorize sends an unenrolled admin to enrolment instead of issuing a code', async () => {
        const institution2 = await createTestInstitution();
        const admin2 = await createTestUser(institution2.id, 'school_admin');
        const cookie = (await createTestSession(admin2.id)).cookie;
        const query = 'client_id=test-rp&response_type=code&redirect_uri=https%3A%2F%2Frp.example%2Fcb&scope=openid&code_challenge=abc&code_challenge_method=S256&state=xyz';
        const res = await request.get(`/api/auth/oauth2/authorize?${query}`).set('Cookie', cookie);
        expect(res.status).toBe(302);
        const location = new URL(res.headers.location);
        expect(location.pathname).toBe('/security/two-factor');
        expect(location.searchParams.get('return_to')).toContain('/api/auth/oauth2/authorize?client_id=test-rp');

        // an enrolled admin is not diverted
        const enrolled = await request.get(`/api/auth/oauth2/authorize?${query}`).set('Cookie', adminCookie);
        expect(enrolled.headers.location ?? '').not.toContain('/security/two-factor');
        await cleanupTestData(institution2.id);
    });

    it('MFA_ENFORCEMENT=off is a working break-glass switch', async () => {
        const institution3 = await createTestInstitution();
        const admin3 = await createTestUser(institution3.id, 'school_admin');
        const cookie = (await createTestSession(admin3.id)).cookie;
        env.MFA_ENFORCEMENT = 'off';
        try {
            const res = await request.get('/api/v1/student').set('Cookie', cookie).set('x-institution-id', institution3.id);
            expect(res.status).toBe(200);
        } finally {
            env.MFA_ENFORCEMENT = 'enforce';
            await cleanupTestData(institution3.id);
        }
    });
});
