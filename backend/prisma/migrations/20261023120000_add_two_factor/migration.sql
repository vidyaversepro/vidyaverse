-- P0-4: storage for better-auth's two-factor (TOTP) plugin.
--
-- `users.two_factor_enabled` already existed but nothing ever read it. The
-- plugin treats it as "this account must pass a TOTP challenge at sign-in", so
-- a row carrying a stale TRUE and no secret here would be locked out at the
-- first login after this release. No secrets exist before this migration, so
-- every flag is reset; enrolment through the plugin sets it again.
--
-- The CREATE/INDEX/FK block is byte-identical to `prisma migrate diff --script`.
-- CreateTable
CREATE TABLE "two_factors" (
    "id" TEXT NOT NULL,
    "secret" TEXT NOT NULL,
    "backup_codes" TEXT NOT NULL,
    "user_id" VARCHAR(36) NOT NULL,

    CONSTRAINT "two_factors_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "two_factors_user_id_idx" ON "two_factors"("user_id");

-- AddForeignKey
ALTER TABLE "two_factors" ADD CONSTRAINT "two_factors_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Reset stale flags (see header).
UPDATE "users" SET "two_factor_enabled" = false WHERE "two_factor_enabled" = true;
