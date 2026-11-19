import { describe, it, expect, vi } from 'vitest';
import pino from 'pino';
import { Writable } from 'node:stream';
import { loggerOptions, normaliseLogArgs } from '../logger';

// The unit setup mocks the logger for every suite; this one tests the real thing.
vi.unmock('../logger');

/** A logger with the app's real options, writing JSON lines into an array. */
function capture() {
    const lines: Record<string, unknown>[] = [];
    const stream = new Writable({
        write(chunk, _enc, done) {
            for (const line of String(chunk).split('\n').filter(Boolean)) lines.push(JSON.parse(line));
            done();
        },
    });
    const { transport: _t, ...options } = loggerOptions;
    return { log: pino({ ...options, level: 'debug' }, stream), lines };
}

describe('logger', () => {
    it('keeps context written message-first (the shape most of the code uses)', () => {
        const { log, lines } = capture();
        log.error('Worker error: monthly-usage-reset', { error: 'connection is closed', queue: 'q' });
        expect(lines[0]).toMatchObject({ msg: 'Worker error: monthly-usage-reset', error: 'connection is closed', queue: 'q' });
    });

    it('still takes the native context-first shape', () => {
        const { log, lines } = capture();
        log.info({ jobId: 7 }, 'done');
        expect(lines[0]).toMatchObject({ msg: 'done', jobId: 7 });
    });

    it('serialises Error objects under `error`, not as {}', () => {
        const { log, lines } = capture();
        log.error('Failed to generate certificate', { studentId: 's1', error: new Error('boom') });
        expect(lines[0].error).toMatchObject({ message: 'boom', type: 'Error' });
        expect(String((lines[0].error as { stack: string }).stack)).toContain('boom');
    });

    it('redacts recipients and secrets that the context now carries', () => {
        const { log, lines } = capture();
        log.info('Email sent (mock)', { to: 'parent@example.com', subject: 'Fees' });
        log.info('x', { user: { email: 'a@b.c', phone: '9999999999', password: 'p' }, token: 't' });
        expect(lines[0]).toMatchObject({ to: '[REDACTED]', subject: 'Fees' });
        expect(lines[1]).toMatchObject({ user: { email: '[REDACTED]', phone: '[REDACTED]', password: '[REDACTED]' }, token: '[REDACTED]' });
    });

    it('leaves printf-style calls alone', () => {
        expect(normaliseLogArgs(['%s failed', { a: 1 }])).toEqual(['%s failed', { a: 1 }]);
        expect(normaliseLogArgs(['plain'])).toEqual(['plain']);
        expect(normaliseLogArgs(['msg', null])).toEqual(['msg', null]);
    });
});
