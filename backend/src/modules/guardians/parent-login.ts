/**
 * F4 Phase 2: parents sign in with a one-time code sent to their phone.
 *
 * Built on better-auth's phone-number plugin, with these rules on top:
 *  - Only `+91` + 10-digit mobiles are accepted.
 *  - A code is delivered only to a number that is a guardian of at least one
 *    student in a school with the Mobile App module. The reply is the same for
 *    every number, so the endpoint never tells anyone whether a number is known.
 *  - Sends are limited per number (on top of the per-IP limits in lib/auth.ts),
 *    so nobody can flood a parent's phone or run up the message bill.
 *  - The first sign-in makes the account (stand-in email, never usable for
 *    email sign-in) and joins it to each school as `parent`; every sign-in
 *    picks up schools added since.
 *  - A phone account is never staff: if it holds any other role (or a platform
 *    role) the sign-in is refused, because phone sign-in skips the password and
 *    the second factor.
 *  - Phone password sign-in, phone password reset and adding a phone number to
 *    an existing account are switched off.
 */
import { phoneNumber } from 'better-auth/plugins/phone-number';
import { APIError, createAuthMiddleware } from 'better-auth/api';
import type { BetterAuthPlugin } from 'better-auth';
import { prisma } from '../../config/database.js';
import { env } from '../../config/env.js';
import { getRedisClient } from '../../config/redis.js';
import { logger } from '../../utils/logger.js';
import { entitlementsService } from '../entitlements/entitlements.service.js';
import { sendAuthenticationCode } from '../../lib/whatsapp/client.js';

export const PARENT_PHONE_RE = /^\+91[6-9]\d{9}$/;
const STAND_IN_DOMAIN = 'parent.phone.invalid';
const CODE_TTL_SECONDS = 5 * 60;

/** The address better-auth needs on every account. `.invalid` can never receive mail. */
export const parentStandInEmail = (phone: string) => `${phone.replace(/\D/g, '')}@${STAND_IN_DOMAIN}`;
export const isParentStandInEmail = (email: string | null | undefined) => !!email?.endsWith(`@${STAND_IN_DOMAIN}`);

/** Guardian rows store the WhatsApp form: 91 and 10 digits, no plus. */
const guardianNumber = (phone: string) => phone.replace(/\D/g, '');

// ── Per-number send limits ───────────────────────────────────────────────────

const SEND_LIMITS = [
    { windowSeconds: 10 * 60, max: 3 },
    { windowSeconds: 24 * 60 * 60, max: 10 },
];
const memoryCounters = new Map<string, { count: number; resetAt: number }>();

async function bump(key: string, windowSeconds: number): Promise<number> {
    try {
        const redis = getRedisClient();
        const count = await redis.incr(key);
        if (count === 1) await redis.expire(key, windowSeconds);
        return count;
    } catch {
        // Redis down: count in this process instead of letting every send through.
        const now = Date.now();
        const entry = memoryCounters.get(key);
        if (!entry || entry.resetAt < now) {
            if (memoryCounters.size > 50_000) memoryCounters.clear();
            memoryCounters.set(key, { count: 1, resetAt: now + windowSeconds * 1000 });
            return 1;
        }
        entry.count += 1;
        return entry.count;
    }
}

/** Throws 429 once a number has had too many codes. Counts every number alike. */
export async function throttleParentCodeSend(phone: string): Promise<void> {
    for (const { windowSeconds, max } of SEND_LIMITS) {
        const count = await bump(`parent-otp:${phone}:${windowSeconds}`, windowSeconds);
        if (count > max) {
            throw new APIError('TOO_MANY_REQUESTS', {
                message: 'Too many codes for this number. Please wait and try again later.',
                code: 'PARENT_CODE_LIMIT',
            });
        }
    }
}

/** Test helper: forget the per-number counters. */
export async function resetParentCodeLimits(phone: string): Promise<void> {
    for (const { windowSeconds } of SEND_LIMITS) {
        const key = `parent-otp:${phone}:${windowSeconds}`;
        memoryCounters.delete(key);
        try { await getRedisClient().del(key); } catch { /* memory only */ }
    }
}

// ── Who may get a code ───────────────────────────────────────────────────────

