/**
 * F1 locks: a closed session refuses marks, attendance, invoices and fee
 * structures with 409 SESSION_CLOSED; payments still go through; reopening
 * lifts the lock.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { prisma } from '../../src/config/database';
import { clearSessionCache } from '../../src/modules/academic-sessions/resolve';
import { gradebookService } from '../../src/modules/gradebook/gradebook.service';
import { marksheetService } from '../../src/modules/marksheets/marksheet.service';
import { attendanceService } from '../../src/modules/attendance/attendance.service';
import { paymentsService } from '../../src/modules/payments/payments.service';
import { ConflictError } from '../../src/utils/errors';
import {
    createTestInstitution, createTestUser, createTestClass, createTestSection, createTestStudent, cleanupTestData,
} from '../setup';

const closed = { name: 'ConflictError', code: 'SESSION_CLOSED' };

describe('closed academic sessions are locked', () => {
    let institutionId: string;
    let otherInstitutionId: string;
    let userId: string;
    let classId: string;
    let sectionId: string;
    let studentId: string;
    let sessionId: string;
    let assessmentId: string;
    let examId: string;
    let subjectId: string;
    let structureId: string;
    let invoiceId: string;

    const setStatus = async (status: 'active' | 'closed') => {
        await prisma.academicSession.update({ where: { id: sessionId }, data: { status } });
        clearSessionCache();
    };

    beforeAll(async () => {
        institutionId = (await createTestInstitution()).id;
        otherInstitutionId = (await createTestInstitution()).id;
        userId = (await createTestUser(institutionId, 'teacher')).id;
        classId = (await createTestClass(institutionId)).id;
        sectionId = (await createTestSection(classId)).id;
        studentId = (await createTestStudent(institutionId, sectionId)).id;
        sessionId = (await prisma.academicSession.create({
            data: { institutionId, name: '2024-2025', startDate: new Date('2024-04-01'), endDate: new Date('2025-03-31'), status: 'active' },
        })).id;
        clearSessionCache();
        assessmentId = (await gradebookService.createAssessment(institutionId, {
            sectionId, subjectName: 'Science', name: 'FA1', termType: 'FA1', maxMarks: 20, conductedOn: '2024-07-15',
        })).id;
        examId = (await prisma.examSchedule.create({
            data: { institutionId, examName: 'Half yearly', academicYear: '2024-25', startDate: new Date('2024-09-20'), endDate: new Date('2024-09-30') },
        })).id;
        subjectId = (await prisma.subject.create({ data: { institutionId, classId, subjectName: 'Science' } })).id;
        structureId = (await paymentsService.createFeeStructure(institutionId, {
            academicYear: '2024-25', name: 'Tuition', category: 'tuition', amount: 1000, frequency: 'monthly',
        } as never)).id;
        invoiceId = (await paymentsService.createInvoice(institutionId, { studentId, feeStructureId: structureId, amount: 1000, dueDate: '2024-06-10' } as never)).id;
    }, 60_000);

    afterAll(async () => {
        await prisma.feePayment.deleteMany({ where: { institutionId } });
        await prisma.feeInvoice.deleteMany({ where: { institutionId } });
        await prisma.feeStructure.deleteMany({ where: { institutionId } });
        await prisma.cceMark.deleteMany({ where: { institutionId } });
        await prisma.cceAssessment.deleteMany({ where: { institutionId } });
        await prisma.mark.deleteMany({ where: { examScheduleId: examId } });
        await cleanupTestData(institutionId);
        await cleanupTestData(otherInstitutionId);
    });

    it('links everything it created to the 2024 session', async () => {
        const [a, e, f, i] = await Promise.all([
            prisma.cceAssessment.findUniqueOrThrow({ where: { id: assessmentId } }),
            prisma.examSchedule.findUniqueOrThrow({ where: { id: examId } }),
            prisma.feeStructure.findUniqueOrThrow({ where: { id: structureId } }),
            prisma.feeInvoice.findUniqueOrThrow({ where: { id: invoiceId } }),
        ]);
        expect([a, e, f, i].map((r) => r.academicSessionId)).toEqual([sessionId, sessionId, sessionId, sessionId]);
    });

    it('refuses every locked write once the session is closed', async () => {
        await setStatus('closed');
        await expect(gradebookService.enterMark(institutionId, { assessmentId, studentId, marksObtained: 15 })).rejects.toMatchObject(closed);
        await expect(gradebookService.bulkEnterMarks(institutionId, assessmentId, [{ studentId, marksObtained: 15 }])).rejects.toMatchObject(closed);
        await expect(gradebookService.createAssessment(institutionId, {
            sectionId, subjectName: 'Maths', name: 'FA2', termType: 'FA2', conductedOn: '2024-10-01',
        })).rejects.toMatchObject(closed);
        await expect(marksheetService.enterMark(institutionId, { studentId, examScheduleId: examId, subjectId, marksObtained: 70 })).rejects.toMatchObject(closed);
        await expect(marksheetService.enterMarksBulk(institutionId, {
            examScheduleId: examId, subjectId, entries: [{ studentId, marksObtained: 70 }],
        } as never)).rejects.toMatchObject(closed);
        await expect(attendanceService.createSession(institutionId, userId, {
            classId, sectionId, date: '2024-08-05', type: 'class', startTime: '09:00',
        })).rejects.toMatchObject(closed);
        await expect(paymentsService.createInvoice(institutionId, { studentId, feeStructureId: structureId, amount: 500, dueDate: '2025-07-01' } as never))
            .rejects.toMatchObject(closed);
        await expect(paymentsService.createInvoice(institutionId, { studentId, amount: 500, dueDate: '2024-12-01' } as never)).rejects.toMatchObject(closed);
        await expect(paymentsService.createFeeStructure(institutionId, {
            academicYear: '2024-2025', name: 'Late', category: 'tuition', amount: 1, frequency: 'one_time',
        } as never)).rejects.toBeInstanceOf(ConflictError);
    });

    it('still records a payment against a closed session\'s invoice', async () => {
        const res = await paymentsService.markInvoicePaid({ institutionId, invoiceId, amount: 400, gatewayPaymentId: `pay_${Date.now()}` });
        expect(res).toMatchObject({ ok: true });
        const inv = await prisma.feeInvoice.findUniqueOrThrow({ where: { id: invoiceId } });
        expect(Number(inv.paidAmount)).toBe(400);
        expect(inv.status).toBe('partial');
    });

    it('leaves days outside every session, and other sessions, alone', async () => {
        const s = await attendanceService.createSession(institutionId, userId, {
            classId, sectionId, date: '2019-08-05', type: 'class', startTime: '09:00',
        });
        expect(s.id).toBeTruthy();
    });

    it('lifts the lock when the session is reopened', async () => {
        await setStatus('active');
        await expect(gradebookService.enterMark(institutionId, { assessmentId, studentId, marksObtained: 15 })).resolves.toBeTruthy();
        await expect(marksheetService.enterMark(institutionId, { studentId, examScheduleId: examId, subjectId, marksObtained: 70 })).resolves.toBeTruthy();
    });

    it("refuses marks for another school's exam (never checked before F1)", async () => {
        const foreignExam = await prisma.examSchedule.create({
            data: { institutionId: otherInstitutionId, examName: 'Theirs', startDate: new Date('2024-09-20'), endDate: new Date('2024-09-30') },
        });
        await expect(marksheetService.enterMark(institutionId, { studentId, examScheduleId: foreignExam.id, subjectId, marksObtained: 1 }))
            .rejects.toMatchObject({ name: 'NotFoundError' });
        await prisma.examSchedule.delete({ where: { id: foreignExam.id } });
    });
});
