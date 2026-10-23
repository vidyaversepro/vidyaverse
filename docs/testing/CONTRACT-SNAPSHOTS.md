# Contract snapshots (H4)

The roadmap's first rule is "do not break current features". The frontend, the
mobile app and the trio apps all read this API, so a response that loses a field
or changes a type breaks them even when every test of the backend passes. The
contract snapshots catch that.

## What is recorded

`backend/tests/integration/contracts.test.ts` seeds one school with a row of
every model, then calls **every GET route** in the route inventory with that
school's ids. For each route it keeps:

- the status code,
- who answered it (`main_admin`; `student` for the student portal;
  `super_admin` for platform routes; `main_admin@COLLEGE` when a module only
  applies to another institution type),
- for JSON, the response's **shape**: keys and value types, never values.

They live in `backend/tests/contracts/<module>.json`, one file per API module.

## What fails

| Change | Result |
| --- | --- |
| A recorded route is gone | fail |
| Status changed (200 → 404, 200 → 500, …) | fail |
| A key is gone, or a value changed type | fail |
| A new route with no contract | fail — record it |
| A new key in a response | passes; listed as additive |

`null` and empty arrays count as "no value seen" and match any type, so
optional data does not make the suite flaky. Objects keyed by ids or dates are
treated as maps.

## Recording

After an intended change (new route, new field, a deliberate break agreed with
the frontend and trio):

```bash
cd backend
UPDATE_CONTRACTS=1 pnpm run test:integration -- tests/integration/contracts.test.ts
git diff tests/contracts
```

Review that diff like code. A removed key in it is an API break: it needs the
expand → migrate readers → contract sequence from the roadmap, not a re-record.

## Coverage (October 2026)

184 GET routes; 176 answer 200. The rest are recorded as they are: downloads of
files that were never generated (404), student-portal routes for a student with
no hostel or transport assignment (404), a chat the admin is not in (403), the
WhatsApp webhook's token check (403), and the `/docs` redirect.

Writes (POST/PATCH/DELETE) are not snapshotted yet; their safety net is the
cross-tenant probe and the module tests.

## Fixed while recording

Recording showed these GET routes failing on every call:

| Route | Cause | Fix |
| --- | --- | --- |
| `GET /chat/conversations` | the route never resolved a school, so it queried a required column with null | membership-checked school when named; otherwise every conversation the user is in |
| `GET /jobs`, `GET /portfolios` | page/limit used as raw strings, so `skip` was NaN | parsed with the shared query schemas |
| `GET /analytics/platform` | refusal thrown as a plain `Error` (500) | `ForbiddenError` (403) |
| `GET /docs/json`, `/docs/yaml` | the OpenAPI generator cannot read Zod route schemas | those schemas are left out of the docs until H6 adds a Zod type provider |
