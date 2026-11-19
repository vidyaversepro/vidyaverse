# F3: Fine-grained staff permissions

Status: built locally on `upgrade/roadmap-2027` (19 Nov 2026). Not pushed or deployed.
Roadmap entry: [VIDYAVERSE-ROADMAP-2027.md](VIDYAVERSE-ROADMAP-2027.md), Phase 1, F3.

## What a school gets

- **Custom staff roles.** A school builds roles such as Librarian or Accountant from `module.action` permissions, for example `fees.waive`, `marks.publish` or `library.manage`.
- **15 templates** to start from: principal, vice-principal, class teacher, subject teacher, head of department, accountant, librarian, transport manager, warden, receptionist, exam controller, registrar, dean, counsellor and nurse. A school picks one, renames it and ticks or unticks permissions. (Parent, student and alumni come with F4 and later; those people are not staff.)
- **Several roles per person.** A teacher who also runs the library holds Subject teacher plus Librarian. Their permissions add up.
- **Reach inside a module** (the role's *base role*):
  - *Whole school* (`school_admin`): sees every class and student inside the modules the role covers.
  - *Own classes only* (`teacher`): sees only the classes and sections the person is assigned to.
- **The four built-in roles are unchanged.** Main admin, school admin, teacher and student keep exactly today's access. A member with no custom role is decided by the route role lists, as before.
- **Admin page:** `/app/staff-roles` (sidebar → System → Staff Roles).
  - **Roles tab:** custom roles, each with a permission grid. The built-in roles are shown read-only, for comparison.
  - **Staff tab:** every staff member with their roles, and a Change button.
- **Staff area for all staff.** `/app` used to admit only platform admins (global role `admin` or `super_admin`). It now admits anyone with a non-student membership. The sidebar, the mobile tabs and the home page show only what the person's permissions allow. A custom-role member's home page lists the pages their roles open.

## How it is enforced

Two layers, in `plugins/rbac.plugin.ts`:

1. **Permission check (new), for members holding a custom role.**
   - A `preValidation` hook looks up the route in the map (`modules/access-roles/catalog.ts`). It runs before body validation, so a refused member learns nothing about what the route expects.
   - Every route maps to one of three things:
     - a permission;
     - `OPEN`: any member, for their own profile, chat, the Saathi feed and the app shell;
     - `PLATFORM`: guarded by a global role, never by a school role.
   - **Fail-closed.** A route missing from the map is refused with 403 `PERMISSION_UNMAPPED`. A permission the member lacks gets 403 `PERMISSION_DENIED`.
   - When the permission is granted, it stands in for the route's role list. Routes that only the **main admin** may use stay main-admin-only: a custom role is never the main admin.
2. **Route role lists (unchanged).** Members without a custom role are decided by these, exactly as before.

`fastify.requirePermission('fees.waive')` is available for new routes. Built-in roles hold the permissions `builtInPermissions()` gives them:
- main admin: everything;
- school admin: everything except `roles.manage`;
- teacher: the teaching set.

The new access-roles routes use it.

**Default mapping.** The first path segment gives the module; GET means `view`, other methods mean `manage` (or `mark` / `issue` / `send` for some modules). The overrides are written out in `RULES`:
- fee collection (`fees.collect`) and concessions (`fees.waive`);
- marks entry (`marks.enter`) and marksheet generation and ranks (`marks.publish`);
- student import, export, delete and Aadhaar;
- payroll (`hr.payroll`);
- POST routes that are really reads (attendance section reports, analytics report runs).

**The membership's built-in role follows the custom roles.** Assigning roles sets `user_institution_roles.role` to the widest base role among them, so checks such as section access, MFA policy and staff lists agree with the permission check. Custom roles with whole-school reach therefore need 2FA, like school admins.

**Cache.** Each API process caches a user's custom roles for 15 seconds. Changes made in that process clear it at once; another process sees them within 15 seconds.

## Guards (so a role is never a way to gain access)

| Rule | Error |
|---|---|
| Only someone holding `roles.manage` creates, edits, archives or assigns roles. Built in, that is the main admin only, as `/user/assign-role` was. Admins and anyone with `roles.view` can see roles. | 403 `PERMISSION_DENIED` |
| A role may only contain permissions the editor holds. Assigning requires holding everything the member would get **and** everything they hold now, so nobody can take over a wider account. | 403 `PERMISSION_ESCALATION` |
| Nobody changes their own roles, or edits a role they hold. | 403 `OWN_ROLES` |
| Students and the main admin never get custom roles. | 400 `NOT_STAFF` / `MAIN_ADMIN` |
| A role someone still holds cannot be archived. | 409 `ROLE_IN_USE` |
| An archived role cannot be given. | 409 `ROLE_ARCHIVED` |
| Taking the last custom role away leaves a **plain teacher**, never the role's base role (which could be wider). | – |
| Setting a built-in role with `/user/assign-role` ends the member's custom roles. | – |

Every change writes an `audit_logs` row with `entity_type = 'access_role'`. The actions are `access_role.create`, `access_role.update` (with the permissions added and removed), `access_role.archive` and `access_role.assign`.

## API

- `GET /api/v1/auth/me/permissions` returns the user's permissions in the selected school (or their only one): `{ role, custom, roles, permissions, staff, platform }`. It is exempt from the MFA enrolment wall, like `/auth/me`.
- `/api/v1/access-roles`:

| Route | Needs | Notes |
|---|---|---|
| `GET /catalog` | `roles.view` | Modules and actions with descriptions, templates, and the built-in roles' permissions. |
| `GET /` (`?archived=true`) · `GET /:id` | `roles.view` | Roles with their permissions and member count. |
| `GET /members` | `roles.view` | Staff memberships with their built-in role and custom roles. |
| `POST /` | `roles.manage` | `{ name, template?, baseRole?, permissions?, description? }`. A template supplies the base role and permissions that are left out. |
| `PATCH /:id` | `roles.manage` | Name, description, base role (members re-synced) and permissions (replaced). |
| `POST /:id/archive` | `roles.manage` | |
| `PUT /members/:membershipId` | `roles.manage` | `{ roleIds: [] }` replaces the member's roles; an empty list makes them a plain teacher. |

## Data (migration `20261121090000_access_roles`, additive)

| Table | Roadmap name | Notes |
|---|---|---|
| `access_roles` | `Role` | Per school; `key` unique per school; `base_role` limited to `school_admin` or `teacher` by a check constraint. Archived, never deleted. |
| `access_role_permissions` | `RolePermission` | One row per `module.action`. |
| `access_role_assignments` | `UserInstitutionRoleAssignment` | Links a membership (`user_institution_roles.id`) to a role; unique per pair. |

The tables are called `access_roles…`, not `roles`, because `Role` is already a type name in the RBAC code and a common word across the codebase. The staging anonymiser keeps role names and permission keys, since they describe jobs, not people.

## Tests

- `tests/integration/librarian-probe.test.ts` is the "done when" test.
  - A staff member holding only the Librarian template (whole-school reach, so the old role lists would have let them nearly everywhere) calls every route: 465 of them.
  - The Librarian template is the library plus three read permissions it needs to issue cards: `students.view`, `classes.view` (the class and student lists in the generate dialog) and `documents.view` (the card designs). It has no write permission outside the library, and the test checks that.
  - Every route mapped to a permission the template lacks is refused with `PERMISSION_DENIED`, platform routes refuse, and member-open routes show school data only where listed.
  - The library routes and the three read permissions work.
  - `hr.view` is left out on purpose: it would also open payslips. A school that issues staff library cards adds it by hand.
- `tests/integration/permission-map.test.ts`:
  - every registered route is mapped;
  - only to catalogue permissions;
  - every permission guards at least one route;
  - the templates use only known permissions.
- `tests/integration/access-roles.api.test.ts`: 11 tests.
  - Templates, assignment and base-role sync, and `/me/permissions`.
  - The librarian and the accountant, and losing `fees.waive` taking effect at once.
  - Main-admin-only routes stay closed.
  - Escalation, own-role, main-admin and archive guards.
  - Cross-school 404s, removal back to teacher, `/user/assign-role` ending custom roles, and audit rows.
- The four built-in roles: the contract snapshots (`tests/contracts/`) and the student and cross-tenant probes still pass unchanged.

## Checked in the browser (local, 19 Nov)

- A main admin with no platform role signs in to `/app`, creates a role from a template on **Staff Roles** and assigns it on the Staff tab. The staff list can be searched.
- The librarian lands on their own home page. The sidebar shows Dashboard, Students, the document studio and Library only.
- The generate dialog lists the classes, sections and the library card design. A card made as the librarian appears on the Library Cards page as Active.
- Two fixes came out of this check:
  - after sign-in everyone goes to `/home`, which sends staff to `/app` and others to their own area;
  - pages that need a school (`usePageInstitution`) fall back to the staff member's own school, because only super admins have the school switcher.

## Found on the way (not changed)

- Three library routes answer **500** when the request body is incomplete: `POST /library-cards/generate/bulk`, `POST /library-cards/transactions` and `POST /library-cards/transactions/:id/return`. They should answer 400 or 422. This is old input handling and happens for any admin, not just custom roles.
- Several library-card routes already listed a `librarian` role that the `InstitutionRole` enum never had, so no one could match it. A custom librarian role now reaches them through `library.*`.
- **Bulk card generation for a whole section timed out in the browser** (fixed, see below). The web client gives up after 30 s, and a section of 42 students takes longer than that. The server kept going, but the person saw an error and no result, and failed cards were only counted, not logged. This affected school admins too.

## Bulk library cards run in the background

- `POST /library-cards/generate/bulk` checks the body (an incomplete one now gets 422, not 500) and records a `job_executions` row (`bulk_pdf_generation`). It puts the work on the `library-card-generation` queue and answers **202** with the job id straight away.
- The worker (`modules/library-cards/bulk-job.ts`, started with the other workers) makes the cards one after another and updates the row after every student.
  - Cards stay one at a time, because card numbers are counted per school. The queue runs two jobs at once, so two schools don't wait on each other.
  - A failed card is logged. The job row keeps up to 100 failures. People see our own error messages; renderer and storage errors show as "Could not make the card PDF".
  - Running a job twice (after a worker restart, say) is harmless: a student's existing active card is returned, not duplicated.
- `GET /library-cards/generate/bulk/:jobId` reports status, progress and failures, for the job's own school only. Permission `library.view`; built-in main and school admins.
- The generate dialog polls every 2 s and shows "Generating 12 of 42…" with a bar. While a job runs, the window can be closed: generation continues and the list refreshes as cards arrive. Other printables don't report progress, so their dialogs work as before.
- Checked locally: two sections of 42 finished in 30 and 36 s, 84 cards, one per student. One was closed part-way through. Test: `tests/integration/library-card-bulk-job.test.ts`.
- If Redis is down, the route answers 503 `QUEUE_UNAVAILABLE` and the job row is marked failed.
- Not covered: a worker that dies mid-job leaves its row `processing` until BullMQ re-runs the stalled job.
- Running locally, PDF cards need `PUPPETEER_EXECUTABLE_PATH` pointing at an installed Chrome, since Puppeteer's own Chrome is not downloaded on this machine. They also need the local MinIO storage settings; without them the storage endpoint comes from `backend/.env`.

## Deploy steps (with Phase 0 and F1, when the owner says go)

1. Apply migration `20261121090000_access_roles`. It adds three empty tables.
2. Deploy. Nothing changes for existing users until a main admin creates and assigns a custom role.
3. School staff without a platform role can now sign in to `/app`. Check that the school's teachers see the sidebar their built-in role suggests.

## Not done yet

- **Parent, student and alumni templates**: these come with F4 (guardian accounts) and later phases.
- **Teacher-level scoping inside modules** is still the old code: assigned sections for attendance and marks, where it exists. F3 decides which modules a person reaches, not which rows inside them.
- **Routes still check role lists for built-in roles.** Moving each route to `requirePermission` one at a time, as the roadmap suggests, is optional now: the map already gives every route a permission.
