#!/usr/bin/env bash
# HTTP smoke test: product options/variants/images.
# Usage: API=http://localhost:3000 bash test/smoke-shopify.sh   (needs jq)
set -euo pipefail
API=${API:-http://localhost:3000}
RUN=$RANDOM$RANDOM
fail() { echo "FAIL: $*"; exit 1; }
F=/tmp/smoke-shopify.$RUN
req() { curl -s -o $F -w '%{http_code}' "$@"; }
body() { cat $F; }
json=(-H 'content-type: application/json')

TOKEN=$(curl -sf "$API/auth/register" "${json[@]}" -d "{\"email\":\"shop-$RUN@x.com\",\"password\":\"password123\",\"name\":\"S\"}" | jq -r .token)
own=(-H "authorization: Bearer $TOKEN")
slug="shp$RUN"; S="$API/stores/$slug"
req "$API/stores" "${own[@]}" "${json[@]}" -d "{\"name\":\"Shp\",\"slug\":\"$slug\"}" >/dev/null

# --- product with options + variants + images
P='{"name":"Tee","vendor":"Acme","tags":["summer","cotton","summer"],"status":"ACTIVE",
 "images":[{"url":"https://img.test/a.jpg","alt":"front"},{"url":"https://img.test/b.jpg"}],
 "options":[{"name":"Size","values":["S","M"]},{"name":"Color","values":["Red"]}],
 "variants":[{"sku":"T-S","price":"100000","compareAtPrice":"150000","stock":5,"optionValues":{"Size":"S","Color":"Red"}},
             {"sku":"T-M","price":"110000","stock":1,"optionValues":{"Size":"M","Color":"Red"}}]}'
[ "$(req "$S/products" "${own[@]}" "${json[@]}" -d "$P")" = 201 ] || fail "create product $(body)"
PID=$(body | jq -r .id)
[ "$(body | jq '.variants|length')" = 2 ] && [ "$(body | jq '.images|length')" = 2 ] && [ "$(body | jq -c .tags)" = '["summer","cotton"]' ] || fail "product shape $(body)"
V1=$(body | jq -r '.variants[] | select(.sku=="T-S") | .id'); V2=$(body | jq -r '.variants[] | select(.sku=="T-M") | .id')
[ "$(body | jq -r '.variants[0].compareAtPrice')" = 150000 ] || fail "compareAt"
# validation
bad=$(echo "$P" | jq '.variants[1].optionValues.Size="S"')
[ "$(req "$S/products" "${own[@]}" "${json[@]}" -d "$bad")" = 400 ] || fail "duplicate combo accepted"
bad=$(echo "$P" | jq '.variants[0].optionValues.Size="XL"')
[ "$(req "$S/products" "${own[@]}" "${json[@]}" -d "$bad")" = 400 ] || fail "unknown option value accepted"
bad=$(echo "$P" | jq '.images[0].url="javascript:x"')
[ "$(req "$S/products" "${own[@]}" "${json[@]}" -d "$bad")" = 400 ] || fail "bad image url accepted"
[ "$(req "$S/products/$PID")" = 200 ] || fail "get product"

D=("${own[@]}" "${json[@]}")

# --- update variants: drop T-M, keep T-S
U=$(jq -n --arg v1 "$V1" '{variants:[{id:$v1,sku:"T-S",price:"90000",stock:3,optionValues:{Size:"S",Color:"Red"}},
   {sku:"T-L",price:"95000",stock:2,optionValues:{Size:"S",Color:"Red"}}]}')
[ "$(req -X PATCH "$S/products/$PID" "${D[@]}" -d "$U")" = 400 ] || fail "duplicate on update"
U=$(jq -n --arg v1 "$V1" '{options:[{name:"Size",values:["S","L"]},{name:"Color",values:["Red"]}],
  variants:[{id:$v1,sku:"T-S",price:"90000",stock:3,optionValues:{Size:"S",Color:"Red"}},
   {sku:"T-L",price:"95000",stock:2,optionValues:{Size:"L",Color:"Red"}}]}')
[ "$(req -X PATCH "$S/products/$PID" "${D[@]}" -d "$U")" = 200 ] || fail "update variants $(body)"
[ "$(body | jq -r '[.variants[].sku]|sort|join(",")')" = "T-L,T-S" ] || fail "variant set $(body)"
[ "$(body | jq -r '.variants[]|select(.sku=="T-S")|.price')" = 90000 ] || fail "variant price"
[ "$(req -X PATCH "$S/products/$PID" "${D[@]}" -d '{"images":[]}')" = 200 ] && [ "$(body | jq '.images|length')" = 0 ] || fail "clear images"

[ "$(req -X DELETE "$S/products/$PID" "${own[@]}")" = 200 ] && [ "$(req "$S/products/$PID")" = 404 ] || fail "delete product $(body)"
rm -f $F
echo "shopify smoke OK"
