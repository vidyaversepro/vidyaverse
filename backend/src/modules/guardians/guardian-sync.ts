/**
 * F4: guardians come from the phone numbers schools already keep on the
 * student record, so nobody re-enters parents.
 *
 * - `contact` ("Primary Mobile Number" on the student form) is the primary
 *   guardian; `guardianPhone` (CSV import) is a second one when it differs.
 * - Numbers are stored as WhatsApp sends them: 91 and ten digits. Anything that
 *   is not an Indian mobile number is skipped.
 * - Links made here carry `fromStudentRecord`; they go when the number leaves
 *   the record. Links an admin adds by hand are never touched.
 *
 * Runs after student writes (best effort) and nightly for every school; the
 * parent portal also re-checks the number at request time, so a missed sync
 * can never leave the wrong person with access.
 */
import type { GuardianRole, GuardianSource } from '@prisma/client';
import { prisma } from '../../config/database.js';
import { logger } from '../../utils/logger.js';
import { linkExistingParentLogin } from './parent-login.js';

/** 91 + ten digits, or null when the value is not an Indian mobile number. */
export function normaliseIndianMobile(raw: string | null | undefined): string | null {
    if (!raw) return null;
    const digits = raw.replace(/\D/g, '');
    if (/^[6-9]\d{9}$/.test(digits)) return `91${digits}`;
    if (/^0[6-9]\d{9}$/.test(digits)) return `91${digits.slice(1)}`;
    if (/^91[6-9]\d{9}$/.test(digits)) return digits;
    return null;
}

export function guardianRoleFromRelation(relation: string | null | undefined): GuardianRole {
    const r = (relation ?? '').trim().toLowerCase();
    if (!r) return 'other';
    if (/step/.test(r)) return 'step_parent';
    // Before mother/father: "grandmother" contains "mother". The side is only
    // known when the text says so.
    if (/grand/.test(r)) return /maternal/.test(r) ? 'grandparent_maternal' : /paternal/.test(r) ? 'grandparent_paternal' : 'other';
    if (/mother|mom|mum/.test(r)) return 'mother';
    if (/father|dad/.test(r)) return 'father';
    if (/uncle/.test(r)) return 'uncle';
    if (/aunt/.test(r)) return 'aunt';
    if (/brother|sister|sibling/.test(r)) return 'sibling_adult';
    if (/warden/.test(r)) return 'hostel_warden';
    if (/guardian|legal/.test(r)) return 'legal_guardian';
    return 'other';
}

function splitName(full: string): { firstName: string; lastName: string | null } {
    const parts = full.trim().replace(/\s+/g, ' ').split(' ');
    return { firstName: parts[0].slice(0, 100), lastName: parts.length > 1 ? parts.slice(1).join(' ').slice(0, 100) : null };
}

export interface StudentFamilyFields {
    contact?: string | null;
    guardianPhone?: string | null;
    guardianName?: string | null;
    guardianRelation?: string | null;
    fatherName?: string | null;
    motherName?: string | null;
}

export interface WantedGuardian {
    whatsappNumber: string;
    firstName: string;
    lastName: string | null;
    role: GuardianRole;
    primary: boolean;
}

/** The guardians a student record names, primary first. Pure, for tests. */
export function guardiansFromStudent(s: StudentFamilyFields): WantedGuardian[] {
    const named = (prefer: 'parent' | 'guardian') => {
        const guardian = s.guardianName?.trim() ? { name: s.guardianName, role: guardianRoleFromRelation(s.guardianRelation) } : null;
        const parent = s.fatherName?.trim() ? { name: s.fatherName, role: 'father' as GuardianRole }
            : s.motherName?.trim() ? { name: s.motherName, role: 'mother' as GuardianRole } : null;
        return (prefer === 'parent' ? parent ?? guardian : guardian ?? parent) ?? { name: 'Parent', role: 'other' as GuardianRole };
    };
    const out: WantedGuardian[] = [];
    const primary = normaliseIndianMobile(s.contact);
    const second = normaliseIndianMobile(s.guardianPhone);
    if (primary) {
        // The primary number is the family's: named after a parent when known.
        const who = named('parent');
        out.push({ whatsappNumber: primary, ...splitName(who.name!), role: who.role, primary: true });
    }
    if (second && second !== primary) {
        const who = named('guardian');
        out.push({ whatsappNumber: second, ...splitName(who.name!), role: who.role, primary: !primary });
    }
    return out;
}

