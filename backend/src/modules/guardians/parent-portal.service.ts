/**
 * F4 Phase 3: what a signed-in parent may read about their own children.
 *
 * Access is decided per request, from the guardian link alone (never from the
 * membership role): `resolveChild` must pass before any child data is read.
 * A child is reachable only when
 *  - the signed-in user is the guardian on a link to that student,
 *  - a link made from the student record still matches a number on the record
 *    (so a number the school changed today stops working at once, not tonight),
 *  - the student is still at the school (active, pending or suspended), and
 *  - the school has the Mobile App module.
 * Anything else is the same 404, so a parent can't probe for other students.
 */
import type { Prisma } from '@prisma/client';
import { prisma } from '../../config/database.js';
import { BadRequestError, NotFoundError } from '../../utils/errors.js';
import { entitlementsService } from '../entitlements/entitlements.service.js';
import { studentGuardianNumbers } from './guardian-sync.js';

const VISIBLE_STATUSES = ['active', 'pending', 'suspended'] as const;

const CHILD_SELECT = {
    id: true, institutionId: true, sectionId: true, name: true, admissionNumber: true, rollNumber: true,
    photoUrl: true, status: true,
    contact: true, guardianPhone: true, guardianName: true, guardianRelation: true, fatherName: true, motherName: true,
    section: { select: { id: true, name: true, class: { select: { id: true, name: true } }, classTeacher: { select: { name: true } } } },
    institution: { select: { id: true, name: true, logoUrl: true } },
} satisfies Prisma.StudentSelect;

type ChildRow = Prisma.StudentGetPayload<{ select: typeof CHILD_SELECT }>;

export interface ResolvedChild {
    student: ChildRow;
    guardianId: string;
    relation: string;
    isPrimary: boolean;
}

/** All links of this user, already checked; one entry per child. */
async function reachableChildren(userId: string, onlyStudentId?: string): Promise<ResolvedChild[]> {
    const links = await prisma.guardianStudentLink.findMany({
        where: {
            guardian: { userId },
            ...(onlyStudentId ? { studentId: onlyStudentId } : {}),
            student: { status: { in: [...VISIBLE_STATUSES] } },
        },
        select: {
            isPrimary: true, fromStudentRecord: true,
            guardian: { select: { id: true, role: true, whatsappNumber: true } },
            student: { select: CHILD_SELECT },
        },
        orderBy: { createdAt: 'asc' },
    });
    const moduleOn = new Map<string, boolean>();
    const out: ResolvedChild[] = [];
    for (const l of links) {
        if (l.fromStudentRecord && !studentGuardianNumbers(l.student).includes(l.guardian.whatsappNumber)) continue;
        const school = l.student.institutionId;
        if (!moduleOn.has(school)) moduleOn.set(school, await entitlementsService.isModuleEnabled(school, 'mobile_app'));
        if (!moduleOn.get(school)) continue;
        if (out.some((c) => c.student.id === l.student.id)) continue;
        out.push({ student: l.student, guardianId: l.guardian.id, relation: l.guardian.role, isPrimary: l.isPrimary });
    }
    return out;
}

/** The one gate for every per-child route. */
export async function resolveChild(userId: string, studentId: string): Promise<ResolvedChild> {
    const [child] = await reachableChildren(userId, studentId);
    if (!child) throw new NotFoundError('Child not found', 'CHILD_NOT_FOUND');
    return child;
}

function card(c: ResolvedChild) {
    const s = c.student;
    return {
        id: s.id,
        name: s.name,
        photoUrl: s.photoUrl,
        admissionNumber: s.admissionNumber,
        rollNumber: s.rollNumber,
        className: s.section.class.name,
        sectionName: s.section.name,
        school: { id: s.institution.id, name: s.institution.name, logoUrl: s.institution.logoUrl },
        relation: c.relation,
        isPrimary: c.isPrimary,
    };
}

/** The child switcher. */
export async function listChildren(userId: string) {
    return (await reachableChildren(userId)).map(card);
}

export function childProfile(c: ResolvedChild) {
    return { ...card(c), status: c.student.status, classTeacher: c.student.section.classTeacher?.name ?? null };
}

// ── Attendance ───────────────────────────────────────────────────────────────

const DAY_MS = 24 * 60 * 60 * 1000;

