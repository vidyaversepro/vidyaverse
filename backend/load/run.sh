#!/usr/bin/env bash
# Run the H8 load tests against a LOCAL backend. See docs/ops/LOAD-TESTS.md.
#   load/run.sh [result-day|fee-deadline|admission-launch|all] [MULT=10] [HOLD=3m]
# Env: BASE_URL (default http://host.docker.internal:3102, as seen from the k6 container)
#      HOST_URL (default http://127.0.0.1:3102, as seen from this machine)
set -euo pipefail
cd "$(dirname "$0")"

SCENARIO="${1:-all}"
MULT="${2:-10}"
HOLD="${3:-3m}"
BASE_URL="${BASE_URL:-http://host.docker.internal:3102}"
HOST_URL="${HOST_URL:-http://127.0.0.1:3102}"

case "$HOST_URL" in
  http://127.0.0.1:*|http://localhost:*) ;;
  *) echo "Refusing $HOST_URL: load tests run against a local backend only." >&2; exit 1 ;;
esac
[ -f .data/fixtures.json ] || { echo "No fixtures: run load/seed.ts first." >&2; exit 1; }
mkdir -p .data/results

# A busy desktop skews every number. /health does no work, so its latency is pure
# machine and event-loop noise: it should be a few milliseconds.
median_ms=$(for _ in $(seq 1 21); do curl -s -o /dev/null -w '%{time_total}\n' "$HOST_URL/health"; done \
  | sort -n | sed -n 11p | awk '{printf "%d", $1 * 1000}')
echo "Idle /health median: ${median_ms} ms"
if [ "$median_ms" -gt 20 ]; then
  echo "WARNING: the machine is busy (/health > 20 ms idle). Results will read slower than the code is." >&2
fi

run() {
  MSYS_NO_PATHCONV=1 docker run --rm -v "$(pwd -W 2>/dev/null || pwd):/load" -w /load/k6 \
    -e BASE_URL="$BASE_URL" -e MULT="$MULT" -e HOLD="$HOLD" grafana/k6:latest run --quiet "$1.js"
}

if [ "$SCENARIO" = all ]; then
  status=0
  for s in result-day fee-deadline admission-launch; do run "$s" || status=1; done
  exit $status
fi
run "$SCENARIO"
