/**
 * The academicYear strings already in the database ("2025-2026", "2025-26",
 * "2025/26", "2025") all start with the year the session begins. That first
 * year is what links a row to its AcademicSession.
 */

/** The session's first calendar year, or null for strings we cannot read. */
export function startYearOf(academicYear: string | null | undefined): number | null {
    const m = /^\s*(\d{4})(?:\s*[-–/]\s*(\d{2}|\d{4}))?\s*$/.exec(academicYear ?? '');
    if (!m) return null;
    const start = Number(m[1]);
    if (start < 1990 || start > 2100) return null;
    // "2025-26" and "2025-2026" both mean the session starting in 2025 (and "2099-00" the one in 2099).
    if (m[2]) {
        const ok = m[2].length === 2 ? Number(m[2]) === (start + 1) % 100 : Number(m[2]) === start + 1;
        if (!ok) return null;
    }
    return start;
}

/** The name new sessions get: the long form every default in the code already uses. */
export function sessionName(startYear: number): string {
    return `${startYear}-${startYear + 1}`;
}

/** Indian schools run April to March; schools that differ edit the dates. */
export function defaultSessionDates(startYear: number): { startDate: Date; endDate: Date } {
    return { startDate: new Date(Date.UTC(startYear, 3, 1)), endDate: new Date(Date.UTC(startYear + 1, 2, 31)) };
}

/** A calendar date (UTC midnight) from a Date or an ISO date string. */
export function toDateOnly(value: Date | string): Date {
    const d = typeof value === 'string' ? new Date(value) : value;
    return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
}
