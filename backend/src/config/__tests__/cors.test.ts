import { describe, it, expect } from 'vitest';
import Fastify from 'fastify';
import cors from '@fastify/cors';
import { corsOptions } from '../cors.js';

const FRONTEND = 'https://vidyaverse.example.test';

async function preflight(method: string, opts = corsOptions(FRONTEND)) {
    const app = Fastify();
    await app.register(cors, opts);
    app.route({ method: method as 'GET', url: '/x', handler: async () => ({}) });
    const res = await app.inject({
        method: 'OPTIONS',
        url: '/x',
        headers: { origin: FRONTEND, 'access-control-request-method': method },
    });
    await app.close();
    return res;
}

describe('CORS for the cross-origin frontend', () => {
    it.each(['GET', 'POST', 'PUT', 'PATCH', 'DELETE'])('allows a %s preflight with credentials', async (method) => {
        const res = await preflight(method);
        expect(res.statusCode).toBe(204);
        expect(res.headers['access-control-allow-origin']).toBe(FRONTEND);
        expect(res.headers['access-control-allow-credentials']).toBe('true');
        expect(String(res.headers['access-control-allow-methods']).split(',').map((m) => m.trim())).toContain(method);
    });

    it("the plugin's own default would leave PUT/PATCH/DELETE out (why corsOptions sets methods)", async () => {
        const res = await preflight('PATCH', { origin: FRONTEND, credentials: true });
        expect(String(res.headers['access-control-allow-methods'])).not.toContain('PATCH');
    });
});
