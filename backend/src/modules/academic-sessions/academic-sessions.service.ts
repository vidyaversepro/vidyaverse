/**
 * F1: academic sessions (the school year), their terms and the school calendar.
 *
 * A session's lifecycle is draft → active → closed → archived. Closed and
 * archived sessions are locked: marks, attendance and invoice edits that belong
 * to them are refused (locks.ts), payments still come in. One session per school
 * is current; setting it also sets Institution.academicYear, which the rest of
 * the code still reads. Sessions are never deleted, so ids cached by the write
 * path (resolve.ts) never go stale.
 */
import { randomUUID } from 'node:crypto';
import type {
    AcademicSessionCreate, AcademicSessionUpdate, AcademicTermsInput, AcademicCalendarDaysInput,
} from '@vidyaverse/shared-validation';
import { prisma } from '../../config/database.js';
import { BadRequestError, ConflictError, NotFoundError } from '../../utils/errors.js';
import { logAudit } from '../../utils/audit.js';
import { linkAcademicSessions } from './linker.js';
import { clearSessionCache } from './resolve.js';
import { sessionName } from './years.js';

export interface Actor {
    userId?: string;
    ipAddress?: string;
    userAgent?: string;
    requestId?: string;
}

const LOCKED = new Set(['closed', 'archived']);
const DAY_MS = 86_400_000;

const toDay = (s: string) => new Date(`${s}T00:00:00.000Z`);
const iso = (d: Date) => d.toISOString().slice(0, 10);

type SessionRow = Awaited<ReturnType<typeof prisma.academicSession.findFirstOrThrow>>;

function assertUnlocked(session: SessionRow) {
    if (LOCKED.has(session.status)) {
        throw new ConflictError(`Session ${session.name} is ${session.status}; reopen it first`, 'SESSION_CLOSED');
    }
}

function audit(action: string, institutionId: string, session: SessionRow, actor: Actor, changes?: Record<string, unknown>) {
    logAudit({
        action, institutionId, entityType: 'academic_session', entityId: session.id, changes: { name: session.name, ...changes },
        userId: actor.userId, ipAddress: actor.ipAddress, userAgent: actor.userAgent, requestId: actor.requestId,
    });
}

/** Refuses dates that overlap another live session, or a second session starting in the same year. */
async function assertFits(institutionId: string, start: Date, end: Date, exceptId?: string) {
    const others = await prisma.academicSession.findMany({
        where: { institutionId, status: { not: 'archived' }, ...(exceptId ? { id: { not: exceptId } } : {}) },
        select: { name: true, startDate: true, endDate: true },
    });
    for (const o of others) {
        // Rows link to a session by its start year, so two sessions cannot share one.
        if (o.startDate.getUTCFullYear() === start.getUTCFullYear()) {
            throw new ConflictError(`Session ${o.name} already starts in ${start.getUTCFullYear()}`, 'SESSION_YEAR_EXISTS');
        }
        if (start <= o.endDate && end >= o.startDate) {
            throw new ConflictError(`Dates overlap session ${o.name} (${iso(o.startDate)} to ${iso(o.endDate)})`, 'SESSION_OVERLAP');
        }
    }
}

/**
 * A school with no current session gets its own academicYear as one (created if
 * needed). Cheap when there is one: a single indexed lookup.
 */
async function ensureCurrent(institutionId: string) {
    const has = await prisma.academicSession.findFirst({ where: { institutionId, isCurrent: true }, select: { id: true } });
    if (!has) await linkAcademicSessions(prisma, { institutionId, tables: ['institutions'] });
}

