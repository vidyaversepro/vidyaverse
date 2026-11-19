/**
 * SECURITY — administrators must sign in with a second factor (P0-4).
 *
 * Vidyaverse is the identity provider for the whole trio, so one phished admin
 * password would otherwise open every institution that admin manages here and,
 * through OIDC, in Book Buddy and Study Buddy too.
 *
 * Who: global super_admin / admin / support, and anyone holding main_admin or
 * school_admin in any institution. Teachers, students and parents are not
 * forced (they can still opt in from the security page).
 *
 * How: better-auth's twoFactor plugin (lib/auth.ts) does enrolment and the
 * sign-in challenge. This module only decides who must have it, and blocks an
 * account that should but has not enrolled yet:
 * - every cookie-authenticated API call gets 403 MFA_ENROLLMENT_REQUIRED,
 *   except the few the SPA needs to show the enrolment page;
 * - OIDC authorize redirects to the enrolment page instead of issuing a code,
 *   so an unenrolled admin cannot carry a password-only session into the RPs.
 *
 * Break-glass: MFA_ENFORCEMENT=off.
 */
import { prisma } from '../config/database.js';
import { env } from '../config/env.js';
import { ForbiddenError } from '../utils/errors.js';

export const MFA_ENROLLMENT_REQUIRED = 'MFA_ENROLLMENT_REQUIRED';

const GLOBAL_ROLES_REQUIRING_MFA = new Set(['super_admin', 'admin', 'support']);
const INSTITUTION_ROLES_REQUIRING_MFA = ['main_admin', 'school_admin'] as const;

/** API paths an unenrolled admin can still call: what the SPA needs to boot and show enrolment. */
const EXEMPT_PATHS = new Set(['/api/v1/auth/me', '/api/v1/auth/me/institution-role', '/api/v1/auth/me/permissions']);

const CACHE_TTL_MS = 60_000;
const requirementCache = new Map<string, { required: boolean; at: number }>();

export function isMfaEnforced(): boolean {
    return env.MFA_ENFORCEMENT === 'enforce';
}

/** Whether this account must have a second factor. Cached for a minute per user. */
export async function mfaRequiredFor(userId: string, globalRole?: string | null): Promise<boolean> {
    if (globalRole && GLOBAL_ROLES_REQUIRING_MFA.has(globalRole)) return true;
    const cached = requirementCache.get(userId);
    if (cached && Date.now() - cached.at < CACHE_TTL_MS) return cached.required;

    const adminRole = await prisma.userInstitutionRole.findFirst({
        where: { userId, role: { in: [...INSTITUTION_ROLES_REQUIRING_MFA] } },
        select: { userId: true },
    });
    const required = adminRole !== null;
    if (requirementCache.size > 50_000) requirementCache.clear();
    requirementCache.set(userId, { required, at: Date.now() });
    return required;
}

export class MfaEnrollmentRequiredError extends ForbiddenError {
    constructor() {
        super('Two-factor authentication must be set up before this account can continue.', MFA_ENROLLMENT_REQUIRED);
    }
}

/**
 * Throws MfaEnrollmentRequiredError when an account that must have a second
 * factor has not enrolled one yet. Called once the session is known.
 */
export async function assertMfaSatisfied(
    path: string,
    user: { userId: string; globalRole?: string | null; twoFactorEnabled?: boolean },
): Promise<void> {
    if (!isMfaEnforced() || user.twoFactorEnabled) return;
    if (EXEMPT_PATHS.has(path.split('?')[0])) return;
    if (await mfaRequiredFor(user.userId, user.globalRole)) throw new MfaEnrollmentRequiredError();
}

/** Test seam. */
export function clearMfaRequirementCache(): void {
    requirementCache.clear();
}
