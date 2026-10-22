/**
 * Move existing Aadhaar numbers out of the plaintext `aadhar_number` column (P0-1).
 *
 * New writes are already encrypted by config/aadhaar-protection.ts; this drains the
 * rows written before that release. Each row is re-saved through the normal Prisma
 * client, so the middleware does the encryption — this script never implements
 * crypto itself and cannot disagree with the live write path.
 *
 * Idempotent and resumable: it only selects rows that still hold plaintext, so a
 * re-run after an interruption picks up where it stopped.
 *
 *   tsx src/scripts/backfill-aadhaar-encryption.ts [--dry-run]
 *   tsx src/scripts/backfill-aadhaar-encryption.ts --rotate [--dry-run]
 *
 * --rotate re-encrypts ciphertexts written under PII_ENCRYPTION_KEY_PREVIOUS with
 * the current key and recomputes the blind index. Run it after moving the old key
 * to _PREVIOUS; remove _PREVIOUS only once it reports 0 remaining.
 *
 * After this reports 0 remaining in every environment, the contract migration can
 * drop `aadhar_number` and the plaintext arm of duplicateDetection's OR can go.
 */
import { prisma } from '../config/database.js';
import { AADHAAR_CONTEXT } from '../config/aadhaar-protection.js';
import { currentKeyId, decryptPii, keyIdOf } from '../lib/pii-crypto.js';

const BATCH = 500;
const dryRun = process.argv.includes('--dry-run');
const rotate = process.argv.includes('--rotate');

async function drainPlaintext(): Promise<void> {
    const [{ remaining }] = await prisma.$queryRaw<Array<{ remaining: bigint }>>`
        SELECT COUNT(*)::bigint AS remaining FROM students WHERE aadhar_number IS NOT NULL`;
    console.log(`Rows still holding plaintext Aadhaar: ${remaining}`);
    if (dryRun || remaining === 0n) return;

    let done = 0;
    for (;;) {
        const rows = await prisma.$queryRaw<Array<{ id: string; aadhar_number: string }>>`
            SELECT id, aadhar_number FROM students
            WHERE aadhar_number IS NOT NULL
            ORDER BY id
            LIMIT ${BATCH}`;
        if (rows.length === 0) break;
        for (const row of rows) {
            // The middleware turns this into ciphertext + hash + last4 and NULLs the
            // plaintext column; an empty string clears all four.
            await prisma.student.update({ where: { id: row.id }, data: { aadharNumber: row.aadhar_number } });
        }
        done += rows.length;
        console.log(`  encrypted ${done}`);
    }
}

async function rotateKeys(): Promise<void> {
    const kid = currentKeyId();
    const rows = await prisma.$queryRaw<Array<{ id: string; aadhaar_ciphertext: string }>>`
        SELECT id, aadhaar_ciphertext FROM students WHERE aadhaar_ciphertext IS NOT NULL`;
    const stale = rows.filter((r) => keyIdOf(r.aadhaar_ciphertext) !== kid);
    console.log(`Ciphertexts under an old key: ${stale.length} of ${rows.length}`);
    if (dryRun) return;
    for (const row of stale) {
        const digits = decryptPii(row.aadhaar_ciphertext, AADHAAR_CONTEXT);
        await prisma.student.update({ where: { id: row.id }, data: { aadharNumber: digits } });
    }
    if (stale.length) console.log(`  re-encrypted ${stale.length}`);
}

async function main(): Promise<void> {
    console.log(`Aadhaar backfill${rotate ? ' + key rotation' : ''}${dryRun ? ' (dry run)' : ''}`);
    await drainPlaintext();
    if (rotate) await rotateKeys();
    console.log('Done.');
}

main()
    .catch((err) => {
        console.error('Backfill failed:', err instanceof Error ? err.message : err);
        process.exitCode = 1;
    })
    .finally(() => prisma.$disconnect());