export const academicSessionsService = {
    async list(institutionId: string) {
        await ensureCurrent(institutionId);
        return prisma.academicSession.findMany({
            where: { institutionId },
            orderBy: { startDate: 'desc' },
            include: { _count: { select: { terms: true, calendarDays: true, students: true } } },
        });
    },

    async get(institutionId: string, id: string) {
        const row = await prisma.academicSession.findFirst({
            where: { id, institutionId },
            include: { terms: { orderBy: { sequence: 'asc' } } },
        });
        if (!row) throw new NotFoundError('Academic session not found', 'SESSION_NOT_FOUND');
        return row;
    },

    async current(institutionId: string) {
        await ensureCurrent(institutionId);
        return prisma.academicSession.findFirst({
            where: { institutionId, isCurrent: true },
            include: { terms: { orderBy: { sequence: 'asc' } } },
        });
    },

    async create(institutionId: string, input: AcademicSessionCreate, actor: Actor) {
        const startDate = toDay(input.startDate);
        const endDate = toDay(input.endDate);
        if (endDate.getTime() - startDate.getTime() > 400 * DAY_MS) {
            throw new BadRequestError('A session can be at most 400 days long', 'SESSION_TOO_LONG');
        }
        await assertFits(institutionId, startDate, endDate);
        const name = input.name ?? sessionName(startDate.getUTCFullYear());
        try {
            const row = await prisma.academicSession.create({
                data: {
                    id: randomUUID(), institutionId, name, startDate, endDate,
                    status: input.status, weeklyOffDays: [...new Set(input.weeklyOffDays)].sort(),
                },
            });
            clearSessionCache();
            audit('academic_session.create', institutionId, row, actor, { startDate: input.startDate, endDate: input.endDate });
            return row;
        } catch (err) {
            if ((err as { code?: string }).code === 'P2002') throw new ConflictError(`A session named ${name} already exists`, 'SESSION_NAME_EXISTS');
            throw err;
        }
    },

    async update(institutionId: string, id: string, input: AcademicSessionUpdate, actor: Actor) {
        const session = await this.get(institutionId, id);
        assertUnlocked(session);
        const startDate = input.startDate ? toDay(input.startDate) : session.startDate;
        const endDate = input.endDate ? toDay(input.endDate) : session.endDate;
        if (endDate <= startDate) throw new BadRequestError('endDate must be after startDate', 'SESSION_DATES');
        if (endDate.getTime() - startDate.getTime() > 400 * DAY_MS) {
            throw new BadRequestError('A session can be at most 400 days long', 'SESSION_TOO_LONG');
        }
        if (startDate.getUTCFullYear() !== session.startDate.getUTCFullYear()) {
            // Students, fee structures and exams link by start year; moving it would orphan them.
            throw new BadRequestError('The start date must stay in the same calendar year', 'SESSION_YEAR_FIXED');
        }
        await assertFits(institutionId, startDate, endDate, id);
        const outside = session.terms.filter((t) => t.startDate < startDate || t.endDate > endDate);
        if (outside.length) {
            throw new ConflictError(`Terms fall outside the new dates: ${outside.map((t) => t.name).join(', ')}`, 'TERMS_OUTSIDE_SESSION');
        }
        try {
            const row = await prisma.academicSession.update({
                where: { id },
                data: {
                    name: input.name, startDate, endDate,
                    weeklyOffDays: input.weeklyOffDays ? [...new Set(input.weeklyOffDays)].sort() : undefined,
                },
            });
            if (input.name && session.isCurrent) {
                await prisma.institution.update({ where: { id: institutionId }, data: { academicYear: input.name } });
            }
            clearSessionCache();
            audit('academic_session.update', institutionId, row, actor, { ...input });
            return row;
        } catch (err) {
            if ((err as { code?: string }).code === 'P2002') throw new ConflictError(`A session named ${input.name} already exists`, 'SESSION_NAME_EXISTS');
            throw err;
        }
    },

    async activate(institutionId: string, id: string, actor: Actor) {
        const session = await this.get(institutionId, id);
        if (session.status !== 'draft') throw new ConflictError(`Session ${session.name} is already ${session.status}`, 'SESSION_NOT_DRAFT');
        const row = await prisma.academicSession.update({ where: { id }, data: { status: 'active' } });
        audit('academic_session.activate', institutionId, row, actor);
        return row;
    },

    /** Makes the session the school's current one (and its year Institution.academicYear). */
    async setCurrent(institutionId: string, id: string, actor: Actor) {
        const session = await this.get(institutionId, id);
        if (session.status !== 'active') {
            throw new ConflictError(`Only an active session can be current; ${session.name} is ${session.status}`, 'SESSION_NOT_ACTIVE');
        }
        if (session.isCurrent) return session;
        const previous = await prisma.academicSession.findFirst({ where: { institutionId, isCurrent: true }, select: { name: true } });
        const row = await prisma.$transaction(async (tx) => {
            await tx.academicSession.updateMany({ where: { institutionId, isCurrent: true }, data: { isCurrent: false } });
            const updated = await tx.academicSession.update({ where: { id }, data: { isCurrent: true } });
            await tx.institution.update({ where: { id: institutionId }, data: { academicYear: session.name } });
            return updated;
        });
        clearSessionCache();
        audit('academic_session.set_current', institutionId, row, actor, { previous: previous?.name ?? null });
        return row;
    },

    async close(institutionId: string, id: string, actor: Actor) {
        const session = await this.get(institutionId, id);
        if (session.status !== 'active') throw new ConflictError(`Session ${session.name} is ${session.status}`, 'SESSION_NOT_ACTIVE');
        if (session.isCurrent) {
            throw new ConflictError('Make another session current before closing this one', 'SESSION_IS_CURRENT');
        }
        const row = await prisma.academicSession.update({
            where: { id }, data: { status: 'closed', closedAt: new Date(), closedById: actor.userId ?? null },
        });
        audit('academic_session.close', institutionId, row, actor);
        return row;
    },

    async reopen(institutionId: string, id: string, reason: string, actor: Actor) {
        const session = await this.get(institutionId, id);
        if (session.status !== 'closed') throw new ConflictError(`Only a closed session can be reopened; ${session.name} is ${session.status}`, 'SESSION_NOT_CLOSED');
        const row = await prisma.academicSession.update({ where: { id }, data: { status: 'active', closedAt: null, closedById: null } });
        audit('academic_session.reopen', institutionId, row, actor, { reason, closedAt: session.closedAt, closedById: session.closedById });
        return row;
    },

    async archive(institutionId: string, id: string, actor: Actor) {
        const session = await this.get(institutionId, id);
        if (session.status !== 'closed') throw new ConflictError('Close the session before archiving it', 'SESSION_NOT_CLOSED');
        const row = await prisma.academicSession.update({ where: { id }, data: { status: 'archived' } });
        audit('academic_session.archive', institutionId, row, actor);
        return row;
    },

    /** Replaces the session's terms. They must sit inside the session and not overlap. */
    async replaceTerms(institutionId: string, id: string, input: AcademicTermsInput, actor: Actor) {
        const session = await this.get(institutionId, id);
        assertUnlocked(session);
        const terms = input.terms
            .map((t) => ({ ...t, start: toDay(t.startDate), end: toDay(t.endDate) }))
            .sort((a, b) => a.start.getTime() - b.start.getTime());
        terms.forEach((t, i) => {
            if (t.end < t.start) throw new BadRequestError(`${t.name}: endDate is before startDate`, 'TERM_DATES');
            if (t.start < session.startDate || t.end > session.endDate) {
                throw new BadRequestError(`${t.name} is outside ${iso(session.startDate)} to ${iso(session.endDate)}`, 'TERM_OUTSIDE_SESSION');
            }
            if (i > 0 && t.start <= terms[i - 1].end) throw new BadRequestError(`${t.name} overlaps ${terms[i - 1].name}`, 'TERM_OVERLAP');
        });
        await prisma.$transaction([
            prisma.academicTerm.deleteMany({ where: { sessionId: id, institutionId } }),
            prisma.academicTerm.createMany({
                data: terms.map((t, i) => ({
                    id: randomUUID(), institutionId, sessionId: id, name: t.name, kind: t.kind, sequence: i + 1, startDate: t.start, endDate: t.end,
                })),
            }),
        ]);
        audit('academic_session.terms', institutionId, session, actor, { terms: terms.map((t) => `${t.name} ${t.startDate}..${t.endDate}`) });
        return prisma.academicTerm.findMany({ where: { sessionId: id }, orderBy: { sequence: 'asc' } });
    },

    async listCalendar(institutionId: string, id: string, q: { from?: string; to?: string; kind?: 'holiday' | 'special_working' | 'exam' | 'event' }) {
        await this.get(institutionId, id);
        return prisma.academicCalendarDay.findMany({
            where: {
                sessionId: id, institutionId, kind: q.kind,
                date: { gte: q.from ? toDay(q.from) : undefined, lte: q.to ? toDay(q.to) : undefined },
            },
            orderBy: [{ date: 'asc' }, { kind: 'asc' }],
        });
    },

    /** Adds or retitles calendar days (one row per date and kind). */
    async upsertCalendarDays(institutionId: string, id: string, input: AcademicCalendarDaysInput, actor: Actor) {
        const session = await this.get(institutionId, id);
        assertUnlocked(session);
        for (const d of input.days) {
            const date = toDay(d.date);
            if (date < session.startDate || date > session.endDate) {
                throw new BadRequestError(`${d.date} is outside the session`, 'DAY_OUTSIDE_SESSION');
            }
        }
        await prisma.$transaction(input.days.map((d) => prisma.academicCalendarDay.upsert({
            where: { sessionId_date_kind: { sessionId: id, date: toDay(d.date), kind: d.kind } },
            create: { id: randomUUID(), institutionId, sessionId: id, date: toDay(d.date), kind: d.kind, title: d.title },
            update: { title: d.title },
        })));
        audit('academic_session.calendar', institutionId, session, actor, { days: input.days.length });
        return { saved: input.days.length };
    },

    async deleteCalendarDay(institutionId: string, id: string, dayId: string, actor: Actor) {
        const session = await this.get(institutionId, id);
        assertUnlocked(session);
        const { count } = await prisma.academicCalendarDay.deleteMany({ where: { id: dayId, sessionId: id, institutionId } });
        if (!count) throw new NotFoundError('Calendar day not found', 'DAY_NOT_FOUND');
        audit('academic_session.calendar_delete', institutionId, session, actor, { dayId });
        return { deleted: count };
    },

    /**
     * School days in a range (clamped to the session): every day except weekly
     * offs and holidays, plus special working days that fall on a weekly off.
     */
    async workingDays(institutionId: string, id: string, q: { from?: string; to?: string }) {
        const session = await this.get(institutionId, id);
        const from = new Date(Math.max(session.startDate.getTime(), q.from ? toDay(q.from).getTime() : 0));
        const to = new Date(Math.min(session.endDate.getTime(), q.to ? toDay(q.to).getTime() : Number.MAX_SAFE_INTEGER));
        if (to < from) return { from: iso(from), to: iso(to), days: 0, workingDays: 0, weeklyOffs: 0, holidays: 0, specialWorkingDays: 0 };
        const marked = await prisma.academicCalendarDay.findMany({
            where: { sessionId: id, institutionId, kind: { in: ['holiday', 'special_working'] }, date: { gte: from, lte: to } },
            select: { date: true, kind: true },
        });
        const holidays = new Set(marked.filter((m) => m.kind === 'holiday').map((m) => iso(m.date)));
        const special = new Set(marked.filter((m) => m.kind === 'special_working').map((m) => iso(m.date)));
        const off = new Set(session.weeklyOffDays);
        let days = 0, workingDays = 0, weeklyOffs = 0, holidayCount = 0, specialCount = 0;
        for (let t = from.getTime(); t <= to.getTime(); t += DAY_MS) {
            const d = new Date(t);
            const key = iso(d);
            days++;
            if (special.has(key)) { workingDays++; specialCount++; continue; }
            if (off.has(d.getUTCDay())) { weeklyOffs++; continue; }
            if (holidays.has(key)) { holidayCount++; continue; }
            workingDays++;
        }
        return { from: iso(from), to: iso(to), days, workingDays, weeklyOffs, holidays: holidayCount, specialWorkingDays: specialCount };
    },
};