/** The schools (with the Mobile App module on) where this number is a guardian of a student. */
export async function parentSchoolsFor(phone: string): Promise<string[]> {
    const rows = await prisma.guardian.findMany({
        where: { whatsappNumber: guardianNumber(phone), studentLinks: { some: {} } },
        select: { institutionId: true },
    });
    const schools = [...new Set(rows.map((r) => r.institutionId))];
    const open = await Promise.all(schools.map(async (id) => ((await entitlementsService.isModuleEnabled(id, 'mobile_app')) ? id : null)));
    return open.filter((id): id is string => id !== null);
}

// ── Delivery ─────────────────────────────────────────────────────────────────

type CodeSender = (phone: string, code: string) => Promise<void>;

const whatsappSender: CodeSender = async (phone, code) => {
    if (!env.WHATSAPP_ACCESS_TOKEN || !env.WHATSAPP_OTP_PHONE_NUMBER_ID) {
        // Local only: production refuses before this point (see phoneLoginReady).
        logger.warn(`[parent-login] WhatsApp not configured; code for ${phone} is ${code}`);
        return;
    }
    const res = await sendAuthenticationCode({
        phoneNumberId: env.WHATSAPP_OTP_PHONE_NUMBER_ID,
        toWhatsappNumber: guardianNumber(phone),
        templateName: env.WHATSAPP_OTP_TEMPLATE,
        languageCode: env.WHATSAPP_OTP_LANGUAGE,
        code,
    });
    if (!res.ok) logger.error(`[parent-login] code to ${phone.slice(0, 5)}… not sent: ${res.error}`);
};

let codeSender: CodeSender = whatsappSender;

/** Tests swap the sender to read the code. Pass nothing to restore WhatsApp. */
export function setParentCodeSenderForTests(sender?: CodeSender) {
    if (env.NODE_ENV !== 'test') throw new Error('test only');
    codeSender = sender ?? whatsappSender;
}

/** Whether codes can be delivered here. Production needs the WhatsApp sender configured. */
export const phoneLoginReady = () =>
    env.NODE_ENV !== 'production' || (!!env.WHATSAPP_ACCESS_TOKEN && !!env.WHATSAPP_OTP_PHONE_NUMBER_ID);

async function deliverCode(phone: string, code: string) {
    // Unknown numbers get nothing, silently: the reply must not differ.
    if ((await parentSchoolsFor(phone)).length === 0) return;
    await codeSender(phone, code);
}

/**
 * Not awaited: the reply goes out before the lookup and the WhatsApp call, so a
 * known number takes no longer to answer than an unknown one (no timing oracle).
 */
function deliverInBackground(phone: string, code: string) {
    deliverCode(phone, code).catch((err) =>
        logger.error(`[parent-login] code delivery failed: ${(err as Error).message}`));
}

// ── Accounts ─────────────────────────────────────────────────────────────────

const STAFF_GLOBAL_ROLES = new Set(['super_admin', 'admin', 'support']);

/**
 * Refuses a phone sign-in for any account that is (or has become) more than a
 * parent. Phone sign-in has no password and no second factor, so it must never
 * open a staff or platform account.
 */
export async function assertParentOnlyAccount(userId: string): Promise<void> {
    const user = await prisma.user.findUnique({ where: { id: userId }, select: { globalRole: true, isActive: true } });
    const otherRole = await prisma.userInstitutionRole.count({ where: { userId, role: { not: 'parent' } } });
    if (!user || !user.isActive || (user.globalRole && STAFF_GLOBAL_ROLES.has(user.globalRole)) || otherRole > 0) {
        throw new APIError('FORBIDDEN', {
            message: 'This account cannot sign in with a phone code. Please sign in with email and password.',
            code: 'PHONE_LOGIN_NOT_ALLOWED',
        });
    }
}

/**
 * Joins a phone account to every school where its number is a guardian: links
 * the guardian rows and adds a `parent` membership where it has none. Safe to
 * run again; never changes an existing membership's role.
 */
