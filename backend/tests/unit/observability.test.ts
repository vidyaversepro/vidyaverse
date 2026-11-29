import { afterEach, describe, expect, it, vi } from 'vitest';
import Fastify from 'fastify';
import { buildLine, errorFields, scrubText } from '../../src/utils/log.js';
import { newRequestId, requestIdFrom } from '../../src/utils/request-id.js';
import { scrubEvent } from '../../src/instrument.js';
import observabilityPlugin from '../../src/plugins/observability.plugin.js';
import errorHandlerPlugin from '../../src/plugins/error-handler.plugin.js';

describe('request ids', () => {
    it('makes a 16-character id and keeps a sane upstream one', () => {
        expect(newRequestId()).toMatch(/^[0-9a-f]{16}$/);
        expect(requestIdFrom('abc12345-def')).toBe('abc12345-def');
    });
    it('replaces a missing, short or hostile upstream id', () => {
        for (const bad of [null, undefined, '', 'short', 'has space in it', 'x'.repeat(80), '<script>alert(1)</script>', 'a\r\nSet-Cookie: x=1']) {
            expect(requestIdFrom(bad)).toMatch(/^[0-9a-f]{16}$/);
        }
    });
});

describe('structured logs', () => {
    it('builds one flat line with a time, level and message', () => {
        const line = buildLine('warn', 'slow request', { ms: 2300, status: 200, ref: 'abc', skipped: undefined });
        expect(line).toMatchObject({ level: 'warn', msg: 'slow request', ms: 2300, status: 200, ref: 'abc' });
        expect('skipped' in line).toBe(false);
        expect(typeof line.t).toBe('string');
    });
    it('keeps emails and long numbers out of messages', () => {
        const f = errorFields(new Error('Unique constraint failed for priya@example.com phone 9876543210'));
        expect(JSON.stringify(f)).not.toMatch(/priya|example\.com|9876543210/);
        const line = buildLine('info', 'x', { note: 'call 9876543210 or a@b.co', long: 'y'.repeat(1000) });
        expect(JSON.stringify(line)).not.toMatch(/9876543210|a@b\.co/);
        expect(String(line.long).length).toBeLessThanOrEqual(300);
        expect(scrubText('call +91 98765 43210 now')).not.toMatch(/98765/);
    });
    it('keeps an id that starts with digits exactly, but strips odd characters', () => {
        const line = buildLine('error', 'x', { ref: '56856388f1d34c18', method: 'GET' });
        expect(line).toMatchObject({ ref: '56856388f1d34c18', method: 'GET' });
        const odd = buildLine('error', 'x', { ref: 'ab<script>alert(1)</script>' + 'z'.repeat(200) });
        expect(String(odd.ref)).not.toMatch(/[<>()]/);
        expect(String(odd.ref).length).toBeLessThanOrEqual(100);
    });
});

describe('error reports', () => {
    it('drops request details, user and breadcrumbs, and scrubs the text', () => {
        const ev = scrubEvent({
            type: undefined,
            request: { url: 'https://x.test/api/v1/students?name=Asha', headers: { cookie: 'a=b' }, data: { phone: '9876543210' }, cookies: { a: 'b' }, method: 'POST' },
            user: { email: 'a@b.co' },
            breadcrumbs: [{ message: 'x' }],
            exception: { values: [{ value: 'failed for a@b.co 9876543210' }] },
        } as never) as Record<string, any>;
        expect(JSON.stringify(ev)).not.toMatch(/Asha|cookie|9876543210|a@b\.co|breadcrumbs/);
        expect(ev.request).toEqual({ method: 'POST', url: 'https://x.test/api/v1/students' });
    });
});

async function app() {
    const f = Fastify({ logger: false, requestIdHeader: false, genReqId: (req) => requestIdFrom(req.headers['x-request-id']) });
    await f.register(observabilityPlugin);
    await f.register(errorHandlerPlugin);
    f.get('/boom', async () => {
        throw new Error('db said no for priya@example.com 9876543210');
    });
    f.get('/bad', async () => {
        const e = new Error('nope') as Error & { statusCode: number };
        e.statusCode = 400;
        throw e;
    });
    f.get('/ok', async () => ({ ok: true }));
    return f;
}

describe('error handler and request id header', () => {
    afterEach(() => vi.restoreAllMocks());

    it('returns a ref on a 500, matches the header, and logs one JSON line without personal data', async () => {
        const err = vi.spyOn(console, 'error').mockImplementation(() => {});
        const f = await app();
        const res = await f.inject({ method: 'GET', url: '/boom?name=Asha&phone=9876543210' });
        expect(res.statusCode).toBe(500);
        const body = res.json();
        expect(body.error.message).toBe('Internal server error');
        expect(body.error.ref).toMatch(/^[0-9a-f]{16}$/);
        expect(res.headers['x-request-id']).toBe(body.error.ref);
        const logged = String(err.mock.calls[0][0]);
        expect(JSON.parse(logged)).toMatchObject({ level: 'error', msg: 'api error', ref: body.error.ref, route: '/boom', method: 'GET' });
        expect(logged).not.toMatch(/9876543210|priya|Asha/);
    });

    it('keeps a good upstream id and replaces a hostile one', async () => {
        const f = await app();
        const kept = await f.inject({ url: '/ok', headers: { 'x-request-id': 'edge-abc12345' } });
        expect(kept.headers['x-request-id']).toBe('edge-abc12345');
        const hostile = await f.inject({ url: '/ok', headers: { 'x-request-id': '<b>x</b> bad id' } });
        expect(hostile.headers['x-request-id']).toMatch(/^[0-9a-f]{16}$/);
    });

    it('does not log or add a ref for expected 4xx errors', async () => {
        const err = vi.spyOn(console, 'error').mockImplementation(() => {});
        const f = await app();
        const res = await f.inject({ url: '/bad' });
        expect(res.statusCode).toBe(400);
        expect(res.json().error.ref).toBeUndefined();
        expect(err).not.toHaveBeenCalled();
    });
});
