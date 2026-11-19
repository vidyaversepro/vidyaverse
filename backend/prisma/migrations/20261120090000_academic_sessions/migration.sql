-- CreateEnum
CREATE TYPE "AcademicSessionStatus" AS ENUM ('draft', 'active', 'closed', 'archived');

-- CreateEnum
CREATE TYPE "AcademicTermKind" AS ENUM ('term', 'semester', 'trimester', 'quarter');

-- CreateEnum
CREATE TYPE "AcademicCalendarDayKind" AS ENUM ('holiday', 'special_working', 'exam', 'event');

-- AlterTable
ALTER TABLE "calculation_engines" ADD COLUMN     "academic_session_id" VARCHAR(36);

-- AlterTable
ALTER TABLE "cce_assessments" ADD COLUMN     "academic_session_id" VARCHAR(36);

-- AlterTable
ALTER TABLE "exam_schedules" ADD COLUMN     "academic_session_id" VARCHAR(36);

-- AlterTable
ALTER TABLE "fee_concessions" ADD COLUMN     "academic_session_id" VARCHAR(36);

-- AlterTable
ALTER TABLE "fee_installment_plans" ADD COLUMN     "academic_session_id" VARCHAR(36);

-- AlterTable
ALTER TABLE "fee_invoices" ADD COLUMN     "academic_session_id" VARCHAR(36);

-- AlterTable
ALTER TABLE "fee_structures" ADD COLUMN     "academic_session_id" VARCHAR(36);

-- AlterTable
ALTER TABLE "students" ADD COLUMN     "academic_session_id" VARCHAR(36);

