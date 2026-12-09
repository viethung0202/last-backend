# Hula Backend

API for Hula, a multi-tenant e-commerce SaaS (Shopify-style) with an AI page builder.
NestJS 11 + Prisma 6 + PostgreSQL. One shared database; every business table has `storeId`.

## Setup

```bash
npm install
cp .env.example .env          # fill in the values; each variable is explained there
npx prisma migrate deploy     # apply migrations
npm run build
```

The app does not load `.env` by itself. Run it with the variables exported:

```bash
set -a && . ./.env && set +a && node dist/main     # or: npm run dev
```

Local database: `docker compose up -d postgres` in the repo root (port 5433).

## Modules (`src/`)

| Module | What it does |
|---|---|
| `auth` | Merchant register/login (rate-limited), forgot/reset password by email link to `ADMIN_URL` (`POST auth/forgot`, `auth/reset`), HMAC tokens (`TokenService`; customer tokens use a separate key), guards: `MerchantAuthGuard`, `StoreMemberGuard`, `StoreOwnerGuard` |
| `store` | Stores, members (OWNER/STAFF), domains, settings, theme settings (`Store.theme`, validated by `parseTheme`); `TenantGuard` resolves `:storeSlug` and sets `request.store` |
| `product` | Products with options/variants/images, collections link, **metafield definitions** (`/stores/:slug/metafields`) and typed `Product.metafields` values |
| `collection`, `catalog` | Collections; shared category list |
| `customer` | Merchant customer list/detail, **B2B terms** (company, tax code, wholesale %), storefront **customer accounts** (`/stores/:slug/account`: register, login, profile + orders) |
| `order` | Checkout (guest or signed-in customer; B2B price and wholesale minimum enforced on the server), draft orders, fulfilment, refunds, unpaid-order expiry |
| `payment` | VNPAY sandbox (signed redirect + IPN verification), COD, per-store payment methods |
| `shipping` | Flat fee or GHN (quote, create shipment) |
| `discount` | Discount codes (percent/fixed, limits, dates) |
| `page` | Page builder data: draft + immutable published versions, restore; nested blocks checked recursively (`SLOTS`, `NESTED_TYPES`) |
| `ai` | AI page jobs (in-process worker, quota per store) calling the `ai` service. `design.ts` dresses each generated page after the model: photos from an image library by kind of shop (`shopKind` on brief + shop name + product names, 26 kinds, hand-picked Unsplash photos; own product photos first for ImageWithText), heading font per palette, large Hero, alternating ImageWithText sides and tinted backgrounds, Stats with words instead of numbers dropped, `ogImage` from the Hero. Not applied when regenerating one section |
| `customer` (account) | Storefront shopper accounts: register/login (failed logins rate-limited in `auth/rate-limit.ts`), forgot/reset password and email verification via signed links (`account-links.ts`), mail through `mail/mail.ts` (`SMTP_URL`, logs the mail when unset); "Sign in with Google" for shoppers and merchants (`google.ts`, `google.controller.ts`: `GOOGLE_CLIENT_ID`/`GOOGLE_CLIENT_SECRET`, one callback `<PUBLIC_API_URL>/auth/google/callback`, merchants return to `ADMIN_URL`) |
| `upload` | Cloudinary signed upload: `POST /stores/:slug/uploads/sign` (store members) returns the upload URL + signed fields; the browser posts the file straight to Cloudinary into `hula/<slug>`. Needs `CLOUDINARY_URL` |
| `apps` | Third-party app catalog (`App`, blocks declared as JSON and validated in `app-blocks.ts`), install/uninstall per store (`StoreApp`); `public/demo-apps/` holds the demo Countdown Timer app served at `/demo-apps/` |
| `platform` | Platform admin: stores, merchants, templates, VNPAY credentials |
| `dashboard` | Admin home: sales series by day, orders, to-do counts |

## Tests

```bash
npm test                                  # unit tests (jest)
API=http://localhost:3000 bash test/smoke.sh   # API smoke tests: test/smoke-*.sh, local DB only
```

`test/demo/` has a Playwright run-through of the demo; `test/load/` the k6 load tests; `deploy/` the NGINX + N instances setup (see `deploy/README.md`).

## Multi-tenancy

- Routes are `/stores/:storeSlug/...`; `TenantGuard` loads the store, handlers read it with `@CurrentStore()`.
- Storefronts on a subdomain or custom domain call `GET /stores/by-host/:hostname` first.
- Write routes add `MerchantAuthGuard` + `StoreMemberGuard` (or `StoreOwnerGuard` for settings).
