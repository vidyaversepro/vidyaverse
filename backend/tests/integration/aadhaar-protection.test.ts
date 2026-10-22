/**
 * P0-1 end to end: the real Prisma client against a real Postgres, through the
 * real HTTP routes. Asserts on what is actually in the table (raw SQL), not on
 * what the ORM reports, because the ORM is what the middleware rewrites.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import supertest from 'supertest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../../src/index';
import { prisma } from '../../src/config/database';
import { getTenantPrisma } from '../../src/lib/prisma-tenant';
import { checkDuplicates } from '../../src/modules/student/duplicateDetection';
import {
    createTestInstitution, createTestUser, createTestSession, createTestClass, createTestSection, cleanupTestData,
} from '../setup';

const AADHAAR = '234567890123';
const MASKED = 'XXXX XXXX 0123';

interface RawRow { aadhar_number: string | null; aadhaar_ciphertext: string | null; aadhaar_hash: string | null; aadhaar_last4: string | null }

async function rawRow(id: string): Promise<RawRow> {
    const rows = await prisma.$queryRaw<RawRow[]>`
        SELECT aadhar_number, aadhaar_ciphertext, aadhaar_hash, aadhaar_last4 FROM students WHERE id = ${id}`;
    return rows[0];
}

describe('Aadhaar protection (P0-1)', () => {
    let app: FastifyInstance;
    let request: ReturnType<typeof supertest>;
    let institutionId: string;
    let sectionId: string;
    let adminCookie: string;
    let teacherCookie: string;
    let studentId: string;

    beforeAll(async () => {
        app = await buildApp();
        await app.ready();
        request = supertest(app.server);
        institutionId = (await createTestInstitution()).id;
        const admin = await createTestUser(institutionId, 'school_admin');
        const teacher = await createTestUser(institutionId, 'teacher');
        sectionId = (await createTestSection((await createTestClass(institutionId)).id)).id;
        adminCookie = (await createTestSession(admin.id)).cookie;
        teacherCookie = (await createTestSession(teacher.id)).cookie;
    });

    afterAll(async () => {
        await prisma.auditLog.deleteMany({ where: { institutionId } });
        await cleanupTestData(institutionId);
        await app.close();
    });

    it('stores only ciphertext, a keyed hash and the last four digits', async () => {
        const res = await request.post('/api/v1/student').set('Cookie', adminCookie).set('x-institution-id', institutionId).send({
            institutionId, sectionId, admissionNumber: `AAD${Date.now()}`, name: 'Aadhaar Test', sex: 'female', dob: '2012-04-01',
            aadharNumber: AADHAAR,
        });
        expect(res.status).toBe(201);
        studentId = res.body.data.id;

        const row = await rawRow(studentId);
        expect(row.aadhar_number).toBeNull();
        expect(row.aadhaar_ciphertext).toMatch(/^v1\./);
        expect(row.aadhaar_ciphertext).not.toContain(AADHAAR);
        expect(row.aadhaar_hash).toMatch(/^[0-9a-f]{64}$/);
        expect(row.aadhaar_last4).toBe('0123');
        // and the create response itself was masked
        expect(res.body.data.aadharNumber).toBe(MASKED);
    });

    it('returns only the masked form from the API, with no ciphertext or hash', async () => {
        const res = await request.get(`/api/v1/student/${studentId}`).set('Cookie', adminCookie).set('x-institution-id', institutionId);
        expect(res.status).toBe(200);
        expect(res.body.data.aadharNumber).toBe(MASKED);
        expect(JSON.stringify(res.body)).not.toContain(AADHAAR);
        expect(res.body.data).not.toHaveProperty('aadhaarCiphertext');
        expect(res.body.data).not.toHaveProperty('aadhaarHash');

        const list = await request.get(`/api/v1/student?sectionId=${sectionId}`).set('Cookie', adminCookie).set('x-institution-id', institutionId);
        expect(list.status).toBe(200);
        expect(JSON.stringify(list.body)).not.toContain(AADHAAR);
        expect(JSON.stringify(list.body)).not.toContain('v1.');
    });

    it('masks through nested includes, the tenant client and transactions', async () => {
        const section = await prisma.section.findUnique({ where: { id: sectionId }, include: { students: true } });
        expect(section!.students[0].aadharNumber).toBe(MASKED);
        expect(section!.students[0]).not.toHaveProperty('aadhaarCiphertext');

        const viaTenant = await getTenantPrisma(institutionId).student.findMany({ where: { id: studentId } });
        expect(viaTenant[0].aadharNumber).toBe(MASKED);

        const inTx = await prisma.$transaction((tx) => tx.student.findUnique({ where: { id: studentId } }));
        expect(inTx!.aadharNumber).toBe(MASKED);
    });

    it('saving a form that echoes the masked value leaves the stored number alone', async () => {
        const before = await rawRow(studentId);
        const res = await request.patch(`/api/v1/student/${studentId}/save-tab`).set('Cookie', adminCookie).set('x-institution-id', institutionId)
            .send({ tab: 'personal', data: { name: 'Aadhaar Test Renamed', sex: 'female', aadharNumber: MASKED } });
        expect(res.status).toBe(200);
        const after = await rawRow(studentId);
        expect(after.aadhaar_ciphertext).toBe(before.aadhaar_ciphertext);
        expect(after.aadhaar_hash).toBe(before.aadhaar_hash);
    });

    it('a new number replaces the old one', async () => {
        const res = await request.patch(`/api/v1/student/${studentId}/save-tab`).set('Cookie', adminCookie).set('x-institution-id', institutionId)
            .send({ tab: 'personal', data: { aadharNumber: '345678901234' } });
        expect(res.status).toBe(200);
        expect((await rawRow(studentId)).aadhaar_last4).toBe('1234');
        await request.patch(`/api/v1/student/${studentId}/save-tab`).set('Cookie', adminCookie).set('x-institution-id', institutionId)
            .send({ tab: 'personal', data: { aadharNumber: AADHAAR } });
    });

    it('duplicate detection still matches, by blind index', async () => {
        const result = await checkDuplicates(institutionId, { aadharNumber: AADHAAR, name: 'Someone Else' });
        expect(result.matches.map((m) => m.studentId)).toContain(studentId);
        const miss = await checkDuplicates(institutionId, { aadharNumber: '999999999999', name: 'Someone Else' });
        expect(miss.matches.filter((m) => m.matchType === 'aadhar')).toHaveLength(0);
    });

    it('legacy plaintext rows are masked on read and encrypted by a re-save (the backfill path)', async () => {
        const legacy = await prisma.student.create({
            data: { institutionId, sectionId, admissionNumber: `LEG${Date.now()}`, name: 'Legacy Row', sex: 'male', dob: new Date('2011-01-01'), status: 'active', customData: {} },
        });
        await prisma.$executeRaw`UPDATE students SET aadhar_number = '456789012345' WHERE id = ${legacy.id}`;

        const read = await prisma.student.findUnique({ where: { id: legacy.id } });
        expect(read!.aadharNumber).toBe('XXXX XXXX 2345');
        expect((await checkDuplicates(institutionId, { aadharNumber: '456789012345', name: 'x' })).matches.map((m) => m.studentId)).toContain(legacy.id);

        const legacyRow = await prisma.$queryRaw<Array<{ aadhar_number: string }>>`SELECT aadhar_number FROM students WHERE id = ${legacy.id}`;
        await prisma.student.update({ where: { id: legacy.id }, data: { aadharNumber: legacyRow[0].aadhar_number } });
        const after = await rawRow(legacy.id);
        expect(after.aadhar_number).toBeNull();
        expect(after.aadhaar_last4).toBe('2345');
    });

    it('reveal: admin gets the number, no-store, and an audit row is written first', async () => {
        const res = await request.get(`/api/v1/student/${studentId}/aadhaar`).set('Cookie', adminCookie).set('x-institution-id', institutionId);
        expect(res.status).toBe(200);
        expect(res.body.data.aadharNumber).toBe(AADHAAR);
        expect(res.headers['cache-control']).toBe('no-store');
        const audit = await prisma.auditLog.findMany({ where: { action: 'student.aadhaar.reveal', entityId: studentId } });
        expect(audit).toHaveLength(1);
    });

    it('reveal: teachers are refused', async () => {
        const res = await request.get(`/api/v1/student/${studentId}/aadhaar`).set('Cookie', teacherCookie).set('x-institution-id', institutionId);
        expect(res.status).toBe(403);
    });

    it('reveal: another institution cannot reach this student', async () => {
        const other = await createTestInstitution();
        const otherAdmin = await createTestUser(other.id, 'school_admin');
        const cookie = (await createTestSession(otherAdmin.id)).cookie;
        const res = await request.get(`/api/v1/student/${studentId}/aadhaar`).set('Cookie', cookie).set('x-institution-id', other.id);
        expect(res.status).toBe(404);
        await cleanupTestData(other.id);
    });
});
