#!/usr/bin/env bash
# Quick check that a deployed API is up and wired (H5 release gate).
#   scripts/staging/smoke.sh https://api.staging.example.in
set -euo pipefail
API="${1:?usage: smoke.sh <api base url>}"
fail=0

check() {
  local path="$1" expect="$2"
  local code
  code="$(curl -s -o /dev/null -w '%{http_code}' --max-time 15 "$API$path" || true)"
  if [ "$code" = "$expect" ]; then echo "ok   $path ($code)"; else echo "FAIL $path (got $code, want $expect)"; fail=1; fi
}

check /health 200
check /api/v1/system/health 200
# The auth wall answers, and refuses an anonymous caller.
check /api/v1/student 401
# Public document verification is up and has its signing key.
check /api/v1/verify/keys 200

exit "$fail"
