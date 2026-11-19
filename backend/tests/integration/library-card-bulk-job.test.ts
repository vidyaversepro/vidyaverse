/**
 * Bulk library cards run as a background job (bulk-job.ts). The route answers
 * at once with a job id; the worker body makes the cards and records progress;
 * the status route reports it, to this school only. Redis is mocked in tests,
 * so the queue is captured here and the worker body is called directly.
 */
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import supertest from 'supertest';
import type { FastifyInstance } from 'fastify';

const queued: unknown[] = [];
vi.mock('../../src/utils/job-queue', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../../src/utils/job-queue')>()),
    addJob: vi.fn(async (_queue: string, _name: string, data: unknown) => { queued.push(data); return { id: 'test' }; }),
}));
let pdfCalls = 0;
vi.mock('../../src/utils/pdf-generator', () => ({
    generatePDFFromHTML: vi.fn(async () => {
        // The second student's PDF fails, to check failures are counted, kept and worded.
        if (++pdfCalls === 2) throw new Error('Could not find Chrome (internal detail)');
        return Buffer.from('%PDF-1.7 test');
    }),
    generateImageFromHTML: vi.fn(async () => Buffer.from('')),
    generateMultiPagePDF: vi.fn(async () => Buffer.from('%PDF-1.7 test')),
    mergePDFs: vi.fn(async () => Buffer.from('%PDF-1.7 test')),
    closeBrowser: vi.fn(async () => undefined),
}));

import { buildApp } from '../../src/index';
import { env } from '../../src/config/env';
import { prisma } from '../../src/config/database';
import { runLibraryCardBulkJob, type LibraryCardBulkJobData } from '../../src/modules/library-cards/bulk-job';
import {
    createTestInstitution, createTestUser, createTestSession, createTestClass, createTestSection,
    createTestStudent, cleanupTestData,
} from '../setup';

describe('bulk library cards job', () => {
    let app: FastifyInstance;
    let request: ReturnType<typeof supertest>;
    let institutionId: string;
    let otherInstitutionId: string;
    let cookie: string;
    let otherCookie: string;
    let studentIds: string[];
    const originalLimit = env.RATE_LIMIT_PER_MINUTE;

    beforeAll(async () => {
        env.RATE_LIMIT_PER_MINUTE = 1_000_000;
        app = await buildApp();
        await app.ready();
        request = supertest(app.server);

        institutionId = (await createTestInstitution()).id;
        otherInstitutionId = (await createTestInstitution()).id;
        const section = await createTestSection((await createTestClass(institutionId)).id);
        studentIds = [];
        for (let i = 0; i < 3; i++) studentIds.push((await createTestStudent(institutionId, section.id)).id);
        cookie = (await createTestSession((await createTestUser(institutionId, 'school_admin')).id)).cookie;
        otherCookie = (await createTestSession((await createTestUser(otherInstitutionId, 'school_admin')).id)).cookie;
    }, 120_000);

    afterAll(async () => {
        env.RATE_LIMIT_PER_MINUTE = originalLimit;
        await cleanupTestData(institutionId);
        await cleanupTestData(otherInstitutionId);
        await app.close();
    }, 60_000);

    const as = (method: 'get' | 'post', url: string, c = cookie, inst = institutionId) =>
        request[method](url).set('Cookie', c).set('x-institution-id', inst);

    it('refuses an incomplete body with 422, not 500', async () => {
        const res = await as('post', '/api/v1/library-cards/generate/bulk').send({});
        expect(res.status).toBe(422);
        expect(res.body.error?.code).toBe('VALIDATION_ERROR');
    });

    it('queues the work, makes the cards and reports progress', async () => {
        const started = await as('post', '/api/v1/library-cards/generate/bulk').send({ studentIds });
        expect(started.status).toBe(202);
        const { jobId, total, status } = started.body.data;
        expect({ total, status }).toEqual({ total: 3, status: 'queued' });
        expect(queued).toHaveLength(1);
        expect(queued[0]).toMatchObject({ executionId: jobId, institutionId, studentIds });

        const before = await as('get', `/api/v1/library-cards/generate/bulk/${jobId}`);
        expect(before.status).toBe(200);
        expect(before.body.data).toMatchObject({ status: 'queued', processed: 0, total: 3 });

        await runLibraryCardBulkJob(queued[0] as LibraryCardBulkJobData);

        const after = await as('get', `/api/v1/library-cards/generate/bulk/${jobId}`);
        expect(after.body.data).toMatchObject({ status: 'completed', progress: 100, processed: 3, successful: 2, failed: 1 });
        // The renderer's own message stays in the log.
        expect(after.body.data.failures).toEqual([{ studentId: studentIds[1], error: 'Could not make the card PDF' }]);
        expect(await prisma.libraryCard.count({ where: { institutionId } })).toBe(2);

        // Running the same job again (a worker restart) adds no second card.
        await runLibraryCardBulkJob(queued[0] as LibraryCardBulkJobData);
        expect(await prisma.libraryCard.count({ where: { institutionId } })).toBe(3);
        expect(await prisma.libraryCard.groupBy({ by: ['studentId'], where: { institutionId } })).toHaveLength(3);
    });

    it("another school cannot read the job", async () => {
        const job = await prisma.jobExecution.findFirstOrThrow({ where: { institutionId } });
        const res = await as('get', `/api/v1/library-cards/generate/bulk/${job.id}`, otherCookie, otherInstitutionId);
        expect(res.status).toBe(404);
    });
});
