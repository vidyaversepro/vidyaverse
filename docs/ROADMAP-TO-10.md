# Vidyaverse Pro: roadmap to a 10/10 rating

Written 27 Nov 2026 from `upgrade/roadmap-2027` (9496bec, **39 commits ahead of `main`**) at `H:\Trio\vidyaverse`, with `docs/roadmap/VIDYAVERSE-ROADMAP-2027.md`.

**First, compare with the stable server.** Your 12 schools run on a separate server. Before starting, record which commit that server runs (task 0.1), because some items below may already be fixed or missing there.

## Where it stands

| Area | Now | Target | What decides it |
|---|---|---|---|
| Complexity | 8.5 | 9 | Colleges and coaching add depth |
| Features | 9 | 10 | Sessions and rollover, parent portal payments, exam operations, colleges and coaching |
| Problem solved | 7.5 | 8.5 | Market fact; compliance (DPDP, APAAR, UDISE+) raises it |
| Against competitors | 5 | 8 | The Trio bundle, school references, local support |
| Viability | 7 (12 schools) | 9 | Renewals, 50+ schools, published case studies |
| Code quality | 6.5 | 10 | Phases 0 to 2 |
| Architecture | 7 | 10 | Phase 3 |

## What is holding the code and architecture scores down

1. **Security fixes not on `main`:** P0-1 Aadhaar encryption, P0-2 private bucket, P0-3 SSRF sandbox, P0-4 admin two-step sign-in, P1-5/6/7 one institution per request, plus P1-8 to P1-13 and H3 to H8. If production runs `main`, Aadhaar is plain text and student files are public.
2. **Weak typing:** 589 `any` (272 in `backend/src/modules`, 118 in `frontend/src/pages`, 54 in `frontend/src/components`, 28 in `backend/src/lib`) and 45 `@ts-ignore` (42 in backend modules).
3. **Tenant isolation lives only in app code** (`getTenantPrisma` in 45 files, `institutionId` filters in 140 module files). One missed filter leaks a school's data. There is no database-level guard.
4. **Large files:**

   | File | Lines |
   |---|---|
   | `backend/src/modules/student/service.ts` | 1,433 |
   | `frontend/src/pages/dashboard/InstitutionDetailPage.tsx` | 1,118 |
   | `backend/src/modules/id-cards/id-card.service.ts` | 804 |
   | `portfolio.service.ts` | 735 |
   | `FeesPage.tsx` | 711 |

5. **Single point of failure.** Vidyaverse is the sign-in provider (OIDC) for the other Trio apps. If it is down, all of them are.
6. **Two products, two trunks.** Production and the fork; decision D1 in the 2027 roadmap is still open.
7. **Repo clutter:** `after-cleanup-tests.txt`, `before-cleanup-tests.txt`, `delete-scratch.js`, `start.bat`, both `livekit.yaml` and `livekit.yml`, and both `package-lock.json` and `pnpm-lock.yaml` are tracked. `vidyaverse smtp.txt` sits in the folder (untracked, good). Keep it out of git forever and move the secret to the server's environment.
8. **`ARCHITECTURE.md` is out of date.** It says MySQL and 18 modules; the truth is PostgreSQL and 58 modules.
9. **CI is thin:** type check and Playwright only. No unit tests, lint or contract snapshots in CI, and no required checks.
10. **Local-only feature work:** F1 sessions, F3 permissions and F4 parent portal Phases 0 to 3.

---

## Phase 0: hours (security first)

