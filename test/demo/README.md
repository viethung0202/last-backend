# Demo run-through (Playwright, real browser)

The thesis demo, end to end, as two scripts sharing `state.json` in an output folder:

1. `merchant.mjs`: register, VND store, collection, 2 products, AI home page from a brief, publish.
2. `admin.mjs`: the platform admin suspends the store (storefront closed) and reactivates it.

Needs the local DB, the backend on :3999 (with `PLATFORM_ADMIN_EMAILS=admin@hula.test`,
`AI_SERVICE_URL=http://localhost:8001`), the ai-service (`AI_BACKEND=mock` is fine), admin on :5199 and storefront on :5175
(both with `VITE_API_URL=http://localhost:3999`), Google Chrome, and playwright-core (`PLAYWRIGHT_DIR`).

```
OUT=$(mktemp -d); for s in merchant admin; do node test/demo/$s.mjs $OUT || break; done   # screenshots in $OUT
```
