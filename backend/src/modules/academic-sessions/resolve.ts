/**
 * Finds (or creates) the AcademicSession a new or changed row belongs to.
 * Used by the Prisma extension in config/academic-session-link.ts before a write,
 * so the link goes into the same statement as the row.
 */
import { randomUUID } from 'node:crypto';
import { defaultSessionDates, sessionName, toDateOnly } from './years.js';

/** The calls this module makes, on the unextended client. */
export interface SessionDb {
    academicSession: {
        findFirst(args: unknown): Promise<{ id: string } | null>;
    };
    institution: {
        findUnique(args: unknown): Promise<{ academicYear: string } | null>;
    };
    $executeRawUnsafe(query: string, ...values: unknown[]): unknown;
    $queryRawUnsafe(query: string, ...values: unknown[]): unknown;
    $transaction(queries: unknown[]): Promise<unknown[]>;
}

/**
 * Inserts the session on its own connection. The caller may hold an open
 * transaction that this insert would wait on (an uncommitted institution, or the
 * same session inserted but not committed) while that transaction waits on us;
 * Postgres cannot see that deadlock, so the insert gives up after two seconds and
 * the daily job links the row instead.
 */
async function insertSession(db: SessionDb, institutionId: string, year: number, name: string): Promise<string | null> {
    const { startDate, endDate } = defaultSessionDates(year);
    const [, rows] = (await db.$transaction([
        db.$executeRawUnsafe(`SET LOCAL lock_timeout = '2s'`),
        db.$queryRawUnsafe(
            `INSERT INTO academic_sessions (id, institution_id, name, start_date, end_date, status, is_current, weekly_off_days, created_at, updated_at)
             VALUES ($1, $2, $3, $4::date, $5::date, 'active', false, ARRAY[0], now(), now())
             ON CONFLICT (institution_id, name) DO NOTHING
             RETURNING id`,
            randomUUID(), institutionId, name, startDate.toISOString().slice(0, 10), endDate.toISOString().slice(0, 10),
        ),
    ])) as [unknown, Array<{ id: string }>];
    return rows[0]?.id ?? null;
}

// Sessions are never deleted (only archived), so a cached id cannot go stale.
const TTL_MS = 60_000;
const cache = new Map<string, { id: string | null; at: number }>();

function cached(key: string): string | null | undefined {
    const hit = cache.get(key);
    if (hit && Date.now() - hit.at < TTL_MS) return hit.id;
    return undefined;
}
function remember(key: string, id: string | null) {
    if (cache.size > 20_000) cache.clear();
    cache.set(key, { id, at: Date.now() });
}

/** Test seam, and for the sessions service after it changes dates. */
export function clearSessionCache(): void {
    cache.clear();
}

/**
 * The school's current year string (Institution.academicYear, which setting the
 * current session keeps in step). Null for a school not visible yet, such as one
 * created in the caller's uncommitted transaction.
 */
export async function institutionYear(db: SessionDb, institutionId: string): Promise<string | null> {
    const key = `i:${institutionId}`;
    const hit = cached(key);
    if (hit !== undefined) return hit;
    const row = await db.institution.findUnique({ where: { id: institutionId }, select: { academicYear: true } });
    const year = row?.academicYear?.trim() || null;
    if (row) remember(key, year);
    return year;
}

/** Linker rule: the first four digits are the start year. */
function firstYear(academicYear: string): number | null {
    const m = /^\s*(\d{4})/.exec(academicYear);
    const y = m ? Number(m[1]) : NaN;
    return y >= 1990 && y <= 2100 ? y : null;
}

/**
 * The session for an academic-year string, created (active, April–March) if the
 * school has none. `keepSpelling` names a new session after the string itself
 * ("2026-27"), as the school's own year is; other rows get "2026-2027".
 */
export async function sessionIdForYear(
    db: SessionDb, institutionId: string, academicYear: string, opts: { keepSpelling?: boolean } = {},
): Promise<string | null> {
    const year = firstYear(academicYear);
    if (year === null) return null;
    const key = `y:${institutionId}:${year}`;
    const hit = cached(key);
    if (hit !== undefined) return hit;

    const inYear = {
        institutionId,
        startDate: { gte: new Date(Date.UTC(year, 0, 1)), lt: new Date(Date.UTC(year + 1, 0, 1)) },
    };
    const found = await db.academicSession.findFirst({ where: inYear, select: { id: true } });
    if (found) {
        remember(key, found.id);
        return found.id;
    }
    let id: string | null = null;
    try {
        // A conflicting name (another request won the race) returns no row; read it back.
        const name = opts.keepSpelling ? academicYear.trim().slice(0, 20) : sessionName(year);
        id = (await insertSession(db, institutionId, year, name))
            ?? (await db.academicSession.findFirst({ where: inYear, select: { id: true } }))?.id
            ?? null;
    } catch {
        // Lock timeout or a constraint: leave the row unlinked; do not cache the miss.
        return null;
    }
    if (id) remember(key, id);
    return id;
}

/** The session whose dates contain the day, or null. Never creates one. */
export async function sessionIdForDate(db: SessionDb, institutionId: string, date: Date | string): Promise<string | null> {
    const day = toDateOnly(date);
    const key = `d:${institutionId}:${day.toISOString().slice(0, 10)}`;
    const hit = cached(key);
    if (hit !== undefined) return hit;
    const found = await db.academicSession.findFirst({
        where: { institutionId, startDate: { lte: day }, endDate: { gte: day } },
        orderBy: { startDate: 'desc' },
        select: { id: true },
    });
    remember(key, found?.id ?? null);
    return found?.id ?? null;
}
