# Observability (roadmap H7)

How we know Vidyaverse is up, fast and error-free, who hears about it when it is not, and what to do.
Everything runs on services we already operate on the Webyne VPS: **GlitchTip** (errors and traces),
**Uptime Kuma** (probes) and the **Telegram relay** (`gt-telegram-relay`) that both alert through.
No Grafana or Prometheus: GlitchTip already computes P95 per route.

## 1. What is watched

| Signal | Where it comes from | Where to look |
|---|---|---|
| Errors (5xx, crashes) | Sentry SDK in backend (`src/instrument.ts`) and frontend (`main.tsx`) | GlitchTip projects `vidyaverse-backend`, `vidyaverse-frontend` |
| Latency per route (P50/P95) | Sampled traces: Fastify route, Postgres queries (the `pg` driver under Prisma's adapter), Redis | GlitchTip → `vidyaverse-backend` → Performance; transactions are named by route pattern, e.g. `GET /api/v1/students/:id` |
| Up / down | Uptime Kuma, every 60 s | Kuma monitors "Vidyaverse Frontend", "Vidyaverse Backend" |
| Dependencies | `GET /health/ready`: database and Redis, 2 s timeout each, 503 if either fails | Kuma "Vidyaverse Backend" (after step 3.3) |
| One request, end to end | `X-Request-Id` on every response and `error.requestId` in every error body; the same id is on the log line (`reqId`) and the GlitchTip event/trace (tag `request_id`) | Search the id in GlitchTip or `docker logs … \| grep <id>` |
| Logs | pino JSON on stdout | `ssh webyne 'docker logs --since 30m <backend container>'` |

`/health` stays dependency-free on purpose: Docker restarts the container on it, and a database blip
must not restart every replica at once. Uptime checks use `/health/ready`.

## 2. Targets (SLOs) and error budget

| Objective | Target | Measured by |
|---|---|---|
| Availability | 99.9 % per calendar month (**error budget: 43 min of downtime**) | Kuma uptime % on `/health/ready` |
| API latency | P95 < 400 ms per route (reads), < 1 s (writes) | GlitchTip Performance, last 7 days |
| Single PDF | < 5 s | GlitchTip transactions for the PDF routes |
| Errors | No unresolved GlitchTip issue older than 2 working days | GlitchTip issue list |

**When the budget is spent** (more than 43 min down in a month, or a route above its P95 target for a
week): feature work pauses for that area until the cause is fixed and a regression test covers it.
Peak days (result day, fee deadline, admission launch) get the H8 load tests first: [LOAD-TESTS.md](LOAD-TESTS.md).

## 3. Setup and deploy checklist

Do these when the `upgrade/roadmap-2027` branch is deployed (nothing below is live yet).

1. **Coolify → vidyaverse-backend → Environment:** add `SENTRY_TRACES_SAMPLE_RATE=0.2`
   (0 = off, 1 = everything; default 0.1). Traffic is low today, so 0.2 gives enough samples; drop it
   when traffic grows. `SENTRY_DSN` is already set.
2. **Coolify → vidyaverse-backend → Advanced:** turn on "Include source commit in build", so
   `SOURCE_COMMIT` tags each error and trace with the deploy that caused it.
3. **Uptime Kuma → "Vidyaverse Backend":** change the URL from `/health` to
   `https://api.vidyaverse.vinstitution.com/health/ready`. Keep 60 s interval and 2 retries
   (alert about 3 minutes after the first failure).
4. **Optional, frontend traces:** not enabled. Turning on browser tracing would link a slow page to its
   API calls; do it after a week of backend data, with `tracePropagationTargets` limited to the API host.

## 4. Alerts

| Trigger | Fires after | Goes to |
|---|---|---|
| Any new error event in `vidyaverse-backend` / `-frontend` | 1 event in 1 minute | GlitchTip webhook → Telegram relay |
| Frontend or `/health/ready` not 200 | 3 failed checks (≈ 3 min) | Kuma → "Telegram Alerts" |
| Nightly DB backup did not report | 26 h | Kuma push monitor → Telegram |

All of these reach Telegram within 5 minutes (the H7 target).

## 5. Runbook

**"Vidyaverse Backend is down" (Kuma)**
1. Open `https://api.vidyaverse.vinstitution.com/health/ready`. The body says which check failed:
   `{"status":"fail","checks":{"database":{"ok":false,...},"redis":{"ok":true,...}}}`.
2. `database` failed: `ssh webyne 'docker ps | grep sn7jgws05e0uq48u31u5ezr8'`. The Postgres is shared
   by every app (max_connections 100), so check whether another app is holding connections:
   `docker exec sn7jgws05e0uq48u31u5ezr8 psql -U postgres -c "select datname, count(*) from pg_stat_activity group by 1"`.
3. `redis` failed: check the Redis container in the Coolify project; sessions and rate limits depend on it.
4. No answer at all: `docker ps --filter name=ahhcz37wp8nhp9z2tbbhzht5` and `docker logs --tail 200 <container>`.
   A boot loop usually means a failed `prisma migrate deploy` or a missing secret
   (`PII_ENCRYPTION_KEY`, `DOCUMENT_SIGNING_KEY`).

**"A school says it showed an error"**
Ask for the screenshot; the error message carries a request id. Search it in GlitchTip (tag
`request_id`) or grep the backend logs for it.

**"A page is slow"**
GlitchTip → Performance → sort by P95 → open the route → a sample trace shows whether the time went to
SQL (look for repeated queries: N+1), Redis or the handler itself.

**Error spike after a deploy**
GlitchTip groups issues by release (`SOURCE_COMMIT`). If the spike started with the deploy, redeploy the
previous image from Coolify, then fix forward.

## 6. Privacy rules for telemetry

- Traces keep the route pattern only. Full URLs, query strings (the chat socket's `?token=`, OAuth
  codes) and path values (`/verify/:token`) are removed before sending (`scrubSpanData` in
  `instrument.ts`). Cookies are never sent; `sendDefaultPii` is off.
- Logs redact Aadhaar fields, recipients (`to`), `email`, `phone`, `mobile`, `password`, `token`,
  `otp`, `secret` at the top level and one level down (`REDACT_PATHS` in `utils/logger.ts`).
- Fastify's own request logger uses the same redaction, and its access lines drop query strings.
- 4xx responses are not reported as errors (they are the client's mistake, not ours).

## 7. Things fixed while building this

- **Log context was being dropped.** About 80 calls were written `logger.error('message', { context })`,
  but pino expects the object first, so the context vanished. That is why production logged
  "Worker error: monthly-usage-reset" with no detail. `utils/logger.ts` now accepts both orders, and
  serialises Error objects under `error`, which used to come out as `{}`.
- **The "Worker error: monthly-usage-reset" every 30 s.** `createWorker` passed `lockDuration: undefined`,
  which overrode BullMQ's 30 s default, so the stalled-job check sent nil to Redis. The monthly usage
  reset (AI, PDF and email counters) may never have run correctly before this fix; check the counters
  after the next 1st of the month.
- **A debug print logged the signed-in user (with email)** on every `/me/student` call (also on
  production `main`); it now logs the user id at debug level only.
- **A public crash route (`/debug-sentry`) was removed.** Anyone could call it to flood GlitchTip.
  To test error reporting now, use GlitchTip's "send test event" or throw from a local build.
