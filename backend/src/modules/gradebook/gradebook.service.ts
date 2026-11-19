import type { CceTermType } from '@prisma/client';
import { prisma } from '../../config/database.js';
import { getTenantPrisma } from '../../lib/prisma-tenant.js';
import { BadRequestError, NotFoundError } from '../../utils/errors.js';
import { assertDateOpen, assertSessionOpen } from '../academic-sessions/locks.js';

/** CBSE CCE grade bands for a percentage (0–100). */
export function cbseGrade(percent: number): string {
  if (percent >= 91) return 'A1';
  if (percent >= 81) return 'A2';
  if (percent >= 71) return 'B1';
  if (percent >= 61) return 'B2';
  if (percent >= 51) return 'C1';
  if (percent >= 41) return 'C2';
  if (percent >= 33) return 'D';
  return 'E';
}

export const gradebookService = {
  async createAssessment(institutionId: string, data: { sectionId: string; subjectName: string; name: string; termType: CceTermType; maxMarks?: number | string; weightage?: number; conductedOn?: string }) {
    const db = getTenantPrisma(institutionId);
    await assertDateOpen(institutionId, data.conductedOn ?? new Date(), 'assessments');
    return db.cceAssessment.create({
      data: {
        institutionId,
        sectionId: data.sectionId,
        subjectName: data.subjectName,
        name: data.name,
        termType: data.termType,
        maxMarks: data.maxMarks != null ? String(data.maxMarks) : '100',
        weightage: data.weightage ?? 100,
        conductedOn: data.conductedOn ? new Date(data.conductedOn) : null,
      },
    });
  },

  async listAssessments(institutionId: string, filters: { sectionId?: string; termType?: CceTermType } = {}) {
    const db = getTenantPrisma(institutionId);
    return db.cceAssessment.findMany({
      where: { ...(filters.sectionId ? { sectionId: filters.sectionId } : {}), ...(filters.termType ? { termType: filters.termType } : {}) },
      orderBy: { createdAt: 'desc' },
      include: { _count: { select: { marks: true } } },
    });
  },

  /** Enter (or update) a single student's mark; grade auto-computed against assessment maxMarks. */
  async enterMark(institutionId: string, data: { assessmentId: string; studentId: string; marksObtained: number | string; remarks?: string }) {
    const db = getTenantPrisma(institutionId);
    const assessment = await db.cceAssessment.findFirst({ where: { id: data.assessmentId }, select: { id: true, maxMarks: true, status: true, academicSessionId: true } });
    if (!assessment) throw new NotFoundError('Assessment not found');
    await assertSessionOpen(assessment.academicSessionId, 'marks');

    const obtained = Number(data.marksObtained);
    const max = Number(assessment.maxMarks) || 100;
    const grade = cbseGrade((obtained / max) * 100);

    return db.cceMark.upsert({
      where: { assessmentId_studentId: { assessmentId: data.assessmentId, studentId: data.studentId } },
      update: { marksObtained: String(obtained), grade, remarks: data.remarks ?? null },
      create: {
        institutionId,
        assessmentId: data.assessmentId,
        studentId: data.studentId,
        marksObtained: String(obtained),
        grade,
        remarks: data.remarks ?? null,
      },
    });
  },

  /**
   * Bulk mark entry for one assessment, as ONE statement. It used to save each mark
   * separately (two queries per student), so a class of 42 took 84 round trips and
   * the H8 result-day test measured P95 1.7 s. Marks for students outside this
   * institution are skipped. If a student appears twice, the last entry wins.
   * Returns the number of marks saved.
   */
  async bulkEnterMarks(institutionId: string, assessmentId: string, marks: Array<{ studentId: string; marksObtained: number | string; remarks?: string }>) {
    const db = getTenantPrisma(institutionId);
    const assessment = await db.cceAssessment.findFirst({ where: { id: assessmentId }, select: { id: true, maxMarks: true, academicSessionId: true } });
    if (!assessment) throw new NotFoundError('Assessment not found');
    await assertSessionOpen(assessment.academicSessionId, 'marks');
    const max = Number(assessment.maxMarks) || 100;

    const byStudent = new Map<string, { marks: number; remarks: string | null }>();
    for (const m of marks) {
      const obtained = Number(m.marksObtained);
      if (typeof m.studentId !== 'string' || !Number.isFinite(obtained)) {
        throw new BadRequestError('Each mark needs a studentId and a numeric marksObtained');
      }
      byStudent.set(m.studentId, { marks: obtained, remarks: m.remarks ?? null });
    }
    if (byStudent.size === 0) return { saved: 0 };

    const ids = [...byStudent.keys()];
    const values = [...byStudent.values()];
    const saved = await prisma.$executeRaw`
      INSERT INTO cce_marks (id, institution_id, assessment_id, student_id, marks_obtained, grade, remarks, created_at, updated_at)
      SELECT gen_random_uuid()::text, ${institutionId}, ${assessment.id}, s.student_id, s.marks, s.grade, s.remarks, now(), now()
      FROM unnest(${ids}::text[], ${values.map((v) => String(v.marks))}::numeric[], ${values.map((v) => cbseGrade((v.marks / max) * 100))}::text[], ${values.map((v) => v.remarks)}::text[])
        AS s(student_id, marks, grade, remarks)
      WHERE EXISTS (SELECT 1 FROM students st WHERE st.id = s.student_id AND st.institution_id = ${institutionId})
      ON CONFLICT (assessment_id, student_id) DO UPDATE
        SET marks_obtained = EXCLUDED.marks_obtained, grade = EXCLUDED.grade, remarks = EXCLUDED.remarks, updated_at = now()`;
    return { saved };
  },

  async listMarks(institutionId: string, assessmentId: string) {
    const db = getTenantPrisma(institutionId);
    return db.cceMark.findMany({ where: { assessmentId }, orderBy: { studentId: 'asc' } });
  },

  /**
   * Report card for one student in a section: weighted percentage per subject
   * across all assessments + an overall CBSE grade per subject.
   */
  async getReportCard(institutionId: string, sectionId: string, studentId: string) {
    const db = getTenantPrisma(institutionId);
    const assessments = await db.cceAssessment.findMany({ where: { sectionId }, select: { id: true, subjectName: true, maxMarks: true, weightage: true, termType: true, name: true } });
    if (assessments.length === 0) return { studentId, subjects: [] };

    const marks = await db.cceMark.findMany({ where: { studentId, assessmentId: { in: assessments.map((a) => a.id) } } });
    const markByAssessment = new Map(marks.map((m) => [m.assessmentId, m]));

    const bySubject = new Map<string, { obtained: number; weight: number; entries: Array<{ name: string; term: string; marks: number; max: number; grade: string | null }> }>();
    for (const a of assessments) {
      const mk = markByAssessment.get(a.id);
      if (!mk) continue;
      const obtained = Number(mk.marksObtained);
      const max = Number(a.maxMarks) || 100;
      const weight = a.weightage || 100;
      const cur = bySubject.get(a.subjectName) ?? { obtained: 0, weight: 0, entries: [] };
      cur.obtained += (obtained / max) * weight;
      cur.weight += weight;
      cur.entries.push({ name: a.name, term: a.termType, marks: obtained, max, grade: mk.grade });
      bySubject.set(a.subjectName, cur);
    }

    const subjects = [...bySubject.entries()].map(([subjectName, v]) => {
      const percent = v.weight > 0 ? (v.obtained / v.weight) * 100 : 0;
      return { subjectName, percent: Math.round(percent * 100) / 100, grade: cbseGrade(percent), entries: v.entries };
    });
    const overall = subjects.length > 0 ? subjects.reduce((s, x) => s + x.percent, 0) / subjects.length : 0;
    return { studentId, sectionId, overallPercent: Math.round(overall * 100) / 100, overallGrade: cbseGrade(overall), subjects };
  },
};