| # | Task | Detail | Done when | Effort |
|---|---|---|---|---|
| 0.1 | Record what each server runs | Commit id on the stable server and on the other deployment; write it in `docs/ops/DEPLOYMENTS.md` | Both written down | 15 min |
| 0.2 | **Deploy the security fixes** | Use the rollout in `docs/security/PHASE0-ROLLOUT.md`: fresh database dump, run in `vv_dryrun` first, deploy, run the Aadhaar encryption backfill, move files to the private bucket, re-issue signed URLs, then test sign-in from every app that uses Vidyaverse (Book Buddy, Study Buddy, PDLMS, DCP) | Aadhaar column holds only ciphertext; a public URL to a student photo returns 403; admins get a second step | 4 to 6 h |
| 0.3 | Rotate exposed secrets | Any key that was ever in a tracked file or the public bucket path: SMTP, R2, OIDC signing keys | New keys live; old ones revoked | 1 h |
| 0.4 | Remove repo clutter | Delete the tracked junk files; keep one lockfile (pnpm) and one LiveKit config; add `*.txt` secrets patterns to `.gitignore`; turn on gitleaks in CI | `git ls-files` clean; gitleaks green | 1 h |
| 0.5 | Required checks | Branch protection on `main`: type check and E2E must pass | Saved | 15 min |

## Phase 1: days (code hygiene)

| # | Task | Detail | Done when | Effort |
|---|---|---|---|---|
| 1.1 | Remove `@ts-ignore` | 42 in backend modules; most date from the Prisma 5 → 7 and Fastify 4 → 5 upgrades and can be typed properly now | Zero `@ts-ignore`; `@ts-expect-error` only with a reason, at most 5 | 1 day |
| 1.2 | Type the backend | Replace the 272 `any` in `backend/src/modules` with Prisma types and the shared zod schemas (`@vidyaverse/shared-validation`); request and response types from the schemas | `no-explicit-any` as error in `backend/` | 3 days |
| 1.3 | Type the frontend | The 118 + 54 + 25 `any` in pages, components and lib: React Query hooks typed from the same zod schemas | `no-explicit-any` as error in `frontend/` | 3 days |
| 1.4 | Split the big services | `student/service.ts` → `admission`, `profile`, `promotion`, `documents`, `import`, `search`; `id-card.service.ts` → layout and data; `InstitutionDetailPage` → tabs as components | No file over 500 lines | 2 days |
| 1.5 | Lint and format | ESLint with `no-console` (scripts excepted), `max-lines`, `complexity`, import order; Prettier, one format commit, `.git-blame-ignore-revs` | CI checks both | 0.5 day |
| 1.6 | Full CI | Add unit and integration tests (`backend/tests`), lint, format check and contract snapshots (`docs/testing/CONTRACT-SNAPSHOTS.md`) to CI | All required on `main` | 1 day |
| 1.7 | Rewrite `ARCHITECTURE.md` | PostgreSQL, 58 modules, the OIDC provider role, R2, LiveKit, BullMQ, the entitlements catalogue | Matches the code | 2 h |

## Phase 2: weeks (tenant isolation in the database)

| # | Task | Detail | Done when | Effort |
|---|---|---|---|---|
| 2.1 | Inventory | List every table that holds a school's data and its `institutionId` path (direct column or through a parent) | A table in `docs/security/` | 1 day |
| 2.2 | Add `institutionId` where it is only indirect | Additive columns, filled by a backfill, kept in step by trigger | Every tenant table has the column | 3 days |
| 2.3 | Row-level security | `ENABLE` + `FORCE ROW LEVEL SECURITY` with a policy on `current_setting('app.institution_id')`. A Prisma client extension sets it per transaction from the request. A separate role for platform-wide jobs. The app role is not a superuser. | A query with no institution set returns nothing | 1 week |
| 2.4 | Run the cross-tenant suite against it | `docs/security/CROSS-TENANT-SUITE.md`, plus a new test that removes one app-level filter on purpose and proves the database still blocks | Suite green; the planted bug is caught | 2 days |
| 2.5 | Indexes for policies | Make sure each policy column leads a usable index; re-run the k6 load tests (H8) | No load-test regression over 10% | 1 day |

## Phase 3: architecture

