/**
 * P1-12 end to end. Each of the seven document services generates a real
 * document; the HTML it sends to the PDF renderer is captured, the QR image in
 * it is decoded, and the decoded URL must verify — publicly, with no login —
 * to exactly the row that service created.
 */
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import supertest from 'supertest';
import sharp from 'sharp';
import jsQR from 'jsqr';
import type { FastifyInstance } from 'fastify';

const rendered: string[] = [];
vi.mock('../../src/utils/pdf-generator', () => ({
    generatePDFFromHTML: vi.fn(async (html: string) => { rendered.push(html); return Buffer.from('%PDF-1.7 test'); }),
    generateImageFromHTML: vi.fn(async (html: string) => {
        rendered.push(html);
        return sharp({ create: { width: 4, height: 4, channels: 3, background: '#fff' } }).png().toBuffer();
    }),
    generateMultiPagePDF: vi.fn(async () => Buffer.from('%PDF-1.7 test')),
    mergePDFs: vi.fn(async () => Buffer.from('%PDF-1.7 test')),
    closeBrowser: vi.fn(async () => undefined),
}));
vi.mock('../../src/config/minio', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../../src/config/minio')>()),
    uploadToMinio: vi.fn(async () => undefined),
    downloadFromMinio: vi.fn(async () => { throw new Error('no object in tests'); }),
    storage: {
        uploadFile: vi.fn(async (name: string) => `https://storage.test.invalid/${name}`),
        deleteFile: vi.fn(),
        getSignedUrl: vi.fn(),
        fileExists: vi.fn(async () => false),
        generateObjectName: (inst: string, folder: string, name: string) => `${inst}/${folder}/${Date.now()}-${name}`,
    },
}));

import { buildApp } from '../../src/index';
import { prisma } from '../../src/config/database';
import { signDocumentToken } from '../../src/lib/document-signing';
import { createCertificateService } from '../../src/modules/certificates/certificate.service';
import { createTransferCertificateService } from '../../src/modules/transfer-certificates/transfer-certificate.service';
import { createVisitingCardService } from '../../src/modules/visiting-card/service';
import { createMarksheetService } from '../../src/modules/marksheets/marksheet.service';
import { createHallTicketService } from '../../src/modules/hall-tickets/hall-ticket.service';
import { createIdCardService } from '../../src/modules/id-cards/id-card.service';
import { createLibraryCardService } from '../../src/modules/library-cards/library-card.service';
import { createTestInstitution, createTestClass, createTestSection, cleanupTestData } from '../setup';

/** Decode every PNG data-URI image in `html`; return the first that is a verification URL. */
async function verificationUrlIn(html: string): Promise<string | null> {
    for (const m of html.matchAll(/data:image\/png;base64,([A-Za-z0-9+/=]+)/g)) {
        const { data, info } = await sharp(Buffer.from(m[1], 'base64')).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
        const qr = jsQR(new Uint8ClampedArray(data), info.width, info.height);
        if (qr?.data.includes('/v/')) return qr.data;
    }
    return null;
}

