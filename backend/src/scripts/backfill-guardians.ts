/**
 * F4 backfill: makes guardian rows and links from the phone numbers already on
 * every student record (see modules/guardians/guardian-sync.ts). Idempotent;
 * the nightly guardian-sync job runs the same code, so this is only needed once,
 * right after the 20261122* guardian migrations.
 *
 *   npx tsx src/scripts/backfill-guardians.ts            # every institution
 *   npx tsx src/scripts/backfill-guardians.ts <instId>   # one institution
 *   npx tsx src/scripts/backfill-guardians.ts --report   # counts only, no writes
 */
import { prisma } from '../config/database.js';
import { syncAllGuardians, normaliseIndianMobile } from '../modules/guardians/guardian-sync.js';

async function report(institutionId?: string) {
    const where = institutionId ? { institutionId } : {};
    const [students, guardians, links, autoLinks] = await Promise.all([
        prisma.student.findMany({ where, select: { contact: true, guardianPhone: true } }),
        prisma.guardian.count({ where }),
        prisma.guardianStudentLink.count({ where }),
        prisma.guardianStudentLink.count({ where: { ...where, fromStudentRecord: true } }),
    ]);
    const usable = students.filter((s) => normaliseIndianMobile(s.contact) || normaliseIndianMobile(s.guardianPhone)).length;
    return { students: students.length, studentsWithUsableNumber: usable, guardians, links, linksFromStudentRecord: autoLinks };
}

async function main() {
    const args = process.argv.slice(2);
    const institutionId = args.find((a) => !a.startsWith('--'));
    if (args.includes('--report')) {
        console.log(JSON.stringify(await report(institutionId), null, 2));
        return;
    }
    const t0 = Date.now();
    const totals = await syncAllGuardians({ institutionId, source: 'backfill' });
    console.log(JSON.stringify({ totals, after: await report(institutionId), ms: Date.now() - t0 }, null, 2));
}

main()
    .then(() => prisma.$disconnect())
    .catch(async (err) => {
        console.error(err);
        await prisma.$disconnect();
        process.exit(1);
    });
