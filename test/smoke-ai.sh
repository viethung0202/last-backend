#!/usr/bin/env bash
# HTTP smoke test: AI page generation jobs (queue in PostgreSQL, worker, quota, template jobs).
# Server must run with AI_SERVICE_URL=http://localhost:4998 AI_SERVICE_TOKEN=k AI_DAILY_LIMIT=4 AI_POLL_MS=200 PLATFORM_ADMIN_EMAILS=$ADMIN_EMAIL.
# This script starts test/mock-ai-service.js on 4998. Usage: ADMIN_EMAIL=admin@hula.test API=http://localhost:3999 bash test/smoke-ai.sh (run from backend/)
set -euo pipefail
API=${API:-http://localhost:3000}
ADMIN_EMAIL=${ADMIN_EMAIL:?set ADMIN_EMAIL to a PLATFORM_ADMIN_EMAILS address}
RUN=$RANDOM$RANDOM
fail() { echo "FAIL: $*"; exit 1; }
F=/tmp/smoke-ai.$RUN
req() { curl -s -o $F -w '%{http_code}' "$@"; }
body() { cat $F; }
json=(-H 'content-type: application/json')
rm -f /tmp/mock-ai-fail /tmp/mock-ai-bad
node test/mock-ai-service.js 4998 k & MOCK=$!
trap 'kill $MOCK 2>/dev/null; rm -f /tmp/mock-ai-fail /tmp/mock-ai-bad /tmp/mock-ai-old $F' EXIT
sleep 1
login() { # register, or sign in if the account already exists
  local t; t=$(curl -s "$API/auth/register" "${json[@]}" -d "{\"email\":\"$1\",\"password\":\"password123\",\"name\":\"A\"}" | jq -r '.token // empty')
  [ -n "$t" ] || t=$(curl -sf "$API/auth/login" "${json[@]}" -d "{\"email\":\"$1\",\"password\":\"password123\"}" | jq -r .token); echo "$t"; }
TOKEN=$(login "ai-$RUN@x.com"); D=(-H "authorization: Bearer $TOKEN" "${json[@]}")
slug="ai$RUN"; S="$API/stores/$slug"
req "$API/stores" "${D[@]}" -d "{\"name\":\"AI\",\"slug\":\"$slug\"}" >/dev/null
req "$S/collections" "${D[@]}" -d '{"name":"Ao nam","slug":"ao-nam"}' >/dev/null
wait_job() { # id -> final status
  for _ in $(seq 1 40); do req "$S/ai/pages/$1" "${D[@]}" >/dev/null; st=$(body | jq -r .status); case $st in SUCCEEDED|FAILED) echo $st; return;; esac; sleep 0.25; done; echo TIMEOUT; }

