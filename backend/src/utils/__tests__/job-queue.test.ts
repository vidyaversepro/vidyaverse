import { describe, it, expect, vi, beforeEach } from 'vitest';

const workerOpts: Record<string, unknown>[] = [];

vi.mock('bullmq', () => ({
    Worker: class {
        constructor(_name: string, _processor: unknown, opts: Record<string, unknown>) {
            workerOpts.push(opts);
        }
        on() { return this; }
    },
    Queue: class {},
    QueueEvents: class {},
}));
vi.mock('../../config/redis.js', () => ({
    getRedisClient: () => ({ duplicate: () => ({}) }),
}));

const { createWorker } = await import('../job-queue');

describe('createWorker', () => {
    beforeEach(() => { workerOpts.length = 0; });

    // An explicit `lockDuration: undefined` overrode BullMQ's default and broke
    // its stalled-job check every 30 s ("Worker error: monthly-usage-reset").
    it('passes no undefined options to BullMQ', () => {
        createWorker(`q-${Math.random()}`, async () => undefined, { concurrency: 1 });
        expect(workerOpts[0]).not.toHaveProperty('lockDuration');
        expect(Object.values(workerOpts[0]).every((v) => v !== undefined)).toBe(true);
    });

    it('passes lockDuration when one is given', () => {
        createWorker(`q-${Math.random()}`, async () => undefined, { lockDuration: 120_000 });
        expect(workerOpts[0].lockDuration).toBe(120_000);
    });
});