/** Defaults to the last 30 days; at most a year at a time. */
export async function childAttendance(c: ResolvedChild, from?: string, to?: string) {
    const end = to ? new Date(to) : new Date();
    const start = from ? new Date(from) : new Date(end.getTime() - 30 * DAY_MS);
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || start > end || end.getTime() - start.getTime() > 366 * DAY_MS) {
        throw new BadRequestError('Choose a date range of up to a year', 'BAD_RANGE');
    }
    const records = await prisma.attendanceRecord.findMany({
        where: { studentId: c.student.id, session: { institutionId: c.student.institutionId, date: { gte: start, lte: end } } },
        select: { status: true, remarks: true, session: { select: { date: true, type: true, subject: { select: { subjectName: true } } } } },
        orderBy: { session: { date: 'desc' } },
    });
    const count = (st: string) => records.filter((r) => r.status === st).length;
    const total = records.length;
    const present = count('present');
    const late = count('late');
    const halfDay = count('half_day');
    // Late counts as present; a half day as half.
    const attended = present + late + halfDay / 2;
    return {
        from: start.toISOString().slice(0, 10),
        to: end.toISOString().slice(0, 10),
        stats: { total, present, late, halfDay, absent: count('absent'), excused: count('excused'), percent: total ? Math.round((attended / total) * 1000) / 10 : null },
        records: records.map((r) => ({ date: r.session.date, type: r.session.type, subject: r.session.subject?.subjectName ?? null, status: r.status, remarks: r.remarks })),
    };
}

// ── Timetable ────────────────────────────────────────────────────────────────

const DAYS = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'] as const;

/** The whole week, day by day, breaks included (parents plan around them). */
export async function childTimetable(c: ResolvedChild) {
    const slots = await prisma.timetableSlot.findMany({
        where: { sectionId: c.student.sectionId, institutionId: c.student.institutionId },
        select: { dayOfWeek: true, subjectName: true, room: true, period: { select: { name: true, startTime: true, endTime: true, sequence: true, isBreak: true } } },
        orderBy: { period: { sequence: 'asc' } },
    });
    return DAYS.map((day) => ({
        day,
        periods: slots.filter((s) => s.dayOfWeek === day).map((s) => ({
            name: s.period.name, startTime: s.period.startTime, endTime: s.period.endTime,
            isBreak: s.period.isBreak, subject: s.subjectName, room: s.room,
        })),
    })).filter((d) => d.periods.length > 0);
}

// ── Homework ─────────────────────────────────────────────────────────────────

/** Published or closed work for the child's section from the last 60 days, with their submission. */
export async function childHomework(c: ResolvedChild) {
    const since = new Date(Date.now() - 60 * DAY_MS);
    const work = await prisma.assignment.findMany({
        where: {
            institutionId: c.student.institutionId, sectionId: c.student.sectionId,
            status: { in: ['published', 'closed'] },
            OR: [{ dueDate: { gte: since } }, { dueDate: null, createdAt: { gte: since } }],
        },
        select: {
            id: true, subjectName: true, title: true, description: true, dueDate: true, maxMarks: true,
            attachmentUrl: true, status: true, createdAt: true,
            submissions: {
                where: { studentId: c.student.id },
                select: { status: true, submittedAt: true, marksObtained: true, feedback: true, gradedAt: true },
            },
        },
        orderBy: [{ dueDate: 'desc' }, { createdAt: 'desc' }],
        take: 100,
    });
    const now = Date.now();
    return work.map(({ submissions, ...a }) => {
        const sub = submissions[0] ?? null;
        const state = sub ? sub.status : a.dueDate && a.dueDate.getTime() < now ? 'missing' : 'pending';
        return { ...a, state, submission: sub };
    });
}

// ── Results ──────────────────────────────────────────────────────────────────

/** Only marksheets the school has published (or sent). */
export async function childResults(c: ResolvedChild) {
    return prisma.marksheet.findMany({
        where: { studentId: c.student.id, institutionId: c.student.institutionId, status: { in: ['published', 'sent'] } },
        select: {
            id: true, totalPercentage: true, cgpa: true, grade: true, sectionRank: true, classRank: true,
            pdfUrl: true, publishedAt: true,
            examSchedule: { select: { examName: true, examType: true, startDate: true, endDate: true } },
        },
        orderBy: [{ publishedAt: 'desc' }, { createdAt: 'desc' }],
    });
}

// ── Fees ─────────────────────────────────────────────────────────────────────

