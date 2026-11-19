/**
 * F1 locks: once a session is closed (or archived), its marks, attendance,
 * invoices and fee structures are read-only until an admin reopens it with a
 * reason. Payments against its invoices are still recorded; refusing money a
 * parent has already paid helps nobody.
 *
 * A row without a session (not linked yet, or a date outside every session) is
 * not locked: the lock is something a school turns on by closing a session.
 */
import { prisma } from '../../config/database.js';
import { ConflictError } from '../../utils/errors.js';
import { startYearOf, toDateOnly } from './years.js';

const LOCKED = ['closed', 'archived'] as const;

function locked(session: { name: string; status: string } | null, what: string): void {
    if (session && (LOCKED as readonly string[]).includes(session.status)) {
        throw new ConflictError(
            `Academic session ${session.name} is ${session.status}; ${what} cannot be changed until an admin reopens it`,
            'SESSION_CLOSED',
        );
    }
}

/** Refuses the write when the session it belongs to is closed. */
export async function assertSessionOpen(sessionId: string | null | undefined, what: string): Promise<void> {
    if (!sessionId) return;
    locked(await prisma.academicSession.findUnique({ where: { id: sessionId }, select: { name: true, status: true } }), what);
}

/** Same, for a row identified by its academic-year string. */
export async function assertYearOpen(institutionId: string, academicYear: string | null | undefined, what: string): Promise<void> {
    const year = startYearOf(academicYear);
    if (year === null) return;
    const session = await prisma.academicSession.findFirst({
        where: { institutionId, startDate: { gte: new Date(Date.UTC(year, 0, 1)), lt: new Date(Date.UTC(year + 1, 0, 1)) } },
        select: { name: true, status: true },
    });
    locked(session, what);
}

/** Same, for a row identified by the day it happened (attendance). */
export async function assertDateOpen(institutionId: string, date: Date | string, what: string): Promise<void> {
    const day = toDateOnly(date);
    const session = await prisma.academicSession.findFirst({
        where: { institutionId, startDate: { lte: day }, endDate: { gte: day } },
        orderBy: { startDate: 'desc' },
        select: { name: true, status: true },
    });
    locked(session, what);
}
