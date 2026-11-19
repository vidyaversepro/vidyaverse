/**
 * F1 safety net: links rows the write-time extension missed (raw SQL, nested
 * writes, an updateMany without an institution, a lock timeout) to their
 * AcademicSession, and creates sessions for years first seen that day.
 * The linker is idempotent; a quiet day changes nothing.
 */
import { Job } from 'bullmq';
import { createWorker, QUEUE_NAMES, getQueue } from '../utils/job-queue.js';
import { prisma } from '../config/database.js';
import { logger } from '../utils/logger.js';
import { linkAcademicSessions } from '../modules/academic-sessions/linker.js';
import { clearSessionCache } from '../modules/academic-sessions/resolve.js';

export async function scheduleAcademicSessionLink() {
    const queue = getQueue(QUEUE_NAMES.ACADEMIC_SESSION_LINK);
    // 02:30 server time, after the day's writes and away from the usage reset.
    await queue.add('link-sessions', {}, { repeat: { pattern: '30 2 * * *' }, jobId: 'academic-session-link-job' });
    logger.info('Scheduled daily academic-session link job');
}

export function startAcademicSessionLinkWorker() {
    return createWorker(
        QUEUE_NAMES.ACADEMIC_SESSION_LINK,
        async (job: Job) => {
            const t0 = Date.now();
            const linked = await linkAcademicSessions(prisma);
            clearSessionCache();
            const changed = Object.values(linked).reduce((a, b) => a + (b ?? 0), 0);
            logger.info({ jobId: job.id, linked, changed, ms: Date.now() - t0 }, 'Academic-session link job done');
            return { linked, changed };
        },
        { concurrency: 1 },
    );
}
