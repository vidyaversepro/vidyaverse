import type { FastifyCorsOptions } from '@fastify/cors';

/**
 * Methods a cross-origin browser call may use. The frontend (vidyaverse.*) and
 * the API (api.vidyaverse.*) are different origins, so every PUT/PATCH/DELETE
 * is preflighted. @fastify/cors 10+ narrowed its default to GET,HEAD,POST,
 * which would refuse those preflights; this is the 9.x default, kept explicit.
 */
export const CORS_METHODS = ['GET', 'HEAD', 'PUT', 'PATCH', 'POST', 'DELETE'];

export function corsOptions(origin: FastifyCorsOptions['origin']): FastifyCorsOptions {
    // X-Request-Id: the frontend reads it to show next to an error message.
    return { origin, credentials: true, methods: CORS_METHODS, exposedHeaders: ['x-request-id'] };
}
