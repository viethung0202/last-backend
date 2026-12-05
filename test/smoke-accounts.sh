#!/usr/bin/env bash
# HTTP smoke test: merchant account security.
#   login lockout, forgot/reset password (one-time links), "Sign in with Google" to the admin against
#   test/mock-google.js, signed image upload.
# Server must run with SMTP_URL= set to EMPTY (mails are then written to its log, where this script reads the links;
# do not unset it: Prisma would load the real SMTP_URL from .env and mail the test addresses) and with
#   GOOGLE_CLIENT_ID=test-cid GOOGLE_CLIENT_SECRET=test GOOGLE_TOKEN_URL=http://localhost:4996/token
# Limits are stored in the DB (table RateLimitHit) and also count per IP: run more than ~4 times an hour and the IP limits
# trip; reset with: psql ... -c 'DELETE FROM "RateLimitHit"'. Optional API2 = a second instance on the same DB: the
# lockout must be shared.
# Usage: API=http://localhost:3996 LOG=/tmp/hula-backend-local.log bash test/smoke-accounts.sh   (needs jq, run from backend/)
set -euo pipefail
API=${API:-http://localhost:3000}
LOG=${LOG:?set LOG to the server log file}
RUN=$RANDOM$RANDOM
fail() { echo "FAIL: $*"; exit 1; }
F=/tmp/smoke-accounts.$RUN
req() { curl -s -o $F -w '%{http_code}' "$@"; }
body() { cat $F; }
json=(-H 'content-type: application/json')
node test/mock-google.js 4996 & MOCK=$!
trap 'kill $MOCK 2>/dev/null; rm -f $F' EXIT
sleep 0.5

# newest link of a kind mailed to an address (from the server log)
mail_link() { sleep 0.5; grep -a -A8 "to=$1 subject" "$LOG" | grep -ao "$2/[A-Za-z0-9._-]*" | tail -1 | cut -d/ -f2; }
# Google round trip without a browser: start (cookie + state) -> callback as Google would call it -> where it sends us
google() { # <start url> <email to sign in as> [cookie nonce override]
  local h loc nonce state
  h=$(curl -s -D - -o /dev/null "$1" | tr -d '\r')
  loc=$(grep -i '^location:' <<<"$h" | cut -d' ' -f2)
  [[ $loc == https://accounts.google.com/* ]] || fail "start did not go to Google: $loc"
  nonce=$(grep -io 'hula_g_state=[^;]*' <<<"$h" | cut -d= -f2)
  state=$(grep -o 'state=[^&]*' <<<"$loc" | cut -d= -f2)
  curl -s -D - -o /dev/null "$API/auth/google/callback?code=$2&state=$state" -H "cookie: hula_g_state=${3:-$nonce}" | tr -d '\r' | grep -i '^location:' | cut -d' ' -f2
}

# --- a store
OWNER_EMAIL=acc-$RUN@x.com
OWNER=$(curl -sf "$API/auth/register" "${json[@]}" -d "{\"email\":\"$OWNER_EMAIL\",\"password\":\"password123\",\"name\":\"Owner\"}" | jq -r .token)
D=(-H "authorization: Bearer $OWNER" "${json[@]}")
slug="acc$RUN"; S="$API/stores/$slug"
[ "$(req "$API/stores" "${D[@]}" -d "{\"name\":\"Acc\",\"slug\":\"$slug\"}")" = 201 ] || fail "store $(body)"

# --- merchant: Google sign-in to the admin
[ "$(req "$API/auth/google/enabled")" = 200 ] && [ "$(body | jq -r .enabled)" = true ] || fail "google not enabled: run the server with GOOGLE_* (see top)"
loc=$(google "$API/auth/google/start" "$OWNER_EMAIL")
[[ $loc == */#/google/* ]] || fail "admin google -> $loc"
[ "$(req "$API/auth/google/exchange" "${json[@]}" -d "{\"code\":\"${loc##*/}\"}")" = 201 ] || fail "admin exchange $(body)"
[ "$(req "$API/stores" -H "authorization: Bearer $(body | jq -r .token)")" = 200 ] && [ "$(body | jq -r ".[] | select(.slug==\"$slug\") | .slug")" = "$slug" ] || fail "google merchant is not the store owner"
loc=$(google "$API/auth/google/start" "newmerchant-$RUN@gmail.com")
[ "$(req "$API/auth/google/exchange" "${json[@]}" -d "{\"code\":\"${loc##*/}\"}")" = 201 ] && [ "$(body | jq -r .user.email)" = "newmerchant-$RUN@gmail.com" ] || fail "new google merchant $(body)"
# refused: unverified Google email, callback in another browser (cookie), tampered state, garbage code
[[ $(google "$API/auth/google/start" "unverified-$RUN@gmail.com") == */#/google/error ]] || fail "unverified google email accepted"
[[ $(google "$API/auth/google/start" "x-$RUN@gmail.com" other-browser) == */#/google/error ]] || fail "callback without the starting browser's cookie"
[ "$(req "$API/auth/google/callback?code=a@b.c&state=forged.sig")" = 302 ] && [ "$(req "$API/auth/google/exchange" "${json[@]}" -d '{"code":"nonsense"}')" = 400 ] || fail "forged state / garbage code accepted"

# --- merchant forgot/reset and lockout
[ "$(req "$API/auth/forgot" "${json[@]}" -d "{\"email\":\"nobody-$RUN@x.com\"}")" = 201 ] && [ "$(body | jq -c .)" = '{"ok":true}' ] || fail "merchant forgot unknown"
[ "$(req "$API/auth/forgot" "${json[@]}" -d "{\"email\":\"$OWNER_EMAIL\"}")" = 201 ] || fail "merchant forgot $(body)"
MRESET=$(mail_link $OWNER_EMAIL reset)
[ -n "$MRESET" ] || fail "no merchant reset mail"
[ "$(req "$API/auth/reset" "${json[@]}" -d "{\"token\":\"$MRESET\",\"password\":\"newpassword1\"}")" = 201 ] || fail "merchant reset $(body)"
[ "$(req "$API/stores" "${D[@]}")" = 401 ] || fail "merchant session from before the reset still works"
[ "$(req -X PATCH "$S" "${D[@]}" -d '{"name":"x"}')" = 401 ] || fail "old merchant token can still write"
OWNER=$(body >/dev/null; curl -sf "$API/auth/login" "${json[@]}" -d "{\"email\":\"$OWNER_EMAIL\",\"password\":\"newpassword1\"}" | jq -r .token)
D=(-H "authorization: Bearer $OWNER" "${json[@]}")
[ "$(req "$API/stores" "${D[@]}")" = 200 ] || fail "new merchant session"
[ "$(req "$API/auth/reset" "${json[@]}" -d "{\"token\":\"$MRESET\",\"password\":\"another123\"}")" = 400 ] || fail "merchant reset link worked twice"
[ "$(req "$API/auth/login" "${json[@]}" -d "{\"email\":\"$OWNER_EMAIL\",\"password\":\"newpassword1\"}")" = 201 ] || fail "merchant new password $(body)"
for i in 1 2 3 4 5; do [ "$(req "$API/auth/login" "${json[@]}" -d "{\"email\":\"$OWNER_EMAIL\",\"password\":\"wrong$i\"}")" = 401 ] || fail "merchant wrong password $i"; done
[ "$(req "$API/auth/login" "${json[@]}" -d "{\"email\":\"$OWNER_EMAIL\",\"password\":\"newpassword1\"}")" = 429 ] || fail "no merchant lockout"
if [ -n "${API2:-}" ]; then
  [ "$(req "$API2/auth/login" "${json[@]}" -d "{\"email\":\"$OWNER_EMAIL\",\"password\":\"newpassword1\"}")" = 429 ] || fail "lockout not shared with the instance at $API2"
fi

# --- signed image upload: members only, files go to the store's folder (skipped when CLOUDINARY_URL is unset)
[ "$(req -X POST "$S/uploads/sign")" = 401 ] || fail "anonymous upload signature"
code=$(req -X POST "$S/uploads/sign" "${D[@]}")
if [ "$code" = 503 ]; then echo "(upload: CLOUDINARY_URL not set, skipped)"; else
  [ "$code" = 201 ] && [ "$(body | jq -r .fields.folder)" = "hula/$slug" ] && [ "$(body | jq -r .fields.signature)" != null ] || fail "upload sign $(body)"
fi

echo "PASS smoke-accounts"
