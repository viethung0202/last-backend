// Template card pictures: each template of templates.json rendered on a throwaway store and screenshotted
// (top of the page, 640x480 JPEG) into admin/public/templates/<n>.jpg; templates.json then points at /templates/<n>.jpg.
// Needs the LOCAL stack: backend (API, default :3997) and storefront on :5175 with VITE_API_URL pointing at it.
// Usage (from backend/): node test/demo/thumbnails.mjs && node test/demo/seed-templates.mjs
import { createRequire } from 'module'
import fs from 'fs'
const require = createRequire(process.env.PLAYWRIGHT_DIR ?? '/home/lit/.npm/_npx/e41f203b7505f1fb/node_modules/')
const { chromium } = require('playwright-core')
const API = process.env.API ?? 'http://localhost:3997'
const SHOP = 'http://localhost:5175/'
const FILE = new URL('./templates.json', import.meta.url)
const DIR = new URL('../../../admin/public/templates/', import.meta.url)
const templates = JSON.parse(fs.readFileSync(FILE, 'utf8'))
const run = Date.now().toString().slice(-6)

async function call(method, path, body, token) {
  const res = await fetch(API + path, {
    method,
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const json = await res.json().catch(() => null)
  if (!res.ok) throw new Error(`${method} ${path} -> ${res.status} ${JSON.stringify(json)}`)
  return json
}

const img = (id) => `https://images.unsplash.com/photo-${id}?w=600&q=80&auto=format&fit=crop`
const PRODUCTS = ['1523275335684-37898b6baf30', '1505740420928-5e560c06d30e', '1526170375885-4d8ecf77b99f', '1542291026-7eec264c27ff']
const { token } = await call('POST', '/auth/register', { email: `thumbs${run}@t.test`, password: 'password123', name: 'Thumbs' })
async function shop(lang) {
  const slug = `thumbs${lang}${run}`
  await call('POST', '/stores', { name: lang === 'vi' ? 'Cửa hàng mẫu' : 'Sample shop', slug, currency: lang === 'vi' ? 'VND' : 'USD' }, token)
  await call('PATCH', `/stores/${slug}`, { theme: { language: lang } }, token)
  const cols = []
  for (const name of lang === 'vi' ? ['Mới về', 'Bán chạy', 'Quà tặng'] : ['New in', 'Best sellers', 'Gifts']) {
    cols.push((await call('POST', `/stores/${slug}/collections`, { name }, token)).id)
  }
  for (const [i, id] of PRODUCTS.entries()) {
    await call('POST', `/stores/${slug}/products`, {
      collectionIds: [cols[i % cols.length]],
      name: (lang === 'vi' ? 'Sản phẩm ' : 'Product ') + (i + 1), status: 'ACTIVE', images: [{ url: img(id), alt: '' }],
      variants: [{ price: lang === 'vi' ? 250000 + i * 50000 : 25 + i * 5, stock: 10, optionValues: {} }],
    }, token)
  }
  return slug
}
const slugs = { vi: await shop('vi'), en: await shop('en') }

fs.mkdirSync(DIR, { recursive: true })
const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome' })
try {
  for (const [lang, slug] of Object.entries(slugs)) {
    const ctx = await b.newContext({ viewport: { width: 1280, height: 960 }, deviceScaleFactor: 0.5 })
    await ctx.addInitScript((s) => localStorage.setItem('hula.storefront.slug', s), slug)
    const p = await ctx.newPage()
    for (const [n, tpl] of templates.entries()) {
      if (/[à-ỹđ]/i.test(tpl.name) !== (lang === 'vi')) continue
      const page = await call('POST', `/stores/${slug}/pages`, { title: tpl.name, slug: `t${n}`, data: tpl.data }, token)
      await call('POST', `/stores/${slug}/pages/${page.id}/publish`, undefined, token)
      await p.goto(`${SHOP}#/pages/t${n}`)
      await p.waitForLoadState('networkidle')
      await p.locator('main img').first().waitFor({ timeout: 15000 }).catch(() => {})
      await p.waitForTimeout(800)
      await p.screenshot({ path: new URL(`${n}.jpg`, DIR).pathname, type: 'jpeg', quality: 72 })
      tpl.thumbnailUrl = `/templates/${n}.jpg`
      console.log(n, tpl.name)
    }
    await ctx.close()
  }
} finally {
  await b.close()
}
fs.writeFileSync(FILE, JSON.stringify(templates, null, 1) + '\n')
