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

## Page templates

`templates.json`: 16 industry home pages, covering the retail groups of Sapo's theme store filter (cafe, food, local
specialties, handmade/gifts, flowers, beauty, fashion, jewelry, kids, pet, books, tech, household/appliances, home, sport,
auto). Sapo's non-shop groups (real estate, hotels/travel, company sites) are out of scope. Block order follows the
30 real shop home pages surveyed in `ai/eval/real_briefs.jsonl` (Hero, categories, 1-2 product grids, story, promises,
reviews); text is our own, photos from Unsplash. Every page passed the AI schema check (`validate_page`, strict) and
carries the industry look (`root.props`: designStyle, palette, font). Seeding publishes them, so merchants see them as
cards in Pages > Add page (cards of the picked industry come first). Matched by name, so re-running updates them.

```
node test/demo/seed-templates.mjs   # uses DATABASE_URL from the environment: check it before running
```
