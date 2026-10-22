-- P0-1, expand step: Aadhaar numbers move out of the plaintext `aadhar_number`
-- column into AES-256-GCM ciphertext plus a keyed blind index.
--
-- Additive only. `aadhar_number` stays until every environment has run
-- scripts/backfill-aadhaar-encryption.ts; a later contract migration drops it.
-- From this release on the Prisma middleware in config/aadhaar-protection.ts
-- never writes plaintext there, so the column only drains.
--
-- Safe on a populated table: three nullable columns (no rewrite in PG 11+) and
-- an index over columns that are all NULL at creation time. The SQL below is
-- byte-identical to `prisma migrate diff --script` so it never shows as drift.
-- AlterTable
ALTER TABLE "students" ADD COLUMN     "aadhaar_ciphertext" TEXT,
ADD COLUMN     "aadhaar_hash" VARCHAR(64),
ADD COLUMN     "aadhaar_last4" VARCHAR(4);

-- CreateIndex
CREATE INDEX "students_institution_id_aadhaar_hash_idx" ON "students"("institution_id", "aadhaar_hash");
