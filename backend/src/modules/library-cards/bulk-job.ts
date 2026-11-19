/**
 * Bulk library cards run as a background job. A section takes about two seconds
 * a card, so 40 students is over a minute: longer than the web client waits.
 *
 * POST /library-cards/generate/bulk records a JobExecution, queues the work and
 * answers at once with its id; the worker below makes the cards and updates the
 * row after every student; GET /library-cards/generate/bulk/:jobId reads it.
 * A job that runs twice (worker restart) is harmless: generate() hands back a
 * student's existing active card instead of making a second one.
 */
import { randomUUID } from 'node:crypto';
import type { Job } from 'bullmq';
import type { BulkGenerateLibraryCardsInput } from '@vidyaverse/shared-validation';
import { prisma } from '../../config/database.js';
import { getTenantPrisma } from '../../lib/prisma-tenant.js';
import { addJob, createWorker, QUEUE_NAMES } from '../../utils/job-queue.js';
import { AppError, NotFoundError } from '../../utils/errors.js';
import { logger } from '../../utils/logger.js';
import { createLibraryCardService } from './library-card.service.js';

export interface LibraryCardBulkJobData extends BulkGenerateLibraryCardsInput {
    executionId: string;
    institutionId: string;
}

const KIND = 'library_cards';
/** Failures kept on the job row; the rest are only counted. */
const MAX_FAILED_LISTED = 100;

export async function startLibraryCardBulkJob(
    institutionId: string,
    initiatedBy: string | undefined,
    data: BulkGenerateLibraryCardsInput,
) {
    const execution = await prisma.jobExecution.create({
        data: {
            jobId: `library-cards-${randomUUID()}`,
            jobType: 'bulk_pdf_generation',
            institutionId,
            initiatedBy,
            status: 'queued',
            totalItems: data.studentIds.length,
            resultData: { kind: KIND, failed: [] },
        },
    });

    try {
        await addJob<LibraryCardBulkJobData>(
            QUEUE_NAMES.LIBRARY_CARD_GENERATION,
            'generate-bulk',
            { ...data, executionId: execution.id, institutionId },
            { jobId: execution.jobId },
        );
    } catch (err) {
        logger.error({ err, executionId: execution.id }, 'Could not queue bulk library cards');
        await prisma.jobExecution.update({
            where: { id: execution.id },
            data: { status: 'failed', errorMessage: 'Queue unavailable', completedAt: new Date() },
        });
        throw new AppError(503, 'Card generation is not available right now. Please try again in a few minutes.', 'QUEUE_UNAVAILABLE');
    }

    return { jobId: execution.id, total: execution.totalItems, status: execution.status };
}

/** Worker body; exported for tests. */
export async function runLibraryCardBulkJob(data: LibraryCardBulkJobData) {
    const { executionId, institutionId, ...input } = data;
    const startedAt = new Date();
    await prisma.jobExecution.update({
        where: { id: executionId },
        data: { status: 'processing', startedAt },
    });

    const total = input.studentIds.length;
    const service = createLibraryCardService(getTenantPrisma(institutionId));
    try {
        const results = await service.generateBulk(institutionId, input, async ({ successful, failed }) => {
            const processed = successful + failed.length;
            await prisma.jobExecution.update({
                where: { id: executionId },
                data: {
                    processedItems: processed,
                    successfulItems: successful,
                    failedItems: failed.length,
                    progress: Math.round((processed / total) * 100),
                },
            });
        });

        const completedAt = new Date();
        await prisma.jobExecution.update({
            where: { id: executionId },
            data: {
                status: results.successful.length === 0 && results.failed.length > 0 ? 'failed' : 'completed',
                progress: 100,
                processedItems: total,
                successfulItems: results.successful.length,
                failedItems: results.failed.length,
                resultData: { kind: KIND, failed: results.failed.slice(0, MAX_FAILED_LISTED) },
                completedAt,
                durationSeconds: Math.round((completedAt.getTime() - startedAt.getTime()) / 1000),
            },
        });
        return { successful: results.successful.length, failed: results.failed.length };
    } catch (err) {
        logger.error({ err, executionId }, 'Bulk library cards stopped');
        await prisma.jobExecution.update({
            where: { id: executionId },
            data: { status: 'failed', errorMessage: 'Card generation stopped unexpectedly', completedAt: new Date() },
        });
        throw err;
    }
}

export function startLibraryCardWorker() {
    return createWorker<LibraryCardBulkJobData>(
        QUEUE_NAMES.LIBRARY_CARD_GENERATION,
        (job: Job<LibraryCardBulkJobData>) => runLibraryCardBulkJob(job.data),
        // Two schools at a time. Cards inside one job stay one after another.
        { concurrency: 2 },
    );
}

export async function getLibraryCardBulkJob(jobId: string, institutionId: string) {
    const job = await prisma.jobExecution.findFirst({
        where: { id: jobId, institutionId, jobType: 'bulk_pdf_generation' },
    });
    const result = job?.resultData as { kind?: string; failed?: { studentId: string; error: string }[] } | null;
    if (!job || result?.kind !== KIND) throw new NotFoundError('Job not found');
    return {
        jobId: job.id,
        status: job.status,
        progress: job.progress,
        total: job.totalItems,
        processed: job.processedItems,
        successful: job.successfulItems,
        failed: job.failedItems,
        failures: result.failed ?? [],
        error: job.errorMessage,
        startedAt: job.startedAt,
        completedAt: job.completedAt,
    };
}
