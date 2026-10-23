/**
 * Per-route rate limits, in one table instead of scattered through 50 route
 * files, so the whole policy can be read and reviewed at once (P1-8).
 *
 * Applied by an onRoute hook registered before @fastify/rate-limit, which then
 * picks the value up from routeOptions.config.rateLimit. A route that sets its
 * own `config.rateLimit` keeps it — the table never overrides a route.
 *
 * Keys are per client IP (index.ts sets trustProxy so that is the real client,
 * not Traefik). Many staff at one school share a NAT address, so the limits are
 * per-IP ceilings on expensive or abusable actions, not per-person quotas.
 */
import type { FastifyInstance, RouteOptions } from 'fastify';

export interface RouteRateLimit {
    methods: string[];
    url: RegExp;
    max: number;
    timeWindow: string;
    why: string;
}

const PDF = 'renders PDFs in Puppeteer: CPU-bound, the cheapest way to exhaust the API';

export const ROUTE_RATE_LIMITS: RouteRateLimit[] = [
    // Look-ups keyed by guessable identifiers
    { methods: ['GET'], url: /^\/api\/v1\/(certificates|transfer-certificates)\/verify\//, max: 20, timeWindow: '1 minute', why: 'sequential numbers; enumeration' },

    // Document generation
    { methods: ['POST'], url: /^\/api\/v1\/(hall-tickets|library-cards|marksheets|transfer-certificates)\/generate$/, max: 60, timeWindow: '1 minute', why: PDF },
    { methods: ['POST'], url: /^\/api\/v1\/(hall-tickets|library-cards|marksheets|transfer-certificates)\/generate\/bulk$/, max: 10, timeWindow: '1 minute', why: PDF },
    { methods: ['POST'], url: /^\/api\/v1\/id-cards\/(generate|print)$/, max: 60, timeWindow: '1 minute', why: PDF },
    { methods: ['POST'], url: /^\/api\/v1\/id-cards\/generate-bulk$/, max: 10, timeWindow: '1 minute', why: PDF },
    { methods: ['POST'], url: /^\/api\/v1\/(certificates|visiting-cards)$/, max: 60, timeWindow: '1 minute', why: PDF },
    { methods: ['POST'], url: /^\/api\/v1\/(certificates|visiting-cards)\/bulk$/, max: 10, timeWindow: '1 minute', why: PDF },
    { methods: ['POST'], url: /^\/api\/v1\/templates\/(preview|:id\/render)$/, max: 30, timeWindow: '1 minute', why: PDF },
    { methods: ['POST'], url: /^\/api\/v1\/portfolios\/generate-static$/, max: 10, timeWindow: '1 minute', why: 'writes a static site to storage' },

    // Image processing
    { methods: ['POST'], url: /^\/api\/v1\/group-photos\/:id\/(extract-faces|match-students)$/, max: 10, timeWindow: '1 minute', why: 'face detection; CPU-bound' },

    // Bulk data in and out
    { methods: ['GET'], url: /^\/api\/v1\/student\/export$/, max: 5, timeWindow: '1 minute', why: 'whole-school PII export' },
    { methods: ['POST'], url: /^\/api\/v1\/student\/(bulk|bulk-csv|bulk-photo-zip|bulk-delete|bulk-request-photos)$/, max: 10, timeWindow: '1 minute', why: 'bulk import / delete' },
    { methods: ['POST'], url: /^\/api\/v1\/section\/bulk$/, max: 10, timeWindow: '1 minute', why: 'bulk create' },
    { methods: ['POST'], url: /^\/api\/v1\/marksheets\/marks\/bulk$/, max: 30, timeWindow: '1 minute', why: 'bulk write' },

    // Outbound messages cost money and reputation (DLT / WhatsApp quality rating)
    { methods: ['POST'], url: /^\/api\/v1\/messaging\/send$/, max: 30, timeWindow: '1 minute', why: 'paid outbound messages' },
    // modules/notifications (email/sms/push bulk) is not mounted in index.ts; add
    // its routes here when it is.
];

/** Rules that matched at least one registered route (the policy test reads it). */
export const matchedRateLimitRules = new Set<RouteRateLimit>();

/** The table entry for a route, if any. Exported for the policy test. */
export function rateLimitFor(method: string, url: string): RouteRateLimit | undefined {
    return ROUTE_RATE_LIMITS.find((r) => r.methods.includes(method) && r.url.test(url));
}

/** Must be called before @fastify/rate-limit is registered. */
export function applyRouteRateLimits(fastify: FastifyInstance): void {
    fastify.addHook('onRoute', (route: RouteOptions) => {
        if (route.config && (route.config as { rateLimit?: unknown }).rateLimit !== undefined) return;
        const methods = Array.isArray(route.method) ? route.method : [route.method];
        const rule = methods.map((m) => rateLimitFor(m, route.url)).find(Boolean);
        if (!rule) return;
        matchedRateLimitRules.add(rule);
        route.config = { ...(route.config ?? {}), rateLimit: { max: rule.max, timeWindow: rule.timeWindow } };
    });
}
