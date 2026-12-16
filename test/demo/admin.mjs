// Demo part 2: the platform admin suspends the store (storefront closed) and reactivates it.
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
  // 409 on register = the admin account exists, the script then signs in
  p.on('response', (r) => r.status() >= 400 && !(r.status() === 409 && r.url().endsWith('/auth/register')) && errors.push(`http ${r.status()}: ${r.request().method()} ${r.url()}`))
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
  await shop.getByText(/This store is temporarily closed|Cửa hàng đang tạm đóng cửa/).waitFor({ timeout: 10000 })
  await shop.screenshot({ path: `${OUT}/a02-closed.png` })
  await shop.close()
})
await step('Mở lại store', async () => {
  const row = p.locator('tr', { hasText: state.slug })
  await row.getByRole('button', { name: /Activate|Reactivate|Unsuspend/ }).click()
  await row.getByText('Active', { exact: true }).waitFor()
})
console.log(errors.length ? errors.join('\n') : 'no browser errors')
await b.close()
