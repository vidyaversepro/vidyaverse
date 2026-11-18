/**
 * Saathi chat WebSocket (/api/v1/chat/ws). The handler used to read
 * `connection.socket`, which @fastify/websocket >= 10 no longer provides, so
 * every connection died before it could even refuse a bad token. These cases
 * only pass when the handler holds a real socket: it closes with its own 4001.
 *
 * Real server on an ephemeral port + Node's WebSocket client (injectWS's fake
 * request has no socket, which the trust-proxy check needs).
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../../src/index';
import { createTestInstitution, createTestUser, createTestSession, cleanupTestData } from '../setup';

describe('chat WebSocket', () => {
    let app: FastifyInstance;
    let base: string;
    let cookie: string;
    let institutionId: string;

    beforeAll(async () => {
        // The global auth hook runs before the WS handler, so the upgrade needs a
        // signed-in session (the browser sends its cookie; it cannot set headers).
        institutionId = (await createTestInstitution()).id;
        const user = await createTestUser(institutionId, 'school_admin');
        cookie = (await createTestSession(user.id)).cookie.split(';')[0];
        app = (await buildApp()) as unknown as FastifyInstance;
        const address = await app.listen({ port: 0, host: '127.0.0.1' });
        base = address.replace(/^http/, 'ws');
    });

    afterAll(async () => {
        await app.close();
        await cleanupTestData(institutionId);
    });

    function closeOf(path: string): Promise<{ code: number; reason: string }> {
        return new Promise((resolve, reject) => {
            // undici's WebSocket takes non-standard `headers` (Node 22).
            const ws = new WebSocket(`${base}${path}`, { headers: { cookie } } as unknown as string[]);
            ws.addEventListener('close', (e) => resolve({ code: e.code, reason: e.reason }));
            setTimeout(() => reject(new Error('no close within 8 s')), 8000);
        });
    }

    it('refuses a connection without token or institution, with its own close code', async () => {
        expect(await closeOf('/api/v1/chat/ws')).toEqual({ code: 4001, reason: 'Missing token or institutionId' });
    });

    it('refuses an invalid session token', async () => {
        expect(await closeOf('/api/v1/chat/ws?token=not-a-session&institutionId=x'))
            .toEqual({ code: 4001, reason: 'Invalid or expired session' });
    });
});
