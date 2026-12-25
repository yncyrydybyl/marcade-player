#!/bin/bash
# Print the startup reports (ADR 0036) of the last N days (default 7).
# Usage: scripts/rageshakes.sh [days] [namespace]
set -euo pipefail
DAYS="${1:-7}"; NS="${2:-marcade}"; PORT=19110
oc port-forward -n "$NS" svc/rageshake "$PORT:9110" >/dev/null 2>&1 &
pf=$!; trap 'kill $pf 2>/dev/null' EXIT
for _ in 1 2 3 4 5 6 7 8 9 10; do curl -sf "http://localhost:$PORT/health" >/dev/null && break; sleep 0.5; done
base="http://localhost:$PORT/api/listing"
links() { curl -s "$1" | grep -o 'href="[^"]*/"' | cut -d'"' -f2; }
for day in $(links "$base/" | sort | tail -n "$DAYS"); do
  for rep in $(links "$base/$day" | sort); do
    echo "=== $day$rep"
    curl -s --compressed "$base/$day${rep}details.log.gz" | grep -v -e "^Number of logs" -e "^$" || true
  done
done
