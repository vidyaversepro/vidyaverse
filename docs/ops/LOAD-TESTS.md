# Load tests (roadmap H8)

The three days a school leans on Vidyaverse hardest: **result day**, **fee-deadline day** and
**admission launch**. The target from the roadmap is that reads hold **P95 < 400 ms at 10× normal
peak**. Writes are held to the observability SLO, **P95 < 1 s** ([OBSERVABILITY.md](OBSERVABILITY.md) §2).

Everything runs on one machine against a throwaway database. **Never point these tests at
production.** The production Postgres is shared by every app on the VPS, and the tests write
marks, payments, enquiries and accounts. Both `load/seed.ts` and `load/run.sh` refuse any
host that is not local.

## 1. What "normal peak" means

Production traffic today is tiny, so normal peak is modelled on **one large school: 2,016
students** (12 classes × 4 sections × 42). The tests run at `MULT` × these rates (default 10).

| Day | Who | Normal peak | Why |
|---|---|---|---|
| Result day | Families open the dashboard and report card | 0.5 opens/s | 1,800 an hour: about the whole school in the first hour after results go out |
| | Class teachers view gradebooks | 0.1 views/s | |
| | Class teachers save a whole section's marks (42 at once) | 0.02 saves/s | the last stragglers before publishing |
| Fee deadline | Families check what they owe | 0.3 checks/s | |
| | Payments arrive by Razorpay webhook | 0.06 payments/s | 40 % of families pay on the last day, a quarter of them in the busiest hour |
| | Accounts office watches collections | 0.05 views/s | summary, unpaid list, defaulters |
| Admission launch | Parents create accounts | 0.05 sign-ups/s | |
| | Front office logs walk-in enquiries | 0.025 enquiries/s | 300 on day one, 30 % in the busiest hour |
| | Front office works the pipeline | 0.1 views/s | enquiry list (by status or search), stats, funnel report |

A dashboard open is the SPA's real sequence: session and profile first, then role and
entitlements, then eight queries in parallel (attendance, today's timetable, notices,
transport, hostel, documents, invoices, report card). That is 13 requests per open, so result
day at 10× is about 62 requests a second.

Each family comes from its own IP address. The school's staff share one address, as they do
behind a school's NAT, so they also exercise the per-IP rate limit (600 a minute).

There is **no public admission form yet**: enquiries are entered by staff. Re-run admission
launch with a public-form scenario when Admissions 2.0 (S2) adds one.

## 2. The load-test school

`backend/load/seed.ts` builds it in about 2.5 minutes:

| Data | Rows |
|---|---|
| Students (600 with an account and a live session) | 2,016 |
| Teachers (one per section, class teacher) / school admins (accounts + front office, 2FA on) | 48 / 8 |
| Attendance: one session per section per school day, 60 days | 2,880 sessions, 120,960 records |
| Fee invoices: quarterly, Q1–Q2 paid, Q3 60 % paid, Q4 unpaid | 8,064 (2,820 unpaid) |
| CCE assessments: 6 subjects × FA1, FA2, SA1, FA3 per section; every mark entered | 1,152 assessments, 48,384 marks |
| Admission enquiries across all stages | 1,500 |
| Notices | 30 |

It signs every account in once and writes the session cookies to
`backend/load/.data/fixtures.json` (git-ignored; throwaway local sessions). Load tests never
log in under load: the sign-in limit is 8 a minute per IP, and a real result day is
returning users with live sessions.

## 3. Running them

Prerequisites: Docker (k6 runs from the `grafana/k6` image, v2.2), the local Postgres and
Redis containers, and a MinIO container for storage.

```bash
# 1. A local database for the load school (once)
docker exec <local-postgres> psql -U vv -d postgres -c "CREATE DATABASE vv_load"
DATABASE_URL=postgresql://vv:…@127.0.0.1:15433/vv_load npx prisma migrate deploy

# 2. Seed (re-running replaces the school)
DATABASE_URL=… npx tsx load/seed.ts

# 3. Start the backend the way production does (tsx, NODE_ENV=production, one process)
#    on port 3102, with RAZORPAY_WEBHOOK_SECRET=load-test-webhook-secret,
#    MFA_ENFORCEMENT=enforce, SENTRY_DSN empty and no SMTP/WhatsApp credentials.
NODE_ENV=production PORT=3102 … npx tsx src/index.ts

# 4. Run (from backend/)
./load/run.sh all            # all three at 10×, 30 s ramp + 3 min hold
./load/run.sh result-day 20  # one scenario at 20×
./load/run.sh fee-deadline 10 10m
```

Each run prints a per-route table (count, P50, P95, P99, max, pass/fail against the target)
and saves the full k6 JSON to `backend/load/.data/results/`. k6 exits non-zero when a target
is missed.

**Check the machine first.** `run.sh` measures idle `/health` latency before it starts and
warns above 20 ms. On a busy desktop (other dev servers, containers, a test watcher) every
route reads several times slower than the code is: one run on 19 Nov showed P95 above 5 s on
every route while the machine sat at 100 % CPU, and the same code passed comfortably once it
was quiet. Sample the backend's own CPU alongside a run to tell the two apart.

