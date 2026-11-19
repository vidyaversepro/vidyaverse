/**
 * F4: staff manage a student's guardians. Links made from the student's own
 * phone numbers (`fromStudentRecord`) follow the record: to drop one, change the
 * number on the student. Links added here stay until removed here.
 */
import type { GuardianAddInput, GuardianLinkUpdateInput, GuardianUpdateInput } from '@vidyaverse/shared-validation';
import { prisma } from '../../config/database.js';
import { ConflictError, NotFoundError } from '../../utils/errors.js';
import { logAudit } from '../../utils/audit.js';
import { normaliseIndianMobile } from './guardian-sync.js';
import { linkExistingParentLogin } from './parent-login.js';

const LINK_SELECT = {
    id: true, isPrimary: true, fromStudentRecord: true,
    notifyAttendance: true, notifyFees: true, notifyHomework: true, notifyExams: true, notifyTransport: true,
    guardian: { select: { id: true, firstName: true, lastName: true, whatsappNumber: true, role: true, userId: true } },
} as const;

type LinkRow = {
    id: string; isPrimary: boolean; fromStudentRecord: boolean;
    notifyAttendance: boolean; notifyFees: boolean; notifyHomework: boolean; notifyExams: boolean; notifyTransport: boolean;
    guardian: { id: string; firstName: string; lastName: string | null; whatsappNumber: string; role: string; userId: string | null };
};

function present(l: LinkRow) {
    const { guardian: g, ...link } = l;
    return {
        linkId: link.id,
        guardianId: g.id,
        firstName: g.firstName,
        lastName: g.lastName,
        role: g.role,
        phone: `+${g.whatsappNumber}`,
        isPrimary: link.isPrimary,
        fromStudentRecord: link.fromStudentRecord,
        /** Has signed in to the parent portal at least once. */
        hasLogin: !!g.userId,
        notify: {
            attendance: link.notifyAttendance, fees: link.notifyFees, homework: link.notifyHomework,
            exams: link.notifyExams, transport: link.notifyTransport,
        },
    };
}

async function studentIn(institutionId: string, studentId: string) {
    const s = await prisma.student.findFirst({ where: { id: studentId, institutionId }, select: { id: true } });
    if (!s) throw new NotFoundError('Student not found');
}

async function linkIn(institutionId: string, linkId: string) {
    const l = await prisma.guardianStudentLink.findFirst({ where: { id: linkId, institutionId }, select: { id: true, studentId: true, fromStudentRecord: true } });
    if (!l) throw new NotFoundError('Guardian link not found');
    return l;
}

export const guardiansService = {
    async listForStudent(institutionId: string, studentId: string) {
        await studentIn(institutionId, studentId);
        const links = await prisma.guardianStudentLink.findMany({
            where: { institutionId, studentId },
            select: LINK_SELECT,
            orderBy: [{ isPrimary: 'desc' }, { createdAt: 'asc' }],
        });
        return links.map(present);
    },

    async add(institutionId: string, studentId: string, input: GuardianAddInput, actorId?: string) {
        await studentIn(institutionId, studentId);
        const whatsappNumber = normaliseIndianMobile(input.phone)!;
        const guardian = await prisma.guardian.upsert({
            where: { institutionId_whatsappNumber: { institutionId, whatsappNumber } },
            update: {},
            create: {
                institutionId, whatsappNumber, firstName: input.firstName, lastName: input.lastName || null,
                role: input.role, source: 'manual',
            },
            select: { id: true },
        });
        const existing = await prisma.guardianStudentLink.findUnique({ where: { guardianId_studentId: { guardianId: guardian.id, studentId } }, select: { id: true } });
        if (existing) throw new ConflictError('This number is already a guardian of the student', 'GUARDIAN_LINKED');
        const hasPrimary = await prisma.guardianStudentLink.count({ where: { studentId, isPrimary: true } }) > 0;
        const link = await prisma.$transaction(async (db) => {
            if (input.isPrimary) await db.guardianStudentLink.updateMany({ where: { studentId }, data: { isPrimary: false } });
            return db.guardianStudentLink.create({
                data: { institutionId, guardianId: guardian.id, studentId, isPrimary: !!input.isPrimary || !hasPrimary },
                select: LINK_SELECT,
            });
        });
        logAudit({ action: 'GUARDIAN_LINKED', userId: actorId, institutionId, entityType: 'student', entityId: studentId, changes: { guardianId: guardian.id } });
        // A parent who already signs in (for another school) joins this one now.
        await linkExistingParentLogin(whatsappNumber);
        return present(await prisma.guardianStudentLink.findUniqueOrThrow({ where: { id: link.id }, select: LINK_SELECT }));
    },

    async updateGuardian(institutionId: string, guardianId: string, input: GuardianUpdateInput, actorId?: string) {
        const g = await prisma.guardian.findFirst({ where: { id: guardianId, institutionId }, select: { id: true } });
        if (!g) throw new NotFoundError('Guardian not found');
        await prisma.guardian.update({
            where: { id: guardianId },
            data: {
                ...(input.firstName !== undefined ? { firstName: input.firstName } : {}),
                ...(input.lastName !== undefined ? { lastName: input.lastName || null } : {}),
                ...(input.role !== undefined ? { role: input.role } : {}),
            },
        });
        logAudit({ action: 'GUARDIAN_UPDATED', userId: actorId, institutionId, entityType: 'guardian', entityId: guardianId, changes: input });
        return { guardianId };
    },

    async updateLink(institutionId: string, linkId: string, input: GuardianLinkUpdateInput, actorId?: string) {
        const l = await linkIn(institutionId, linkId);
        const { isPrimary, ...notify } = input;
        const link = await prisma.$transaction(async (db) => {
            if (isPrimary) await db.guardianStudentLink.updateMany({ where: { studentId: l.studentId, NOT: { id: linkId } }, data: { isPrimary: false } });
            return db.guardianStudentLink.update({ where: { id: linkId }, data: { ...notify, ...(isPrimary ? { isPrimary: true } : {}) }, select: LINK_SELECT });
        });
        logAudit({ action: 'GUARDIAN_LINK_UPDATED', userId: actorId, institutionId, entityType: 'student', entityId: l.studentId, changes: input });
        return present(link);
    },

    async removeLink(institutionId: string, linkId: string, actorId?: string) {
        const l = await linkIn(institutionId, linkId);
        if (l.fromStudentRecord) {
            throw new ConflictError("This guardian comes from the student's phone numbers. Change the number on the student record instead.", 'FROM_STUDENT_RECORD');
        }
        await prisma.guardianStudentLink.delete({ where: { id: linkId } });
        logAudit({ action: 'GUARDIAN_UNLINKED', userId: actorId, institutionId, entityType: 'student', entityId: l.studentId, changes: { linkId } });
        return { removed: true };
    },
};
