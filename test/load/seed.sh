#!/usr/bin/env bash
# Seed one shop for the load test: 20 products (large stock), a published home page. Prints JSON for k6.
# Usage: API=http://localhost:8080 bash test/load/seed.sh > test/load/seed.json
set -euo pipefail
API=${API:-http://localhost:8080}
RUN=$(date +%s)
J=(-H 'content-type: application/json')
TOKEN=$(curl -sf "$API/auth/register" "${J[@]}" -d "{\"email\":\"load$RUN@t.test\",\"password\":\"password123\",\"name\":\"Load\"}" | jq -r .token)
A=(-H "authorization: Bearer $TOKEN" "${J[@]}")
SLUG="load$RUN"
curl -sf "$API/stores" "${A[@]}" -d "{\"name\":\"Load shop\",\"slug\":\"$SLUG\"}" >/dev/null
S="$API/stores/$SLUG"
PRODUCTS=()
for i in $(seq 1 20); do
  PRODUCTS+=("$(curl -sf "$S/products" "${A[@]}" -d "{\"name\":\"Product $i\",\"price\":\"$((i * 10000))\",\"stock\":1000000,\"status\":\"ACTIVE\"}" | jq -c '{id, variant: .variants[0].id}')")
done
DATA='{"root":{"props":{}},"content":[{"type":"Hero","props":{"id":"h1","title":"Load shop"}},{"type":"ProductGrid","props":{"id":"g1","title":"All","collection":"all","limit":8,"columns":4}}]}'
PID=$(curl -sf "$S/pages" "${A[@]}" -d "{\"title\":\"Home\",\"slug\":\"home\",\"data\":$DATA}" | jq -r .id)
curl -sf -X POST "$S/pages/$PID/publish" "${A[@]}" >/dev/null
printf '%s\n' "${PRODUCTS[@]}" | jq -s --arg slug "$SLUG" '{slug: $slug, products: .}'
