# Vidyaverse Pro — Feature Completion Roadmap (Nov 2026 → Dec 2027)

**Status:** Proposal for approval · **Prepared:** 23 Oct 2026
**Scope:** Make Vidyaverse the most complete, practical and secure campus OS for Indian **schools, colleges, universities and coaching institutes**, without breaking anything that works today.
**Basis:** I read the code and data models of Vidyaverse at `3c738d8` (the same commit production runs). I also studied five open-source systems kept at `H:\Apps\New LMS`: Gibbon (GPL‑3), Frappe Education (GPL‑3), OpenEduCat (LGPL‑3), Skuul (MIT) and lav_sms (MIT). From them I took **feature ideas only**, never code (see §1.1).

---

## TL;DR

1. **Vidyaverse is already broader than any of the five references** in printables, identity federation, WhatsApp AI, social, live classes, placement and biometric. What it lacks is **depth in the academic core**: academic sessions, rollover and promotion, the library catalogue, exam operations, behaviour and welfare, and planning. It also lacks **anything for colleges, universities or coaching**. Today it is a K‑12 product with `COLLEGE`/`UNIVERSITY`/`COACHING_INSTITUTE` listed in an enum and nothing behind them.
2. **Four security problems were verified in the code and must be fixed first** (Phase 0):
   - Aadhaar numbers are stored in plain text.
   - Student photos and PDFs sit in a **public-read** bucket.
   - The Puppeteer PDF renderer can fetch any URL, which is an SSRF risk from tenant-authored templates.
   - There is no MFA for admins.
3. **Indian compliance is the real moat, and none of the five references have it:**
   - Regulators and schemes: DPDP Act and Rules 2025, UDISE+, APAAR/ABC, DigiLocker/NAD, RTE 25%, CBSE LOC, the NEP Holistic Progress Card.
   - Tax and statutory: GST and the 80C fee certificate; EPF/ESI/PT/TDS payroll.
   - Messaging and payments: DLT-registered SMS, UPI Autopay, Tally export.
   - Higher-ed and coaching: NAAC/NBA/NIRF/AISHE, and the MoE coaching guidelines.
4. **The order follows the Indian academic calendar.** School session change happens in March–April 2027, so rollover, admissions and annual results must ship before then. College semesters start in July 2027. The DPDP obligations commence around **14 May 2027**.
5. **AI is used where it saves real hours and never where it judges children:**
   - A grounded multilingual parent assistant.
   - A teacher copilot for remarks, lesson plans and question papers.
   - Paper-to-digital OCR for mark registers, OMR sheets and admission documents.
   - Solvers, not LLMs, for timetables and seating.
   - Explainable early-warning flags.
   - An explicit list of AI we will **not** build.
6. **Non-breaking contract:**
   - Every schema change is additive (expand → backfill → contract).
   - Every new module ships dark behind the existing entitlements and `featureOverrides`.
   - Existing endpoints get contract snapshot tests *before* anyone touches them.

---

## 1. Ground rules

### 1.1 Clean-room protocol (zero copyright risk)

| Rule | How it is applied |
|---|---|
| Ideas, not expression | The references were read for *what capabilities exist* (for example "year-end rollover" or "exam room distribution"). No source code, SQL, UI text, screenshots, CSS or icons were copied, and none will be. |
| GPL/LGPL repos are read-only | Gibbon, Frappe Education and OpenEduCat stay in `H:\Apps\New LMS` as reference. **Nobody copies code from them into Vidyaverse.** That avoids the GPL obligation for the React bundle and for any on-premise deal. |
| MIT repos: allowed, but not used | Skuul and lav_sms *could* be copied with attribution. We still won't, because every feature below is designed natively on Fastify, Prisma and React. One policy for all five is simpler to audit. |
| Our own data model and names | All new Prisma models below use our naming and our shapes, designed from Indian requirements (CBSE, UGC, MoE), not from the references' tables. |
| No trademarks | Never mention Gibbon, Frappe, OpenEduCat or Skuul in product UI, docs or marketing. |
| Paper trail | Each feature in §5 cites its source as *"idea seen in: …"* or *"India-native"*. Keep this document in git as evidence of independent design. |

Developers implementing features should **not keep the reference repos open while coding a matching feature**. Write a short spec from this roadmap first, then build from the spec.

### 1.2 "Do not break" contract

1. **Additive schema only.** New tables and nullable columns. Existing columns are never renamed or retyped in place. Changes go through expand → dual-write → backfill job → switch reads → contract, and the contract step happens at least one release later.
2. **Contract tests first.** Before changing any existing module, snapshot its responses with the Playwright API plus the shared Zod schemas, and fail CI on shape drift.
3. **Dark launch.** New modules register in `entitlements` (`modules/catalog`) and are off by default. Enable them per institution through `featureOverrides` and `moduleConfig`, which already exist on `Institution`.
4. **Migration dry-run.** Run every migration against a fresh copy of production in `vv_dryrun` before deploying. The database already exists in the prod container.
5. **Federation safety.** Vidyaverse is the OIDC identity provider for Book Buddy and Study Buddy (and PDLMS and DCP). Every auth change (MFA, passkeys, new roles) needs an end-to-end login test from each relying party before release.
6. **Two products, one trunk.** Production (`vidyaversepro/vidyaverse`) and the fork (`thevinstitution-virat/vidyaverse-pro`) are at the same commit today. Pick **one development trunk** and cherry-pick into the other (decision D1 in §9).

### 1.3 Architecture guardrails (locked decisions respected)

- Fastify modules under `backend/src/modules/<name>/` with the routes → service factory pattern.
- Prisma and PostgreSQL with `institutionId` row scoping through `getTenantPrisma`.
- React, Vite, Zustand, TanStack Query and shadcn/ui; `usePageInstitution()` and never URL parameters.
- `@vidyaverse/shared-validation` Zod schemas for every new payload.
- `GenerateDocsModal` with a gallery-first layout for every new printable (bonafide, character certificate, 80C certificate, grade card, transcript, degree, OMR sheet).
- Inline Puppeteer for PDFs. BullMQ only where volume justifies it (bulk report cards, bulk OMR scans and AI batch jobs qualify).
- S3-compatible storage through `config/minio.ts`, which is R2 in production.
- **Version upgrades within the same stack are allowed and needed:**
  - Fastify 4 → 5 (Fastify 4 reached end of life in June 2025).
  - Prisma 5 → current.
  - Puppeteer 22 → current.
  - Vite 5 → current.

---

## 2. Where Vidyaverse stands (verified inventory)

| Area | Today |
|---|---|
| Backend | 58 Fastify modules; about 400 endpoints |
| Data | 131 Prisma models, 137 enums; 3 migrations (`0_init` plus 2) |
| Frontend | 45 page domains |
| Workers | csvImport, digest, inboundMedia, monthlyUsageReset, photoZipImport, waOutbox (BullMQ) |
| Security in place | helmet, CSRF, cookies, a global rate limit of 100/min, RBAC membership check per institution, tenant-scoped Prisma extension, PII masking for templates, audit log, idempotency keys, outbox |
| AI in place | WhatsApp intent classifier (Hindi/English/Hinglish, Claude plus a rules fallback), voice module, group-photo face matching, per-tenant `monthlyAiUsage` metering |
| Tests | 24 test files; two CI workflows (`typecheck.yml`, `e2e.yml`) |

