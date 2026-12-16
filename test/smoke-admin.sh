#!/usr/bin/env bash
# HTTP smoke test for merchant admin APIs (tenancy, my stores, settings, domains, staff, collections,
# custom data). Needs a running API and jq.
# Domain verification: starts test/mock-dns.js on 4995, so the API must run with DNS_SERVER=127.0.0.1:4995.
# Usage: API=http://localhost:3000 bash test/smoke-admin.sh
set -euo pipefail
API=${API:-http://localhost:3000}
RUN=$RANDOM$RANDOM
fail() { echo "FAIL: $*"; exit 1; }
req() { curl -s -o /tmp/smoke-admin.$RUN -w '%{http_code}' "$@"; }
body() { cat /tmp/smoke-admin.$RUN; }
json=(-H 'content-type: application/json')
DNS=/tmp/mock-dns.$RUN.json; echo '{}' > $DNS
node test/mock-dns.js 4995 $DNS & MOCK=$!
trap 'kill $MOCK 2>/dev/null; rm -f $DNS /tmp/smoke-admin.$RUN' EXIT

reg() { curl -sf "$API/auth/register" "${json[@]}" \
  -d "{\"email\":\"$1-$RUN@x.com\",\"password\":\"password123\",\"name\":\"$1\"}" | jq -r "$2"; }
OWNER=$(reg owner .token); STAFF=$(reg staff .token); STAFF_ID=$(curl -sf "$API/auth/login" "${json[@]}" \
  -d "{\"email\":\"staff-$RUN@x.com\",\"password\":\"password123\"}" | jq -r .user.id)
own=(-H "authorization: Bearer $OWNER"); stf=(-H "authorization: Bearer $STAFF")

slug="adm$RUN"; S="$API/stores/$slug"
[ "$(req "$API/stores" "${own[@]}" "${json[@]}" -d "{\"name\":\"Adm\",\"slug\":\"$slug\",\"currency\":\"usd\"}")" = 201 ] || fail "create store $(body)"
[ "$(body | jq -r .currency)" = USD ] || fail "currency"
host=$(body | jq -r '.domains[0].hostname'); [[ "$host" == "$slug."* ]] || fail "primary domain: $host"
[ "$(req "$API/stores" "${own[@]}" "${json[@]}" -d '{"name":"x","slug":"admin"}')" = 400 ] || fail "reserved slug"
[ "$(req "$API/stores" "${own[@]}" "${json[@]}" -d "{\"name\":\"x\",\"slug\":\"$slug\"}")" = 409 ] || fail "duplicate slug"
[ "$(req "$API/stores/by-host/$host")" = 200 ] && [ "$(body | jq -r .slug)" = "$slug" ] || fail "by-host"
[ "$(req "$API/stores/by-host/nope.example.com")" = 404 ] || fail "by-host 404"
# tenancy: prices keep their decimals; only members (with a token) write
[ "$(req "$S/products" "${own[@]}" "${json[@]}" -d '{"name":"Bad","price":"1.999"}')" = 400 ] || fail "3-decimal price accepted"
[ "$(req "$S/products" "${stf[@]}" "${json[@]}" -d '{"name":"Hack","price":1}')" = 403 ] || fail "non-member allowed"
[ "$(req "$S/products" "${json[@]}" -d '{"name":"Anon","price":1}')" = 401 ] || fail "anon allowed"
[ "$(req "$API/stores" "${own[@]}")" = 200 ] && [ "$(body | jq -r ".[] | select(.slug==\"$slug\") | .role")" = OWNER ] || fail "my stores"

# staff
[ "$(req "$S/members" "${own[@]}" "${json[@]}" -d "{\"email\":\"staff-$RUN@x.com\",\"role\":\"STAFF\"}")" = 201 ] || fail "add member $(body)"
[ "$(req "$S/members" "${own[@]}" "${json[@]}" -d '{"email":"nobody@x.com"}')" = 404 ] || fail "unknown user"
[ "$(req "$S/members" "${stf[@]}" "${json[@]}" -d '{"email":"x@x.com"}')" = 403 ] || fail "staff manages staff"
OWNER_ID=$(body >/dev/null; req "$S/members" "${own[@]}" >/dev/null; body | jq -r '.[] | select(.role=="OWNER") | .userId')
[ "$(req -X DELETE "$S/members/$OWNER_ID" "${own[@]}")" = 400 ] || fail "removed last owner"
[ "$(req -X PATCH "$S/members/$OWNER_ID" "${own[@]}" "${json[@]}" -d '{"role":"STAFF"}')" = 400 ] || fail "demoted last owner"
[ "$(req "$API/stores" "${stf[@]}")" = 200 ] && [ "$(body | jq -r ".[] | select(.slug==\"$slug\") | .role")" = STAFF ] || fail "staff sees store"

# settings: owner only
[ "$(req -X PATCH "$S" "${stf[@]}" "${json[@]}" -d '{"name":"Hacked"}')" = 403 ] || fail "staff edits settings"
[ "$(req -X PATCH "$S" "${own[@]}" "${json[@]}" -d '{"name":"Renamed","currency":"usd"}')" = 200 ] || fail "edit settings"
[ "$(body | jq -r '.name + "/" + .currency')" = Renamed/USD ] || fail "settings saved"

# domains
[ "$(req "$S/domains" "${own[@]}" "${json[@]}" -d '{"hostname":"other.localhost"}')" = 400 ] || fail "claimed platform subdomain"
[ "$(req "$S/domains" "${own[@]}" "${json[@]}" -d '{"hostname":"not a host"}')" = 400 ] || fail "bad hostname"
# a pasted URL keeps only the host
[ "$(req "$S/domains" "${own[@]}" "${json[@]}" -d "{\"hostname\":\"https://Url$RUN.example.com:8080/path?q=1\"}")" = 201 ] && [ "$(body | jq -r .hostname)" = "url$RUN.example.com" ] || fail "pasted URL $(body)"
req -X DELETE "$S/domains/$(body | jq -r .id)" "${own[@]}" >/dev/null
[ "$(req "$S/domains" "${own[@]}" "${json[@]}" -d "{\"hostname\":\"Shop$RUN.Example.com.\"}")" = 201 ] || fail "add domain $(body)"
did=$(body | jq -r .id); [ "$(body | jq -r .hostname)" = "shop$RUN.example.com" ] || fail "hostname normalized"
TXT_NAME=$(body | jq -r .verifyRecord.name); TXT_VALUE=$(body | jq -r .verifyRecord.value)
[ "$TXT_NAME" = "_hula-verify.shop$RUN.example.com" ] && [[ "$TXT_VALUE" == hula-verify=* ]] || fail "verify record $(body)"
[ "$(req "$S/domains" "${own[@]}" "${json[@]}" -d "{\"hostname\":\"shop$RUN.example.com\"}")" = 409 ] || fail "duplicate domain"
[ "$(req "$S/domains" "${stf[@]}" "${json[@]}" -d '{"hostname":"x.example.org"}')" = 403 ] || fail "staff adds domain"
# unverified: does not resolve, can't be primary, verify fails until the TXT record exists
[ "$(req "$API/stores/by-host/shop$RUN.example.com")" = 404 ] || fail "unverified domain resolves"
[ "$(req -X POST "$S/domains/$did/primary" "${own[@]}")" = 400 ] || fail "unverified domain made primary"
[ "$(req -X POST "$S/domains/$did/verify" "${stf[@]}")" = 403 ] || fail "staff verifies domain"
[ "$(req -X POST "$S/domains/$did/verify" "${own[@]}")" = 400 ] && body | grep -q "TXT record not found" || fail "verify without record $(body)"
# another store's unverified claim doesn't block the owner; a wrong token doesn't verify
OTHER=$(curl -sf "$API/stores" "${stf[@]}" "${json[@]}" -d "{\"name\":\"Other\",\"slug\":\"oth$RUN\"}" | jq -r .slug)
[ "$(req "$API/stores/$OTHER/domains" "${stf[@]}" "${json[@]}" -d "{\"hostname\":\"shop$RUN.example.com\"}")" = 201 ] || fail "takeover of unverified claim $(body)"
oid=$(body | jq -r .id); jq -n --arg n "$TXT_NAME" --arg v "$TXT_VALUE" '{($n): $v}' > $DNS
[ "$(req -X POST "$API/stores/$OTHER/domains/$oid/verify" "${stf[@]}")" = 400 ] || fail "verified with another store's token"
[ "$(req "$S/domains" "${own[@]}" "${json[@]}" -d "{\"hostname\":\"shop$RUN.example.com\"}")" = 201 ] || fail "owner re-adds $(body)"
did=$(body | jq -r .id)
[ "$(req -X POST "$S/domains/$did/verify" "${own[@]}")" = 201 ] && [ "$(body | jq -r ".[] | select(.id==\"$did\") | .verifiedAt != null")" = true ] || fail "verify $(body)"
[ "$(req "$API/stores/$OTHER/domains" "${stf[@]}" "${json[@]}" -d "{\"hostname\":\"shop$RUN.example.com\"}")" = 409 ] || fail "verified domain taken over"
[ "$(req -X POST "$S/domains/$did/primary" "${own[@]}")" = 201 ] && [ "$(body | jq -r '.[0].id')" = "$did" ] || fail "set primary"
[ "$(req "$API/stores/by-host/shop$RUN.example.com")" = 200 ] || fail "custom domain resolves"
[ "$(req "$API/stores/by-host/www.shop$RUN.example.com")" = 200 ] && [ "$(body | jq -r .slug)" = "$slug" ] || fail "www twin resolves"
old=$(req "$S/domains" "${stf[@]}" >/dev/null; body | jq -r ".[] | select(.id!=\"$did\") | .id")
[ "$(req -X DELETE "$S/domains/$did" "${own[@]}")" = 400 ] || fail "deleted primary"
[ "$(req -X DELETE "$S/domains/$old" "${own[@]}")" = 400 ] || fail "deleted platform subdomain"
[ "$(req "$S/domains" "${own[@]}" "${json[@]}" -d "{\"hostname\":\"pending$RUN.example.com\"}")" = 201 ] || fail "add pending"; pid=$(body | jq -r .id)
[ "$(req "$S")" = 200 ] && [ "$(body | jq '[.domains[] | select(.verifiedAt == null)] | length')" = 0 ] || fail "public store lists pending domains"
[ "$(req "$API/stores/by-host/www.pending$RUN.example.com")" = 404 ] || fail "www twin of a pending domain resolves"
[ "$(req "$API/stores/by-host/shop$RUN.example.com")" = 200 ] && [ "$(body | jq '.domains | length')" = 2 ] || fail "by-host lists pending domains"
req -X DELETE "$S/domains/$pid" "${own[@]}" >/dev/null
[ "$(req -X POST "$S/domains/$old/primary" "${own[@]}")" = 201 ] || fail "platform subdomain back to primary"
[ "$(req -X DELETE "$S/domains/$did" "${own[@]}")" = 200 ] && [ "$(body | jq length)" = 1 ] || fail "delete domain"

# collections (staff can manage catalog)
[ "$(req "$S/collections" "${stf[@]}" "${json[@]}" -d '{"name":"Summer"}')" = 201 ] || fail "create collection"
cid=$(body | jq -r .id)
[ "$(req "$S/collections" "${stf[@]}" "${json[@]}" -d '{"name":"Summer"}')" = 409 ] || fail "duplicate collection slug -> $(body)"
[ "$(req -X PATCH "$S/collections/$cid" "${stf[@]}" "${json[@]}" -d '{"name":"Hot"}')" = 200 ] || fail "rename collection"
[ "$(req "$S/products" "${stf[@]}" "${json[@]}" -d "{\"name\":\"Tee\",\"price\":\"19.99\",\"stock\":3,\"status\":\"ACTIVE\",\"collectionIds\":[\"$cid\"]}")" = 201 ] || fail "create product $(body)"
[ "$(body | jq -r '.variants[0].price')" = 19.99 ] || fail "price roundtrip"
[ "$(req -X DELETE "$S/collections/$cid" "${stf[@]}")" = 200 ] || fail "delete collection"
[ "$(req "$S/products")" = 200 ] && [ "$(body | jq '.[0].collections | length')" = 0 ] || fail "product kept, unlinked"

# owner removes staff -> staff loses access
[ "$(req -X DELETE "$S/members/$STAFF_ID" "${own[@]}")" = 200 ] || fail "remove staff"
[ "$(req "$S/domains" "${stf[@]}")" = 403 ] || fail "removed staff still has access"

# custom data: product metafields (IMAGE type) + metaobjects, and the page-builder blocks that show them
[ "$(req "$S/metafields" "${own[@]}" "${json[@]}" -d '{"name":"Ảnh chi tiết","type":"image"}')" = 201 ] && [ "$(body | jq -r .key)" = anh_chi_tiet ] || fail "image metafield $(body)"
[ "$(req "$S/metaobjects" "${stf[@]}" "${json[@]}" -d '{"name":"Team","fields":[{"name":"Name"}]}')" = 403 ] || fail "staff defines metaobject"
[ "$(req "$S/metaobjects" "${own[@]}" "${json[@]}" -d '{"name":"Team","fields":[]}')" = 400 ] || fail "metaobject without fields"
[ "$(req "$S/metaobjects" "${own[@]}" "${json[@]}" -d '{"name":"Thành viên","fields":[{"name":"Tên"},{"name":"Ảnh","type":"IMAGE"},{"name":"Tuổi","type":"NUMBER"}]}')" = 201 ] && [ "$(body | jq -r .type)" = thanh_vien ] || fail "create metaobject $(body)"
mid=$(body | jq -r .id)
[ "$(req "$S/metaobjects" "${own[@]}" "${json[@]}" -d '{"name":"Thành viên","fields":[{"name":"x"}]}')" = 409 ] || fail "duplicate metaobject"
[ "$(req "$S/metaobjects/$mid/entries" "${own[@]}" "${json[@]}" -d '{"values":{"ten":"An","anh":"javascript:alert(1)"}}')" = 400 ] || fail "non-http image accepted $(body)"
[ "$(req "$S/metaobjects/$mid/entries" "${own[@]}" "${json[@]}" -d '{"values":{"nope":"x"}}')" = 400 ] || fail "unknown field accepted"
[ "$(req "$S/metaobjects/$mid/entries" "${own[@]}" "${json[@]}" -d '{"values":{"ten":"An","anh":"https://x.test/a.jpg","tuoi":"30"}}')" = 201 ] && [ "$(body | jq -r .values.tuoi)" = 30 ] || fail "add entry $(body)"
eid=$(body | jq -r .id)
[ "$(req -X PUT "$S/metaobjects/$mid/entries/$eid" "${own[@]}" "${json[@]}" -d '{"values":{"ten":"Bình"}}')" = 200 ] || fail "edit entry $(body)"
[ "$(req "$S/metaobjects")" = 200 ] && [ "$(body | jq -r '.[0].entries[0].values.ten')" = Bình ] || fail "public metaobjects $(body)"
[ "$(req "$S/pages" "${own[@]}" "${json[@]}" -d '{"title":"Team","data":{"content":[{"type":"Metaobjects","props":{"definition":"thanh_vien"}},{"type":"ProductMetafields","props":{"product":"x"}},{"type":"ProductMain","props":{}}]}}')" = 201 ] || fail "custom data blocks $(body)"
# collection metafields, METAOBJECT reference fields
[ "$(req "$S/metafields" "${own[@]}" "${json[@]}" -d '{"name":"Phụ trách","type":"METAOBJECT","owner":"COLLECTION"}')" = 400 ] || fail "reference without target"
[ "$(req "$S/metafields" "${own[@]}" "${json[@]}" -d '{"name":"Phụ trách","type":"METAOBJECT","owner":"COLLECTION","refType":"thanh_vien"}')" = 201 ] && [ "$(body | jq -r .refType)" = thanh_vien ] || fail "reference field $(body)"
[ "$(req "$S/metafields" "${own[@]}" "${json[@]}" -d '{"name":"Ghi chú","owner":"CUSTOMER"}')" = 400 ] || fail "customer field accepted"
[ "$(req "$S/metafields" "${own[@]}" "${json[@]}" -d '{"name":"Anh chi tiet","type":"image"}')" = 409 ] || fail "duplicate product field"
[ "$(req "$S/metafields?owner=COLLECTION")" = 200 ] && [ "$(body | jq -r '.[0].key')" = phu_trach ] && [ "$(req "$S/metafields" >/dev/null; body | jq -r 'map(.owner) | unique | join(",")')" = PRODUCT ] || fail "metafields by owner $(body)"
[ "$(req "$S/collections" "${own[@]}" "${json[@]}" -d '{"name":"Team picks"}')" = 201 ] && col=$(body | jq -r .id) || fail "collection for fields"
[ "$(req -X PATCH "$S/collections/$col" "${own[@]}" "${json[@]}" -d '{"metafields":{"phu_trach":"nope"}}')" = 400 ] || fail "dangling reference accepted"
[ "$(req -X PATCH "$S/collections/$col" "${own[@]}" "${json[@]}" -d '{"metafields":{"anh_chi_tiet":"https://x.test/a.jpg"}}')" = 400 ] || fail "product field on collection"
[ "$(req -X PATCH "$S/collections/$col" "${own[@]}" "${json[@]}" -d "{\"metafields\":{\"phu_trach\":\"$eid\"}}")" = 200 ] || fail "collection reference $(body)"
[ "$(req "$S/collections" >/dev/null; body | jq -r ".[] | select(.id==\"$col\") | .metafields.phu_trach")" = "$eid" ] || fail "public collection metafields"
[ "$(req "$S/pages" "${own[@]}" "${json[@]}" -d '{"title":"Col","data":{"content":[{"type":"CollectionMetafields","props":{"collection":"team-picks"}},{"type":"CollectionMain","props":{}}]}}')" = 201 ] || fail "collection metafields block $(body)"
[ "$(req -X DELETE "$S/metaobjects/$mid" "${own[@]}")" = 200 ] && [ "$(req "$S/metaobjects" >/dev/null; body | jq length)" = 0 ] || fail "delete metaobject (entries cascade)"

echo "admin smoke OK"
