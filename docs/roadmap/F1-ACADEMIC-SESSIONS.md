# F1: Academic sessions, terms and the school calendar

Status: built locally on `upgrade/roadmap-2027` (19 Nov 2026). Not pushed or deployed.
Roadmap entry: [VIDYAVERSE-ROADMAP-2027.md](VIDYAVERSE-ROADMAP-2027.md), Phase 1, F1.

## What a school gets

- **Sessions** (`AcademicSession`): the school year, for example "2026-27", from 1 April to 31 March by default.
  - The lifecycle is draft → active → closed → archived.
  - One session is *current*, and setting it also sets `Institution.academicYear`, which the rest of the code still reads.
  - Sessions are never deleted, only archived.
- **Terms** (`AcademicTerm`): term, semester, trimester or quarter. They must sit inside their session and must not overlap.
- **Calendar** (`AcademicCalendarDay`): holidays, special working days, exam days and events, plus weekly off days per session (Sunday by default).
  - `GET /:id/working-days` counts the school days in a range: every day, minus weekly offs and holidays, plus any special working day that falls on a weekly off.
- **Locks**: once a session is closed, its marks (CCE and marksheet), attendance, invoices and fee structures are read-only.
  - A write that is refused returns **409 `SESSION_CLOSED`**.
  - **Payments are still recorded** against a closed session's invoices.
  - An admin can reopen a closed session, with a reason of at least 10 characters. Every lifecycle change writes an `audit_logs` row with `entity_type = 'academic_session'`.
- **Admin page**: `/app/academic-sessions` (sidebar → System → Academic Year).
  - Main admins and school admins can edit.
  - Other staff can view.

## API (`/api/v1/academic-sessions`)

| Route | Who | Notes |
|---|---|---|
| `GET /` | staff | Lists sessions. A school with no current session gets its own `academicYear` as one. |
| `GET /current` | staff and students | The current session, with its terms. |
| `GET /:id` | staff | Includes terms. |
| `POST /` | admins | `{ name?, startDate, endDate, weeklyOffDays?, status? }`. One session per start year; no overlapping dates. |
| `PATCH /:id` | admins | The start date must stay in the same calendar year, because rows link by start year. |
| `POST /:id/activate` · `/current` · `/close` · `/archive` | admins | Closing the current session is refused; make another one current first. |
| `POST /:id/reopen` | admins | `{ reason }`, audited. |
| `PUT /:id/terms` | admins | Replaces all terms. |
| `GET /:id/calendar` · `POST /:id/calendar` · `DELETE /:id/calendar/:dayId` | read: staff; write: admins | One row per date and kind. |
| `GET /:id/working-days?from&to` | staff | Clamped to the session's dates. |

List filters, new: `?academicSessionId=` on
- `GET /payments/invoices`
- `GET /payments/structures`
- `GET /student`
- `GET /hall-tickets/exam-schedules`

## How rows get their session (expand/contract)

Each of these tables has a new nullable `academic_session_id` (ON DELETE SET NULL):
- students
- exam_schedules
- calculation_engines
- fee_structures
- fee_concessions
- fee_installment_plans
- fee_invoices
- cce_assessments

The `academic_year` strings are still written; nothing reads the new column yet except the locks and the filters.

1. **On write**, in the same statement: `config/academic-session-link.ts` is a Prisma extension.
   - A row with a year string gets the session whose start year equals the string's first four digits ("2026-27", "2026-2027" and "2026" all mean the session starting in 2026). The session is created (active, April to March) if missing.
   - An invoice gets its fee structure's session, or else the session containing its due date.
   - A CCE assessment gets the session containing its date.
   - A student created without a year gets the school's current year. The column default is a fixed "2025-2026", so before this change admissions conversions, CSV imports and enrollments filed new students under last year once a school moved on.
2. **Daily at 02:30**: the BullMQ job `academic-session-link` runs the SQL linker (`modules/academic-sessions/linker.ts`). It catches what the extension misses: raw SQL, nested writes, and an `updateMany` without an institution. Idempotent.
3. **Once, at deploy**: `npx tsx src/scripts/backfill-academic-sessions.ts` (or `--report` to only count unlinked rows). On the 2,016-student load-test school it linked every row, and a second run changed 0 rows.

**Transaction safety.** The extension's lookups run on the unextended client, on a different connection from the caller's transaction. Postgres cannot see a wait between two of our own connections, so there are two safeguards:
- **Inserting a session gives up after 2 seconds** (`SET LOCAL lock_timeout`). If it times out, the row is left for the daily job.
- **The extension never marks a session current.** That stays in the sessions service and the linker. An UPDATE from the extension could wait on the very transaction that is setting the current session.

Names: the school's own year keeps its spelling ("2026-27"). Sessions first seen on other rows get the long form ("2026-2027").

## Replaced defaults

These hardcoded years are gone. The school's current year (`modules/academic-sessions/current.ts`) is used instead:
- `'2025-2026'` in `payments.service.ts` (fee structures) and `student/service.ts` (create, bulk create);
- `'2023-2024'` in `marksheet.service.ts`;
- the calendar-year fallback in `ensureCalculationEngine`.

## Fixes found on the way

- **Marksheet mark entry never checked that the exam belonged to the school.** A teacher could write marks into another school's exam schedule. It now returns 404.
- **`createInvoice` did not check the fee structure's school.** It now goes through the tenant client and returns 404.
- **The frontend called `/me/institution-role`, but the route is `/auth/me/institution-role`.** Every call returned 404, so the dashboard's teacher and school-admin views could never resolve a role. The path is fixed, and the route now falls back to the user's only school when none is selected, as RBAC does.

## Tests

- `tests/integration/academic-session-link.test.ts`: 9 tests.
  - Linking on create, update and updateMany, including inside an interactive transaction.
  - Invoices and CCE assessments.
  - The linker's idempotency.
  - The student default year.
  - The list filters.
- `tests/integration/academic-sessions.api.test.ts`: 8 tests.
  - The full lifecycle, overlaps, and roles.
  - Cross-school 404 and 403.
  - Terms, calendar and working days.
  - Reopen audit.
- `tests/integration/academic-session-locks.test.ts`: 6 tests.
  - Every locked write returns 409.
  - Payments still go through, and reopening lifts the lock.
  - The foreign-exam check.

## Deploy steps (with Phase 0, when the owner says go)

1. Apply migration `20261120090000_academic_sessions`. It is additive: three tables, eight nullable columns, a partial unique index and check constraints.
2. Deploy. The extension and the daily job start with the app.
3. Run `npx tsx src/scripts/backfill-academic-sessions.ts` in the backend container, then `--report` to check for unlinked rows.
4. Open Academic Year in the app and check that the current session and its dates are right. Schools that do not run April to March edit the dates there.

## Not done yet (contract phase and follow-ups)

- **Moving readers from `academicYear` strings to `academicSessionId`**, and later dropping the strings: the contract phase.
- **Merging the notices module's calendar events with the session calendar.** Both can hold holidays today.
- **Attendance percentages using working days.** Reports still count attendance sessions.
- **Year-end rollover** (carry dues forward, clone fee structures and timetables): roadmap item in Phase 2.
