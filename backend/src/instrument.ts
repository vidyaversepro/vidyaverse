import * as Sentry from '@sentry/node';

// Initialise error tracking and tracing as early as possible. This module is
// imported at the very top of index.ts, before anything else, so Sentry can
// instrument the runtime (it is built on OpenTelemetry: Fastify, http, the pg
// driver under Prisma's adapter, and ioredis are traced automatically). The DSN
// comes from SENTRY_DSN (Coolify); without it init() is skipped and the SDK
// stays a no-op. Errors and traces go to GlitchTip, which shows P95 per route.
// docs/ops/OBSERVABILITY.md has the targets, alerts and runbook.

/** Requests never worth a trace: probes, static files. */
const UNTRACED = [/^GET \/health/, /^GET \/test-ping/, /^GET \/uploads\//, /^GET \/api\/v1\/system\/health/];

/**
 * Fraction of requests traced. 0 turns tracing off, 1 traces everything.
 * Anything unparsable falls back to the default rather than throwing at boot.
 */
export function tracesSampleRate(raw: string | undefined): number {
  const value = raw === undefined || raw.trim() === '' ? 0.1 : Number(raw);
  return Number.isFinite(value) && value >= 0 && value <= 1 ? value : 0.1;
}

// Span attributes that can carry a full URL. Query strings hold secrets here
// (the chat socket's ?token=<session>, OAuth codes), and some paths do too
// (/verify/:token), so spans keep only the route pattern (http.route).
const URL_ATTRIBUTES = ['url', 'url.full', 'http.url', 'http.target', 'url.query', 'http.query', 'url.path'];

export function scrubSpanData(data: Record<string, unknown> | undefined): void {
  if (!data) return;
  for (const key of URL_ATTRIBUTES) delete data[key];
  for (const key of Object.keys(data)) {
    const value = data[key];
    if (typeof value === 'string' && key.toLowerCase().includes('url')) {
      data[key] = value.split('?')[0];
    }
  }
}

if (process.env.SENTRY_DSN) {
  const rate = tracesSampleRate(process.env.SENTRY_TRACES_SAMPLE_RATE);
  Sentry.init({
    dsn: process.env.SENTRY_DSN,
    environment: process.env.NODE_ENV || 'production',
    // Coolify sets SOURCE_COMMIT when "include source commit" is on; it lets
    // GlitchTip say which deploy an error or slowdown started in.
    release: process.env.SOURCE_COMMIT || undefined,
    sendDefaultPii: false,
    tracesSampler: ({ name, inheritOrSampleWith }) =>
      UNTRACED.some((re) => re.test(name)) ? 0 : inheritOrSampleWith(rate),
    // Don't report expected client errors (401/403/404/validation, etc.) — only
    // genuine 5xx server faults. Fastify/http-errors carry a numeric statusCode.
    beforeSend(event, hint) {
      const err = hint?.originalException as
        | { statusCode?: number; status?: number }
        | undefined;
      const status = err?.statusCode ?? err?.status;
      if (typeof status === 'number' && status >= 400 && status < 500) {
        return null;
      }
      if (event.request) {
        delete event.request.query_string;
        delete event.request.cookies;
        if (event.request.url) event.request.url = event.request.url.split('?')[0];
      }
      return event;
    },
    beforeSendTransaction(event) {
      // Prisma's own connect/disconnect are not requests; they only add noise.
      if (event.transaction?.startsWith('prisma:client:')) return null;
      scrubSpanData(event.contexts?.trace?.data as Record<string, unknown> | undefined);
      for (const span of event.spans ?? []) scrubSpanData(span.data as Record<string, unknown>);
      if (event.request) {
        delete event.request.query_string;
        delete event.request.cookies;
        delete event.request.url;
      }
      return event;
    },
  });
}
