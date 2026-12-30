# Vidyaverse Pro: execution plan (session by session)

How to carry out `docs/ROADMAP-TO-10.md`. Each session below is one sitting with one goal. Each ends in local commits and a done check. Paste the session's opening prompt into a new Claude Code session opened at `H:\Trio\vidyaverse`.

## Start state (27 Nov 2026)

- **Branch:** `upgrade/roadmap-2027` at 9496bec. It is 39 commits ahead of `origin/main` and 1 behind: 6d9203c, the footer PIN fix, is not merged.
- **Untracked:** `docs/ROADMAP-TO-10.md` and this file.
- **CI:** `.github/workflows/e2e.yml` and `typecheck.yml` only.
- **Production:**
  - Webyne runs `main` 6d9203c. Pushing `main` deploys it.
  - The 12 schools use the **stable copy on another server**.

## Rules for every session

1. **Do not touch the stable copy.** Never SSH to it, deploy to it, or read its database.
2. **Local commits only.** No `git push` and no deploy. Pushing `main` auto-deploys Webyne.
   - When you do push one day, use full refs: `git push origin refs/heads/X:refs/heads/X`. Local branches named `origin` and `pro` exist and confuse short names.
3. **Never read or change `backend/.env` values.** Tests use their own env script (see the test recipe below).
4. **`vidyaverse smtp.txt` never goes into git.**
5. **No competitor names** in code, docs, seeds or commits.
6. **Do not rewrite history.** No rebase of pushed commits, no squashing of old ones.
7. **One session at a time writes in this folder.** A second session needs its own worktree.
8. **End of every session:** type check, unit tests and lint green, a `CHANGELOG.md` line, and a commit with a conventional message (`chore(repo): …`, `refactor(student): …`).

## Test recipe (every session needs it)

```bash
cd H:/Trio/vidyaverse
CI=true pnpm install --frozen-lockfile
cd backend && npx prisma generate --schema prisma/schema.prisma   # plus the taxonomy and entitlements schemas
cd .. && pnpm --filter @vidyaverse/shared-validation run build
pnpm -r type-check
pnpm --filter @vidyaverse/backend run test:unit
pnpm --filter @vidyaverse/frontend run test
```

**Integration tests:**
1. Run `docker start vv-sec-test-pg vv-sec-test-redis vv-sec-test-minio` (ports 15433, 16379).
2. Write a scratch env script with fake values for every required variable in `backend/src/config/env.ts`: DATABASE_URL to port 15433, JWT_SECRET, BETTER_AUTH_SECRET, R2_* fakes, PII_ENCRYPTION_KEY, DOCUMENT_SIGNING_KEY, SUPER_ADMIN_EMAIL.
3. Run it with `MSYS2_ENV_CONV_EXCL='*'`.

Never run bare `npx vitest run` in `backend/`. Re-record contracts only on purpose, with `UPDATE_CONTRACTS=1`.

---

## Session 1: baseline and the missing merge (1 to 2 h)

**Goal:** know what is green today, and get the branch level with `main`.

1. Run the test recipe. Write the results to `docs/ops/BASELINE-2026-11.md`: type errors per workspace, unit pass/fail, integration pass/fail, lint warnings, and counts of `any`, `@ts-ignore` and `console.log`.
   - Use `git grep -c` so the numbers can be repeated.
2. `git merge origin/main` brings in 6d9203c (the footer PIN). Resolve the conflict in the footer only, then re-run the type check.
3. Write `docs/ops/DEPLOYMENTS.md`. It holds:
   - the Webyne app ids, fqdn and commit 6d9203c;
   - "stable server: owner records the commit; not managed from this repo";
   - the rule that pushing `main` deploys.

**Done when:** the baseline file exists, the merge is committed, and type check and unit tests are no worse than before the merge.

> Opening prompt: "Read docs/EXECUTION-PLAN.md and do Session 1 only. Do not touch the stable copy, do not push."

## Session 2: Phase 0.4, clean the repo (1 to 2 h)

1. Run `git ls-files` and confirm what is tracked before deleting anything.
2. **Remove** (only if tracked):
   - `after-cleanup-tests.txt`, `before-cleanup-tests.txt`, `delete-scratch.js`, `start.bat`;
   - in `backend/`: `check-category.ts`, `check-db.ts`, `check-hash.ts`, `check-link.ts`, `check-user.ts`, `check.cjs`, `check_section.cjs`, `count.cjs`, `fix-student.ts`, `test_api.cjs`, `test_update.cjs`, `backend-dev.log`, `run-migration.ps1`, and `jest.config.cjs` (vitest is used);
   - `frontend/frontend-dev.log`.