BRIEF='Tạo trang chủ cho cửa hàng thời trang tên Lá House, phong cách tối giản.'
[ "$(req "$S/ai/pages" -X POST "${json[@]}" -d "{\"brief\":\"$BRIEF\"}")" = 401 ] || fail "needs login"
[ "$(req "$S/ai/pages" -X POST "${D[@]}" -d '{"brief":"ngan"}')" = 400 ] || fail "short brief"
[ "$(req "$S/ai/pages" -X POST "${D[@]}" -d "{\"brief\":\"$BRIEF\",\"images\":{\"hero\":\"javascript:alert(1)\"}}")" = 400 ] || fail "bad image url"

# --- happy path: queued, worker calls the service with the store's real collections, result validated
[ "$(req "$S/ai/pages" -X POST "${D[@]}" -d "{\"brief\":\"$BRIEF\"}")" = 201 ] || fail "create $(body)"
J1=$(body | jq -r .id); [ "$(body | jq -r .status)" = PENDING ] || fail "should start PENDING: $(body)"
[ "$(wait_job $J1)" = SUCCEEDED ] || fail "job did not succeed: $(body)"
[ "$(body | jq -r '.result.content[1].props.collection')" = ao-nam ] || fail "collections not sent to the service: $(body)"
RESULT=$(body | jq -c .result)
# the result is a normal page draft: the existing create-page endpoint accepts it
[ "$(req "$S/pages" "${D[@]}" -d "{\"title\":\"AI home\",\"data\":$RESULT}")" = 201 ] || fail "create page from result $(body)"
# another store can't read the job
TOKEN2=$(login "ai2-$RUN@x.com"); slug2="ai2$RUN"
curl -s "$API/stores" -H "authorization: Bearer $TOKEN2" "${json[@]}" -d "{\"name\":\"B\",\"slug\":\"$slug2\"}" >/dev/null
[ "$(req "$API/stores/$slug2/ai/pages/$J1" -H "authorization: Bearer $TOKEN2")" = 404 ] || fail "job visible to another store"
[ "$(req "$S/ai/pages" "${D[@]}")" = 200 ] && [ "$(body | jq length)" = 1 ] || fail "list"

# --- service errors become a FAILED job with a readable message, and don't use up the daily quota
touch /tmp/mock-ai-fail
req "$S/ai/pages" -X POST "${D[@]}" -d "{\"brief\":\"$BRIEF\"}" >/dev/null; J2=$(body | jq -r .id)
[ "$(wait_job $J2)" = FAILED ] || fail "service error should fail the job"
body | jq -r .error | grep -q "did not produce a valid page" || fail "error message: $(body)"
rm /tmp/mock-ai-fail
# a page our validator rejects is never stored
touch /tmp/mock-ai-bad
req "$S/ai/pages" -X POST "${D[@]}" -d "{\"brief\":\"$BRIEF\"}" >/dev/null; J3=$(body | jq -r .id)
[ "$(wait_job $J3)" = FAILED ] && [ "$(body | jq -r .result)" = null ] || fail "invalid page stored: $(body)"
rm /tmp/mock-ai-bad

# --- quota: 4 per day (server started with AI_DAILY_LIMIT=4), failed jobs don't count; 2 active at most
ok=0; for _ in 1 2 3; do c=$(req "$S/ai/pages" -X POST "${D[@]}" -d "{\"brief\":\"$BRIEF\"}"); [ "$c" = 201 ] && ok=$((ok+1)); sleep 1; done
[ "$ok" = 3 ] || fail "expected 3 more accepted jobs, got $ok"
sleep 2
[ "$(req "$S/ai/pages" -X POST "${D[@]}" -d "{\"brief\":\"$BRIEF\"}")" = 429 ] || fail "daily limit not enforced"

# --- one section (page editor AI): own quota (AI_SECTION_DAILY_LIMIT), the service writes just that section,
# a Card gets an ImageWithText's copy, section jobs stay out of the page job list
for t in Banner Card; do
  [ "$(req "$S/ai/pages" -X POST "${D[@]}" -d "{\"brief\":\"$BRIEF\",\"section\":\"$t\"}")" = 201 ] || fail "section job $t blocked by the page quota $(body)"
  J=$(body | jq -r .id); [ "$(wait_job $J)" = SUCCEEDED ] || fail "section job $t $(body)"
  want=$t; [ $t = Card ] && want=ImageWithText
  [ "$(body | jq -c '[.result.content[].type]')" = "[\"$want\"]" ] || fail "section $t result $(body)"
done
[ "$(req "$S/ai/pages" -X POST "${D[@]}" -d "{\"brief\":\"$BRIEF\",\"section\":\"Spacer\"}")" = 400 ] || fail "unknown section type accepted"
# an older ai-service without /generate-section (old ai.zip on Colab): falls back to a whole page, the editor picks the section
touch /tmp/mock-ai-old
req "$S/ai/pages" -X POST "${D[@]}" -d "{\"brief\":\"$BRIEF\",\"section\":\"Hero\"}" >/dev/null; J=$(body | jq -r .id)
[ "$(wait_job $J)" = SUCCEEDED ] && [ "$(body | jq -r '.result.content[0].type')" = Hero ] || fail "fallback to /generate $(body)"
rm /tmp/mock-ai-old
[ "$(req "$S/ai/pages" "${D[@]}")" = 200 ] && [ "$(body | jq '[.[] | select(.status=="SUCCEEDED")] | length')" -le 4 ] || fail "section jobs listed as page jobs"

# --- platform admin: template job, result becomes an unpublished AI template
ATOKEN=$(login "$ADMIN_EMAIL")
A=(-H "authorization: Bearer $ATOKEN" "${json[@]}")
[ "$(req "$API/platform/ai/templates" -X POST "${D[@]}" -d "{\"name\":\"T\",\"brief\":\"$BRIEF\"}")" = 403 ] || fail "merchant made a template job"
[ "$(req "$API/platform/ai/templates" -X POST "${A[@]}" -d "{\"name\":\"AI tpl $RUN\",\"brief\":\"$BRIEF\"}")" = 201 ] || fail "template job $(body)"
for _ in $(seq 1 40); do req "$API/platform/templates" "${A[@]}" >/dev/null; body | jq -e ".[] | select(.name==\"AI tpl $RUN\")" >/dev/null && break; sleep 0.25; done
body | jq -e ".[] | select(.name==\"AI tpl $RUN\" and .source==\"AI\" and .published==false)" >/dev/null || fail "AI template not created: $(body)"
[ "$(req "$API/platform/ai/templates" "${D[@]}")" = 403 ] || fail "merchant listed template jobs"
[ "$(req "$API/platform/ai/templates" "${A[@]}")" = 200 ] && body | jq -e 'length>=1 and (.[0]|has("status"))' >/dev/null || fail "template job list: $(body)"

echo "OK smoke-ai"
