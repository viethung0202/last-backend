# Demo run-through (Playwright, real browser)

The thesis demo, end to end, as three scripts sharing `state.json` in an output folder:

1. `merchant.mjs`: register, VND store, COD + VNPAY on, flat shipping fee (and the GHN account when `GHN_TOKEN` and
   `GHN_SHOP_ID` are set), collection, 2 products with weights, AI home page from a brief, publish.
2. `shopper.mjs`: storefront shows the AI page, a COD order, a VNPAY order paid on the **real sandbox** (NCB test card).
   With GHN the checkout picks province + ward and the fee comes from the GHN test environment; without it, the flat fee.
3. `admin.mjs`: the merchant sees the orders and ships the paid one (carrier + tracking code); the platform admin suspends the store (storefront closed) and reactivates it.

Needs the local DB, the backend on :3999 (with the VNPAY sandbox keys, `PLATFORM_ADMIN_EMAILS=admin@hula.test`,
`AI_SERVICE_URL=http://localhost:8001`), the ai-service (`AI_BACKEND=mock` is fine), admin on :5199 and storefront on :5175
(both with `VITE_API_URL=http://localhost:3999`), Google Chrome, and playwright-core (`PLAYWRIGHT_DIR`).

```
set -a; . ./.env; set +a   # GHN_TOKEN / GHN_SHOP_ID (optional)
OUT=$(mktemp -d); for s in merchant shopper admin; do node test/demo/$s.mjs $OUT || break; done   # screenshots in $OUT
```

- localhost cannot receive VNPAY's IPN, so `shopper.mjs` replays it from the signed return URL (same parameters and signature).
- The sandbox payment page is driven by screen coordinates (its inputs resist selectors) at a 1280x900 viewport; if VNPAY
  changes the page, steps 4 of `shopper.mjs` breaks first.