3. If one of these scripts is still useful, move it to `backend/scripts/` with a one-line header saying what it does. Do not delete it.
4. **One LiveKit config:**
   - Use `git grep -n "livekit.y"` to find which one compose and the Dockerfiles read.
   - Keep that one and delete the other.
5. **One lockfile:** delete `package-lock.json`, keep `pnpm-lock.yaml`, then run `pnpm install --frozen-lockfile` to prove it still works.
6. **`.gitignore`:**
   - add `*.log`, `*smtp*.txt`, `*secret*.txt`, `*.env.local`, `frontend/dist`, `backend/uploads`;
   - check that `vidyaverse smtp.txt` shows as ignored with `git check-ignore -v "vidyaverse smtp.txt"`.
7. **Secret scan:**
   - add `.github/workflows/gitleaks.yml` (gitleaks-action, full history);
   - run `gitleaks detect` locally if it is installed.
   - **Any finding goes to the owner as a list.** Do not try to rewrite history. Rotating keys is the owner's job (Phase 0.3).

**Done when:** `git ls-files` is clean of junk, install works from the pnpm lockfile alone, and the gitleaks workflow file exists.

## Session 3: Phase 1.1, remove every `@ts-ignore` (half a day to a day)

1. `git grep -n "@ts-ignore"` should show 45: 42 in `backend/src/modules` and 3 elsewhere. Write the list to the session notes.
2. Fix one file at a time.
   - Most of them hide Prisma 7 result types or Fastify 5 request typing.
   - Use `Prisma.XGetPayload<{ include: … }>`, Fastify's `FastifyRequest<{ Body: …; Params: … }>`, and the zod-inferred types from `@vidyaverse/shared-validation`.
3. Where no clean type exists (a third-party library bug), use `// @ts-expect-error <reason>`, at most 5 in the whole repo.
4. Add the ESLint rule `@typescript-eslint/ban-ts-comment` with `ts-ignore: true` and `ts-expect-error: 'allow-with-description'`.
5. Commit per module folder, for example `refactor(fees): type the request handlers, drop @ts-ignore`.

**Done when:** `git grep "@ts-ignore"` is empty, type check and unit tests are green, and integration tests are green for the touched modules.

## Session 4: Phases 1.5 and 1.6, lint, format and full CI (1 day)

1. **ESLint, in both workspaces:**
   - `no-console` as error, with `backend/src/scripts/**` and `backend/scripts/**` excepted;
   - `max-lines` 500 warn / 800 error for now (tightened to 500 error after Session 7);
   - `complexity` 15 warn;
   - `import/order`;
   - `@typescript-eslint/no-explicit-any` as **warn** for now (error after Sessions 5 and 6).
2. **Logger:** replace server-side `console.*` with the Fastify logger (`request.log` in handlers, the shared pino logger in `backend/src/lib`). Frontend: a small `lib/log.ts` that is silent in production except for errors.
3. **Prettier:**
   - add `.prettierrc` and `.editorconfig` (LF);
   - make one commit that only formats: `style: format the whole repo with Prettier`;
   - add its hash to `.git-blame-ignore-revs`;
   - run `git config blame.ignoreRevsFile .git-blame-ignore-revs`.
4. **CI.** Add `.github/workflows/ci.yml`:
   - a Postgres 16 and Redis service;
   - `pnpm install --frozen-lockfile`;
   - `prisma generate` for the three schemas;
   - build shared-validation;
   - `pnpm -r type-check`;
   - `pnpm -r lint`;
   - `prettier --check .`;
   - backend `test:unit`;
   - backend `test:integration`, with an env block of fake values only;
   - frontend `test`;
   - contract snapshots (see `docs/testing/CONTRACT-SNAPSHOTS.md`).

   Keep `e2e.yml`. Fold `typecheck.yml` into `ci.yml` and delete it.
5. Write `docs/ops/REQUIRED-CHECKS.md`, listing the check names the owner must mark as required on GitHub. That is Phase 0.5; the owner does it in GitHub settings.

**Done when:** lint, format check and every test job pass locally with `act` or by running the same commands by hand, and `ci.yml` is committed.

## Session 5: Phase 1.2, type the backend (2 to 3 days, split by module)

272 `any` in `backend/src/modules` and 28 in `backend/src/lib`.

