-- F4 Phase 1: mark guardian links the guardian sync made from a student's own
-- phone numbers, so the sync can remove them when a number changes.
ALTER TABLE "guardian_student_links" ADD COLUMN "from_student_record" BOOLEAN NOT NULL DEFAULT false;
