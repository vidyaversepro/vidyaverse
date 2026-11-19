/**
 * F1: writes that carry an academic year (or create an invoice or CCE assessment)
 * get `academicSessionId` in the same statement (config/academic-session-link.ts),
 * and the linker catches what that misses.
 */
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { prisma } from '../../src/config/database';
import { linkAcademicSessions } from '../../src/modules/academic-sessions/linker';
import { clearSessionCache } from '../../src/modules/academic-sessions/resolve';
import { createTestInstitution, createTestClass, createTestSection, cleanupTestData } from '../setup';

describe('academic-session link', () => {
    let institutionId: string;
    let sectionId: string;

    beforeAll(async () => {
        institutionId = (await createTestInstitution()).id;
        sectionId = (await createTestSection((await createTestClass(institutionId)).id)).id;
    });
    beforeEach(() => clearSessionCache());
    afterAll(async () => {
        await prisma.feeInvoice.deleteMany({ where: { institutionId } });
        await prisma.feeStructure.deleteMany({ where: { institutionId } });
        await prisma.cceAssessment.deleteMany({ where: { institutionId } });
        await cleanupTestData(institutionId);
    });

    const sessions = () => prisma.academicSession.findMany({ where: { institutionId }, orderBy: { startDate: 'asc' } });
    const student = (academicYear?: string) => prisma.student.create({
        data: {
            customData: {}, institutionId, sectionId, name: 'Link Test', sex: 'female', dob: new Date('2012-05-05'), status: 'active',
            admissionNumber: `LNK${Math.random().toString(36).slice(2, 9)}`, ...(academicYear ? { academicYear } : {}),
        },
    });

    it('creates the session for a new year and links the row in the same write', async () => {
        const s = await student('2031-32');
        const all = await sessions();
        const y2031 = all.find((x) => x.startDate.getUTCFullYear() === 2031);
        expect(y2031).toMatchObject({ name: '2031-2032', status: 'active', isCurrent: false });
        expect(y2031?.startDate.toISOString().slice(0, 10)).toBe('2031-04-01');
        expect(y2031?.endDate.toISOString().slice(0, 10)).toBe('2032-03-31');
        expect(s.academicSessionId).toBe(y2031?.id);
    });

    it('reuses the session for every spelling of the same year', async () => {
        const a = await student('2031-2032');
        const b = await student('2031/32');
        expect(a.academicSessionId).toBeTruthy();
        expect(b.academicSessionId).toBe(a.academicSessionId);
        expect((await sessions()).filter((x) => x.startDate.getUTCFullYear() === 2031)).toHaveLength(1);
    });

    it('re-links on update and on updateMany scoped to the school', async () => {
        const s = await student('2031-32');
        const moved = await prisma.student.update({ where: { id: s.id }, data: { academicYear: '2032-33' } });
        const y2032 = (await sessions()).find((x) => x.startDate.getUTCFullYear() === 2032);
        expect(moved.academicSessionId).toBe(y2032?.id);

        await prisma.student.updateMany({ where: { institutionId, id: s.id }, data: { academicYear: '2031-32' } });
        const back = await prisma.student.findUniqueOrThrow({ where: { id: s.id } });
        expect(back.academicSessionId).toBe(s.academicSessionId);
    });

    it('links inside an interactive transaction without blocking it', async () => {
        const id = await prisma.$transaction(async (tx) => {
            const s = await tx.student.create({
                data: {
                    customData: {}, institutionId, sectionId, name: 'Tx', sex: 'male', dob: new Date('2012-01-01'), status: 'active',
                    admissionNumber: `TX${Math.random().toString(36).slice(2, 9)}`, academicYear: '2033-34',
                },
            });
            return s.id;
        }, { timeout: 8000 });
        const row = await prisma.student.findUniqueOrThrow({ where: { id } });
        expect(row.academicSessionId).toBe((await sessions()).find((x) => x.startDate.getUTCFullYear() === 2033)?.id);
    });

    it('gives an invoice its structure\'s session, or the session containing its due date', async () => {
        const fs = await prisma.feeStructure.create({
            data: { institutionId, name: 'Tuition', academicYear: '2031-32', amount: 1000, category: 'tuition', frequency: 'monthly' },
        });
        expect(fs.academicSessionId).toBeTruthy();
        const s = await student('2031-32');
        const base = { institutionId, studentId: s.id, amount: 1000, netAmount: 1000 };
        const fromStructure = await prisma.feeInvoice.create({
            data: { ...base, invoiceNumber: `L-${Date.now()}-1`, feeStructureId: fs.id, dueDate: new Date('2040-01-01') },
        });
        expect(fromStructure.academicSessionId).toBe(fs.academicSessionId);
        const byDate = await prisma.feeInvoice.create({
            data: { ...base, invoiceNumber: `L-${Date.now()}-2`, dueDate: new Date('2032-11-15') },
        });
        expect(byDate.academicSessionId).toBe((await sessions()).find((x) => x.startDate.getUTCFullYear() === 2032)?.id);
        const outside = await prisma.feeInvoice.create({
            data: { ...base, invoiceNumber: `L-${Date.now()}-3`, dueDate: new Date('2045-06-01') },
        });
        expect(outside.academicSessionId).toBeNull(); // a date never creates a session
    });

    it('gives a CCE assessment the session containing its date', async () => {
        const a = await prisma.cceAssessment.create({
            data: { institutionId, sectionId, subjectName: 'Maths', name: 'FA1', termType: 'FA1', maxMarks: '20', conductedOn: new Date('2031-07-10') },
        });
        expect(a.academicSessionId).toBe((await sessions()).find((x) => x.startDate.getUTCFullYear() === 2031)?.id);
    });

    it("puts a student created without a year in the school's current year, not the fixed column default", async () => {
        await prisma.institution.update({ where: { id: institutionId }, data: { academicYear: '2035-36' } });
        const s = await student();
        expect(s.academicYear).toBe('2035-36');
        const y2035 = (await sessions()).find((x) => x.startDate.getUTCFullYear() === 2035);
        expect(y2035?.name).toBe('2035-36'); // the school's own spelling
        expect(s.academicSessionId).toBe(y2035?.id);
    });

    it('filters invoices and fee structures by session', async () => {
        const { paymentsService } = await import('../../src/modules/payments/payments.service');
        const y2031 = (await sessions()).find((x) => x.startDate.getUTCFullYear() === 2031)!;
        const y2032 = (await sessions()).find((x) => x.startDate.getUTCFullYear() === 2032)!;
        const inv31 = await paymentsService.listInvoices(institutionId, { academicSessionId: y2031.id });
        const inv32 = await paymentsService.listInvoices(institutionId, { academicSessionId: y2032.id });
        expect(inv31.length).toBeGreaterThan(0);
        expect(inv31.every((i) => i.academicSessionId === y2031.id)).toBe(true);
        expect(inv32.every((i) => i.academicSessionId === y2032.id)).toBe(true);
        const fs31 = await paymentsService.listFeeStructures(institutionId, { academicSessionId: y2031.id });
        expect(fs31.map((f) => f.name)).toContain('Tuition');
        expect(await paymentsService.listFeeStructures(institutionId, { academicSessionId: y2032.id })).toHaveLength(0);
    });

    it('the linker fixes rows written around the extension, and a second run changes nothing', async () => {
        const s = await student('2031-32');
        await prisma.$executeRawUnsafe(`UPDATE students SET academic_year = '2034-35', academic_session_id = NULL WHERE id = $1`, s.id);
        const first = await linkAcademicSessions(prisma, { institutionId });
        expect(first.students).toBeGreaterThanOrEqual(1);
        const row = await prisma.student.findUniqueOrThrow({ where: { id: s.id } });
        expect(row.academicSessionId).toBe((await sessions()).find((x) => x.startDate.getUTCFullYear() === 2034)?.id);
        const second = await linkAcademicSessions(prisma, { institutionId });
        expect(Object.values(second).every((n) => n === 0)).toBe(true);
    });
});