1. Make a list with `git grep -c ": any\|as any\|<any>" backend/src`, sorted by count. Work from the biggest file down.
2. **Patterns:**
   - request bodies, params and queries: `z.infer` of the shared schema; add the schema to shared-validation if it is missing;
   - Prisma results: `Prisma.ModelGetPayload`;
   - JSON columns: a zod schema plus `parse` at the edge, not `any`;
   - catch blocks: `unknown` and a small `toError()` helper in `backend/src/lib/errors.ts`.
3. After each module: type check, then the unit and integration tests for that module.
4. At the end, set `no-explicit-any` to **error** in `backend/.eslintrc`.

Split into 5a (student, fees, exams, attendance), 5b (id-cards, portfolio, documents, certificates) and 5c (everything else plus `lib`). One sitting each.

**Done when:** zero `any` in `backend/src` (scripts excepted) and the lint rule is error.

## Session 6: Phase 1.3, type the frontend (2 to 3 days)

118 in `frontend/src/pages`, 54 in `components`, 25 in `lib`.

1. First type the API layer in `frontend/src/lib`: one typed `apiFetch<T>` and React Query hooks whose return types come from the shared zod schemas.
2. Then the pages, biggest first: `InstitutionDetailPage`, `FeesPage`, then the rest.
3. Form state: `z.infer` of the same schema the backend checks.
4. Event handlers: `React.ChangeEvent<HTMLInputElement>` and similar, never `any`.
5. Set `no-explicit-any` to error in `frontend/.eslintrc`.
6. **Browser check:** start backend and frontend locally with the scratch env (memory has the MinIO and Chrome env recipe). Open the 10 pages that were changed most, at phone (375) and desktop width. Look for console errors.

**Done when:** zero `any` in `frontend/src`, the rule is error, and the browser walk is clean.

## Session 7: Phase 1.4, split the big files (2 days)

1. **`backend/src/modules/student/service.ts`** (1,433 lines) becomes `student/services/admission.ts`, `profile.ts`, `promotion.ts`, `documents.ts`, `import.ts` and `search.ts`, plus `student/service.ts` as a thin facade. The facade re-exports the same function names, so routes do not change.
   - Move code without changing it in one commit, then tidy in a second.
2. **`id-cards/id-card.service.ts`** (804) becomes `layout.ts` (drawing) and `data.ts` (what goes on the card).
3. **`portfolio.service.ts`** (735): split by section.
4. **`InstitutionDetailPage.tsx`** (1,118): each tab becomes a component in `pages/dashboard/institution/_tabs/`, with data hooks in `_hooks/`.
5. **`FeesPage.tsx`** (711): table, filters, collect-fee dialog and receipts as components.
6. Tighten `max-lines` to 500 as error. If anything else breaks it, split it now or list it in the baseline file with a date.

**Done when:** no file over 500 lines in `backend/src` or `frontend/src` (generated files excepted), every test green, and the browser walk of the student, ID-card, institution and fees screens is clean.

## Session 8: Phase 1.7 and decision records (2 to 3 h)

1. **Rewrite `ARCHITECTURE.md` from the code**, not from memory:
   - PostgreSQL with Prisma 7 and three schemas (main, taxonomy, entitlements);
   - the module count (`ls backend/src/modules | wc -l`);
   - Fastify 5;
   - Better Auth;
   - the OIDC provider role for the other Trio apps;
   - R2 / MinIO with private objects and signed URLs;
   - LiveKit;
   - BullMQ / Redis;
   - the entitlements catalogue;
   - the Prisma extensions: super-admin guard, Aadhaar protection, academic-session link;
   - one diagram (mermaid).
2. Create `docs/decisions/` with a template and **drafts** of the decision records listed in roadmap 6.1. Mark each "Draft, owner to confirm in own words". The owner rewrites them, because the reasoning in them must be the owner's, not the tool's.
3. Add `CONTRIBUTING.md`: how to run, the test recipe, the rules above, the definition of done.

**Done when:** a reader can match every claim in `ARCHITECTURE.md` to a folder.

## Session 9: Phase 2.1 and 2.2, tenant inventory and columns (3 to 4 days)

1. **Inventory:**
   - a script `backend/scripts/tenant-inventory.ts` reads the Prisma DMMF and lists every model with a direct `institutionId`, an indirect path (through which parent) or none (global);
   - write the result to `docs/security/TENANT-TABLES.md`, and check it by hand for global tables such as taxonomy and plans.
2. **Additive migrations:** for each indirect table, add a nullable `institution_id` column, backfill it from the parent in the same migration, and add a trigger that fills it on insert and update from the parent.
   - Do not make it NOT NULL until the backfill is checked.
   - Migration names: `2026xxxx_tenant_column_<table>`.