| # | Task | Detail | Done when | Effort |
|---|---|---|---|---|
| 3.1 | One trunk | Decide D1: one development trunk, both deployments built from it, differences only in configuration and entitlements | One repo is the source; the other is a mirror or archived | 1 day decision + 2 days |
| 3.2 | Sign-in provider resilience | Run the OIDC part as its own small service or at least its own container with a health check and two replicas; rotate signing keys on a schedule; relying apps cache the JWKS and keep sessions alive briefly during an outage | Stopping one replica signs nobody out | 1 week |
| 3.3 | Module borders | Fastify modules may import only another module's public `index.ts`; enforce with lint; shared logic moves to `backend/src/lib` | Lint fails on a reach-in import | 3 days |
| 3.4 | Outbox for messages | WhatsApp, SMS, email and push from an outbox table written in the same transaction; BullMQ worker delivers | Failure tests pass | 3 days |
| 3.5 | Heavy jobs off the request | Bulk report cards, bulk ID cards, bulk certificates and exports go to BullMQ with progress | No request over 3 s at p95 | 3 days |
| 3.6 | Staging | Anonymised nightly snapshot (H5 exists), staging release gate before every production deploy | Every release passes staging | 2 days |
| 3.7 | Observability live | The H7 tracing and request ids, plus alerts: error rate, sign-in failures, queue depth, disk | Alerts reach your phone | 1 day |

## Phase 4: product gaps (from the 2027 roadmap, in school-calendar order)

| # | Feature | Must ship before | Effort |
|---|---|---|---|
| 4.1 | F1 academic sessions, terms and locks (built locally) → deploy with its migration and backfill | Session change, March 2027 | 2 days |
| 4.2 | Year-end rollover and promotion, admissions for the new session | March 2027 | 2 weeks |
| 4.3 | F3 custom staff roles (built locally) → deploy | Before rollover | 1 day |
| 4.4 | F4 parent portal Phase 4: online fee payment and receipts; then attendance, homework and results for parents | April 2027 | 2 weeks |
| 4.5 | Exam operations: seating, invigilation, mark entry locks, result publishing, the NEP holistic progress card | Annual results 2027 | 3 weeks |
| 4.6 | Compliance: DPDP consent and parent consent for minors, data-rights requests, breach register; UDISE+ and APAAR exports; 80C fee certificate; RTE 25% tracking | DPDP duties, May 2027 | 3 weeks |
| 4.7 | Library catalogue depth (or rely on Book Buddy in the bundle) | | 1 week |
| 4.8 | Colleges and coaching: semesters, credits, batches, course fees | College year, July 2027 | 6 to 8 weeks |
| 4.9 | Trio bundle: one sign-in, one bill, one parent app across Vidyaverse, Book Buddy and Study Buddy | | 3 weeks |

## Phase 5: proof

Penetration test (CERT-In empanelled; schools and boards may ask); a DPDP audit by a lawyer; uptime and incident history published to schools; a monthly restore drill; case studies from 2 or 3 of your 12 schools.

## Phase 6: the engineering record

| # | Task | Detail |
|---|---|---|
| 6.1 | Decision records | `docs/decisions/`, in your words: Fastify modules, Better Auth, Vidyaverse as the identity provider, Aadhaar encryption design, private files with signed URLs, RLS, additive-only migrations, dark launch by entitlements, the clean-room rule for reference systems |
| 6.2 | Short "why" comments; history goes to the decision records | |
| 6.3 | Pull requests with your review, `CODEOWNERS`, conventional commits, `CHANGELOG.md` per release, `CONTRIBUTING.md` | |
| 6.4 | School feedback log | Which school asked for what, and what you decided. This shows product thinking that no tool supplied. |
| 6.5 | Commit trailers | Co-author lines on new commits are your choice. Do not rewrite past history. In due diligence: designed and owned by you, built with AI assistance. The decision records and the school feedback log are the proof. |

## Score check

| After phase | Code | Architecture |
|---|---|---|
| 0 | 7 | 7 |
| 1 | 9 | 7.3 |
| 2 | 9.4 | 8.8 |
| 3 | 9.7 | 10 |
| 6 | 10 | 10 |

## Definition of done

Tests added and green in CI; `tsc`, lint and format clean in both workspaces; contract snapshots unchanged unless the change is intended; a sign-in test from each relying app for any auth change; a decision record for any choice; a `CHANGELOG.md` entry.
