/**
 * F1 backfill: creates an AcademicSession for every academic-year string in use and
 * links the rows to it (see modules/academic-sessions/linker.ts). Idempotent; the
 * daily job runs the same code, so this is only needed once, right after the
 * 20261120090000_academic_sessions migration.
 *
 *   npx tsx src/scripts/backfill-academic-sessions.ts            # every institution
 *   npx tsx src/scripts/backfill-academic-sessions.ts <instId>   # one institution
 *   npx tsx src/scripts/backfill-academic-sessions.ts --report   # unlinked rows only, no writes
 */
import { prisma } from '../config/database.js';
import { linkAcademicSessions, YEAR_TABLES, DERIVED_TABLES } from '../modules/academic-sessions/linker.js';

async function unlinked(): Promise<Record<string, number>> {
    const out: Record<string, number> = {};
    for (const table of [...YEAR_TABLES, ...DERIVED_TABLES]) {
        const [row] = await prisma.$queryRawUnsafe<Array<{ n: bigint }>>(`SELECT count(*) AS n FROM ${table} WHERE academic_session_id IS NULL`);
        out[table] = Number(row.n);
    }
    return out;
}

async function main() {
    const args = process.argv.slice(2);
    if (args.includes('--report')) {
        console.log(JSON.stringify({ unlinked: await unlinked() }, null, 2));
        return;
    }
    const institutionId = args.find((a) => !a.startsWith('--'));
    const t0 = Date.now();
    const linked = await linkAcademicSessions(prisma, { institutionId });
    const [sessions] = await prisma.$queryRawUnsafe<Array<{ n: bigint }>>('SELECT count(*) AS n FROM academic_sessions');
    // Rows still unlinked have a year string we cannot read, or a date outside every session.
    console.log(JSON.stringify({ linked, sessions: Number(sessions.n), stillUnlinked: await unlinked(), ms: Date.now() - t0 }, null, 2));
}

main()
    .then(() => prisma.$disconnect())
    .catch(async (err) => {
        console.error(err);
        await prisma.$disconnect();
        process.exit(1);
    });
