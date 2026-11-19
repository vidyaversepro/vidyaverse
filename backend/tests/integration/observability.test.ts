/**
 * H7 observability through the real app: the readiness probe the uptime monitor
 * watches, and request ids on every response and inside error bodies.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../../src/index';

describe('observability', () => {
    let app: FastifyInstance;

    beforeAll(async () => {
        app = (await buildApp()) as unknown as FastifyInstance;
        await app.ready();
    });

    afterAll(async () => {
        await app.close();
    });

    it('/health/ready checks the database and Redis, publicly, uncached', async () => {
        const res = await app.inject({ method: 'GET', url: '/health/ready' });
        expect(res.statusCode).toBe(200);
        expect(res.headers['cache-control']).toBe('no-store');
        expect(res.json()).toEqual({
            status: 'ok',
            checks: {
                database: { ok: true, ms: expect.any(Number) },
                redis: { ok: true, ms: expect.any(Number) },
            },
        });
    });

    it('/health stays dependency-free (Docker restarts on it)', async () => {
        const res = await app.inject({ method: 'GET', url: '/health' });
        expect(res.statusCode).toBe(200);
        expect(res.json().status).toBe('ok');
    });

    it('returns a unique X-Request-Id on every response', async () => {
        const a = await app.inject({ method: 'GET', url: '/health' });
        const b = await app.inject({ method: 'GET', url: '/health' });
        expect(a.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
        expect(a.headers['x-request-id']).not.toBe(b.headers['x-request-id']);
    });

    it('keeps a well-formed incoming request id', async () => {
        const res = await app.inject({ method: 'GET', url: '/health', headers: { 'x-request-id': 'pdlms-7f3a9c21' } });
        expect(res.headers['x-request-id']).toBe('pdlms-7f3a9c21');
    });

    it('puts the same id inside error bodies', async () => {
        const res = await app.inject({ method: 'GET', url: '/api/v1/students' });
        expect(res.statusCode).toBe(401);
        const body = res.json();
        expect(body.success).toBe(false);
        expect(body.error.requestId).toBe(res.headers['x-request-id']);
    });

    it('no longer serves the public test-crash route', async () => {
        const res = await app.inject({ method: 'GET', url: '/debug-sentry' });
        expect(res.statusCode).not.toBe(500);
    });
});