export async function childFees(c: ResolvedChild) {
    const invoices = await prisma.feeInvoice.findMany({
        where: { studentId: c.student.id, institutionId: c.student.institutionId, status: { not: 'cancelled' } },
        select: {
            id: true, invoiceNumber: true, amount: true, discount: true, lateFee: true, netAmount: true, paidAmount: true,
            dueDate: true, status: true, paidAt: true,
            feeStructure: { select: { name: true, category: true } },
            payments: {
                where: { status: 'success' },
                select: { id: true, amount: true, method: true, paidAt: true, receiptUrl: true },
                orderBy: { paidAt: 'desc' },
            },
        },
        orderBy: { dueDate: 'desc' },
    });
    const rows = invoices.map((i) => ({
        ...i,
        name: i.feeStructure?.name ?? 'Fee',
        category: i.feeStructure?.category ?? null,
        balance: Math.max(0, Number(i.netAmount) - Number(i.paidAmount)),
        feeStructure: undefined,
    }));
    const open = rows.filter((r) => r.status === 'unpaid' || r.status === 'partial');
    return {
        totalDue: Math.round(open.reduce((sum, r) => sum + r.balance, 0) * 100) / 100,
        overdue: open.filter((r) => r.dueDate.getTime() < Date.now()).length,
        invoices: rows,
    };
}

// ── Notices ──────────────────────────────────────────────────────────────────

export async function childNotices(c: ResolvedChild, limit = 20) {
    return prisma.notice.findMany({
        where: {
            institutionId: c.student.institutionId,
            status: 'published',
            audience: { in: ['all', 'parents'] },
            publishedAt: { lte: new Date() },
            OR: [{ expiresAt: null }, { expiresAt: { gte: new Date() } }],
        },
        select: { id: true, title: true, body: true, category: true, isPinned: true, publishedAt: true, expiresAt: true },
        orderBy: [{ isPinned: 'desc' }, { publishedAt: 'desc' }],
        take: Math.min(Math.max(limit, 1), 50),
    });
}

// ── Transport, hostel, documents ─────────────────────────────────────────────

export async function childTransport(c: ResolvedChild) {
    const a = await prisma.studentTransport.findFirst({
        where: { studentId: c.student.id, isActive: true },
        select: {
            route: { select: { name: true, code: true, vehicleNumber: true, driverName: true, driverPhone: true } },
            stop: { select: { name: true, pickupTime: true, dropTime: true } },
        },
    });
    if (!a?.route) return null;
    return {
        routeName: a.route.name, routeCode: a.route.code, vehicleNumber: a.route.vehicleNumber,
        driverName: a.route.driverName, driverPhone: a.route.driverPhone, stop: a.stop,
    };
}

export async function childHostel(c: ResolvedChild) {
    const a = await prisma.hostelAllotment.findFirst({
        where: { studentId: c.student.id, status: 'active' },
        select: { bedNumber: true, room: { select: { roomNumber: true, floor: true, block: { select: { name: true, wardenName: true, wardenPhone: true } } } } },
    });
    if (!a?.room) return null;
    return {
        block: a.room.block.name, roomNumber: a.room.roomNumber, floor: a.room.floor, bedNumber: a.bedNumber,
        wardenName: a.room.block.wardenName, wardenPhone: a.room.block.wardenPhone,
    };
}

/** Issued documents with a PDF: ID card, hall tickets, certificates, transfer certificate. */
export async function childDocuments(c: ResolvedChild) {
    const studentId = c.student.id;
    const [idCards, hallTickets, certificates, transferCertificates] = await Promise.all([
        prisma.idCard.findMany({ where: { studentId, pdfUrl: { not: null } }, select: { id: true, cardNumber: true, pdfUrl: true, createdAt: true }, orderBy: { createdAt: 'desc' } }),
        prisma.hallTicket.findMany({ where: { studentId, pdfUrl: { not: null } }, select: { id: true, hallTicketNumber: true, pdfUrl: true, createdAt: true }, orderBy: { createdAt: 'desc' } }),
        prisma.certificate.findMany({ where: { studentId, pdfUrl: { not: null } }, select: { id: true, title: true, certificateNumber: true, pdfUrl: true, createdAt: true }, orderBy: { createdAt: 'desc' } }),
        prisma.transferCertificate.findMany({ where: { studentId, pdfUrl: { not: null } }, select: { id: true, tcSerialNumber: true, pdfUrl: true, createdAt: true }, orderBy: { createdAt: 'desc' } }),
    ]);
    return { idCards, hallTickets, certificates, transferCertificates };
}
