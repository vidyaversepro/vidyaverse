# Rotating the LiveKit API key

Written 12 December 2026, with the commit that moved the key out of `livekit.yaml`.

## Why

From commit 2e835ec until this branch, `livekit.yaml` carried the production LiveKit API key and secret in plain
text. It is on `main` and on GitHub. Anyone holding that pair can mint tokens to join or create rooms on
`livekit.vinstitution.com`. Taking it out of the file does not take it out of git history, so the pair must be
replaced. Rewriting history is not needed once the old pair no longer works.

## Steps (owner, in this order)

1. **Make a new pair** on any machine with Docker:
   `docker run --rm livekit/livekit-server generate-keys`
   It prints an API key and an API secret. Keep them in your password manager, not in a file in a repo.
2. **Give the new pair to the LiveKit server** in Coolify, as one environment variable on the LiveKit resource:
   `LIVEKIT_KEYS` = `<new-key>: <new-secret>` (a colon and a space between them).
   If LiveKit runs as a hand-started container rather than a Coolify resource, recreate it with
   `-e LIVEKIT_KEYS="<new-key>: <new-secret>"`.
3. **Give the same pair to the backend** in Coolify: `LIVEKIT_API_KEY` = `<new-key>`, `LIVEKIT_API_SECRET` =
   `<new-secret>`.
4. **Deploy LiveKit first, then the backend.** With this branch, `livekit.yml` refuses to start unless
   `LIVEKIT_KEYS` is set, so step 2 must come before the LiveKit deploy. Calls in progress drop for a few seconds.
5. **Check:** start a Saathi call between two accounts; it should connect. A token signed with the old pair should
   now be refused (LiveKit answers 401).
6. Merge `security/livekit-keys-env` into the deploy branch only after steps 2 and 3, so the server never starts
   without keys.

## Related

`backend/src/config/env.ts` defaults `LIVEKIT_API_KEY` to `devkey` and `LIVEKIT_API_SECRET` to `secret`. If production
ever lost those variables, the backend would quietly mint tokens LiveKit refuses. A production boot check (like the
one for `PII_ENCRYPTION_KEY`) would make that loud; it is not added here because it would stop the backend booting if
production does not set them today.
