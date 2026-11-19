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

## Inside one school: student accounts (November 2026)

The cross-tenant probe proves school A cannot reach school B. It does not ask
what a **student** of school A can reach in school A. The student role probe
(`tests/integration/student-role-probe.test.ts`) does: it marks one row of every
model in a school, signs in a student of that school, calls all 408 routes, and
fails on any response carrying the marker that is not on its allowlist, or any
row the student changed.

**What it found (19 Nov 2026):** a student account could read school data on 62
routes, because RBAC let any member through a route that had no role list:
every invoice and fee concession, admission enquiries (applicants' phone
numbers), other students' marksheets, certificates, transfer certificates,
hall tickets, ID and library cards, attendance, hostel allotments and mess
bills, approval requests, inventory, saved reports, document templates and the
gradebook. No student write got through.

**The rule now** (`plugins/rbac.plugin.ts`): a student reaches an
institution-scoped route only if the route names `'student'` in its roles or
passes `students: true` to `fastify.rbac`. Routes opted in:

| Route | Why |
|---|---|
| `GET /payments/student/:studentId` | own invoices only (checked in the handler; another student's id is a 403) |
| `GET /entitlements/me` | which modules the school has on |
| Saathi: `POST /social/posts`, `GET /social/posts/institution`, `/posts/class` | the school and class feeds |
| `GET /chat/conversations` | the student's own conversations |
| Visionarium reading, test series, attempts, submissions | student features |

The probe's allowlist (`STUDENT_READABLE`) names the nine reads that still show
school-wide data to a student, each with its reason. The same file checks that
every call the student app makes (`/student/*` pages) still answers 200.

**Rules for new code:** a route for staff needs nothing extra; students are kept
out by default. A route students use passes `students: true` and, if it takes a
student id, checks it is the caller's own. A route that should not be open to
teachers still needs its own `requireRole` (teachers are not restricted by this
rule; that review is part of F3, permissions).
