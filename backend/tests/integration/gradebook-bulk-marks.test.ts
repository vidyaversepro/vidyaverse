/**
 * Bulk CCE mark entry is one INSERT … ON CONFLICT statement (H8: the old loop
 * made 84 queries for a class of 42 and missed the 1 s write target).
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../../src/index';
import { prisma } from '../../src/config/database';
import {
    createTestInstitution, createTestUser, createTestSession, createTestClass, createTestSection, createTestStudent, cleanupTestData,
} from '../setup';

describe('POST /api/v1/gradebook/assessments/:id/marks (bulk)', () => {
    let app: FastifyInstance;
    let institutionId: string;
    let otherInstitutionId: string;
    let cookie: string;
    let assessmentId: string;
    let studentIds: string[];
    let outsiderId: string;

    beforeAll(async () => {
        app = (await buildApp()) as unknown as FastifyInstance;
        await app.ready();
        institutionId = (await createTestInstitution()).id;
        await prisma.institution.update({ where: { id: institutionId }, data: { subscriptionTier: 'professional' } });
        const section = await createTestSection((await createTestClass(institutionId)).id);
        studentIds = [];
        for (let i = 0; i < 3; i++) studentIds.push((await createTestStudent(institutionId, section.id)).id);

        otherInstitutionId = (await createTestInstitution()).id;
        const otherSection = await createTestSection((await createTestClass(otherInstitutionId)).id);
        outsiderId = (await createTestStudent(otherInstitutionId, otherSection.id)).id;

        const teacher = await createTestUser(institutionId, 'teacher');
        cookie = (await createTestSession(teacher.id)).cookie.split(';')[0];
        assessmentId = (await prisma.cceAssessment.create({
            data: { institutionId, sectionId: section.id, subjectName: 'Science', name: 'FA1 Science', termType: 'FA1', maxMarks: '20' },
        })).id;
    });

    afterAll(async () => {
        await cleanupTestData(institutionId);
        await cleanupTestData(otherInstitutionId);
        await app.close();
    });

    const save = (marks: unknown[]) => app.inject({
        method: 'POST', url: `/api/v1/gradebook/assessments/${assessmentId}/marks`,
        headers: { cookie, 'x-institution-id': institutionId }, payload: { marks },
    });
    const stored = () => prisma.cceMark.findMany({ where: { assessmentId }, orderBy: { studentId: 'asc' } });

    it('saves every mark with its CBSE grade', async () => {
        const res = await save(studentIds.map((studentId, i) => ({ studentId, marksObtained: [19, 13, 5][i] })));
        expect(res.statusCode).toBe(201);
        expect(res.json().data).toEqual({ saved: 3 });
        const rows = await stored();
        const byStudent = new Map(rows.map((r) => [r.studentId, r]));
        expect(byStudent.get(studentIds[0])?.grade).toBe('A1'); // 95 %
        expect(byStudent.get(studentIds[1])?.grade).toBe('B2'); // 65 %
        expect(byStudent.get(studentIds[2])?.grade).toBe('E');  // 25 %
        expect(rows.every((r) => r.institutionId === institutionId)).toBe(true);
    });

    it('updates marks on a second save instead of duplicating them; the last duplicate wins', async () => {
        const res = await save([
            { studentId: studentIds[2], marksObtained: 10, remarks: 'first' },
            { studentId: studentIds[2], marksObtained: 17, remarks: 'retest' },
        ]);
        expect(res.statusCode).toBe(201);
        const rows = await stored();
        expect(rows).toHaveLength(3);
        const mark = rows.find((r) => r.studentId === studentIds[2]);
        expect(Number(mark?.marksObtained)).toBe(17);
        expect(mark?.grade).toBe('A2'); // 85 %
        expect(mark?.remarks).toBe('retest');
    });

    it("skips another school's student", async () => {
        const res = await save([{ studentId: outsiderId, marksObtained: 20 }, { studentId: studentIds[0], marksObtained: 18 }]);
        expect(res.json().data).toEqual({ saved: 1 });
        expect(await prisma.cceMark.count({ where: { studentId: outsiderId } })).toBe(0);
    });

    it('refuses a non-numeric mark without saving anything', async () => {
        const before = await stored();
        const res = await save([{ studentId: studentIds[0], marksObtained: 3 }, { studentId: studentIds[1], marksObtained: 'abc' }]);
        expect(res.statusCode).toBe(400);
        expect(await stored()).toEqual(before);
    });

    it('404s for an assessment of another school', async () => {
        const res = await app.inject({
            method: 'POST', url: '/api/v1/gradebook/assessments/00000000-0000-0000-0000-000000000000/marks',
            headers: { cookie, 'x-institution-id': institutionId }, payload: { marks: [{ studentId: studentIds[0], marksObtained: 1 }] },
        });
        expect(res.statusCode).toBe(404);
    });
});
