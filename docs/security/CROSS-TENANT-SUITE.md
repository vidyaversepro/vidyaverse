# Cross-tenant suite (H3)

Vidyaverse holds many schools in one database. The commonest way such an app
leaks is an id from another school: `GET /things/<id of B's thing>` answered
for a member of school A. These tests look for exactly that.

## What runs

| Test | What it proves |
| --- | --- |
| `tests/integration/cross-tenant.test.ts` | Every route with an id in its path, called as school A's `main_admin` and `school_admin` with school B's ids, returns none of B's data and changes none of B's rows. |
| `tests/integration/content-visibility.test.ts` | Rules the probe cannot see: drafts vs published, platform vs school content, students acting only for themselves, Saathi post scopes, staff-only template writes. |
| `tests/integration/tenant-context.test.ts` | RBAC refuses a request that names two institutions, and closed `support` access (P1-5/6). |

Both run in CI (`.github/workflows/typecheck.yml`, job `integration`) against
Postgres and Redis service containers, after `prisma migrate deploy`.

## How the probe works

1. `src/utils/route-inventory.ts` records every route as the app registers it,
   so a new route is probed without editing the test.
2. `tests/support/row-factory.ts` seeds school B with one row of every model the
   routes refer to, filling required fields from the Prisma schema and creating
   parents as needed. Text fields carry a random marker.
3. Each route is called with B's ids (and a valid body, from `BODIES`, so writes
   reach the tenant check rather than stopping at validation).
4. A finding is a 2xx response containing the marker (**LEAK**), or any change
   to a school B row (**MUTATED**) — for writes, every seeded B row is compared,
   not only the one in the URL.

The run prints `CROSS_TENANT_REPORT` with counts by outcome, plus the routes it
could not decide (`inconclusive`, `serverErrors`, `unmapped`). Those lists
should stay empty; a new entry means a route needs a `ROUTE_PARAMS` mapping or a
`BODIES` entry.

```bash
cd backend
pnpm run test:integration -- tests/integration/cross-tenant.test.ts
```

## Rules for new code

- Look rows up by `{ id, institutionId }`, never `id` alone. `requestTenant()`
  and `tenantWhere()` in `src/utils/tenant-scope.ts` give the verified school
  (or null for a super admin acting platform-wide).
- Take the institution from `request.institutionId` (RBAC-verified), never from
  the query, body or a multipart field. RBAC checks those only for the
  `institutionId` key, and multipart forms are parsed after RBAC runs.
- Copy update payloads through an allow-list (`pickFields`) so an update cannot
  move a row to another school.
- A related id in a body (`classId`, `sectionId`, `studentId`, `linkedArticleId`)
  must be checked against the same school before it is written.

## Found and fixed (October 2026)

| Area | Problem | Fix |
| --- | --- | --- |
| Branches | read/update/delete by id alone | tenant-scoped lookups; editable-field allow-list |
| Institution authorities | update/delete by id alone | scoped to the institution in the path |
| Visionarium | reads trusted `?institutionId=`; updates by id alone; school admins could publish platform-wide and create issues; any user could submit test attempts for any student | verified-school visibility; tenant-checked writes; issues for the platform owner only; students act only for themselves |
| Jobs | SSE progress stream followed any job id; missing job was a 500 | ownership checked before streaming; 404 |
| Student photo ZIP import | form field `institutionId` overrode the verified school (could overwrite another school's photos) | the field may only repeat the verified school |
| Saathi links | anyone could set any link to `blocked`; errors were 500s | only the two people on a link see or change it |
| Saathi posts | comments and reactions on any post; class feed by any `classId`; post's school taken unchecked from the body | per-scope visibility check; feed scoped to the school (a student's own class); school from RBAC |
| Templates | any member, including students, could create/edit/delete | staff roles only |
| `/api/v1/photo` | stub CRUD with no authentication | removed |

## Known gap

The probe drives ids in the **path**. Ids in the **query string or body** other
than `institutionId` (for example `classId` on a list endpoint) are not probed
automatically yet; the review above covered the modules where they were found,
and `content-visibility.test.ts` pins those. Extending the probe to fill
query/body ids from the row factory is the next step.
