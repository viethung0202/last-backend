#!/usr/bin/env bash
# HTTP smoke test: GHN shipping (connect account, 2-level address lists, quote, order priced by GHN, disconnect).
# Server must run with GHN_API_URL=http://localhost:4997 (this script starts test/mock-ghn.js there) and
# VNPAY_API_URL=http://localhost:4999 (test/mock-vnpay-refund.js, for the refund part).
# Usage: API=http://localhost:3999 VNPAY_HASH_SECRET=SECRET bash test/smoke-shipping.sh   (needs jq, run from backend/)
set -euo pipefail
API=${API:-http://localhost:3000}
RUN=$RANDOM$RANDOM
fail() { echo "FAIL: $*"; exit 1; }
F=/tmp/smoke-shipping.$RUN
req() { curl -s -o $F -w '%{http_code}' "$@"; }
body() { cat $F; }
json=(-H 'content-type: application/json')
GHN_TOKEN=mock-token-$RUN
SECRET=${VNPAY_HASH_SECRET:?set VNPAY_HASH_SECRET to the secret the API uses}
node test/mock-ghn.js 4997 "$GHN_TOKEN" & MOCK=$!
node test/mock-vnpay-refund.js 4999 "$SECRET" & MOCK2=$!
trap 'kill $MOCK $MOCK2 2>/dev/null' EXIT
sleep 0.5

TOKEN=$(curl -sf "$API/auth/register" "${json[@]}" -d "{\"email\":\"ship-$RUN@x.com\",\"password\":\"password123\",\"name\":\"S\"}" | jq -r .token)
D=(-H "authorization: Bearer $TOKEN" "${json[@]}")
slug="shp$RUN"; S="$API/stores/$slug"
req "$API/stores" "${D[@]}" -d "{\"name\":\"Ship\",\"slug\":\"$slug\"}" >/dev/null
req -X PATCH "$S" "${D[@]}" -d '{"shippingFee":25000}' >/dev/null
[ "$(req "$S/products" "${D[@]}" -d '{"name":"Beans","status":"ACTIVE","weight":700,"price":"100000","stock":10}')" = 201 ] || fail "product $(body)"
[ "$(body | jq -r .weight)" = 700 ] || fail "weight saved $(body)"
V=$(body | jq -r '.variants[0].id')
[ "$(req "$S/products" "${D[@]}" -d '{"name":"X","weight":0,"price":"1"}')" = 400 ] || fail "zero weight accepted"

# --- before connecting: flat fee
[ "$(req "$S/shipping")" = 200 ] && [ "$(body | jq -r '.provider+","+.flatFee')" = "FLAT,25000" ] || fail "flat options $(body)"
[ "$(req "$S/shipping/provinces")" = 404 ] || fail "provinces without GHN"

# --- connect: token checked against GHN, shop must belong to it, owner only
[ "$(req -X PUT "$S/shipping/ghn" "${json[@]}" -d "{\"token\":\"$GHN_TOKEN\",\"shopId\":777}")" = 401 ] || fail "connect without auth"
[ "$(req -X PUT "$S/shipping/ghn" "${D[@]}" -d '{"token":"wrong","shopId":777}')" = 400 ] || fail "bad token accepted"
[ "$(req -X PUT "$S/shipping/ghn" "${D[@]}" -d "{\"token\":\"$GHN_TOKEN\",\"shopId\":1}")" = 400 ] || fail "foreign shop accepted"
[ "$(req -X PUT "$S/shipping/ghn" "${D[@]}" -d "{\"token\":\"$GHN_TOKEN\",\"shopId\":777}")" = 200 ] && [ "$(body | jq -r .shopName)" = "Mock shop" ] || fail "connect $(body)"
[ "$(req "$S/shipping/ghn" "${D[@]}")" = 200 ] && [ "$(body | jq -c .)" = '{"connected":true,"shopId":777}' ] || fail "status $(body)"
# the token never leaves the server
for path in "" /shipping /shipping/ghn; do
  req "$S$path" "${D[@]}" >/dev/null; ! body | grep -q "$GHN_TOKEN" || fail "token leaked by $S$path"
done

# --- address lists (2-level) and quote: 2 x 700 g = 1400 g -> 20000 + 3 x 5000 = 35000
[ "$(req "$S/shipping")" = 200 ] && [ "$(body | jq -r .provider)" = GHN ] || fail "GHN options"
[ "$(req "$S/shipping/provinces")" = 200 ] && [ "$(body | jq -r '.[0].name')" = "Hồ Chí Minh" ] || fail "provinces $(body)"
[ "$(req "$S/shipping/wards?provinceId=1000001")" = 200 ] && [ "$(body | jq -c '[.[].name]')" = '["Phường Sài Gòn"]' ] || fail "wards (inactive dropped) $(body)"
[ "$(req "$S/shipping/wards")" = 400 ] || fail "wards without province"
Q="{\"provinceId\":1000001,\"wardId\":1003506,\"shippingAddress\":\"12 Nguyen Hue\",\"items\":[{\"variantId\":\"$V\",\"quantity\":2}]}"
[ "$(req "$S/shipping/quote" "${json[@]}" -d "$Q")" = 201 ] && [ "$(body | jq -r .fee)" = 35000 ] || fail "quote $(body)"

# --- order: fee re-quoted on the server, ward must belong to the province
O='{"guestEmail":"g@x.com","guestName":"G","shippingPhone":"0901234567","shippingAddress":"12 Nguyen Hue","provinceId":1000001,"wardId":WARD,"items":[{"variantId":"'$V'","quantity":2}]}'
[ "$(req "$S/orders" "${json[@]}" -d "${O/WARD/1001001}")" = 400 ] || fail "ward from another province accepted"
[ "$(req "$S/orders" "${json[@]}" -d "${O/,\"wardId\":WARD/}")" = 400 ] || fail "order without ward"
# street not in the ward: GHN would refuse the booking, so the order is refused now (nothing reserved)
[ "$(req "$S/orders" "${json[@]}" -d "$(echo "${O/WARD/1003506}" | sed 's/12 Nguyen Hue/999 Nowhere/')")" = 400 ] && body | grep -q 'Check the house number' || fail "address conflict accepted $(body)"
[ "$(req "$S/orders" "${json[@]}" -d "${O/WARD/1003506}")" = 201 ] || fail "order $(body)"
[ "$(curl -s localhost:4997/mock/previews | jq .data)" = 1 ] || fail "order not checked with GHN preview"
[ "$(body | jq -r '[.shippingFee,.total,.payments[0].amount]|join(",")')" = "35000,235000,235000" ] || fail "order totals $(body)"
[ "$(body | jq -r '[.shippingAddress,.shippingWard,.shippingProvince,.shippingWardId]|join("|")')" = "12 Nguyen Hue, Phường Sài Gòn, Hồ Chí Minh|Phường Sài Gòn|Hồ Chí Minh|1003506" ] || fail "order address $(body)"

# --- GHN shipment for that COD order: GHN collects the whole total, a repeat call books nothing new
OID=$(body | jq -r .id)
[ "$(req -X POST "$S/orders/$OID/ghn")" = 401 ] || fail "shipment without auth"
[ "$(req -X POST "$S/orders/$OID/ghn" "${D[@]}")" = 201 ] || fail "ghn shipment $(body)"
CODE=$(body | jq -r .trackingCode)
[ "$(body | jq -r '[.status,.carrier,.shippingStatus]|join(",")')" = "SHIPPED,GHN,ready_to_pick" ] || fail "shipped by GHN $(body)"
M=$(curl -s localhost:4997/mock/orders | jq -c ".data[]|select(.order_code==\"$CODE\")|{cod_amount,client_order_code,to_ward_name,to_province_name,weight,payment_type_id}")
[ "$M" = "{\"cod_amount\":235000,\"client_order_code\":\"$OID\",\"to_ward_name\":\"Phường Sài Gòn\",\"to_province_name\":\"Hồ Chí Minh\",\"weight\":1400,\"payment_type_id\":1}" ] || fail "GHN create body $M"
[ "$(req -X POST "$S/orders/$OID/ghn" "${D[@]}")" = 201 ] && [ "$(body | jq -r .trackingCode)" = "$CODE" ] || fail "second booking $(body)"
[ "$(curl -s localhost:4997/mock/orders | jq '.data|length')" = 1 ] || fail "duplicate GHN order"
# webhook is only a hint: a forged "delivered" changes nothing while GHN still says ready_to_pick
WH="{\"OrderCode\":\"$CODE\",\"ClientOrderCode\":\"$OID\",\"Type\":\"switch_status\",\"Status\":\"delivered\"}"
[ "$(req "$API/shipping/ghn/webhook" "${json[@]}" -d "$WH")" = 200 ] && [ "$(body | jq -r .status)" = SHIPPED ] || fail "forged webhook $(body)"
[ "$(req "$API/shipping/ghn/webhook" "${json[@]}" -d '{"OrderCode":"NOPE","ClientOrderCode":"x"}')" = 200 ] && [ "$(body | jq -r .ok)" = false ] || fail "unknown webhook"
curl -s localhost:4997/mock/status "${json[@]}" -d "{\"order_code\":\"$CODE\",\"status\":\"delivering\"}" >/dev/null
[ "$(req -X POST "$S/orders/$OID/ghn/sync" "${D[@]}")" = 201 ] && [ "$(body | jq -r '[.status,.shippingStatus]|join(",")')" = "SHIPPED,delivering" ] || fail "sync $(body)"
curl -s localhost:4997/mock/status "${json[@]}" -d "{\"order_code\":\"$CODE\",\"status\":\"delivered\"}" >/dev/null
[ "$(req "$API/shipping/ghn/webhook" "${json[@]}" -d "$WH")" = 200 ] && [ "$(body | jq -r .status)" = DELIVERED ] || fail "delivered webhook $(body)"
[ "$(req "$S/orders/$OID?email=g@x.com")" = 200 ] && [ "$(body | jq -r '[.status,.payments[0].status,.shippingStatus]|join(",")')" = "DELIVERED,SUCCEEDED,delivered" ] || fail "COD collected $(body)"

# --- cancelling takes the GHN parcel with it; once GHN has picked it up, nothing changes
mstatus() { curl -s localhost:4997/mock/status "${json[@]}" -d "{\"order_code\":\"$1\",\"status\":\"$2\"}" >/dev/null; }
stock() { req "$S/products" "${D[@]}" >/dev/null; body | jq -r '.[0].variants[0].stock'; }
req "$S/orders" "${json[@]}" -d "${O/WARD/1003506}" >/dev/null; O2=$(body | jq -r .id)
req -X POST "$S/orders/$O2/ghn" "${D[@]}" >/dev/null; C2=$(body | jq -r .trackingCode)
S0=$(stock)
mstatus "$C2" picked
[ "$(req -X PATCH "$S/orders/$O2/status" "${D[@]}" -d '{"status":"CANCELLED"}')" = 400 ] && body | grep -q "cannot cancel parcel $C2" || fail "cancelled a picked-up parcel $(body)"
[ "$(req "$S/orders/$O2?email=g@x.com")" = 200 ] && [ "$(body | jq -r .status)" = SHIPPED ] && [ "$(stock)" = "$S0" ] || fail "refused cancel changed the order $(body)"
mstatus "$C2" ready_to_pick
[ "$(req -X PATCH "$S/orders/$O2/status" "${D[@]}" -d '{"status":"CANCELLED"}')" = 200 ] && [ "$(body | jq -r '[.status,.shippingStatus]|join(",")')" = "CANCELLED,cancel" ] || fail "cancel with parcel $(body)"
[ "$(curl -s localhost:4997/mock/orders | jq -r ".data[]|select(.order_code==\"$C2\")|.status")" = cancel ] || fail "GHN parcel not cancelled"
[ "$(stock)" = $((S0 + 2)) ] || fail "cancel did not restock"

# --- refund (VNPAY): parcel cancelled first; a picked-up parcel blocks the refund before VNPAY is called
req -X PUT "$S/payment-methods" "${D[@]}" -d '{"COD":true,"VNPAY":true}' >/dev/null
req "$S/orders" "${json[@]}" -d "$(echo "${O/WARD/1003506}" | jq -c '. + {paymentMethod:"VNPAY",returnUrl:"http://localhost:5175/"}')" >/dev/null
O3=$(body | jq -r .id); URL=$(body | jq -r .paymentUrl)
q=$(node -e "const v=require('./dist/payment/vnpay');const u=new URL(process.argv[1]).searchParams;const p={vnp_TxnRef:u.get('vnp_TxnRef'),vnp_Amount:u.get('vnp_Amount'),vnp_ResponseCode:'00',vnp_TransactionStatus:'00',vnp_TransactionNo:'14000001',vnp_PayDate:'20261128101500',vnp_TmnCode:'TEST'};console.log(v.signData(p)+'&vnp_SecureHash='+v.sign(p,process.argv[2]))" "$URL" "$SECRET")
[ "$(curl -s "$API/payments/vnpay/ipn?$q" | jq -r .RspCode)" = 00 ] || fail "IPN"
req -X POST "$S/orders/$O3/ghn" "${D[@]}" >/dev/null; C3=$(body | jq -r .trackingCode)
mstatus "$C3" picking_up_done; mstatus "$C3" storing
[ "$(req -X POST "$S/orders/$O3/refund" "${D[@]}")" = 400 ] && body | grep -q "cannot cancel parcel" || fail "refund with parcel in transit $(body)"
[ "$(req "$S/orders/$O3?email=g@x.com")" = 200 ] && [ "$(body | jq -r '[.status,.payments[0].status]|join(",")')" = "SHIPPED,SUCCEEDED" ] || fail "refused refund changed the order $(body)"
mstatus "$C3" ready_to_pick
[ "$(req -X POST "$S/orders/$O3/refund" "${D[@]}")" = 201 ] && [ "$(body | jq -r '[.status,.shippingStatus,.payments[0].status]|join(",")')" = "CANCELLED,cancel,REFUNDED" ] || fail "refund with parcel $(body)"
# a parcel GHN already delivered has nothing to cancel: the COD order from above can still be cancelled
[ "$(req -X PATCH "$S/orders/$OID/status" "${D[@]}" -d '{"status":"CANCELLED"}')" = 200 ] && [ "$(body | jq -r '[.status,.shippingStatus]|join(",")')" = "CANCELLED,delivered" ] || fail "cancel after delivery $(body)"

# --- disconnect: back to the flat fee
[ "$(req -X DELETE "$S/shipping/ghn" "${D[@]}")" = 200 ] || fail "disconnect"
[ "$(req "$S/shipping")" = 200 ] && [ "$(body | jq -r .provider)" = FLAT ] || fail "flat after disconnect"
[ "$(req "$S/orders" "${json[@]}" -d "${O/WARD/1003506}")" = 201 ] && [ "$(body | jq -r '[.shippingFee,.shippingAddress]|join(",")')" = "25000,12 Nguyen Hue" ] || fail "flat order $(body)"
[ "$(req -X POST "$S/orders/$(body | jq -r .id)/ghn" "${D[@]}")" = 404 ] || fail "GHN shipment without GHN account"
echo "OK smoke-shipping"