## 4. Results (19 Nov 2026, branch `upgrade/roadmap-2027`)

Local machine: 12 logical cores, the same count as the production VPS. Postgres 16 runs with
default settings, as production's does (128 MB shared buffers, 100 connections). The API runs as one
`tsx` process with its default pool (cores × 2 + 1 = 25 connections), as production does.
The desktop was not idle: other dev servers and containers kept it at 60–75 % CPU. Read the
numbers as an upper bound.

**All three pass at 10×.** Times in ms. The highest P95 among the read routes is in bold.

| Result day, 62 req/s | P50 | P95 | P99 |
|---|---|---|---|
| `GET /auth/me/attendance` (slowest dashboard query) | 27 | **230** | 357 |
| `GET /gradebook/assessments` (teacher) | 38 | 236 | 456 |
| `GET /gradebook/report-card` | 19 | 196 | 327 |
| `GET /api/auth/get-session` | 11 | 110 | 171 |
| `POST /gradebook/assessments/:id/marks` (42 marks) | 42 | 365 | 534 |

| Fee deadline, 10 req/s | P50 | P95 | P99 |
|---|---|---|---|
| `POST /payments/webhooks/razorpay` (payment recorded) | 34 | 62 | 78 |
| `GET /fees-advanced/defaulters` | 27 | **38** | 49 |
| `GET /payments/student/:studentId` | 13 | 20 | 24 |

| Admission launch, 2.7 req/s | P50 | P95 | P99 |
|---|---|---|---|
| `POST /admissions/enquiries` | 139 | 171 | 204 |
| `POST /api/auth/sign-up/email` | 132 | 161 | 205 |
| `GET /admissions/enquiries` (status filter or search) | 70 | **154** | 175 |

Every route passed, with 0 failed requests and no dropped iterations. The JSON in `load/.data/results/`
has every route. The API used 30–53 % of one core on result day.

**Headroom: one API process tops out between 10× and 20×.** At 20× result day (119 req/s) the
median stays at 9–33 ms, but P95 rises to 0.4–1.8 s on every route while the process
reaches about 80 % of a core. That ceiling, about 100 requests a second, is roughly 16 large
schools at their own normal peak at the same moment. Plan a second API replica before the
customer base reaches that. Re-run `./load/run.sh result-day 20` after any change to the
request path to see whether the ceiling moved.

## 5. What the tests found and fixed

- **Bulk mark entry missed the write target (P95 1.7 s, max 5.2 s).** It saved a section's 42
  marks one by one, two queries each: 84 round trips. It is now one
  `INSERT … ON CONFLICT DO UPDATE` statement (`gradebook.service.ts` `bulkEnterMarks`):
  **P95 168–365 ms** across runs (the spread is the busy desktop). Marks for students of another institution are now skipped (the old loop saved
  them under this school's id), duplicates in one request keep the last entry, and a
  non-numeric mark is a 400 instead of a 500. Test: `tests/integration/gradebook-bulk-marks.test.ts`.
- **Every request looked up its session two or three times.** The global auth wall, the
  module's own `onRequest` hook (45 modules) and some route preHandlers all call
  `fastify.authenticate`, and each call repeated the session query and the MFA check. A request
  now remembers it passed (`plugins/auth.plugin.ts`), halving session queries on most routes.
  At the same 62 req/s the API's CPU fell from 50–70 % of a core to 30–53 %.
  Test: `tests/integration/authenticate-once.test.ts`.

## 6. Found, not fixed here

- **Role gaps inside a school.** These routes check only that the caller belongs to the school,
  not their role, so any student or parent account can call them:
  `GET /payments/invoices` (every invoice), `GET /payments/summary`, `GET /payments/student/:studentId`
  (any student's invoices), `GET /fees-advanced/defaulters`, `GET /admissions/enquiries` and
  `/admissions/enquiries/:id` (applicants' phone numbers), `GET /gradebook/report-card`
  (any student's marks). This is the F3 permissions work. It is listed here because the
  load test's student accounts can reach them.
- **`GET /fees-advanced/defaulters` writes** (it marks overdue installments on every call) and
  returns every past-due invoice without a limit: about 800 rows for the load school. It
  passes today. Move the status update to a daily job and page the list before schools with
  10,000+ students arrive.
- **Payment recording is read-then-write** (`markInvoicePaid`): two different payments for one
  invoice arriving at the same moment could lose one amount. Duplicate webhooks are already
  stopped by the Redis idempotency key; wrap the update in a transaction with an increment
  when partial payments become common.
- **Sign-up is CPU-bound.** Password hashing (scrypt) runs on the API's process, about
  0.13 s per sign-up (the median measured), and competes with every other request. 0.5 sign-ups a second (10× normal) is
  fine; a public admission form with an advertising push could need more.
- **One API process.** Production runs a single Node process. See the headroom figure in §4;
  past it, run a second replica (sessions and rate limits already live in Redis and Postgres).
