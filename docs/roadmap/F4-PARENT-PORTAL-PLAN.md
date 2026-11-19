# F4 plan: guardian accounts and the parent portal

Status: plan, 19 Nov 2026. Nothing built yet. Roadmap entry: [VIDYAVERSE-ROADMAP-2027.md](VIDYAVERSE-ROADMAP-2027.md), F4.

**Done when** (roadmap): a parent can pay a fee and download the receipt in under 60 seconds on a ₹8k Android phone over a 3G connection.

## What exists today

| Piece | State |
|---|---|
| `Guardian` + `GuardianStudentLink` tables (many children per guardian, notify toggles) | Exist, used only by WhatsApp messaging. No login. No production code creates guardian rows; CSV import only fills `Student.guardianPhone`. |
| Parent role | Missing. `InstitutionRole` is main_admin, school_admin, teacher, student. |
| OTP login | Missing. better-auth 1.4.20 ships a `phone-number` plugin (OTP send callback, sign-up on first verify). |
| WhatsApp sending | Meta Cloud API client and outbox exist. No `authentication` (OTP) template. |
| SMS sending | Mock only. Real SMS needs DLT registration (F7). |
| Student portal `/auth/me/*` | Attendance, today's timetable, notices, transport, hostel, documents, for the one student whose `userId` is the login. |
| Fees | Invoices readable by the student. Razorpay payment link + webhook + `markInvoicePaid` exist, but only an admin can create a link. No receipt PDF (`FeePayment.receiptUrl` never set). |
| Notices | `parents` audience defined but nothing reads it. No acknowledgement. |
| Transport | GPS ingest keeps the last position of a trip. No push, no history. |
| Leave, PTM, consent ledger, profile-change requests | Missing (generic `ApprovalRequest` could carry profile changes). |
| PWA | Nothing: no manifest, service worker or app icons. |

Two things found that matter once parents are let in:
- `/auth/me/*` routes check only the session, not the member's role or `studentAccessEnabled`.
- `POST /assignments/:id/submit` trusts `studentId` from the body, and `GET /assignments/student/:studentId` checks no ownership. Both are closed to students today by the RBAC default; they must be fixed before any family role reaches them.
- Today a parent who signs up with the email in `Student.parentEmail` becomes the **student** login for that one child. That stays working; guardian accounts are a separate, new path.

## Choices made (change any before Phase 1)

1. **A new `parent` institution role**, closed by default like students: a route serves parents only if it opts in (`rbac({ parents: true })`). Parents never reach staff routes, and the F3 permission map does not apply to them.
2. **Phone login without email.** `User.email` stays required; OTP sign-up stores a stand-in address on a reserved domain (`<id>@phone.vidyaverse.invalid`), never mailed. No schema change to `User` beyond the plugin's phone columns.
3. **OTP through a provider interface**: WhatsApp first (needs an approved Meta `authentication` template), SMS when F7 brings DLT. Locally and in tests a dev provider logs nothing secret and returns the code to the test harness only. Codes: 6 digits, 5 minutes, hashed, 5 tries, rate-limited per phone and per IP (closes P1-8 for this flow).
4. **Who may sign in:** only a phone that matches a `Guardian.whatsappNumber` linked to at least one active student. Unknown numbers get the same "code sent" answer (no account discovery) and no code.
5. **Guardian rows are created from existing student data** by a backfill script and on student create/update/import, from `guardianPhone` and `contact`, so schools don't re-enter parents.
6. **Payment:** a parent starts payment from the portal; the server makes (or reuses) the Razorpay payment link for that invoice and the parent goes to the hosted page (UPI included). The webhook marks it paid and a receipt PDF is made in the background.
7. **PTM booking and live bus map are last** (Phase 7), after everything the "done when" needs.

## Phases

**Phase 0. Close the gaps first.** Done 19 Nov (local).
- **Assignment submit** now refuses a student from another school (404) or outside the assignment's section (422). Before, staff could write a submission for any student id. Test: `tests/integration/assignment-submit.test.ts`.
- `GET /assignments/student/:studentId` needed nothing: the tenant client already keeps it inside the school, and only staff reach it.
- **`/auth/me/*` left as it is, on purpose.** Checking `studentAccessEnabled` there, as `rbac` does, would not close anything real:
  - Nothing in the app creates a `student` membership or ever sets `studentAccessEnabled`; it defaults to off.
  - Student logins exist only through `Student.userId`, set by an admin's link or the `parentEmail` match at sign-up. That link is the grant, and these routes already serve only the linked student.
  - Enforcing the switch would lock out every student who has a membership and change nothing for the rest.
  - So the switch is unused today. Phase 1 decides how family access is switched on and off, for parents and students alike.
- **Parents never reach these routes**: they are closed to the new role by default, and parents get their own `/me/children` routes (Phase 3) with the guardian check on every one.
- Also seen: the student dashboard's fee card calls `GET /payments/student/:id`, which goes through `rbac` and needs a membership, so students linked without one can't load it (read from the code, not tried in the browser). Phase 3 serves fees to families another way.

