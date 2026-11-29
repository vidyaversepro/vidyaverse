import { FastifyPluginAsync } from 'fastify';
import fp from 'fastify-plugin';
import * as Sentry from '@sentry/node';
import { log } from '../utils/log.js';

const SLOW_MS = Number(process.env.SLOW_REQUEST_MS) || 2000;

/**
 * Puts x-request-id on every response (the id itself is chosen by genReqId in index.ts) and tags
 * error reports with it, and leaves one warning line for any request slower than SLOW_REQUEST_MS
 * (default 2 s). Logged: method, route pattern, status, time. Never the URL, query or body.
 */
const observabilityPlugin: FastifyPluginAsync = async (fastify) => {
    fastify.addHook('onRequest', async (request, reply) => {
        reply.header('x-request-id', request.id);
        try {
            Sentry.getIsolationScope().setTag('request_id', String(request.id));
        } catch {
            // Tagging must never break a request.
        }
    });

    fastify.addHook('onResponse', async (request, reply) => {
        const ms = Math.round(reply.getResponseTime());
        if (ms < SLOW_MS) return;
        const route = (request.routeOptions as { url?: string } | undefined)?.url;
        log('warn', 'slow request', { ms, status: reply.statusCode, ref: request.id, method: request.method, route: route ?? 'unmatched' });
    });
};

export default fp(observabilityPlugin, { name: 'observability-plugin' });
