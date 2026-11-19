-- F4 Phase 1: guardian accounts. Additive: a new role value, and a nullable
-- link from a guardian to their parent-portal login (one row per school).

ALTER TYPE "InstitutionRole" ADD VALUE IF NOT EXISTS 'parent';

ALTER TABLE "guardians" ADD COLUMN "user_id" VARCHAR(36);

CREATE UNIQUE INDEX "guardians_institution_id_user_id_key" ON "guardians"("institution_id", "user_id");
CREATE INDEX "guardians_user_id_idx" ON "guardians"("user_id");

ALTER TABLE "guardians" ADD CONSTRAINT "guardians_user_id_fkey"
    FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
