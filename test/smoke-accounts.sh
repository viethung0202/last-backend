#!/usr/bin/env bash
# HTTP smoke test: account security for shoppers and merchants.
#   login lockout, forgot/reset password (one-time links), email verification (unlocks guest orders),
#   "Sign in with Google" (storefront + admin) against test/mock-google.js, signed image upload.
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

# --- a store with one product
OWNER_EMAIL=acc-$RUN@x.com
OWNER=$(curl -sf "$API/auth/register" "${json[@]}" -d "{\"email\":\"$OWNER_EMAIL\",\"password\":\"password123\",\"name\":\"Owner\"}" | jq -r .token)
D=(-H "authorization: Bearer $OWNER" "${json[@]}")
slug="acc$RUN"; S="$API/stores/$slug"
[ "$(req "$API/stores" "${D[@]}" -d "{\"name\":\"Acc\",\"slug\":\"$slug\"}")" = 201 ] || fail "store $(body)"
[ "$(req "$S/products" "${D[@]}" -d '{"name":"Tee","price":"100000","stock":50,"status":"ACTIVE"}')" = 201 ] || fail "product $(body)"
V=$(body | jq -r '.variants[0].id')
guest_order() { req "$S/orders" "${json[@]}" -d "{\"guestEmail\":\"$1\",\"guestName\":\"G\",\"shippingPhone\":\"0901234567\",\"shippingAddress\":\"1 Le Loi\",\"items\":[{\"variantId\":\"$V\",\"quantity\":1}]}"; }
orders_of() { req "$S/account" -H "authorization: Bearer $1" >/dev/null; body | jq '.orders | length'; }

# --- shopper: a guest order, then registering with that email does NOT reveal it until the email is verified
E=shopper-$RUN@x.com
[ "$(guest_order $E)" = 201 ] || fail "guest order $(body)"
[ "$(req "$S/account/register" "${json[@]}" -d "{\"email\":\"$E\",\"password\":\"password123\",\"name\":\"Shopper\"}")" = 201 ] || fail "register $(body)"
T=$(body | jq -r .token)
[ "$(body | jq -r .customer.emailVerified)" = false ] || fail "new account already verified"
[ "$(orders_of $T)" = 0 ] || fail "guest-era order visible before verifying"
VERIFY=$(mail_link $E verify)
[ -n "$VERIFY" ] || fail "no verify mail in $LOG: is the server running with SMTP_URL= (empty) and logging to $LOG?"
[ "$(req "$S/account/verify" "${json[@]}" -d "{\"token\":\"$VERIFY\"}")" = 201 ] || fail "verify $(body)"
[ "$(orders_of $T)" = 1 ] || fail "guest-era order hidden after verifying"
[ "$(req "$S/account/verify" "${json[@]}" -d "{\"token\":\"${VERIFY}x\"}")" = 400 ] || fail "tampered verify link accepted"

# --- shopper login lockout: 5 wrong passwords, the 6th try is refused even with the right one
for i in 1 2 3 4 5; do [ "$(req "$S/account/login" "${json[@]}" -d "{\"email\":\"$E\",\"password\":\"wrong$i\"}")" = 401 ] || fail "wrong password $i"; done
[ "$(req "$S/account/login" "${json[@]}" -d "{\"email\":\"$E\",\"password\":\"password123\"}")" = 429 ] || fail "no lockout after 5 failures"
if [ -n "${API2:-}" ]; then
  [ "$(req "$API2/stores/$slug/account/login" "${json[@]}" -d "{\"email\":\"$E\",\"password\":\"password123\"}")" = 429 ] || fail "lockout not shared with the instance at $API2"
fi

# --- shopper forgot/reset: same answer for unknown emails, link works once, clears the lockout
[ "$(req "$S/account/forgot" "${json[@]}" -d "{\"email\":\"nobody-$RUN@x.com\"}")" = 201 ] && [ "$(body | jq -c .)" = '{"ok":true}' ] || fail "forgot unknown $(body)"
[ "$(req "$S/account/forgot" "${json[@]}" -d "{\"email\":\"$E\"}")" = 201 ] && [ "$(body | jq -c .)" = '{"ok":true}' ] || fail "forgot $(body)"
RESET=$(mail_link $E reset)
[ -n "$RESET" ] || fail "no reset mail"
[ "$(req "$S/account/reset" "${json[@]}" -d "{\"token\":\"$RESET\",\"password\":\"short\"}")" = 400 ] || fail "short password accepted"
[ "$(req "$S/account/reset" "${json[@]}" -d "{\"token\":\"$RESET\",\"password\":\"newpassword1\"}")" = 201 ] || fail "reset $(body)"
[ "$(req "$S/account" -H "authorization: Bearer $(body | jq -r .token)")" = 200 ] || fail "token from the reset does not work"
[ "$(req "$S/account" -H "authorization: Bearer $T")" = 401 ] || fail "session from before the password reset still works"
[ "$(req "$S/account/reset" "${json[@]}" -d "{\"token\":\"$RESET\",\"password\":\"another123\"}")" = 400 ] || fail "reset link worked twice"
[ "$(req "$S/account/login" "${json[@]}" -d "{\"email\":\"$E\",\"password\":\"password123\"}")" = 401 ] || fail "old password still works"
[ "$(req "$S/account/login" "${json[@]}" -d "{\"email\":\"$E\",\"password\":\"newpassword1\"}")" = 201 ] || fail "new password login $(body)"
CUSTOMER_ID=$(body | jq -r .customer.id)

# --- Google on the storefront
[ "$(req "$S/account/google/enabled")" = 200 ] && [ "$(body | jq -r .enabled)" = true ] || fail "google not enabled: run the server with GOOGLE_* (see top)"
exchange() { req "$S/account/google/exchange" "${json[@]}" -d "{\"code\":\"$1\"}"; }
# new shopper: account created, email counts as verified
loc=$(google "$S/account/google/start" "g-$RUN@gmail.com")
[[ $loc == */#/account/google/* ]] || fail "google new -> $loc"
[ "$(exchange "${loc##*/}")" = 201 ] && [ "$(body | jq -r .customer.emailVerified)" = true ] || fail "google new exchange $(body)"
# guest who ordered before: becomes an account that sees the order
G=guest-$RUN@gmail.com
guest_order $G >/dev/null
loc=$(google "$S/account/google/start" "$G")
exchange "${loc##*/}" >/dev/null
[ "$(orders_of "$(body | jq -r .token)")" = 1 ] || fail "google guest does not see the guest order"
# existing password account: signs into the same customer
loc=$(google "$S/account/google/start" "$E")
[ "$(exchange "${loc##*/}")" = 201 ] && [ "$(body | jq -r .customer.id)" = "$CUSTOMER_ID" ] || fail "google did not reuse the account $(body)"
# refused: unverified Google email, callback in another browser (cookie), tampered state, garbage code
[[ $(google "$S/account/google/start" "unverified-$RUN@gmail.com") == */#/account/google/error ]] || fail "unverified google email accepted"
[ -z "$(google "$S/account/google/start" "x-$RUN@gmail.com" other-browser)" ] || fail "callback without the starting browser's cookie redirected"
[ "$(req "$API/auth/google/callback?code=a@b.c&state=forged.sig")" = 400 ] || fail "forged state accepted"
[ "$(exchange nonsense)" = 400 ] || fail "garbage code accepted"

# --- merchant: Google sign-in to the admin, shopper codes are not merchant codes
[ "$(req "$API/auth/google/enabled")" = 200 ] && [ "$(body | jq -r .enabled)" = true ] || fail "admin google enabled"
loc=$(google "$API/auth/google/start" "$OWNER_EMAIL")
[[ $loc == */#/google/* ]] || fail "admin google -> $loc"
[ "$(req "$API/auth/google/exchange" "${json[@]}" -d "{\"code\":\"${loc##*/}\"}")" = 201 ] || fail "admin exchange $(body)"
[ "$(req "$API/stores" -H "authorization: Bearer $(body | jq -r .token)")" = 200 ] && [ "$(body | jq -r ".[] | select(.slug==\"$slug\") | .slug")" = "$slug" ] || fail "google merchant is not the store owner"
loc=$(google "$S/account/google/start" "cross-$RUN@gmail.com")
[ "$(req "$API/auth/google/exchange" "${json[@]}" -d "{\"code\":\"${loc##*/}\"}")" = 400 ] || fail "shopper code accepted by the admin"
loc=$(google "$API/auth/google/start" "newmerchant-$RUN@gmail.com")
[ "$(req "$API/auth/google/exchange" "${json[@]}" -d "{\"code\":\"${loc##*/}\"}")" = 201 ] && [ "$(body | jq -r .user.email)" = "newmerchant-$RUN@gmail.com" ] || fail "new google merchant $(body)"

# --- merchant forgot/reset and lockout
[ "$(req "$API/auth/forgot" "${json[@]}" -d "{\"email\":\"nobody-$RUN@x.com\"}")" = 201 ] && [ "$(body | jq -c .)" = '{"ok":true}' ] || fail "merchant forgot unknown"
[ "$(req "$API/auth/forgot" "${json[@]}" -d "{\"email\":\"$OWNER_EMAIL\"}")" = 201 ] || fail "merchant forgot $(body)"
MRESET=$(mail_link $OWNER_EMAIL reset)
[ -n "$MRESET" ] || fail "no merchant reset mail"
[ "$(req "$S/account/reset" "${json[@]}" -d "{\"token\":\"$MRESET\",\"password\":\"newpassword1\"}")" = 400 ] || fail "merchant link used as shopper link"
[ "$(req "$API/auth/reset" "${json[@]}" -d "{\"token\":\"$MRESET\",\"password\":\"newpassword1\"}")" = 201 ] || fail "merchant reset $(body)"
[ "$(req "$API/stores" "${D[@]}")" = 401 ] || fail "merchant session from before the reset still works"
[ "$(req -X PATCH "$S" "${D[@]}" -d '{"shippingFee":1}')" = 401 ] || fail "old merchant token can still write"
OWNER=$(body >/dev/null; curl -sf "$API/auth/login" "${json[@]}" -d "{\"email\":\"$OWNER_EMAIL\",\"password\":\"newpassword1\"}" | jq -r .token)
D=(-H "authorization: Bearer $OWNER" "${json[@]}")
[ "$(req "$API/stores" "${D[@]}")" = 200 ] || fail "new merchant session"
[ "$(req "$API/auth/reset" "${json[@]}" -d "{\"token\":\"$MRESET\",\"password\":\"another123\"}")" = 400 ] || fail "merchant reset link worked twice"
[ "$(req "$API/auth/login" "${json[@]}" -d "{\"email\":\"$OWNER_EMAIL\",\"password\":\"newpassword1\"}")" = 201 ] || fail "merchant new password $(body)"
for i in 1 2 3 4 5; do [ "$(req "$API/auth/login" "${json[@]}" -d "{\"email\":\"$OWNER_EMAIL\",\"password\":\"wrong$i\"}")" = 401 ] || fail "merchant wrong password $i"; done
[ "$(req "$API/auth/login" "${json[@]}" -d "{\"email\":\"$OWNER_EMAIL\",\"password\":\"newpassword1\"}")" = 429 ] || fail "no merchant lockout"

# --- signed image upload: members only, files go to the store's folder (skipped when CLOUDINARY_URL is unset)
[ "$(req -X POST "$S/uploads/sign")" = 401 ] || fail "anonymous upload signature"
code=$(req -X POST "$S/uploads/sign" "${D[@]}")
if [ "$code" = 503 ]; then echo "(upload: CLOUDINARY_URL not set, skipped)"; else
  [ "$code" = 201 ] && [ "$(body | jq -r .fields.folder)" = "hula/$slug" ] && [ "$(body | jq -r .fields.signature)" != null ] || fail "upload sign $(body)"
fi

echo "PASS smoke-accounts"