/** The numbers a student record names right now (for the request-time check). */
export function studentGuardianNumbers(s: StudentFamilyFields): string[] {
    return guardiansFromStudent(s).map((g) => g.whatsappNumber);
}

const FAMILY_SELECT = {
    id: true, institutionId: true, contact: true, guardianPhone: true,
    guardianName: true, guardianRelation: true, fatherName: true, motherName: true,
} as const;

type FamilyRow = StudentFamilyFields & { id: string; institutionId: string };

async function syncRow(s: FamilyRow, source: GuardianSource) {
    const wanted = guardiansFromStudent(s);
    const hasPrimary = await prisma.guardianStudentLink.count({ where: { studentId: s.id, isPrimary: true } }) > 0;
    let primaryTaken = hasPrimary;
    for (const w of wanted) {
        const guardian = await prisma.guardian.upsert({
            where: { institutionId_whatsappNumber: { institutionId: s.institutionId, whatsappNumber: w.whatsappNumber } },
            // An existing guardian keeps its name and role: an admin may have corrected them.
            update: {},
            create: {
                institutionId: s.institutionId, whatsappNumber: w.whatsappNumber,
                firstName: w.firstName, lastName: w.lastName, role: w.role, source,
            },
            select: { id: true, userId: true },
        });
        const makePrimary = w.primary && !primaryTaken;
        await prisma.guardianStudentLink.upsert({
            where: { guardianId_studentId: { guardianId: guardian.id, studentId: s.id } },
            update: {},
            create: {
                institutionId: s.institutionId, guardianId: guardian.id, studentId: s.id,
                isPrimary: makePrimary, fromStudentRecord: true,
            },
        });
        if (makePrimary) primaryTaken = true;
        // A parent who already signs in (for another school) joins this one now.
        if (!guardian.userId) await linkExistingParentLogin(w.whatsappNumber);
    }
    const { count } = await prisma.guardianStudentLink.deleteMany({
        where: {
            studentId: s.id,
            fromStudentRecord: true,
            guardian: { whatsappNumber: { notIn: wanted.map((w) => w.whatsappNumber) } },
        },
    });
    return { linked: wanted.length, removed: count };
}

/**
 * Brings one student's guardian links in line with their record. Never throws:
 * a failed sync must not fail the student save (the nightly run catches up).
 */
export async function syncStudentGuardians(studentId: string | null | undefined, source: GuardianSource = 'manual') {
    if (!studentId) return null;
    try {
        const s = await prisma.student.findUnique({ where: { id: studentId }, select: FAMILY_SELECT });
        return s ? await syncRow(s, source) : null;
    } catch (err) {
        logger.warn({ err, studentId }, 'Guardian sync failed for student');
        return null;
    }
}

/** Every student of one school, or of all schools. For the nightly job and the backfill script. */
export async function syncAllGuardians(options: { institutionId?: string; source?: GuardianSource } = {}) {
    const source = options.source ?? 'backfill';
    const totals = { students: 0, linked: 0, removed: 0, failed: 0 };
    let cursor: string | undefined;
    for (;;) {
        const batch = await prisma.student.findMany({
            where: options.institutionId ? { institutionId: options.institutionId } : {},
            select: FAMILY_SELECT,
            orderBy: { id: 'asc' },
            take: 500,
            ...(cursor ? { skip: 1, cursor: { id: cursor } } : {}),
        });
        if (batch.length === 0) break;
        for (const s of batch) {
            try {
                const r = await syncRow(s, source);
                totals.linked += r.linked;
                totals.removed += r.removed;
            } catch (err) {
                totals.failed++;
                logger.warn({ err, studentId: s.id }, 'Guardian sync failed for student');
            }
            totals.students++;
        }
        cursor = batch[batch.length - 1].id;
    }
    return totals;
}