**Unique strengths that none of the five references have:**
- The template studio and printables suite.
- The OIDC identity provider across the trio.
- The WhatsApp parent channel with AI triage.
- Visionarium test series and magazine.
- Saathi social feed and calls.
- Group-photo face extraction.
- Portfolios, live classes (LiveKit), placement and alumni.
- Biometric devices.
- Entitlements and subscriptions.
- The approval workflow engine.
- Public certificate and TC verification.

---

## 3. Gap analysis

**Legend:** ✅ have · 🟡 partial · ❌ missing. *Seen in* = capability idea present in G (Gibbon), F (Frappe Education), O (OpenEduCat), S (Skuul), L (lav_sms).

### 3.1 Academic structure and lifecycle
| Capability | VV | Seen in | Note |
|---|---|---|---|
| Multi-institution and branches | ✅ | S | |
| Organisation hierarchy (school chain; university → affiliated colleges) | 🟡 | S | Only the super-admin switcher exists; no parent/child tenant. |
| Academic year and terms as real entities | ❌ | G F O S | `academicYear` is a free-text string on about 10 models. |
| Year-end rollover and promotion | ❌ | G L S O | **Blocking for April 2027.** |
| Programs, semesters, credits | ❌ | F O S | Needed for every college or university customer. |
| Elective and course registration | ❌ | F O S | |
| Graduation requirements and transcripts | ❌ | S | |

### 3.2 Admissions and students
| Capability | VV | Seen in | Note |
|---|---|---|---|
| Enquiry CRM | ✅ | — | Stronger than all five references. |
| Public online application form | 🟡 | G F O | Onboarding tokens exist only for already-enrolled students. |
| Seat matrix and waitlist | 🟡 | S | `AdmissionSlot` exists per section. |
| Guardian login and portal | 🟡 | G F O S L | `Guardian` has no user account; it is WhatsApp-only. |
| Data-change requests with approval | 🟡 | G | A student approval queue exists; guardians and staff are not covered. |
| Behaviour and incidents | ❌ | G S | |
| Support plans (special-needs students, RPwD Act) | ❌ | G S | |
| Student alerts and early warning | ❌ | G | |
| Student leave application | ❌ | F S | |

### 3.3 Teaching, assessment and exams
| Capability | VV | Seen in | Note |
|---|---|---|---|
| Timetable and substitution | ✅ | G O S | |
| Automatic timetable generation | ❌ | O F | |
| Room and lab booking | ❌ | G F S | |
| Syllabus and coverage tracking | ❌ | G S | The `taxonomy` module (NCERT tree shared with the trio) can power it. |
| Lesson and unit planner | ❌ | G S | |
| Assignments | ✅ | G O | |
| Gradebook (CCE) and calculation engine | ✅ | all | `CalculationEngine` already handles CGPA, grace marks and rounding. |
| Report-card cycles (comments, proof-reading, publish lock) | 🟡 | G L S | Marksheets exist; there is no cycle workflow. |
| Immutable published results | ❌ | S | |
| Exam seating and invigilation | ❌ | O | |
| Co-scholastic and skill grades | 🟡 | L F | |
| Rubrics and peer assessment | ❌ | G | |
| Online tests and question bank | ✅ | F | |
| Outcome-based education (CO‑PO attainment) | ❌ | — | India-native (NBA). |

### 3.4 Operations
| Capability | VV | Seen in |
|---|---|---|
| Library cards | ✅ | L O |
| Library catalogue, copies, accession register, reservations, fines | ❌ | G O S L |
| Fees, invoices, online payment, concessions, installments, defaulters | ✅ | all |
| Budgets, expense approvals, petty cash | ❌ | G S |
| Cash counter and bank-deposit reconciliation | ❌ | S |
| Double-entry ledger and P&L | ✅ | S |
| HR, leave, payroll | ✅ | — |
| Recruitment, staff credentials and verification, duty roster | ❌ | G S |
| Transport with GPS; hostel; inventory; visitor and gate pass; health | ✅ | various |
| Hostel night roll call and out-pass | ❌ | S |
| Clubs/activities, houses, parent–teacher meeting (PTM) booking | ❌ | G F O |
| Notification preferences, mailing groups, canned replies | 🟡 | G S |
| Staged import with row-level review | 🟡 | S G |
| Data retention and privacy requests | ❌ | G S |
| Multi-language UI | ❌ | G F O S |

### 3.5 India-specific gaps that none of the five references solve
UDISE+ export · APAAR ID / PEN · ABC credits · DigiLocker / NAD issuance · RTE 25% lottery and reimbursement · CBSE registration and LOC export · NEP Holistic Progress Card · GST invoices (coaching) and SAC codes · income tax 80C tuition-fee certificate · EPF/ESI/Professional Tax/TDS/Form 16 · TRAI DLT SMS templates · UPI Autopay / e‑NACH · Tally export · MoE Coaching Guidelines 2024 · NAAC/NBA/NIRF/AISHE data · National Scholarship Portal tracking · UGC anti-ragging and grievance (SGRC) · DPDP consent and rights · Indic languages (Bhashini).

---

## 4. Security findings verified in code (fix before any feature work)

