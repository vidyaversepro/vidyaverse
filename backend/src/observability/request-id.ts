import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import * as Sentry from '@sentry/node';

/**
 * One id per request, returned as `X-Request-Id` and inside every error body,
 * logged with each line and tagged on the GlitchTip event/trace. A school's
 * "it said error" screenshot then leads straight to the request.
 *
 * Fastify's default ids ("req-1", "req-2") restart at every boot and repeat
 * across replicas, so they cannot identify anything after the fact.
 */
export const REQUEST_ID_HEADER = 'x-request-id';

// An id from our own proxy or a relying party is kept so a call can be followed
// across services; anything else is replaced (it lands in logs and GlitchTip).
const SAFE_INCOMING = /^[A-Za-z0-9._-]{8,64}$/;

export function genRequestId(req: { headers: Record<string, string | string[] | undefined> }): string {
    const incoming = req.headers[REQUEST_ID_HEADER];
    return typeof incoming === 'string' && SAFE_INCOMING.test(incoming) ? incoming : randomUUID();
}

function isErrorBody(payload: unknown): payload is { success: false; error: Record<string, unknown> } {
    return (
        typeof payload === 'object' && payload !== null &&
        (payload as { success?: unknown }).success === false &&
        typeof (payload as { error?: unknown }).error === 'object' &&
        (payload as { error?: unknown }).error !== null
    );
}

export function registerRequestId(fastify: FastifyInstance): void {
    fastify.addHook('onRequest', async (request: FastifyRequest, reply) => {
        reply.header(REQUEST_ID_HEADER, request.id);
        Sentry.getIsolationScope().setTag('request_id', request.id);
    });
    // Error bodies are `{ success: false, error: {...} }` across the app; the id
    // goes inside `error` so the frontend can show it next to the message.
    fastify.addHook('preSerialization', async (request, reply, payload) => {
        if (reply.statusCode >= 400 && isErrorBody(payload)) {
            return { ...payload, error: { ...payload.error, requestId: request.id } };
        }
        return payload;
    });
}
