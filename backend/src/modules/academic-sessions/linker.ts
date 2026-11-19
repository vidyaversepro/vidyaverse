/**
 * Links existing rows to their AcademicSession (F1, expand phase).
 *
 * Rows that carry an `academic_year` string are linked to the session whose start
 * year equals the string's first four digits ("2025-2026", "2025-26" and "2025"
 * all mean the session starting in 2025); a missing session is created (April to
 * March, status active). Invoices take their fee structure's session, or the
 * session containing their due date; CCE assessments the session containing their
 * date. The same code is the one-off backfill and the daily job; new writes are
 * linked up front by config/academic-session-link.ts, and this catches whatever
 * that misses (raw SQL, nested writes, a lock timeout).
 *
 * Plain SQL on purpose: it runs over whole tables and must not go through the
 * tenant or security extensions.
 */

/** Tables with their own academic_year string. */
export const YEAR_TABLES = [
    'students', 'exam_schedules', 'calculation_engines', 'fee_structures', 'fee_concessions', 'fee_installment_plans',
] as const;
/** Tables linked through another row or a date. */
export const DERIVED_TABLES = ['fee_invoices', 'cce_assessments'] as const;
export type LinkedTable = (typeof YEAR_TABLES)[number] | (typeof DERIVED_TABLES)[number];

/** Model name → table, for the Prisma extension. */
export const TABLE_OF_MODEL: Record<string, LinkedTable | 'institutions'> = {
    Student: 'students', ExamSchedule: 'exam_schedules', CalculationEngine: 'calculation_engines',
    FeeStructure: 'fee_structures', FeeConcession: 'fee_concessions', FeeInstallmentPlan: 'fee_installment_plans',
    FeeInvoice: 'fee_invoices', CceAssessment: 'cce_assessments', Institution: 'institutions',
};

interface RawDb {
    $executeRawUnsafe(query: string, ...values: unknown[]): Promise<number>;
}

const START_YEAR = (col: string) => `substring(${col} from '^\\s*(\\d{4})')::int`;
const HAS_YEAR = (col: string) => `${col} ~ '^\\s*\\d{4}'`;

/** Creates the session for every (institution, start year) a table mentions that has none yet. */
async function ensureSessions(db: RawDb, table: string, institutionId?: string): Promise<number> {
    const scope = institutionId ? 'AND institution_id = $1' : '';
    const isInstitutions = table === 'institutions';
    const idCol = isInstitutions ? 'id' : 'institution_id';
    const scopeCol = isInstitutions ? scope.replace('institution_id', 'id') : scope;
    // The school's own year keeps the school's spelling ("2026-27"); years first seen
    // on other rows get the long form every default in the code uses ("2026-2027").
    const name = isInstitutions ? 'x.original' : `x.y || '-' || (x.y + 1)`;
    return db.$executeRawUnsafe(`
        INSERT INTO academic_sessions (id, institution_id, name, start_date, end_date, status, is_current, weekly_off_days, created_at, updated_at)
        SELECT gen_random_uuid()::text, x.inst, ${name}, make_date(x.y, 4, 1), make_date(x.y + 1, 3, 31),
               'active', false, ARRAY[0], now(), now()
        FROM (
            SELECT DISTINCT ON (${idCol}, ${START_YEAR('academic_year')}) ${idCol} AS inst,
                   ${START_YEAR('academic_year')} AS y, left(trim(academic_year), 20) AS original
            FROM ${table}
            WHERE ${HAS_YEAR('academic_year')} ${scopeCol}
        ) x
        WHERE x.y BETWEEN 1990 AND 2100
          AND NOT EXISTS (
            SELECT 1 FROM academic_sessions s
            WHERE s.institution_id = x.inst AND extract(year FROM s.start_date)::int = x.y
          )
        ON CONFLICT (institution_id, name) DO NOTHING`, ...(institutionId ? [institutionId] : []));
}