export async function linkParentAccount(userId: string, phone: string): Promise<{ schools: number }> {
    const number = guardianNumber(phone);
    await prisma.guardian.updateMany({ where: { whatsappNumber: number, userId: null }, data: { userId } });
    const schools = await parentSchoolsFor(phone);
    for (const institutionId of schools) {
        await prisma.userInstitutionRole.upsert({
            where: { userId_institutionId: { userId, institutionId } },
            update: {},
            create: { userId, institutionId, role: 'parent' },
        });
    }
    // The account was made with the number as its name; use the guardian's name.
    const user = await prisma.user.findUnique({ where: { id: userId }, select: { name: true } });
    if (user && (user.name === phone || !user.name)) {
        const g = await prisma.guardian.findFirst({ where: { userId }, select: { firstName: true, lastName: true }, orderBy: { createdAt: 'asc' } });
        if (g) await prisma.user.update({ where: { id: userId }, data: { name: [g.firstName, g.lastName].filter(Boolean).join(' ') } });
    }
    return { schools: schools.length };
}

/**
 * Called when a guardian number is added to a student (sync or by hand): if that
 * parent already has a login, join it to the school now rather than at their
 * next sign-in. Never throws.
 */
export async function linkExistingParentLogin(whatsappNumber: string): Promise<void> {
    try {
        const phone = `+${whatsappNumber}`;
        const user = await prisma.user.findUnique({ where: { phoneNumber: phone }, select: { id: true } });
        if (user) await linkParentAccount(user.id, phone);
    } catch (err) {
        logger.error(`[parent-login] linking an existing login failed: ${(err as Error).message}`);
    }
}

// ── better-auth plugins ──────────────────────────────────────────────────────

const OFF_PATHS = new Set(['/sign-in/phone-number', '/phone-number/request-password-reset', '/phone-number/reset-password']);

const parentLoginGuard = (): BetterAuthPlugin => ({
    id: 'vidyaverse-parent-login-guard',
    hooks: {
        before: [
            {
                matcher: (ctx) => OFF_PATHS.has(ctx.path ?? ''),
                handler: createAuthMiddleware(async () => {
                    throw new APIError('NOT_FOUND', { message: 'Not found' });
                }),
            },
            {
                matcher: (ctx) => ctx.path === '/phone-number/send-otp',
                handler: createAuthMiddleware(async (ctx) => {
                    if (!phoneLoginReady()) {
                        throw new APIError('SERVICE_UNAVAILABLE', { message: 'Phone sign-in is not available yet.', code: 'PHONE_LOGIN_UNAVAILABLE' });
                    }
                    const phone = String((ctx.body as { phoneNumber?: unknown })?.phoneNumber ?? '');
                    if (!PARENT_PHONE_RE.test(phone)) {
                        throw new APIError('BAD_REQUEST', { message: 'Enter a 10-digit Indian mobile number.', code: 'INVALID_PHONE_NUMBER' });
                    }
                    await throttleParentCodeSend(phone);
                }),
            },
            {
                matcher: (ctx) => ctx.path === '/phone-number/verify',
                handler: createAuthMiddleware(async (ctx) => {
                    const body = (ctx.body ?? {}) as Record<string, unknown>;
                    // Only the number and the code: no extra user fields at sign-up,
                    // no attaching a phone to an existing (staff) account.
                    const extra = Object.keys(body).filter((k) => k !== 'phoneNumber' && k !== 'code');
                    if (extra.length > 0 || !PARENT_PHONE_RE.test(String(body.phoneNumber ?? '')) || !/^\d{6}$/.test(String(body.code ?? ''))) {
                        throw new APIError('BAD_REQUEST', { message: 'Enter the 6-digit code.', code: 'INVALID_OTP' });
                    }
                }),
            },
        ],
    },
});

export const parentPhoneLoginPlugins = (): BetterAuthPlugin[] => [
    phoneNumber({
        otpLength: 6,
        expiresIn: CODE_TTL_SECONDS,
        allowedAttempts: 3,
        phoneNumberValidator: (phone) => PARENT_PHONE_RE.test(phone),
        sendOTP: ({ phoneNumber: phone, code }) => deliverInBackground(phone, code),
        signUpOnVerification: {
            getTempEmail: parentStandInEmail,
            getTempName: (phone) => phone,
        },
        callbackOnVerification: async ({ phoneNumber: phone, user }) => {
            await assertParentOnlyAccount(user.id);
            await linkParentAccount(user.id, phone);
        },
    }) as unknown as BetterAuthPlugin,
    parentLoginGuard(),
];