3. Test on the scratch database (port 15433): migrate from empty, seed, check that no row has a null `institution_id`.

**Done when:** every tenant table has the column, the backfill check script reports 0 nulls, and the tests are green.

## Session 10: Phases 2.3 to 2.5, row-level security (1 to 1.5 weeks, 3 or 4 sittings)

1. **Roles** (in the migration, with names only, no passwords):
   - `vv_app` (no BYPASSRLS, not owner of tables);
   - `vv_platform` (BYPASSRLS, for super-admin jobs, the OIDC provider tables and migrations).

   Document in `docs/security/RLS.md` what the owner must set on each server. Passwords come from the owner, never from the repo.
2. **Policies:** for each tenant table, `ENABLE` and `FORCE ROW LEVEL SECURITY`, with a policy where `institution_id = current_setting('app.institution_id', true)::uuid`. Global tables get none.
3. **Prisma extension** `backend/src/lib/prisma-rls.ts`:
   - wraps each tenant request in an interactive transaction that runs `SELECT set_config('app.institution_id', $1, true)`;
   - `getTenantPrisma` uses it;
   - platform work uses a second client on `vv_platform`;
   - check that the existing extensions (super-admin guard, Aadhaar, academic session) still compose.
4. **Feature switch:** `RLS_ENFORCE=off|log|on`. In `log` mode, the policies stay off and a test helper compares results, so it can roll out safely later.
5. **Tests:**
   - run `docs/security/CROSS-TENANT-SUITE.md` as automated integration tests;
   - add a test that removes one `institutionId` filter on purpose (test-only flag) and proves the database still returns nothing from the other school;
   - add a test that a query with no institution set returns no rows.
6. **Indexes:** each policy column leads an index (`EXPLAIN` on the 20 most-used queries). Re-run the H8 k6 load test if the setup exists locally and write the before/after numbers in `RLS.md`.

**Done when:** the suite is green with `RLS_ENFORCE=on`, the planted bug is caught, and the load difference is under 10%.

## Sessions 11 and later: Phase 3 (architecture), local parts only

| Session | Roadmap | What to build locally | Owner part |
|---|---|---|---|
| 11 | 3.3 module borders | `eslint-plugin-boundaries`: a module imports another only through its `index.ts`; move shared code to `backend/src/lib` | none |
| 12 | 3.4 outbox | `outbox` table written in the same transaction; BullMQ worker sends WhatsApp, SMS, email and push; retries and a dead-letter list; a failure test | none |
| 13 | 3.5 heavy jobs | Bulk report cards, ID cards, certificates and exports on BullMQ with a progress endpoint and screen | none |
| 14 | 3.2 OIDC resilience | Separate container entry for the OIDC part with a health check; signing key rotation script; JWKS cache headers; a runbook | Deploy topology, when going live |
| 15 | 3.6 / 3.7 | Staging compose file with the H5 anonymised snapshot; alert rules file (error rate, sign-in failures, queue depth, disk) | Staging server, phone alerts |
| 16 | 3.1 one trunk | Write the D1 options and a recommendation in `docs/decisions/`. **The owner decides.** No code. | Decision |

## Phase 4 product sessions (after Phase 2)

These follow the school calendar in the roadmap. Each is its own plan file when started:
- F4 Phase 4 parent payments: the plan exists in `docs/roadmap/F4-PARENT-PORTAL-PLAN.md`;
- rollover;
- exam operations;
- DPDP / UDISE+ / APAAR;
- colleges and coaching.

Build them on this branch after Phase 1 so they are born typed and tested.

## Owner-only tasks (not for a session)

- 0.1: the commit id on the stable server, written into `docs/ops/DEPLOYMENTS.md`.
- 0.3: rotate SMTP, R2 and OIDC keys after the gitleaks list.
- 0.5: mark the CI checks as required on GitHub.
- The go to deploy anything, and when. The stable copy is upgraded only by you, from a tagged release of this branch, after staging.
- Rewrite the decision-record drafts in your own words.
- Keep a school feedback log (6.4).

## Order and effort

| Session | Roughly | Running code score |
|---|---|---|
| 1 to 2 | 0.5 day | 7 |
| 3 to 4 | 1.5 days | 8 |
| 5 to 8 | 7 to 9 days | 9 |
| 9 to 10 | 2 weeks | 9.4 (architecture 8.8) |
| 11 to 16 | 3 weeks | 9.7 (architecture 10) |