/** Points year rows at the session of their year (also re-points a row whose year changed). */
async function linkYearTable(db: RawDb, table: string, institutionId?: string): Promise<number> {
    await ensureSessions(db, table, institutionId);
    return db.$executeRawUnsafe(`
        UPDATE ${table} t SET academic_session_id = s.id
        FROM academic_sessions s
        WHERE s.institution_id = t.institution_id
          AND ${HAS_YEAR('t.academic_year')}
          AND extract(year FROM s.start_date)::int = ${START_YEAR('t.academic_year')}
          AND t.academic_session_id IS DISTINCT FROM s.id
          ${institutionId ? 'AND t.institution_id = $1' : ''}`, ...(institutionId ? [institutionId] : []));
}

async function linkInvoices(db: RawDb, institutionId?: string): Promise<number> {
    const scope = institutionId ? 'AND fi.institution_id = $1' : '';
    const args = institutionId ? [institutionId] : [];
    const fromStructure = await db.$executeRawUnsafe(`
        UPDATE fee_invoices fi SET academic_session_id = fs.academic_session_id
        FROM fee_structures fs
        WHERE fi.fee_structure_id = fs.id AND fs.academic_session_id IS NOT NULL
          AND fi.academic_session_id IS DISTINCT FROM fs.academic_session_id ${scope}`, ...args);
    const byDate = await db.$executeRawUnsafe(`
        UPDATE fee_invoices fi SET academic_session_id = s.id
        FROM academic_sessions s
        WHERE fi.academic_session_id IS NULL AND fi.fee_structure_id IS NULL
          AND s.institution_id = fi.institution_id AND fi.due_date BETWEEN s.start_date AND s.end_date ${scope}`, ...args);
    return fromStructure + byDate;
}

async function linkAssessments(db: RawDb, institutionId?: string): Promise<number> {
    return db.$executeRawUnsafe(`
        UPDATE cce_assessments a SET academic_session_id = s.id
        FROM academic_sessions s
        WHERE a.academic_session_id IS NULL AND s.institution_id = a.institution_id
          AND coalesce(a.conducted_on, a.created_at::date) BETWEEN s.start_date AND s.end_date
          ${institutionId ? 'AND a.institution_id = $1' : ''}`, ...(institutionId ? [institutionId] : []));
}

/** Makes the institution's own academicYear its current session when it has none. */
async function markCurrent(db: RawDb, institutionId?: string): Promise<number> {
    await ensureSessions(db, 'institutions', institutionId);
    return db.$executeRawUnsafe(`
        UPDATE academic_sessions s SET is_current = true, status = CASE WHEN s.status = 'draft' THEN 'active'::"AcademicSessionStatus" ELSE s.status END
        FROM institutions i
        WHERE i.id = s.institution_id AND ${HAS_YEAR('i.academic_year')}
          AND extract(year FROM s.start_date)::int = ${START_YEAR('i.academic_year')}
          AND NOT EXISTS (SELECT 1 FROM academic_sessions c WHERE c.institution_id = s.institution_id AND c.is_current)
          ${institutionId ? 'AND s.institution_id = $1' : ''}`, ...(institutionId ? [institutionId] : []));
}

export type LinkCounts = Partial<Record<LinkedTable | 'current', number>>;

/**
 * Links one table (and what depends on it), or everything when `tables` is
 * omitted. Safe to run any number of times.
 */
export async function linkAcademicSessions(
    db: RawDb,
    opts: { institutionId?: string; tables?: Array<LinkedTable | 'institutions'> } = {},
): Promise<LinkCounts> {
    const wanted = new Set(opts.tables ?? ['institutions', ...YEAR_TABLES, ...DERIVED_TABLES]);
    // Fee structures feed invoices.
    if (wanted.has('fee_structures')) wanted.add('fee_invoices');
    const counts: LinkCounts = {};
    if (wanted.has('institutions')) counts.current = await markCurrent(db, opts.institutionId);
    for (const table of YEAR_TABLES) if (wanted.has(table)) counts[table] = await linkYearTable(db, table, opts.institutionId);
    if (wanted.has('fee_invoices')) counts.fee_invoices = await linkInvoices(db, opts.institutionId);
    if (wanted.has('cce_assessments')) counts.cce_assessments = await linkAssessments(db, opts.institutionId);
    return counts;
}