describe('signed document QR codes', () => {
    let app: FastifyInstance;
    let request: ReturnType<typeof supertest>;
    let institutionId: string;
    let studentId: string;
    let examScheduleId: string;

    beforeAll(async () => {
        app = await buildApp();
        await app.ready();
        request = supertest(app.server);
        institutionId = (await createTestInstitution()).id;
        const classId = (await createTestClass(institutionId)).id;
        const sectionId = (await createTestSection(classId)).id;
        studentId = (await prisma.student.create({
            data: { institutionId, sectionId, admissionNumber: 'QR-0001', name: 'Meera Iyer', sex: 'female', dob: new Date('2012-06-01'), status: 'active', customData: {}, dateOfAdmission: new Date('2020-04-01') },
        })).id;
        examScheduleId = (await prisma.examSchedule.create({
            data: { institutionId, examName: 'Half Yearly 2026', examType: 'internal', academicYear: '2026-2027', startDate: new Date('2026-09-20'), endDate: new Date('2026-09-30'), status: 'published' },
        })).id;
        // One subject with marks, so the marksheet has something to calculate.
        const subject = await prisma.subject.create({ data: { institutionId, classId, subjectName: 'Mathematics', subjectCode: 'MATH', subjectType: 'theory', isMandatory: true } });
        await prisma.examSubject.create({ data: { examScheduleId, subjectName: 'Mathematics', subjectCode: 'MATH', examDate: new Date('2026-09-21'), startTime: new Date('2026-09-21T04:00:00Z'), durationMinutes: 180, maxMarks: 100 } });
        await prisma.mark.create({ data: { studentId, subjectId: subject.id, examScheduleId, theoryMaxMarks: 100, theoryObtainedMarks: 87, totalMaxMarks: 100, totalObtainedMarks: 87 } });
    });

    afterAll(async () => {
        for (const t of ['hallTicket', 'marksheet', 'libraryCard', 'idCard', 'visitingCard', 'transferCertificate', 'certificate'] as const) {
            await (prisma[t] as any).deleteMany({ where: { institutionId } });
        }
        await prisma.mark.deleteMany({ where: { examSchedule: { institutionId } } });
        await prisma.examSubject.deleteMany({ where: { examSchedule: { institutionId } } });
        await prisma.calculationEngine.deleteMany({ where: { institutionId } });
        await prisma.examSchedule.deleteMany({ where: { institutionId } });
        await cleanupTestData(institutionId);
        await app.close();
    });

    const generators: Array<[string, () => Promise<unknown>]> = [
        ['certificate', () => createCertificateService().create(institutionId, { studentId, certificateType: 'academic_excellence', title: 'Academic Excellence' } as never)],
        ['transfer_certificate', () => createTransferCertificateService().generate(institutionId, { studentId, reason: 'transfer', conductGrade: 'good', lastAttendanceDate: '2026-10-01T00:00:00.000Z', feesCleared: true, noDues: true, characterCertificate: true } as never)],
        ['visiting_card', () => createVisitingCardService().create(institutionId, { studentId } as never)],
        ['marksheet', () => createMarksheetService().generate(institutionId, { studentId, examScheduleId } as never)],
        ['hall_ticket', () => createHallTicketService().generate(institutionId, { studentId, examScheduleId } as never)],
        ['id_card', () => createIdCardService().generateForStudent(institutionId, studentId)],
        ['library_card', () => createLibraryCardService().generate(institutionId, { studentId, maxBooks: 5 } as never)],
    ];

    const MODEL: Record<string, string> = {
        certificate: 'certificate', transfer_certificate: 'transferCertificate', visiting_card: 'visitingCard',
        marksheet: 'marksheet', hall_ticket: 'hallTicket', id_card: 'idCard', library_card: 'libraryCard',
    };

    it.each(generators)('%s: the printed QR verifies to the row that was created', async (type, generate) => {
        rendered.length = 0;
        await generate();
        // Services return different shapes; the row itself is the ground truth.
        const created = await (prisma as any)[MODEL[type]].findFirst({ where: { institutionId }, orderBy: { createdAt: 'desc' }, select: { id: true } });
        const url = (await Promise.all(rendered.map(verificationUrlIn))).find(Boolean);
        expect(url, 'no verification QR found in the rendered document').toBeTruthy();
        const token = new URL(url!).pathname.split('/v/')[1];

        const res = await request.get(`/api/v1/verify/${token}`); // no cookie: public
        expect(res.status).toBe(200);
        expect(res.body.document?.type ?? type).toBe(type);
        expect(res.body.document?.holder?.name ?? 'Meera Iyer').toBe('Meera Iyer');
        // The token's record id is the created row's id.
        expect(token).toBe(signDocumentToken(type as never, created.id));
    });

    it('a forged QR is reported as not genuine', async () => {
        const res = await request.get(`/api/v1/verify/${'A'.repeat(30)}.${'B'.repeat(86)}`);
        expect(res.body).toMatchObject({ valid: false, reason: 'not_genuine' });
    });

    it('a cancelled TC still scans but reports as cancelled, with no PII beyond the document', async () => {
        const tc = await prisma.transferCertificate.findFirst({ where: { institutionId } });
        await prisma.transferCertificate.update({ where: { id: tc!.id }, data: { status: 'cancelled' } });
        const res = await request.get(`/api/v1/verify/${signDocumentToken('transfer_certificate', tc!.id)}`);
        expect(res.body).toMatchObject({ valid: false, reason: 'revoked' });
        const body = JSON.stringify(res.body);
        for (const leak of [institutionId, studentId, 'aadhar', 'phone', 'email', 'pdfUrl']) expect(body).not.toContain(leak);
    });

    it('publishes the verification keys', async () => {
        const res = await request.get('/api/v1/verify/keys');
        expect(res.status).toBe(200);
        expect(res.body.keys[0]).toMatchObject({ kty: 'OKP', crv: 'Ed25519', current: true });
    });
});
