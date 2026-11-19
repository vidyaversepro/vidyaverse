/**
 * F4 safety net: brings every student's guardian links in line with the phone
 * numbers on their record, for writes the save-time sync missed (raw SQL, bulk
 * updates, a failed sync). Idempotent; a quiet day changes nothing.
 */
import { Job } from 'bullmq';
import { createWorker, QUEUE_NAMES, getQueue } from '../utils/job-queue.js';
import { logger } from '../utils/logger.js';
import { syncAllGuardians } from '../modules/guardians/guardian-sync.js';

export async function scheduleGuardianSync() {
    const queue = getQueue(QUEUE_NAMES.GUARDIAN_SYNC);
    // 02:45 server time, after the academic-session link job.
    await queue.add('sync-guardians', {}, { repeat: { pattern: '45 2 * * *' }, jobId: 'guardian-sync-job' });
    logger.info('Scheduled daily guardian sync job');
}

export function startGuardianSyncWorker() {
    return createWorker(
        QUEUE_NAMES.GUARDIAN_SYNC,
        async (job: Job) => {
            const t0 = Date.now();
            const totals = await syncAllGuardians({ source: 'backfill' });
            logger.info({ jobId: job.id, totals, ms: Date.now() - t0 }, 'Guardian sync job done');
            return totals;
        },
        { concurrency: 1 },
    );
}
