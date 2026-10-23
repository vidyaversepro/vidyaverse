# Staging (H5)

Staging is a full copy of Vidyaverse with **anonymised** production data. Every
release reaches it before production, and production is deployed only after
staging is green.

Nothing in staging may reach a real person or a real account: no real names,
phones, emails or Aadhaar numbers, no WhatsApp from a school's number, no
payments into a school's Razorpay account, no production keys.

## One-time setup (Coolify)

Create a separate Coolify project, `vidyaverse-staging`. Share nothing with
production: no database, Redis, bucket or secret.

| Resource | Notes |
| --- | --- |
| PostgreSQL 16 | Its own instance. Database `vidyaverse_staging`. |
| Redis 7 | Its own instance (queues and rate limits must not mix with production). |
| Backend app | Same repo and Dockerfile as production, branch `main`, auto-deploy on push. |
| Frontend app | Same repo, branch `main`, `VITE_API_URL` pointing at the staging API. |
| R2 | Two new buckets (`…-staging` public and private) and an API token scoped to **only** those buckets. |

### Environment: what differs from production

| Variable | Staging value |
| --- | --- |
| `NODE_ENV` | `production` (staging must behave like production) |
| `DATABASE_URL`, `REDIS_URL` | the staging instances |
| `FRONTEND_URL`, `API_BASE_URL` | the staging domains |
| `BETTER_AUTH_SECRET`, `JWT_SECRET` | new values (`openssl rand -base64 48`) |
| `PII_ENCRYPTION_KEY` | a new key; the anonymiser clears the copied Aadhaar ciphertext |
| `DOCUMENT_SIGNING_KEY` | a **new** key, so staging documents never verify as real ones |
| `R2_*`, `R2_PRIVATE_BUCKET_NAME` | the staging buckets and token |
| WhatsApp / Meta tokens | unset, or a Meta test number |
| Razorpay | test-mode keys only |
| `RESEND_API_KEY` / SMTP | unset (every email is `@staging.invalid` anyway) |
| `ANTHROPIC_API_KEY` | a separate key with a low spend limit |
| GlitchTip DSN | same project, environment `staging` |
| `MFA_ENFORCEMENT` | `enforce` |
| `API_DOCS` | `on` |
| `SUPER_ADMIN_EMAIL` | the platform owner's address (kept by the refresh) |

Register the trio's staging apps as separate OIDC clients in staging; the
refresh replaces every copied client secret.

## Refreshing the data

Run on the VPS from a checkout of the commit staging runs, with backend
dependencies installed:

```bash
PROD_DATABASE_URL='postgresql://readonly:…@<prod-db>:5432/vidyaverse' \
STAGING_ADMIN_URL='postgresql://postgres:…@<staging-db>:5432/postgres' \
STAGING_DB=vidyaverse_staging \
STAGING_PASSWORD='<12+ characters, shared with the team>' \
KEEP_EMAILS='owner@…,qa@…' \
scripts/staging/refresh-staging-db.sh
```

What it does (`scripts/staging/refresh-staging-db.sh`):

1. Creates `vidyaverse_staging_incoming`. Staging never serves it.
2. Streams a `pg_dump` of production into it. The dump is never written to disk.
3. Runs `prisma migrate deploy` so the copy matches this commit's schema.
4. Runs `src/scripts/anonymise-snapshot.ts --apply` on it, in one transaction:
   - names, phones, emails and addresses → stable fakes;
   - Aadhaar, photos, signatures, face data, health notes, free text and tokens → cleared;
   - sessions, OIDC keys, 2FA secrets, outgoing-message queues → deleted;
   - social logins → removed; every password login → `STAGING_PASSWORD`;
   - dates of birth → same year, other day.
5. Asks you to stop the staging backend, then swaps the anonymised copy into
   `vidyaverse_staging` and drops the old one. Start the backend again.

Afterwards, sign in with a `KEEP_EMAILS` address (or any account) and
`STAGING_PASSWORD`. Admins enrol in two-step sign-in again.

The anonymiser refuses to run unless the database name is typed again, looks
like a copy, and is not `PRODUCTION_DATABASE_URL`. It also refuses while any
text or JSON column lacks a policy. When a migration adds a column, classify
it in `backend/src/scripts/anonymise/policy.ts`; the unit test
`anonymise-policy.test.ts` fails until you do.

Without `--apply` the anonymiser only reports what it would touch:

```bash
cd backend
npx tsx src/scripts/anonymise-snapshot.ts --target "$URL" --confirm vidyaverse_staging_incoming
```

## Release gate

1. A PR merges to `main` only with CI green: typecheck, lint, unit tests, and
   integration tests (including the cross-tenant probe and contract snapshots).
2. Coolify deploys `main` to staging automatically.
3. Smoke check on staging (`scripts/staging/smoke.sh <staging API URL>`), then
   by hand: sign in as an admin (two-step), open students, generate one ID card
   PDF, open fees, and confirm nothing was sent on WhatsApp.
4. Deploy the same commit to production by hand in Coolify. Production does not
   auto-deploy from `main`.
