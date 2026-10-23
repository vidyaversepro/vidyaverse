# Phase 0 security fixes — rollout runbook

Branch `security/phase0-p0`. Four fixes from the roadmap's §4 P0 list. Each is
independent, but deploy them in this order and do the pre-deploy steps first.

| Fix | What changes for users |
|---|---|
| P0-3 Render sandbox | Nothing visible. Templates can no longer make the server fetch other hosts. |
| P0-1 Aadhaar encryption | Forms, lists and exports show `XXXX XXXX 1234`. Admins can reveal one number at a time (audited). |
| P0-2 Private bucket | Photo/PDF links become signed URLs that expire after ~1–2 hours. |
| P0-4 Admin MFA | Every admin (main_admin, school_admin, super_admin) must set up an authenticator app at their next sign-in. |

## Before deploying (blocking)

1. **Generate the PII key** and add it to the backend's Coolify env as a *runtime*
   variable (not build-time):

   ```bash
   openssl rand -base64 32
   ```

   `PII_ENCRYPTION_KEY=<that value>`. **The production backend refuses to boot
   without it.** Store a copy in the password manager — losing it makes every
   stored Aadhaar number unrecoverable.

1b. **Generate the document-signing key** the same way and add it as
   `DOCUMENT_SIGNING_KEY` (runtime variable). It signs the verification QR on
   every certificate, TC, marksheet, hall ticket, ID/library/visiting card.
   **The backend refuses to boot without it.** It must never change while
   printed documents exist: store it in the password manager. To rotate later,
   put the old *public* key (from `GET /api/v1/verify/keys`) in
   `DOCUMENT_SIGNING_PREVIOUS_PUBLIC_KEYS` so old QRs keep verifying.

1c. **Proxy hops.** `TRUST_PROXY_HOPS=1` if DNS for the API is grey-cloud
   (Traefik only); `2` if the API hostname is proxied by Cloudflare. Wrong
   values make every client share one rate-limit bucket (too low) or let
   clients pick their own IP (too high).

2. **Create the private bucket** in Cloudflare R2 (for example `vidyaverse-private`)
   with public access **off**, and give the existing R2 API token read/write on it.
   Do **not** set `R2_PRIVATE_BUCKET_NAME` yet.

3. Tell admins that two-step sign-in is coming and that they need an authenticator
   app (Google Authenticator, Microsoft Authenticator, any TOTP app).

## Deploy

Migrations run automatically on container start (`prisma migrate deploy`):
`20261023090000_add_student_aadhaar_encryption` (3 nullable columns + index) and
`20261023120000_add_two_factor` (new table; resets stale `two_factor_enabled`).
Both are additive and safe on populated tables.

## After deploying

**Aadhaar (P0-1)** — encrypt the existing rows, once per database:

```bash
tsx src/scripts/backfill-aadhaar-encryption.ts --dry-run
tsx src/scripts/backfill-aadhaar-encryption.ts
```

Re-run until it reports `0` remaining. Then a later release can drop
`students.aadhar_number` (contract step) and the plaintext arm in
`modules/student/duplicateDetection.ts`.

**Private bucket (P0-2)** — follow the header of
`src/scripts/migrate-private-objects.ts`:

1. `R2_PRIVATE_BUCKET_NAME=<bucket> tsx src/scripts/migrate-private-objects.ts --copy`
2. Set `R2_PRIVATE_BUCKET_NAME` in Coolify and restart (env changes need a
   Coolify restart, not `docker restart`).
3. Run `--copy` again to catch uploads made in between.
4. Spot-check student photos, ID cards and certificates in the app.
5. `--delete-public`. Until this step the old public URLs still work.

**Photo metadata (P1-11)** — student photos stored before this release still
carry the phone's EXIF, including GPS. Run once per environment:

```bash
tsx src/scripts/strip-photo-metadata.ts --dry-run
tsx src/scripts/strip-photo-metadata.ts
```

**Verification QRs (P1-12)** — new documents get a signed QR that opens
`/v/<token>`. Institutions whose default templates were seeded before this
release keep their stored copy; to add the QR to their TCs, certificates and
visiting cards, add `{{qrCode}}` in Template Studio (or re-seed the default).

**Optional: ClamAV (P1-11)** — set `CLAMAV_HOST` (and `CLAMAV_PORT`, default
3310) to scan parents' WhatsApp documents before they are stored. Without it
they are stored unscanned, as before, and the API logs that once.

**Behaviour changes to tell staff about (P1-5/6)**
- A request that names two different institutions (e.g. an old bookmarked
  `?institutionId=` link while the switcher is on another school) now gets a
  clear 400 instead of silently using one of them.
- `support` accounts no longer reach school data routes. They keep the
  platform routes that name them (institution list, user stats).

**Behaviour changes from the cross-tenant sweep (H3)** — no migration; see
`CROSS-TENANT-SUITE.md` for what was found.
- Visionarium: students see published articles only (the platform's and their
  school's); drafts are visible to their own school's staff. Only the platform
  owner creates magazine issues. A school admin's article always belongs to
  their school — it can no longer be published platform-wide.
- Saathi: new posts are filed under the poster's school, so they now appear in
  the school feed (they were saved without one and never showed). The class
  tab shows a student's own class without asking for it.
- Template Studio writes (create, edit, delete, set default, upload asset)
  need a staff role; students can no longer reach them.
- The unused `/api/v1/photo` stub (no authentication) is gone.

**API docs (H4)** — `/docs` is no longer served in production. Set
`API_DOCS=on` in Coolify to bring it back (it lists every endpoint, so leave it
off unless someone needs it). Outside production it stays on.

**MFA (P0-4)** — nothing to run. Each admin is sent to
`/security/two-factor` on their next sign-in. If something blocks admins from
working, set `MFA_ENFORCEMENT=off` and restart; switch it back as soon as fixed.

## Trio check (Vidyaverse is the identity provider)

After deploy, sign in to Book Buddy and Study Buddy through Vidyaverse with an
**enrolled** admin (you should be asked for a code once) and with an
**unenrolled** one (you should land on the Vidyaverse enrolment page, then be
returned to the app's consent step).

## Rollback

- Code: redeploy the previous image. The migrations are additive, so the old
  code runs against the new schema.
- Do not roll back after `--delete-public` or after the Aadhaar backfill without
  keeping `PII_ENCRYPTION_KEY` and `R2_PRIVATE_BUCKET_NAME` set: the old code
  cannot read encrypted Aadhaar values or private-bucket objects.

## Rotating the PII key later

Move the current key to `PII_ENCRYPTION_KEY_PREVIOUS`, set a new
`PII_ENCRYPTION_KEY`, restart, then run
`tsx src/scripts/backfill-aadhaar-encryption.ts --rotate` until it reports `0`
under an old key. Then remove `_PREVIOUS`.
