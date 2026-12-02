// Demo part 3: merchant sees the orders (VNPAY PAID, COD PENDING), ships the paid one; platform admin suspends the store
// (storefront closed) and reactivates it.
import { createRequire } from 'module'
import fs from 'fs'
const require = createRequire(process.env.PLAYWRIGHT_DIR ?? '/home/lit/.npm/_npx/e41f203b7505f1fb/node_modules/')
const { chromium } = require('playwright-core')
const OUT = process.argv[2]
const state = JSON.parse(fs.readFileSync(`${OUT}/state.json`, 'utf8'))
const ADMIN = 'http://localhost:5199/'
const SHOP = `http://${state.slug}.localhost:5175/`
const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome' })
const errors = []
let p
let n = 0
async function step(name, fn) {
  n++
  try {
    await fn()
    await p.screenshot({ path: `${OUT}/a${String(n).padStart(2, '0')}.png` })
    console.log(`PASS ${n}. ${name}`)
  } catch (e) {
    await p.screenshot({ path: `${OUT}/a${String(n).padStart(2, '0')}-FAIL.png` })
    console.log(`FAIL ${n}. ${name}: ${e.message.split('\n')[0]}`)
    console.log(errors.join('\n'))
    await b.close()
    process.exit(1)
  }
}
async function login(email) {
  const ctx = await b.newContext({ viewport: { width: 1280, height: 900 } })
  p = await ctx.newPage()
  p.on('pageerror', (e) => errors.push('pageerror: ' + e.message))
  p.on('dialog', (d) => d.accept())
  await p.goto(ADMIN)
  await p.getByRole('button', { name: 'Register' }).click()
  await p.getByLabel('Name').fill('Admin')
  await p.getByLabel('Email').fill(email)
  await p.getByLabel('Password').fill('password123')
  await p.getByRole('button', { name: 'Continue' }).click()
  await p.waitForTimeout(1500)
  if (await p.getByText('Create merchant account').isVisible()) { // already registered -> sign in
    await p.getByRole('button', { name: 'Login' }).click()
    await p.getByLabel('Email').fill(email)
    await p.getByLabel('Password').fill('password123')
    await p.getByRole('button', { name: 'Continue' }).click()
    await p.waitForTimeout(1500)
  }
}

await step('Merchant đăng nhập, xem 2 đơn', async () => {
  await login(state.email)
  await p.getByText('Mộc Coffee').first().click()
  await p.getByRole('link', { name: 'Orders' }).waitFor()
  await p.goto(ADMIN + '#/orders')
  await p.getByText('VNPAY · SUCCEEDED').waitFor({ timeout: 10000 })
  await p.getByText('COD · PENDING').first().waitFor()
})
await step('Đơn VNPAY: giao hàng -> SHIPPED', async () => {
  const card = p.locator('.order-card', { hasText: 'VNPAY · SUCCEEDED' })
  await card.getByRole('button', { name: 'Items' }).click()
  await card.getByText('Ship to:').waitFor()
  const ghn = card.getByRole('button', { name: 'Create GHN shipment' })
  if (await ghn.isVisible()) { // store ships with GHN: book the parcel on GHN's test environment
    await ghn.click()
    await card.getByText(/GHN \S+ · ready.to.pick/).waitFor({ timeout: 20000 })
    await card.getByRole('button', { name: 'Sync status' }).click()
    await p.getByText(/GHN status: /).waitFor({ timeout: 15000 })
    return
  }
  await card.getByLabel('Carrier').selectOption('GHN')
  await card.getByPlaceholder('Tracking code').fill('GHNDEMO123')
  await card.getByRole('button', { name: 'Mark shipped' }).click()
  await p.waitForFunction(() => [...document.querySelectorAll('.order-card select')].some((s) => s.value === 'SHIPPED'))
})
await step('Platform admin khoá store', async () => {
  await login('admin@hula.test')
  await p.goto(ADMIN + '#/platform/stores')
  await p.getByPlaceholder('Search by store name or slug').fill(state.slug)
  await p.getByRole('button', { name: 'Search' }).click()
  const row = p.locator('tr', { hasText: state.slug })
  await row.getByRole('button', { name: 'Suspend' }).click()
  await row.getByText('Suspended').waitFor()
})
await step('Storefront báo tạm đóng cửa', async () => {
  const shop = await b.newPage()
  await shop.goto(SHOP)
  await shop.getByText('This store is temporarily closed').waitFor({ timeout: 10000 })
  await shop.screenshot({ path: `${OUT}/a04-closed.png` })
  await shop.close()
})
await step('Mở lại store', async () => {
  const row = p.locator('tr', { hasText: state.slug })
  await row.getByRole('button', { name: /Activate|Reactivate|Unsuspend/ }).click()
  await row.getByText('Active', { exact: true }).waitFor()
})
console.log(errors.length ? errors.join('\n') : 'no browser errors')
await b.close()