**Phase 1. Guardian accounts and the parent role.** Done 19 Nov (local, not browser-checked).
- **Switched on by the Mobile App module** (owner's choice): a parent account is refused everywhere with `PARENT_PORTAL_OFF` unless the school has `mobile_app`. No new setting.
- **Migrations:**
  - `20261122090000_guardian_accounts`: `parent` added to `InstitutionRole`; `guardians.user_id` (nullable), unique per school `(institution_id, user_id)` so one parent can have children in two schools, foreign key to users with `ON DELETE SET NULL`.
  - `20261122091000_guardian_link_source`: `guardian_student_links.from_student_record` marks links made from the student's own numbers.
  - The phone columns for the sign-in plugin come with Phase 2, when the plugin is added.
- **`rbac`:** parents are closed by default, like students. A route opens with `parents: true` (or `roles: ['parent']`) and then still needs the Mobile App module. Code `PARENT_NOT_ALLOWED` when closed.
- **Parents are not staff:** they are left out of the staff list and custom roles (`NOT_STAFF`), `/me/permissions` says `staff: false`, and OIDC membership claims leave them out, so the other apps never treat a parent as school staff. MFA is required only of school and platform admins, so parents are not asked for it.
- **Guardian sync** (`modules/guardians/guardian-sync.ts`):
  - The primary mobile (`contact`) becomes the primary guardian, named from the father, mother or guardian name; `guardianPhone` becomes a second guardian when it differs. Numbers are stored as 91 + 10 digits; anything that is not an Indian mobile is skipped.
  - Runs after student create, bulk create, CSV import, admission, update and the Family/Contact tabs, and nightly at 02:45 (`guardian-sync` queue). It never fails the save.
  - When a number changes on the record, the old number's link is removed. Links added by hand are never touched by the sync.
  - Backfill: `npx tsx src/scripts/backfill-guardians.ts [institutionId] [--report]`. On the local load-test copy: 2,016 students → 1,000 guardians and 2,016 links in 28 s.
- **API** `/api/v1/guardians`: list a student's guardians (admins and teachers); add, edit, make primary, change notify settings, remove (admins). A link from the record can't be removed here (409 `FROM_STUDENT_RECORD`); change the number on the record instead. Every change is audit-logged. In the F3 map the endpoints count as the Students module.
- **Family tab:** a Guardians panel under the form shows each guardian with Primary, "From student record" and portal sign-in status; staff with `students.manage` can add, make primary and remove. Not shown on the parent self-service form.
- **Tests:** `guardians/__tests__/guardian-sync.test.ts` (23), `tests/integration/guardian-accounts.test.ts` (5), contract `tests/contracts/guardians.json`.
- **Carry into Phase 3:**
  - Every parent route checks the guardian link, not the membership role, so a teacher who is also a parent works.
  - For a link from the record, also check at request time that the number is still on the student (`studentGuardianNumbers`), so a number changed during the day stops working before the nightly sync.
  - Numbers typed on the self-service form become guardians: those links are only as trusted as the form link the school sent. The form should not be sent to anyone but the family.

**Phase 2. OTP login.**
- better-auth `phone-number` plugin with our send callback and stand-in email; membership as `parent` in each linked child's school on first sign-in.
- Login page: "Parent? Sign in with your phone" (phone → code).
- Tests: send/verify, wrong code, expiry, lockout, rate limits, unknown number, no account discovery.

**Phase 3. `/me/children` API.**
- `GET /me/children` (the switcher) and per child: profile, attendance, timetable (week), homework, published results and report cards, invoices, notices (all + parents), transport, documents.
- Every per-child route checks the guardian–student link.
- Tests: `parent-role-probe` (cloned from the student probe): a parent sees only linked children, across two schools.

**Phase 4. Pay and receipt.**
- `POST /me/children/:id/invoices/:invoiceId/pay` returns a payment link (reuses an unexpired one).
- Receipt PDF on `markInvoicePaid` (background job), stored in `receiptUrl`; download route for parent and admin.
- Tests: webhook → paid → receipt; a parent cannot pay or download for another child.

**Phase 5. Parent portal UI and PWA.**
- `/parent` area: child switcher, home cards, attendance, homework, timetable, results, fees with Pay and Receipt buttons, notices.
- Widgets extracted from `StudentDashboardPage` so students and parents share them.
- PWA: manifest per school (name, colours and logo from `mobile-app` config + institution), small service worker (app shell cache only, never API data), app icons.
- Light on purpose: parent pages split into their own bundle; budget checked on a throttled run.
- **Done-when check:** scripted run with CPU 4x slowdown and 3G network throttling: sign in with OTP → open fees → pay (Razorpay test mode) → download receipt, timed under 60 s.

**Phase 6. Notices with acknowledgement.** `NoticeAcknowledgement` (notice, guardian, child, time); "requires acknowledgement" on a notice; staff see who has not acknowledged.

**Phase 7. Requests and the rest.**
- Leave application for a child (new model; class teacher approves).
- Profile-change requests through `ApprovalRequest` (admin approves, change applied).
- Consent: show and change the notify toggles; the full consent ledger stays with F9.
- PTM booking (teacher slots, parent books).
- Live bus position: poll the active trip's last ping every 15 s on a simple map.

## Needs the owner before production (not before building)

- Meta approval of a WhatsApp `authentication` template, and the WhatsApp credentials on the server.
- An SMS provider and DLT registration (F7) if SMS OTP is wanted at launch.
- Razorpay live keys (test keys are enough to build and check).

## Deploy (with Phase 0, F1 and F3, when the owner says go)

Migrations from Phase 1 on (`prisma migrate deploy`), then deploy, then the guardian backfill script once per environment (the nightly job keeps it current after that). Parents can sign in only once the OTP template is approved.