-- CreateTable
CREATE TABLE "academic_sessions" (
    "id" VARCHAR(36) NOT NULL,
    "institution_id" VARCHAR(36) NOT NULL,
    "name" VARCHAR(20) NOT NULL,
    "start_date" DATE NOT NULL,
    "end_date" DATE NOT NULL,
    "status" "AcademicSessionStatus" NOT NULL DEFAULT 'draft',
    "is_current" BOOLEAN NOT NULL DEFAULT false,
    "weekly_off_days" INTEGER[] DEFAULT ARRAY[0]::INTEGER[],
    "closed_at" TIMESTAMP(3),
    "closed_by_id" VARCHAR(36),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "academic_sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "academic_terms" (
    "id" VARCHAR(36) NOT NULL,
    "institution_id" VARCHAR(36) NOT NULL,
    "session_id" VARCHAR(36) NOT NULL,
    "name" VARCHAR(100) NOT NULL,
    "kind" "AcademicTermKind" NOT NULL DEFAULT 'term',
    "sequence" INTEGER NOT NULL,
    "start_date" DATE NOT NULL,
    "end_date" DATE NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "academic_terms_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "academic_calendar_days" (
    "id" VARCHAR(36) NOT NULL,
    "institution_id" VARCHAR(36) NOT NULL,
    "session_id" VARCHAR(36) NOT NULL,
    "date" DATE NOT NULL,
    "kind" "AcademicCalendarDayKind" NOT NULL,
    "title" VARCHAR(255) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "academic_calendar_days_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "academic_sessions_institution_id_start_date_idx" ON "academic_sessions"("institution_id", "start_date");

-- CreateIndex
CREATE UNIQUE INDEX "academic_sessions_institution_id_name_key" ON "academic_sessions"("institution_id", "name");

-- CreateIndex
CREATE INDEX "academic_terms_institution_id_idx" ON "academic_terms"("institution_id");

-- CreateIndex
CREATE UNIQUE INDEX "academic_terms_session_id_sequence_key" ON "academic_terms"("session_id", "sequence");

-- CreateIndex
CREATE INDEX "academic_calendar_days_institution_id_date_idx" ON "academic_calendar_days"("institution_id", "date");

-- CreateIndex
CREATE UNIQUE INDEX "academic_calendar_days_session_id_date_kind_key" ON "academic_calendar_days"("session_id", "date", "kind");

-- CreateIndex
CREATE INDEX "calculation_engines_academic_session_id_idx" ON "calculation_engines"("academic_session_id");

-- CreateIndex
CREATE INDEX "cce_assessments_academic_session_id_idx" ON "cce_assessments"("academic_session_id");

-- CreateIndex
CREATE INDEX "exam_schedules_academic_session_id_idx" ON "exam_schedules"("academic_session_id");

-- CreateIndex
CREATE INDEX "fee_concessions_academic_session_id_idx" ON "fee_concessions"("academic_session_id");

-- CreateIndex
CREATE INDEX "fee_installment_plans_academic_session_id_idx" ON "fee_installment_plans"("academic_session_id");

-- CreateIndex
CREATE INDEX "fee_invoices_academic_session_id_idx" ON "fee_invoices"("academic_session_id");

-- CreateIndex
CREATE INDEX "fee_structures_academic_session_id_idx" ON "fee_structures"("academic_session_id");

-- CreateIndex
CREATE INDEX "students_academic_session_id_idx" ON "students"("academic_session_id");

-- AddForeignKey
ALTER TABLE "students" ADD CONSTRAINT "students_academic_session_id_fkey" FOREIGN KEY ("academic_session_id") REFERENCES "academic_sessions"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "exam_schedules" ADD CONSTRAINT "exam_schedules_academic_session_id_fkey" FOREIGN KEY ("academic_session_id") REFERENCES "academic_sessions"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "calculation_engines" ADD CONSTRAINT "calculation_engines_academic_session_id_fkey" FOREIGN KEY ("academic_session_id") REFERENCES "academic_sessions"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fee_structures" ADD CONSTRAINT "fee_structures_academic_session_id_fkey" FOREIGN KEY ("academic_session_id") REFERENCES "academic_sessions"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fee_invoices" ADD CONSTRAINT "fee_invoices_academic_session_id_fkey" FOREIGN KEY ("academic_session_id") REFERENCES "academic_sessions"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cce_assessments" ADD CONSTRAINT "cce_assessments_academic_session_id_fkey" FOREIGN KEY ("academic_session_id") REFERENCES "academic_sessions"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fee_concessions" ADD CONSTRAINT "fee_concessions_academic_session_id_fkey" FOREIGN KEY ("academic_session_id") REFERENCES "academic_sessions"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fee_installment_plans" ADD CONSTRAINT "fee_installment_plans_academic_session_id_fkey" FOREIGN KEY ("academic_session_id") REFERENCES "academic_sessions"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "academic_sessions" ADD CONSTRAINT "academic_sessions_institution_id_fkey" FOREIGN KEY ("institution_id") REFERENCES "institutions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "academic_terms" ADD CONSTRAINT "academic_terms_institution_id_fkey" FOREIGN KEY ("institution_id") REFERENCES "institutions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "academic_terms" ADD CONSTRAINT "academic_terms_session_id_fkey" FOREIGN KEY ("session_id") REFERENCES "academic_sessions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "academic_calendar_days" ADD CONSTRAINT "academic_calendar_days_institution_id_fkey" FOREIGN KEY ("institution_id") REFERENCES "institutions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "academic_calendar_days" ADD CONSTRAINT "academic_calendar_days_session_id_fkey" FOREIGN KEY ("session_id") REFERENCES "academic_sessions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- At most one current session per institution.
CREATE UNIQUE INDEX "academic_sessions_one_current_per_institution"
    ON "academic_sessions" ("institution_id") WHERE "is_current";

-- Dates run forwards; terms and calendar days are checked against their session in the API.
ALTER TABLE "academic_sessions" ADD CONSTRAINT "academic_sessions_dates_check" CHECK ("end_date" > "start_date");
ALTER TABLE "academic_terms" ADD CONSTRAINT "academic_terms_dates_check" CHECK ("end_date" >= "start_date");
ALTER TABLE "academic_sessions" ADD CONSTRAINT "academic_sessions_weekly_off_days_check"
    CHECK ("weekly_off_days" <@ ARRAY[0, 1, 2, 3, 4, 5, 6]);
