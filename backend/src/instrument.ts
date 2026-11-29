import * as Sentry from '@sentry/node';
import { scrubText } from './utils/log.js';

// Students are minors: a report keeps the error, its stack, the request method and the request_id
// tag, and nothing else about the request or the person (no body, query string, cookies, headers,
// IP or user). Emails and long numbers are removed from the error text.
export function scrubEvent<T extends Sentry.ErrorEvent>(event: T): T {
  if (event.request) {
    event.request = {
      method: event.request.method,
      url: event.request.url?.split('?')[0],
    };
  }
  delete event.user;
  delete event.breadcrumbs;
  if (event.message) event.message = scrubText(event.message, 500);
  for (const ex of event.exception?.values ?? []) {
    if (ex.value) ex.value = scrubText(ex.value, 500);
  }
  return event;
}

// Initialise error tracking as early as possible. This module is imported at the
// very top of index.ts — before anything else — so Sentry can instrument the
// runtime. The DSN is injected via the SENTRY_DSN env var (Coolify); when it is
// absent (e.g. local dev) init() is skipped and the SDK stays a no-op.
if (process.env.SENTRY_DSN) {
  Sentry.init({
    dsn: process.env.SENTRY_DSN,
    environment: process.env.NODE_ENV || 'production',
    // Errors are tracked in GlitchTip; performance tracing is left off.
    tracesSampleRate: 0,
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
      return scrubEvent(event);
    },
  });
}
