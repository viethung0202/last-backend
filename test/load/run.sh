#!/usr/bin/env bash
# Phase 7 experiments. Needs deploy/docker-compose.yml up and test/load/seed.json (seed.sh).
#   bash test/load/run.sh scale      # 1..3 instances, round robin
#   bash test/load/run.sh algo       # 3 instances, one throttled to 0.2 CPU: round robin vs least_conn
#   bash test/load/run.sh failover   # 3 instances, kill one 15s into the run, start it again at 35s
# CPU layout (i5-12400: 6 cores x 2 threads, logical CPUs 2k and 2k+1 share core k, see `lscpu -e`):
# DB on core 0, API replica i pinned to logical CPU 2i (its own physical core, i = 1..3), k6 on core 4 + CPU 11
# (one CPU was not enough: k6 itself saturated at ~1900 req/s), NGINX on CPU 10. Pinning (cpuset) instead of a
# CPU quota: quotas throttle Node in bursts and add seconds of tail latency. Max 3 replicas on this machine.
# The desktop (browser, editor) still runs on the machine: expect a few % noise between runs.
# Each run appends one JSON line to test/load/results.jsonl (k6 summary + per-instance share from the NGINX log).
set -euo pipefail
export LC_ALL=C
cd "$(dirname "$0")/../.."
DC=(docker compose -f deploy/docker-compose.yml)
VUS=${VUS:-400}
DURATION=${DURATION:-45s}
OUT=test/load/results.jsonl

scale() {
  "${DC[@]}" up -d --no-recreate --wait --scale api="$1" api >/dev/null 2>&1
  local i=1
  for id in $("${DC[@]}" ps -q api); do docker update --cpuset-cpus "$((2 * i))" "$id" >/dev/null; i=$((i + 1)); done
  sleep 6 # NGINX re-resolves "api" every 5s
}
api() { "${DC[@]}" ps -q api | sed -n "$1p"; } # n-th running API container (names change with --scale)
lb() { # "" = round robin
  LB_METHOD="$1" "${DC[@]}" up -d --no-deps --force-recreate --wait nginx >/dev/null 2>&1
}
k6() { # label
  K6=(docker run --rm --network hula-lb_default --cpuset-cpus 8,9,11 -v "$PWD/test/load:/load" grafana/k6 run -q -e BASE=http://nginx) # inside the compose network: no docker-proxy hop
  "${K6[@]}" -e VUS=50 -e DURATION=10s /load/shop.js >/dev/null 2>&1 # warm-up (JIT of new replicas)
  local since; since=$(date -u +%Y-%m-%dT%H:%M:%SZ)
  local summary; summary=$("${K6[@]}" -e VUS="$VUS" -e DURATION="$DURATION" -e LABEL="$1" /load/shop.js 2>/dev/null | tail -1)
  local share; share=$("${DC[@]}" logs --no-log-prefix --since "$since" nginx 2>/dev/null | awk '$2 ~ /^[0-9]+$/ {n[$1]++; t++} END {printf "{"; s=""; for (k in n) {printf "%s\"%s\":%.3f", s, k, n[k]/t; s=","} printf "}"}')
  echo "$summary" | jq -c --argjson share "$share" '. + {share: $share}' | tee -a "$OUT"
}

case "${1:-}" in
  scale)
    lb ""
    for n in 1 2 3; do scale "$n"; k6 "scale n=$n rr"; done ;;
  algo)
    scale 3
    SLOW=$(api 1); docker update --cpus 0.2 "$SLOW" >/dev/null
    for m in "" "least_conn;"; do lb "$m"; m2=${m%;}; k6 "algo n=3 one-slow ${m2:-round_robin}"; done
    docker update --cpus "$(nproc)" "$SLOW" >/dev/null
    lb "" ;;
  failover)
    scale 3; lb ""
    VICTIM=$(api 2)
    (sleep 25; docker kill "$VICTIM" >/dev/null; sleep 20; docker start "$VICTIM" >/dev/null) & # 25s = ~10s warm-up + 15s
    k6 "failover n=3 kill one at 15s, back at 35s"
    wait ;;
  *) echo "usage: $0 scale|algo|failover" >&2; exit 1 ;;
esac