| # | Finding (file) | Risk | Fix |
|---|---|---|---|
| **P0‑1** | `Student.aadharNumber` is `VarChar(12)` in plain text (`prisma/schema.prisma:480`); it is used for duplicate detection and in the CSV import. | A UIDAI regulation breach, plus DPDP breach liability if the DB leaks. | Encrypt the field with AES‑256‑GCM (key from env/KMS, rotatable) and keep a separate **HMAC blind index** for duplicate detection. Show only the last 4 digits. Each "reveal" needs a permission check and an audit row. Backfill job, then null out the plain column (contract step). |
| **P0‑2** | Storage is a **public-read bucket**; `uploadFile` returns `R2_PUBLIC_URL/...` (`config/minio.ts:90,165`). Student photos, signatures, TCs and marksheets are reachable by anyone who has the URL, forever. | Exposure of children's data. Paths are predictable (`institutionId/pdfs/<type>-<id>.pdf`). | Add a **private bucket** for PII objects and serve them through short-lived `getSignedUrl` (already implemented at `minio.ts:104`). Keep logos and template assets public. API fields keep the same names, so this is non-breaking. Migrate objects with a background job. |
| **P0‑3** | Puppeteer runs with `--no-sandbox` (`utils/browser-pool.ts:29`), `waitUntil: networkidle0`, and no request interception (`utils/pdf-generator.ts`). Templates are tenant-authored HTML. | **SSRF**: a template can make the server fetch internal Coolify, Postgres or GlitchTip URLs and cloud metadata endpoints. | Turn on `page.setRequestInterception(true)` with deny-all except `data:`, `blob:` and an allowlist (our asset host). Disable JavaScript for the render. Extend `template-lint` to reject `http(s)://` and `file:` references. Long term, run the renderer in a separate container with no network access. |
| **P0‑4** | No MFA anywhere (no TOTP or 2FA in auth). | Admin account takeover means the whole tenant is compromised, and the trio too, because Vidyaverse is the identity provider. | better-auth `twoFactor` (TOTP) plus the passkey plugin. Mandatory for super_admin, admin, finance and exam-controller roles. **Step-up re-auth** for TC issue, fee waiver, bulk delete, data export and identity-provider client changes. |
| P1‑5 | The tenant ID is read from params, query, body, the `x-institution-id` header *or* the legacy `institutionid` header (`plugins/rbac.plugin.ts:35,54`). | A route could authorise against one source and query against another, which is a confused-deputy risk. | Compute `request.institutionId` once. Reject requests whose sources disagree. Services read **only** `request.institutionId`. Deprecate the `institutionid` header. |
| P1‑6 | The `support` global role returns early with no tenant scoping (`rbac.plugin.ts:40`). | Support staff can reach every tenant on any route that doesn't list roles. | Use time-boxed, audited **impersonation sessions** (reason, ticket ID, read-only by default) instead of an open global role. |
| P1‑7 | The 403 message echoes user and institution IDs (`rbac.plugin.ts:93`). | Information leak. | Return a generic message and put the detail in the log. |
| P1‑8 | The rate limit is one global 100/min. | OTP, login and public `verify/*` endpoints can be brute-forced or enumerated. | Per-route limits backed by a Redis store: login and OTP 5/min per account and IP; verify 20/min per IP; AI endpoints charged against tenant budgets. |
| P1‑9 | Coolify `is_buildtime` defaults put secrets into Docker build args on the **production** trio (from the Sept 2026 audit, still open). | Secrets readable via `docker history`. | Flip non-public variables to runtime, rebuild, and **rotate** every secret that was ever a build arg. |
| P1‑10 | `GET /student/export` produces CSV. | CSV formula injection in Excel. | Prefix cells starting with `= + - @` with a quote; add an export audit row and a watermark. |
| P1‑11 | Uploads (photos, ZIPs, documents) have only a size check. | Malware and EXIF GPS (children's home locations). | Magic-byte validation, ClamAV scan in a worker, re-encode images, strip EXIF, ZIP-bomb guards. |
| P1‑12 | Public `certificates/verify/:no` and `tc/verify/:tcNumber`. | Enumeration and data scraping. | Minimal disclosure; unguessable verification codes; **Ed25519-signed QR payloads** that verify offline; rate limit. |
| P1‑13 | Inbound WhatsApp text and media is fed to an LLM. | Prompt injection. | The LLM has read-only tools scoped to the sender's own children; no write tool without a human approval step; outputs are filtered. |

### 4.1 Security programme (continuous, starts in Phase 0)
- **Cross-tenant test suite.** Generate tests automatically from the route inventory: for every endpoint, call it as tenant A with tenant B's IDs and expect 403 or 404. It runs in CI on every PR. This is the single highest-value test against cross-tenant data access by ID (IDOR) in a multi-tenant ERP.
- **Postgres row-level security as defence in depth.** Set `app.institution_id` per transaction and add RLS policies on high-PII tables (Student, Guardian, HealthRecord, FeeInvoice, Payslip). `getTenantPrisma` stays the primary guard; RLS catches mistakes.
- **Supply chain:**
  - Dependabot (already on) plus `osv-scanner`, CodeQL and Semgrep in CI.
  - Trivy on images, an SBOM per release, and gitleaks pre-commit.
  - GitHub push protection on all six repos.
- **Audit log made tamper-evident.** Hash-chain each `AuditLog` row onto the previous one, export daily to object storage, and treat it as append-only (no UPDATE or DELETE grants).
- **CERT-In Directions (2022):**
  - Synchronise clocks to NTP.
  - Retain security logs for **180 days within India**.
  - Keep a runbook for **6-hour incident reporting**.
- **DPDP readiness** (commencement is about May 2027; confirm the dates against the gazetted Rules): see F9 in §5.
- **Backups and disaster recovery:**
  - Point-in-time recovery (pgBackRest/WAL-G) to encrypted offsite storage, with a quarterly **restore drill**.
  - Today all production databases share one Postgres container, so plan to split Vidyaverse out to reduce the blast radius.
- **Annual third-party security audit (VAPT)** by a CERT-In-empanelled auditor. Schools, universities and state tenders increasingly ask for the certificate. A bug-bounty page comes later.
- **Security headers:** strict CSP with nonces, HSTS preload, `SameSite=Lax/Strict` cookies, and `Permissions-Policy` limiting camera and geolocation to the pages that need them.

---

## 5. The roadmap

Each item lists **What**, **Why (India)**, **Build** (fitting the current architecture) and **Done when**. Items marked **⛔ blocking** must land before the date shown.

### Phase 0 — Safety net and hardening (6 weeks, Nov–mid Dec 2026)

| ID | Item | Done when |
|---|---|---|
| H1 | P0‑1 to P0‑4 above | Aadhaar ciphertext only; PII objects private; renderer network-isolated; MFA enforced for admins |
| H2 | P1‑5 to P1‑13 | Each one has a regression test |
| H3 | Cross-tenant automated test suite | Covers 100% of the route inventory; green in CI |
| H4 | Contract snapshot tests for existing endpoints | Every module has snapshots for its list and get responses |
| H5 | Staging environment (its own Coolify project and its own DB with an anonymised prod snapshot) | Deploys from `main`; release gate = staging green |
| H6 | Stack upgrades: Fastify 5, Prisma (current), Puppeteer (current), Vite (current), zod (pinned at v3 until the shared-validation migration) | One upgrade per PR, each behind contract tests |
| H7 | Observability: OpenTelemetry traces → GlitchTip / Grafana; uptime checks; error budgets | Alerts within 5 minutes; P95 latency per route on a dashboard |
| H8 | Load tests (k6) for **result day**, **fee-deadline day** and **admission-form launch** | Reads hold P95 < 400 ms at 10× normal peak |

### Phase 1 — Foundations (8–10 weeks, Dec 2026–Feb 2027)

Everything later depends on these. All are additive.

**F1. Academic sessions and terms as entities** *(idea seen in: G F O S)*
- **Status:** built locally 19 Nov 2026, not deployed; see [F1-ACADEMIC-SESSIONS.md](F1-ACADEMIC-SESSIONS.md).
- **What:** `AcademicSession` (2026‑27, start and end dates, status draft → active → closed → archived) and `AcademicTerm` (term, semester or trimester), plus a working-day calendar with holidays and special days.
- **Build:**
  - New models. A nullable `academicSessionId` goes on every model that has the `academicYear` string, backfilled by a job that parses the strings. Keep writing the strings until all readers have moved over (expand/contract).
  - Closing a session locks marks, attendance and invoices for it (an admin can reopen it with an audit row).
- **Done when:** every existing page works unchanged, and new queries filter by session ID.

**F2. Academic model per institution type** *(India-native)*
- **What:** One codebase, three vocabularies and structures, driven by the existing `Institution.institutionType`:
  - **SCHOOL:** Class → Section (today's model, untouched).
  - **HIGHER_ED** (college or university): Program → Semester → Course (credits) → Division or batch (reuses `Section`).
  - **COACHING:** Course → Batch (reuses `Class` and `Section` with coaching labels).
- **Build:** a terminology map in `moduleConfig` so the UI says Class, Semester or Batch as appropriate. New models (`Program`, `Course`, `CourseOffering`, `Enrollment`) are used only when HIGHER_ED is active (detailed in Phase 3).

**F3. Fine-grained permissions** *(idea seen in: G's action-permission matrix)*
- **Status:** built locally 19 Nov 2026, not deployed; see [F3-PERMISSIONS.md](F3-PERMISSIONS.md). Parent, student and alumni templates wait for F4 and later.
- **What:**
  - Capability-based RBAC (`module.action`, for example `fees.waive` or `marks.publish`) with **role templates**: principal, vice-principal, class teacher, subject teacher, accountant, librarian, transport manager, warden, receptionist, exam controller, HOD, registrar, dean, counsellor, nurse, parent, student, alumni.
  - Institutions can clone a template and adjust it.
- **Build:**
  - New `Role`, `RolePermission` and `UserInstitutionRoleAssignment` tables.
  - The existing `InstitutionRole` enum values map to built-in templates, so current users keep exactly today's access (non-breaking).
  - `rbac.plugin` gains `requirePermission('fees.waive')` next to `requireRole`; routes move over one at a time.
- **Done when:** a librarian account can see only the library; the existing four roles pass the contract tests unchanged.

**F4. Guardian accounts and the parent portal (PWA)** *(idea seen in: all five)*
- **What:** Parents log in with an **OTP over WhatsApp or SMS** (no passwords), with a multi-child switcher. The portal shows:
  - Attendance, homework, timetable and results/report cards.
  - Fee invoices with UPI payment and receipts.
  - Notices with acknowledgement; live transport tracking.
  - Leave application, PTM booking, consent management and profile-change requests.
- **Build:**
  - Link `Guardian` → `User` (nullable `userId`).
  - New `/me/children/*` endpoints that mirror the existing `/me/*` pattern.
  - Reuse `StudentDashboardPage` components; ship a PWA manifest. The existing `mobile-app` config module drives branding.
- **Done when:** a parent can pay a fee and download the receipt in under 60 seconds on a ₹8k Android phone over a 3G connection.

**F5. Indian languages in the UI** *(India-native)*
- **What:**
  - `react-i18next` with Hindi first, then Marathi, Bengali, Tamil, Telugu, Kannada, Gujarati, Malayalam, Odia and Punjabi (Urdu RTL later).
  - Indian number format (lakh/crore) and DD/MM/YYYY dates.
  - Indic font shaping in PDFs (extends `lib/document-fonts.ts`).
- **Build:** Extract strings per page domain. **Staff UI** translation uses AI drafts reviewed by native speakers. **Parent-facing** text gets human-verified translation.

**F6. Offline-first staff PWA** *(India-native: patchy rural connectivity)*
- **What:** Attendance, marks entry, gate log and bus roll work offline and sync later.
- **Build:** An IndexedDB queue on the client; every mutation carries an idempotency key (the pattern already exists server-side). Conflicts follow last-writer-wins with a visible conflict log.

**F7. Notification hub**
- **What:**
  - Per-person channel preferences and quiet hours.
  - **TRAI DLT** registry (entity ID, header and template IDs) so SMS is actually delivered.
  - WhatsApp template approval status, cost metering per tenant against entitlements, and delivery and read analytics.
- **Build:** Extends the `notifications` and `messaging` modules and the `NotificationTemplate` model.

**F8. Staged import and export framework** *(idea seen in: S)*
- **What:** Upload → validate every row → review the errors in the UI → commit valid rows → re-run the fixed rows. Templates are provided for each entity (students, staff, fees, marks, books, routes).
- **Build:** Generalise the current `csvImportWorker` into an `ImportBatch` / `ImportRow` pair, with per-entity adapters using the shared Zod schemas. Exports carry the formula-injection guard from P1‑10.

**F9. DPDP compliance kit** *(India-native; Act 2023 and Rules 2025)*
- **What:**
  - **Consent and notices:** purpose-wise **consent ledger** with versioned privacy notices, and **verifiable parental consent** for under-18s (OTP to the guardian, logged).
  - **Data rights:** a workflow for access, correction and erasure requests with SLA timers.
  - **Retention and incidents:** retention schedules with auto-purge jobs per data class, plus a breach register and notification templates for the Data Protection Board.
  - **Governance:** DPO contact page per institution, and a data-processing agreement covering institutions as fiduciaries and Vidyaverse as processor.
- **Guardrail:** no behavioural tracking or targeted advertising to children. Educational-safety exemptions are used narrowly and documented.
- **Build:** extends the existing `Student.consentGiven`, `consentTimestamp` and `consentGivenBy` into a `ConsentRecord` table. A new `privacy` module.
- **⛔ Blocking:** live before about May 2027.

**F10. AI gateway (platform for Phase 5)**
- **What:** One `lib/ai/gateway.ts`. Every AI feature goes through it. It provides:
  - **Provider and policy:** a provider abstraction (Claude for reasoning; Bhashini or IndicTrans2 for Indic translation and speech; self-hosted open models for PII-heavy jobs), plus PII redaction through `pii-masking`.
  - **Cost control:** per-tenant budgets (extends `monthlyAiUsage`), a per-tenant kill switch and response caching.
  - **Quality and audit:** versioned prompts with an evaluation suite in CI, and an audit row per call (prompt hash, model, cost, who approved the output).

### Phase 2 — Schools: complete the K‑12 core (Jan–May 2027)

Sequenced so that **session-change essentials land by mid-March 2027**.

**S1. Year-end rollover and promotion** ⛔ *by 15 Mar 2027* *(idea seen in: G L S O)*
- **What:** A wizard covering:
  - Preview, then bulk **promote / detain / repeat / graduate / transfer-out** per section, with exceptions.
  - New section allocation and roll-number regeneration.
  - Carrying forward fee dues and library books, closing the old session (F1), and cloning fee structures and timetables into the new one.
  - **Dry-run mode** and a single-click rollback within 7 days.
- **Build:** `promotion` module plus a `PromotionBatch` / `PromotionDecision` pair, running as a BullMQ job (justified by volume). The TC flow is reused for transfer-outs.

**S2. Admissions 2.0** ⛔ *by 1 Jan 2027* *(ideas seen in: G F O S; RTE is India-native)*
- **What:**
  - A public, branded online application form with document upload, application fee via UPI, and entrance or interaction scheduling.
  - A **seat matrix** (per class and category) with a waitlist board.
  - **RTE 25% workflow**: an EWS/DG lottery with an auditable random seed, the state-reimbursement claim register, and sibling and staff-ward priority rules.
  - One-click conversion to a student (the `convert` endpoint already exists).
- **Build:** extends `admissions` with a `ApplicationForm` + `Application` + `SeatMatrix` + `Lottery` set. The form uses the template studio's branding context.

**S3. Annual results and Holistic Progress Card** ⛔ *by 1 Mar 2027* *(ideas seen in: G L S; HPC is India-native)*
- **What:**
  - **Report-card cycles:** teachers write remarks, the class teacher proof-reads, the principal approves, then results are **published and frozen**.
  - The **NEP / PARAKH Holistic Progress Card**: competency descriptors with self, peer and parent assessment.
  - Co-scholastic grades (art, sports, values), tabulation register, rank lists, and a pass/compartment/detain rules engine.
  - Re-total requests.
- **Build:** `ReportingCycle`, `ReportRemark`, `ResultSnapshot` (immutable JSON plus PDF hash), and HPC templates in the template studio. Generation uses `GenerateDocsModal`; bulk report-card generation goes on BullMQ (volume justified).

**S4. Exam operations** *(idea seen in: O; India-native additions)*
- **What:**
  - Exam timetable; **seating plan generator** (alternate classes per bench, roll-number spread, room capacity) with door charts.
  - **Invigilation duty roster** with fair rotation and absence swaps; attendance sheets with signatures.
  - A **question paper blueprint** (competency %, Bloom's level, marks split).
  - Marks moderation and a missing-marks tracker.
  - **CBSE registration and LOC export** (classes 9–12), with internal-assessment upload format.
- **Build:** extends `hall-tickets`, which already owns `ExamSchedule`. The seating and duty algorithms are a constraint solver (Phase 5, A6), with a simple greedy fallback.

**S5. Attendance depth** *(idea seen in: G F S)*
- **What:**
  - Day-wise or period-wise per institution, with late-arrival codes.
  - A **"not yet marked" nudge** to teachers at 10:00 and **absence alerts to parents** within 15 minutes.
  - Consecutive-absence escalation; student leave applications from the parent portal.
  - A **75% eligibility** tracker (boards and universities) and a monthly register printable.

**S6. Syllabus, lesson plans and homework** *(idea seen in: G S; NCERT tie-in is India-native)*
- **What:**
  - Syllabus as a chapter/topic tree, imported from the **taxonomy module** (the NCERT tree shared with Study Buddy, so no re-entry).
  - Lesson plans per topic; **coverage tracking** (planned vs taught).
  - A weekly parent digest of topics covered and homework (`digestWorker` exists).
  - The principal's coverage dashboard.

**S7. Student welfare** *(idea seen in: G S; POCSO and RPwD are India-native)*
- **What:**
  - **Behaviour and incidents:** positive and negative entries, follow-ups and letters home.
  - **POCSO-sensitive incidents:** restricted visibility (principal and counsellor only), mandatory-reporting checklist and an immutable trail.
  - **Support plans** for children with special needs (accommodations, review dates).
  - Counsellor notes (encrypted, need-to-know); a first-aid log with allergy alerts (extends `health`).
- **Guardrail:** no AI scoring of children's behaviour (§5, Phase 5 "won't build").

**S8. Co-curricular, houses and PTM** *(idea seen in: G F O)*
- **What:**
  - Houses with points.
  - Clubs and activities: enrolment caps, attendance, optional fees on the invoice, and achievements feeding `portfolios`.
  - **PTM slot booking**, with a teacher queue view on the day.

**S9. Library 2.0** *(idea seen in: G O S L)*
- **What:**
  - **Catalogue:** titles and copies with an accession register, ISBN lookup (Open Library API) and barcode/QR spine labels as a new printable.
  - **Circulation:** OPAC search for students; issue and return via the existing library cards; reservations queue; fines; lending rules per card type.
  - Annual **stock verification**.
  - E-resources linked to **Book Buddy** (single sign-on through the identity provider).
- **Build:** a `library` module next to `library-cards`. Card fields `maxBooksAllowed` and `borrowingPeriodDays` become the default lending rule.

**S10. Fees and finance for India** *(ideas seen in: G S; GST/80C/UPI are India-native)*
- **What:**
  - **Taxes and statements:** fee heads with **SAC code and GST flag** (school tuition exempt; coaching taxable — configurable, not hard-coded), GST-compliant receipts, and the **80C tuition-fee certificate** printable.
  - **Collection:** automated late fees (fields exist), **UPI Autopay / e‑NACH mandates** for installments, refunds and caution-deposit tracking.
  - **Cash handling:** a **cash counter day-close** with denominations and deposit-to-bank reconciliation.
  - **Spending control:** budgets, expense requests with approvers (reusing the `approvals` engine) and petty cash.
  - **Accounting export:** **Tally XML export** from the existing ledger.
  - **State fee-regulation reports** (fee-hike history per class).
- **Build:** extends `payments`, `fees-advanced` and `finance`. All money stays in `Decimal`, and every write is idempotent.

**S11. HR and payroll for India** *(idea seen in: G S for recruitment and credentials; statutory items are India-native)*
- **What:**
  - **Statutory payroll:** **EPF, ESI, Professional Tax (state slabs), TDS and Form 16** with challans and registers.
  - **Hiring and records:** a recruitment pipeline (opening → application → interview → offer → onboarding) and a staff document vault.
  - **Child-safety records:** **police verification and POCSO-training expiry tracking**.
  - **Scheduling:** a duty roster (gate, bus, exam, assembly) and an absence coverage planner (extends `Substitution`).
  - Appraisals.

**S12. Transport, hostel and campus operations** *(idea seen in: S; bus-safety checklist is India-native)*
- **Transport:**
  - Board/deboard scan (QR or RFID) and parent ETA alerts.
  - **Vehicle compliance:** fitness, insurance, PUC, permit and driver licence expiry, plus a female attendant on the roster.
  - Stop-distance fee slabs.
- **Hostel:** **night roll call**, **out-pass with parent OTP approval**, mess menu and attendance, complaints.
- **Campus:** room and lab booking.

**S13. Government exports for schools** *(India-native)*
- **What:**
  - **UDISE+** school profile and student-wise data export.
  - **APAAR ID and PEN** capture with consent.
  - State pack adapters (for example Samagra ID in MP and SATS in Karnataka) as plugins.
  - Board-specific CBSE/ICSE/state-board formats.

**S14. Profile change requests**
- **What:** Parents and staff request changes to address, phone or medical details; the change applies only after approval, with a full diff history (extends the existing student approval queue).

### Phase 3 — Colleges and universities (Apr–Sep 2027; core ready for the July semester start)

**U1. Programs, semesters and credits (CBCS / NEP FYUGP)** ⛔ *core by 1 Jul 2027*
- **What:**
  - Program (UG/PG/diploma/PhD) → semester → course (L‑T‑P credits, type: core, discipline-specific elective, generic elective, skill enhancement, ability enhancement, value-added).
  - **Multiple entry and exit** (certificate, diploma, degree, honours/research).
  - Prerequisites; NCrF credit levels.
- **Build:** `Program`, `ProgramSemester`, `Course`, `CourseOffering` (course × semester × faculty × division) and `Enrollment`. `Subject` keeps serving schools; the higher-ed screens use `Course`.

**U2. Course registration**
- **What:** Elective registration windows, seat caps, clash checks against the timetable, add/drop, and HOD approval.

**U3. Outcome-based education (NBA)** *(India-native)*
- **What:**
  - Course outcomes, program outcomes and program-specific outcomes, with a CO‑PO mapping matrix (levels 1–3).
  - Each assessment question tagged to course outcomes.
  - **Attainment computation:** direct (marks) plus indirect (exit and alumni surveys); target vs achieved; and NBA SAR tables.
- **Build:** this reuses gradebook and online-test marks, so teachers don't enter anything twice.

**U4. University exam cell** *(India-native)*
- **Exam forms and eligibility:**
  - Exam form plus exam fee; eligibility (attendance ≥ 75%, dues cleared, internal assessment complete).
  - Hall tickets (existing).
- **Question papers:**
  - Paper setting and moderation in a **secure vault**: papers encrypted at rest and released on a time-lock with dual approval.
- **Evaluation and results:**
  - **Answer-script barcoding and dummy numbers**, then on-screen evaluation of scanned scripts with blind evaluator assignment and double-valuation thresholds.
  - Result processing on the existing `CalculationEngine` (SGPA/CGPA, grace, moderation).
  - Revaluation and photocopy requests; supplementary and backlog exams.
- **Certificates:**
  - Grade cards, **consolidated transcripts**, provisional, migration and degree certificates (new printables with security features: microtext, signed QR).

**U5. DigiLocker / NAD and ABC** *(India-native)*
- **What:** Push degrees and marksheets to **DigiLocker (NAD)** and credits to the **Academic Bank of Credits**. Capture APAAR IDs.
- **Prerequisite:** institutional registration as an issuer (decision D4).

**U6. Convocation** *(idea seen in: F)*
- **What:** Graduand list from results, registration and fee, gown and seat allocation, guest passes, and degree printing order.

**U7. Affiliated colleges and multi-campus organisations** *(idea seen in: S)*
- **What:** A parent `Organisation` above `Institution` (university → colleges, or a school chain → branches). It provides:
  - **Consolidated views:** dashboards and consolidated exam processing.
  - **Affiliation and inspection** workflow.
  - **Org-level roles** (registrar, controller of examinations).
- **Build:** a new `Organisation` table and a nullable `organisationId` on `Institution`. The tenant boundary stays at the institution; org roles get a read-only scope across children by default.

**U8. Faculty, research and accreditation** *(India-native)*
- **Faculty:**
  - Workload, publications, FDP records and **UGC CAS / API scoring**.
- **Research:**
  - Projects and grants; PhD scholar lifecycle (coursework, research advisory committee meetings, plagiarism-check record, thesis submission, viva).
- **Accreditation:**
  - A **data cube** of NAAC SSR/AQAR metrics per criterion, NIRF parameters, AISHE return and NBA tables, auto-compiled from operational data.
  - An **evidence locker** for documents, and IQAC meeting minutes.

**U9. Student services for higher education** *(India-native)*
- Scholarship tracking (National Scholarship Portal and state portals).
- **UGC anti-ragging** undertakings.
- **Grievance redressal** (UGC SGRC 2023) and the internal complaints committee, with SLA timers and confidentiality.
- Internships on top of the existing `placement` module.

### Phase 4 — Coaching institutes (Apr–Jun 2027, parallel track)

Coaching admissions peak after board exams (April to June).

**C1. Courses and batches**
- **What:** Course → batch with capacity, timings, faculty, mode (offline, online or hybrid), batch transfers and centre-wise views (`Branch` = centre).

**C2. Lead CRM 2.0** *(extends the existing admissions enquiry CRM)*
- **What:**
  - **Lead capture:** Meta and Google lead-form webhooks, and **demo-class booking**.
  - **Counsellor workflow:** counsellor assignment with follow-up SLAs and call logging (the `calls` module exists).
  - **Scholarship test** → automatic discount slab.
  - Funnel and source ROI (extends `reports/admissions-funnel`).

**C3. MoE Coaching Guidelines 2024 compliance pack** *(India-native)*
- **What:**
  - An age check (minimum 16, or after Class 10), registration documents, fee and refund transparency, and a **pro-rata refund calculator** (refund within 10 days of a mid-course exit).
  - Counselling records, class-hour limits on the timetable, and grievance handling.
  - A one-click compliance report for inspections.

**C4. Competitive-exam test engine** *(extends `online-tests`, `QuestionBankItem` and Visionarium)*
- **Formats:** JEE, NEET, CUET and SSC formats — sections, negative marking, **partial marking**, numerical-value and matrix-match questions.
- **OMR:** a **sheet generator** (printable) and **phone-camera OMR scanning** (Phase 5, A4).
- **Analytics:**
  - **Percentile and all-India rank** across centres and franchisees (aggregated at org level, U7).
  - Topic-wise strengths and weaknesses, time per question, and attempt strategy.
- **Sales:** test series sold through Visionarium.

**C5. Doubt desk**
- **What:** Students post doubts as photo or text; the doubt goes to subject faculty with an SLA. An optional **AI first response** comes from the Study Buddy (Sarvagya) engine through the trio federation, so no duplicate RAG stack is built here.

**C6. Coaching finance**
- **What:** GST 18% invoices, EMI plans (installments exist), refunds per C3, and franchise revenue share with centre P&L.

### Phase 5 — Intelligence layer (AI), shipped in waves from Mar 2027

**AI principles:**
- AI **drafts**; a human **approves** anything consequential.
- Every AI feature has a non-AI fallback path.
- Data minimisation, with PII redacted before any external model call. The **"India-only processing"** tier uses self-hosted models.
- Per-tenant budgets and a kill switch, through the F10 gateway.
- Outputs are logged and evaluated; no training on customer data.

| ID | Feature | What it does | Why it is worth it (India) | Safety design |
|---|---|---|---|---|
| A1 | **Multilingual parent assistant** (WhatsApp + parent app) | Answers "Was Riya present today?", "How much fee is due?" or "When is the PTM?" in Hindi, Hinglish or regional languages, including **voice notes** (extends `lib/ai/intent.ts` and `voice.ts`) | Cuts front-office calls by 30–50%; most Indian parents prefer WhatsApp voice in their own language | Answers come only from **read-only tool calls** scoped to the verified guardian's children; no free-form facts; escalates to a human on emergencies and complaints; prompt-injection hardened |
| A2 | **Teacher copilot** | Drafts report-card and HPC remarks from marks, attendance and behaviour; lesson plans per NCERT topic (taxonomy); worksheets and practice questions | Saves 5–8 teacher-hours per report cycle | Always shown as a **draft** the teacher edits; tone and bias filters; no remark goes out unreviewed |
| A3 | **Question paper generator** | Fills a blueprint (S4) from the question bank: balances Bloom's level, difficulty and chapter weight; makes variants (A/B/C sets) and **bilingual Hindi/English** papers with answer keys | Matches CBSE competency-based patterns; huge time saver in coaching | A solver picks the questions; the LLM only rephrases and creates variants; the teacher approves and the paper goes into the secure vault (U4) |
| A4 | **Paper-to-digital** | OCR of handwritten **marks registers**, **OMR sheets** photographed on a phone, admission documents (birth certificate, previous TC, caste certificate), and **UPI payment screenshots** → UTR → auto-match (extends `FeePaymentClaim`) | Most Indian schools still run on paper; this is the adoption unlock | Always lands on a **verification screen** with confidence highlighting; never auto-commits marks or payments |
| A5 | **Early-warning signals** | Explainable flags such as an attendance streak, a sharp marks drop, fee default together with absence, or repeated incidents → class-teacher worklist | Early action on dropout risk, especially at Class 8–9 transitions and in coaching burnout cases | Rule-based and explainable first, with every flag showing its reasons; shown only to the class teacher and counsellor; **never** used for admission, promotion or discipline decisions; quarterly fairness review |
| A6 | **Optimisers (not LLMs)** | Timetable generation and substitution suggestions, exam seating, invigilation rotation, bus routes (OR-Tools CP-SAT or VRP in a Python sidecar worker) | Timetables take Indian schools 2–3 weeks by hand | Deterministic and reproducible; the human edits the result; constraints are explained |
| A7 | **"Ask Vidyaverse" analytics** | Natural language → the **SavedReport query DSL** ("Class 9 students below 75% attendance in October") → table or chart, savable | Principals get answers without Excel | Compiles only to a whitelisted, tenant-scoped DSL, **never raw SQL**; shows the interpreted query before running |
| A8 | **Fee collection intelligence** | Cash-flow forecast; reminder sequences in the parent's language at the times parents tend to pay; UPI deep links | Fee defaulters are the top pain for private schools and coaching | Tone and frequency caps; no shaming language; respects quiet hours and DLT/WhatsApp policy |
| A9 | **Admissions copilot** | Lead scoring, next-best follow-up and counsellor talking points in regional languages | Faster conversion in the peak season | Scoring is advisory only |
| A10 | **Accreditation copilot** | Drafts NAAC and NBA narrative sections from the data cube (U8), with **citations to evidence documents** | Accreditation prep takes institutions months | Every claim links to its source data; the human signs off |
| A11 | **Voice-first entry for teachers** | "Roll 12 absent, roll 15 late" in Hindi → attendance; spoken marks → marks grid (Bhashini ASR) | For teachers who don't type comfortably | Confirm screen before save |
| A12 | **Accessible notices** | Read-aloud in the parent's language (TTS) and a "simple language" rewrite of circulars | Literacy and accessibility | Original notice always attached |

**AI we will deliberately NOT build:**
- Classroom emotion or face-sentiment surveillance.
- Face-tracking proctoring for minors.
- Automated admission, promotion or expulsion decisions.
- Scraping students' social media.
- Behavioural profiling or advertising aimed at children.
- An LLM with write access to records without a human approval step.

These conflict with the DPDP rules on children's data and with basic trust, and they carry high bias risk. **Saying so in sales material is a differentiator.**

**Delivery waves:**
- **Wave 1 (Mar–Apr 2027):** A2 remarks (for the March results), A4 OCR for UPI screenshots and marks registers, A6 timetable.
- **Wave 2 (May–Jul 2027):** A1 parent assistant, A3 question papers, A8 fee intelligence.
- **Wave 3 (Aug–Dec 2027):** A5, A7, A9, A10, A11, A12.

### Phase 6 — Ecosystem and integrations (continuous, mainly H2 2027)

- **Trio federation deepening:**
  - One parent and student login across Vidyaverse, Book Buddy and Study Buddy.
  - Roster sync (classes, sections, enrolments) pushed to the other apps.
  - Learning progress from Study Buddy and Book Buddy flowing back into the gradebook and HPC as evidence.
- **Government:** UDISE+, APAAR/ABC, DigiLocker/NAD, National Scholarship Portal, state portals (adapter plugins, one per state).
- **Money:**
  - Razorpay and Cashfree (existing), UPI Autopay and e‑NACH, **BBPS biller** registration (education category, so parents can pay from any UPI app's bill section).
  - **Tally** export and bank-statement reconciliation (CSV/MT940 import).
- **Devices:** biometric push protocols (ZKTeco and eSSL), RFID readers, GPS trackers (AIS‑140-compliant vehicle trackers), smart ID cards with NFC.
- **Productivity:** Google Workspace and Microsoft 365 single sign-on, plus Google Classroom and Teams roster sync.
- **Public API:** versioned REST API with OAuth client credentials (the identity provider exists) and **signed webhooks** (generalise `entitlements/capabilities/webhook-dispatch`), with per-tenant API keys and rate limits.

### Phase 7 — Futuristic but practical (2028)

- **Verifiable credentials:** certificates, TCs and degrees issued as W3C Verifiable Credentials, signed with Ed25519 (the infrastructure already exists for OIDC), verifiable offline by employers and universities, and linked to APAAR and DigiLocker.
- **Lifelong learner record:** one portable portfolio from KG to PhD across the trio, owned by the learner and exportable.
- **Campus wallet:** NFC ID card plus a UPI-funded wallet for canteen, stationery and printing in residential schools and colleges, with parent spending limits.
- **Low-connectivity edge box:** a small on-premise sync node for rural schools that runs the PWA locally and syncs when the network returns.
- **Content and template marketplace:** institutions share certificate and ID templates, question banks and lesson plans, with revenue share.

---

## 6. Quality engineering (how we avoid bugs and glitches)

| Practice | Specifics |
|---|---|
| Test pyramid | Unit tests for every service function that touches money, marks or identity (target 80% line coverage *on those*); contract tests from the shared Zod schemas; Playwright end-to-end for the top 25 user journeys (`e2e.yml` exists); the cross-tenant suite (§4.1) |
| Definition of Done | Feature flag; contract test; cross-tenant test; audit row for every sensitive write; i18n strings extracted; works offline where F6 applies; docs updated; load test if on a peak-day path |
| Releases | Trunk-based with short-lived branches; staging gate; **per-institution canary** (enable for 1–3 friendly schools first through `featureOverrides`); one-click rollback; migrations backward-compatible for one release |
| Data-correctness jobs | Nightly invariants: invoices = sum of payments plus dues; no student in two active sections; marks within max; ledger balanced (trial balance = 0). Any breach pages on-call. |
| Peak-day readiness | Before result day, fee deadline or admission launch: pre-warm caches; queue PDFs; static result pages behind the CDN; status page |
| Service-level objectives | 99.9% monthly availability; P95 API < 400 ms; PDF single < 5 s; bulk 500 report cards < 10 min; WhatsApp alert < 2 min |
| Support | In-app "report a problem" with an automatic screenshot and trace ID; GlitchTip issue links; impersonation for support (P1‑6) is the only way to see a tenant's screen |

---

## 7. Timeline at a glance

| Window | Track A (platform and schools) | Track B (higher-ed and coaching) | Track C (AI and integrations) |
|---|---|---|---|
| Nov–Dec 2026 | **Phase 0** hardening (H1–H8) | — | F10 AI gateway design |
| Dec 2026–Feb 2027 | **Phase 1**: F1 sessions, F3 permissions, F4 parent portal, F5 Hindi, F7 DLT, F8 import | S2 Admissions 2.0 ⛔ 1 Jan | F10 gateway built |
| Jan–Mar 2027 | S1 Rollover ⛔ 15 Mar · S3 Results and HPC ⛔ 1 Mar · S5 attendance · S10 GST, 80C and UPI Autopay | C1–C3 coaching basics | Wave 1: A2, A4, A6 |
| Apr–Jun 2027 | F9 DPDP kit ⛔ ~May 2027 · S4 exams · S6 syllabus · S9 library · S13 UDISE+ | **Phase 4** coaching (C4–C6) · U1–U2 ⛔ 1 Jul | Wave 2: A1, A3, A8 |
| Jul–Sep 2027 | S7 welfare · S8 co-curricular · S11 statutory payroll · S12 transport and hostel | **Phase 3**: U3 OBE, U4 exam cell, U6 convocation, U7 organisations | Phase 6: trio roster sync, Tally, BBPS |
| Oct–Dec 2027 | F5 more languages · F6 offline PWA | U5 DigiLocker/ABC, U8 accreditation, U9 services | Wave 3: A5, A7, A9–A12 |
| 2028 | **Phase 7** | | |

**Capacity assumption:** 3 full-stack developers plus 1 QA/DevOps, AI-assisted. With fewer people, keep Track A as is and slide Track B; schools are the existing base and must not miss the March–April session change.

---

## 8. Data model additions (all additive; our own names)

| Phase | New models |
|---|---|
| 1 | `AcademicSession`, `AcademicTerm`, `WorkingDayCalendar`, `Role`, `RolePermission`, `RoleAssignment`, `ConsentRecord`, `PrivacyRequest`, `RetentionPolicy`, `ImportBatch`, `ImportRow`, `DltTemplate`, `NotificationPreference`, `AiCallLog` |
| 2 | `PromotionBatch`, `PromotionDecision`, `ApplicationForm`, `Application`, `SeatMatrix`, `AdmissionLottery`, `ReportingCycle`, `ReportRemark`, `ResultSnapshot`, `HpcEntry`, `SeatingPlan`, `InvigilationDuty`, `PaperBlueprint`, `StudentLeave`, `SyllabusTopic`, `LessonPlan`, `TopicCoverage`, `BehaviourEntry`, `SafeguardingCase`, `SupportPlan`, `House`, `Activity`, `ActivityEnrolment`, `PtmSlot`, `LibraryTitle`, `LibraryCopy`, `LibraryLoan`, `LibraryReservation`, `LendingRule`, `FeeHeadTaxConfig`, `PaymentMandate`, `CashDayClose`, `Budget`, `ExpenseRequest`, `StatutoryDeduction`, `JobOpening`, `JobApplication`, `StaffCredential`, `DutyRoster`, `VehicleCompliance`, `HostelRollCall`, `OutPass`, `FacilityBooking`, `ProfileChangeRequest` |
| 3 | `Organisation`, `Program`, `ProgramSemester`, `Course`, `CourseOffering`, `Enrollment`, `CourseOutcome`, `ProgramOutcome`, `CoPoMap`, `AttainmentRun`, `ExamForm`, `QuestionPaperVault`, `AnswerScript`, `EvaluationAssignment`, `RevaluationRequest`, `Transcript`, `Convocation`, `ResearchScholar`, `AccreditationMetric`, `EvidenceDocument`, `Grievance` |
| 4 | `CoachingBatch` (or a `Section` extension), `DemoClass`, `LeadSource`, `RefundCalculation`, `OmrSheet`, `TestRankSnapshot`, `Doubt` |

Each lands with its own migration, Zod schemas in `shared-validation`, a query-hook file in `frontend/src/lib/queries/`, and tenant-scope coverage in the cross-tenant suite.

---

## 9. Decisions needed from you

| # | Decision | My recommendation |
|---|---|---|
| D1 | Which repo is the development trunk: production `vidyaversepro/vidyaverse` or the fork `thevinstitution-virat/vidyaverse-pro`? | Develop on the **fork**, with Phase 0 security fixes cherry-picked to production immediately. |
| D2 | Segment order | **Schools → coaching → higher-ed**, as in §7. Schools pay today, and the April session change is fixed. |
| D3 | AI data residency | Default to redacted calls to Claude; sell an **India-only processing** tier on self-hosted open models for government and aided institutions. |
| D4 | Regulatory registrations (business owner tasks, not code) | Start now: DigiLocker issuer, BBPS biller, TRAI DLT principal entity, UDISE+ data-entry partnerships, CERT-In-empanelled audit vendor. Each takes 4–12 weeks. |
| D5 | Team capacity | Confirms whether Track B runs in parallel or after Track A. |
| D6 | Custom fields platform | Stays **deferred** per the locked decision until 3 or more schools ask for 3 or more different fields. F8 import and S14 change requests reduce the pressure. |

---

## Appendix A — What each reference contributed (ideas only)

| Reference (license) | Strongest ideas taken (as capabilities) |
|---|---|
| **Gibbon** (GPL‑3, PHP, 208 tables) | Year-end rollover; data updater with approvals; behaviour and letters home; individual-needs plans; student alerts; consecutive-absence and "not registered" reports; lesson/unit planner and parent weekly summary; report-writing cycles with proof-reading; staff coverage and duty roster; recruitment; activities with invoicing; houses; PTM booking; library catalogue and shelves; budgets, expense approvers and petty cash; data retention; impersonation; capability-based permissions |
| **Frappe Education** (GPL‑3, Python) | Program → course → term structure; subject (elective) registration; grade templates weighting assignments and attendance; assessment plans and criteria; student leave by schedule; student applicant web form; fee plans and schedules; campus, building, floor and room booking; convocation (ceremony) management; instructor log |
| **OpenEduCat** (LGPL‑3, Odoo) | Exam room distribution and attendees; result templates; bonafide certificate; library media reservation queue and purchase; batch structure; student migration wizard; timetable generation wizard |
| **Skuul** (MIT, Laravel) | Organisation → multi-school with domains; setup phases; academic periods with status locking; admission waitlist board; immutable result, report-card and transcript snapshots; graduation plans and requirements; syllabus topic coverage; incidents and support plans; boarding roll and overnight leave; library titles, copies and lending rules; cash deposits; financial periods; staged imports with row review; portal requests inbox; data-sharing (privacy) requests; campus move requests |
| **lav_sms** (MIT, Laravel) | Tabulation sheet; affective and psychomotor skills; per-mark teacher comments; promotion with reset; PIN-gated result access; accountant and librarian roles |

## Appendix B — Regulatory references to verify before building

- DPDP Act 2023 and Rules 2025 (notified 14 Nov 2025; phased commencement, much of it about May 2027). Summaries used: [EY](https://www.ey.com/en_in/insights/cybersecurity/transforming-data-privacy-digital-personal-data-protection-rules-2025), [Mondaq](https://webiis10.mondaq.com/india/data-protection/1706722/legal-update-digital-personal-data-protection-rules-2025), [ORF on child data](https://www.orfonline.org/expert-speak/dpdp-rules-and-the-future-of-child-data-safety). **Confirm against the gazette text.**
- CERT-In Directions, 28 Apr 2022 (6-hour reporting, 180-day logs, NTP).
- UIDAI Aadhaar (Data Security) regulations (Aadhaar storage).
- Ministry of Education, Guidelines for Regulation of Coaching Centres, 2024.
- NEP 2020; PARAKH Holistic Progress Card; NCrF; UGC CBCS/FYUGP; ABC regulations; APAAR.
- CBSE affiliation bye-laws, bus-safety circulars and LOC procedures; RTE Act Section 12(1)(c).
- UGC (Redressal of Grievances of Students) Regulations 2023; UGC anti-ragging regulations.
- NBA SAR (OBE), NAAC SSR/AQAR manuals, NIRF data capture, AISHE.
- TRAI TCCCPR 2018 (DLT); NPCI UPI Autopay and e‑NACH; BBPS biller onboarding.
- GST exemption notification for educational services (school education vs coaching); Income Tax Act 80C (tuition fees).
