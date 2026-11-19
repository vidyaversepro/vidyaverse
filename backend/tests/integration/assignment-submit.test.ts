/**
 * F4 Phase 0: a homework submission is only accepted for a student of this
 * school who is in the assignment's section. The student id comes from the
 * request body (staff record submissions for students).
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import supertest from 'supertest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../../src/index';
import { prisma } from '../../src/config/database';
import {
    createTestInstitution, createTestUser, createTestSession, createTestClass, createTestSection,
    createTestStudent, cleanupTestData,
} from '../setup';

describe('assignment submit checks the student', () => {
    let app: FastifyInstance;
    let request: ReturnType<typeof supertest>;
    let institutionId: string;
    let otherInstitutionId: string;
    let cookie: string;
    let assignmentId: string;
    let inSection: string;
    let otherSection: string;
    let otherSchool: string;

    beforeAll(async () => {
        app = await buildApp();
        await app.ready();
        request = supertest(app.server);

        institutionId = (await createTestInstitution()).id;
        otherInstitutionId = (await createTestInstitution()).id;
        for (const id of [institutionId, otherInstitutionId]) {
            await prisma.institution.update({ where: { id }, data: { subscriptionTier: 'enterprise', subscriptionStatus: 'active' } });
        }
        const cls = await createTestClass(institutionId);
        const a = await createTestSection(cls.id, 'A');
        const b = await createTestSection(cls.id, 'B');
        inSection = (await createTestStudent(institutionId, a.id)).id;
        otherSection = (await createTestStudent(institutionId, b.id)).id;
        const otherA = await createTestSection((await createTestClass(otherInstitutionId)).id, 'A');
        otherSchool = (await createTestStudent(otherInstitutionId, otherA.id)).id;

        cookie = (await createTestSession((await createTestUser(institutionId, 'school_admin')).id)).cookie;
        const created = await request.post('/api/v1/assignments').set('Cookie', cookie).set('x-institution-id', institutionId)
            .send({ sectionId: a.id, subjectName: 'Science', title: 'Chapter 1 questions', publish: true });
        expect(created.status).toBe(201);
        assignmentId = created.body.data.id;
    }, 120_000);

    afterAll(async () => {
        await prisma.assignmentSubmission.deleteMany({ where: { institutionId } });
        await prisma.assignment.deleteMany({ where: { institutionId } });
        await cleanupTestData(institutionId);
        await cleanupTestData(otherInstitutionId);
        await app.close();
    }, 60_000);

    const submit = (studentId: string) => request.post(`/api/v1/assignments/${assignmentId}/submit`)
        .set('Cookie', cookie).set('x-institution-id', institutionId).send({ studentId, content: 'Done' });

    it('accepts a student in the section', async () => {
        const res = await submit(inSection);
        expect(res.status).toBe(201);
        expect(res.body.data.studentId).toBe(inSection);
    });

    it('refuses a student in another section', async () => {
        const res = await submit(otherSection);
        expect(res.status).toBe(422);
        expect(res.body.error?.code).toBe('VALIDATION_ERROR');
    });

    it("refuses another school's student, and writes nothing", async () => {
        const res = await submit(otherSchool);
        expect(res.status).toBe(404);
        expect(await prisma.assignmentSubmission.count({ where: { studentId: otherSchool } })).toBe(0);
    });
});
