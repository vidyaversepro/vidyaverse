import { describe, it, expect } from 'vitest';
import { tracesSampleRate, scrubSpanData } from '../../instrument';
import { genRequestId } from '../request-id';
import { checkReadiness } from '../readiness';

describe('tracesSampleRate', () => {
    it('defaults to 10% when unset or blank', () => {
        expect(tracesSampleRate(undefined)).toBe(0.1);
        expect(tracesSampleRate('  ')).toBe(0.1);
    });

    it('takes any fraction from 0 (off) to 1 (everything)', () => {
        expect(tracesSampleRate('0')).toBe(0);
        expect(tracesSampleRate('0.25')).toBe(0.25);
        expect(tracesSampleRate('1')).toBe(1);
    });

    it('falls back instead of throwing on nonsense', () => {
        expect(tracesSampleRate('abc')).toBe(0.1);
        expect(tracesSampleRate('5')).toBe(0.1);
        expect(tracesSampleRate('-1')).toBe(0.1);
    });
});

describe('scrubSpanData', () => {
    it('drops full URLs and query strings, keeps the route pattern', () => {
        const data: Record<string, unknown> = {
            url: 'http://127.0.0.1:3000/api/v1/verify/SECRET',
            'url.full': 'https://api.example/api/v1/chat/ws?token=SESSION',
            'http.target': '/api/v1/verify/SECRET',
            'url.query': 'token=SESSION',
            'http.route': '/api/v1/verify/:token',
            'http.request.method': 'GET',
            'server.url': 'https://api.example/x?code=OAUTHCODE',
        };
        scrubSpanData(data);
        expect(data).toEqual({
            'http.route': '/api/v1/verify/:token',
            'http.request.method': 'GET',
            'server.url': 'https://api.example/x',
        });
    });

    it('tolerates spans without data', () => {
        expect(() => scrubSpanData(undefined)).not.toThrow();
    });
});

describe('genRequestId', () => {
    const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

    it('makes a fresh UUID per request', () => {
        const a = genRequestId({ headers: {} });
        const b = genRequestId({ headers: {} });
        expect(a).toMatch(uuid);
        expect(b).toMatch(uuid);
        expect(a).not.toBe(b);
    });

    it('keeps a well-formed incoming id so a call can be followed across services', () => {
        expect(genRequestId({ headers: { 'x-request-id': 'pdlms-7f3a9c21' } })).toBe('pdlms-7f3a9c21');
    });

    it('replaces anything that could inject into logs', () => {
        for (const bad of ['short', 'has space inside it', 'x'.repeat(65), 'line\nbreak-123456', '<script>1234</script>']) {
            expect(genRequestId({ headers: { 'x-request-id': bad } })).toMatch(uuid);
        }
        expect(genRequestId({ headers: { 'x-request-id': ['a-valid-id-1', 'a-valid-id-2'] } })).toMatch(uuid);
    });
});

describe('checkReadiness', () => {
    it('is ok when every check answers', async () => {
        const r = await checkReadiness([
            { name: 'database', run: async () => 1 },
            { name: 'redis', run: async () => 'PONG' },
        ]);
        expect(r.status).toBe('ok');
        expect(r.checks.database.ok).toBe(true);
        expect(r.checks.redis.ok).toBe(true);
    });

    it('fails when any check throws, and names only that one', async () => {
        const r = await checkReadiness([
            { name: 'database', run: async () => { throw new Error('connect ECONNREFUSED 10.0.0.5:5432'); } },
            { name: 'redis', run: async () => 'PONG' },
        ]);
        expect(r.status).toBe('fail');
        expect(r.checks).toEqual({ database: { ok: false, ms: expect.any(Number) }, redis: { ok: true, ms: expect.any(Number) } });
        expect(JSON.stringify(r)).not.toContain('ECONNREFUSED');
    });

    it('fails a check that hangs, after the timeout', async () => {
        const started = Date.now();
        const r = await checkReadiness([{ name: 'redis', run: () => new Promise(() => undefined) }], 50);
        expect(r.status).toBe('fail');
        expect(Date.now() - started).toBeLessThan(1000);
    });
});
