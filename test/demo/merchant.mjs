// Demo part 1 (merchant, admin UI): register -> store (VND) -> payments -> collection -> 2 products -> AI home page -> publish.
import { createRequire } from 'module'
import fs from 'fs'
const require = createRequire(process.env.PLAYWRIGHT_DIR ?? '/home/lit/.npm/_npx/e41f203b7505f1fb/node_modules/')
const { chromium } = require('playwright-core')
const OUT = process.argv[2]
const ADMIN = 'http://localhost:5199/'
const run = Date.now().toString().slice(-6)
const state = { email: `demo${run}@t.test`, slug: `demo${run}` }
const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome' })
const p = await b.newPage({ viewport: { width: 1280, height: 900 } })
const errors = []
p.on('pageerror', (e) => errors.push('pageerror: ' + e.message))
p.on('console', (m) => m.type() === 'error' && errors.push('console: ' + m.text().slice(0, 200)))
p.on('dialog', (d) => d.accept())
let n = 0
async function step(name, fn) {
  n++
  const t = Date.now()
  try {
    await fn()
    await p.screenshot({ path: `${OUT}/m${String(n).padStart(2, '0')}.png` })
    console.log(`PASS ${n}. ${name} (${Date.now() - t} ms)`)
  } catch (e) {
    await p.screenshot({ path: `${OUT}/m${String(n).padStart(2, '0')}-FAIL.png` })
    console.log(`FAIL ${n}. ${name}: ${e.message.split('\n')[0]}`)
    console.log(errors.join('\n'))
    await b.close()
    process.exit(1)
  }
}
const toast = () => p.locator('.toast, [role=status]').first()

await step('Đăng ký merchant', async () => {
  await p.goto(ADMIN)
  await p.getByRole('button', { name: 'Register' }).click()
  await p.getByLabel('Name').fill('Chủ quán Mộc')
  await p.getByLabel('Email').fill(state.email)
  await p.getByLabel('Password').fill('password123')
  await p.getByRole('button', { name: 'Continue' }).click()
  await p.getByText('Create a store').waitFor()
})
await step('Tạo store VND', async () => {
  await p.getByLabel('Store name').fill('Mộc Coffee')
  await p.getByPlaceholder('hula-demo').fill(state.slug)
  await p.getByLabel('Currency').selectOption('VND')
  await p.getByRole('button', { name: 'Create store' }).click()
  await p.getByRole('link', { name: 'Online Store' }).waitFor()
})
await step('Bật COD + VNPAY', async () => {
  await p.goto(ADMIN + '#/settings')
  await p.getByText('Checkout methods').waitFor()
  for (const label of ['Cash on delivery (COD)', 'VNPAY Sandbox']) {
    const box = p.locator('label.check-row', { hasText: label }).locator('input')
    await box.waitFor()
    await p.waitForTimeout(800) // settings load first
    if (!(await box.isChecked())) await box.click() // checked state follows the server reply, not the click
    await p.waitForFunction((el) => el.checked, await box.elementHandle(), { timeout: 5000 })
  }
})
await step('Phí ship 30.000đ mỗi đơn', async () => {
  await p.getByLabel('Shipping fee per order').fill('30000')
  await p.locator('form', { hasText: 'Store details' }).getByRole('button', { name: 'Save' }).click()
  await p.getByText('Store settings saved').waitFor()
})
if (process.env.GHN_TOKEN) {
  await step('Kết nối GHN (môi trường thử)', async () => {
    await p.getByPlaceholder('GHN API token').fill(process.env.GHN_TOKEN)
    await p.getByPlaceholder('ShopId').fill(process.env.GHN_SHOP_ID)
    await p.getByRole('button', { name: 'Connect' }).click()
    await p.getByText('Connected to GHN shop').waitFor({ timeout: 15000 })
  })
}
await step('Tạo collection', async () => {
  await p.goto(ADMIN + '#/collections')
  await p.getByPlaceholder('New collection name').fill('Cà phê hạt')
  await p.getByRole('button', { name: 'Add', exact: true }).click()
  await p.getByText('Cà phê hạt').first().waitFor()
})
for (const [title, price, grams] of [['Arabica Cầu Đất 250g', '185000', '300'], ['Robusta Buôn Ma Thuột 500g', '160000', '550']]) {
  await step(`Tạo sản phẩm ${title}`, async () => {
    await p.goto(ADMIN + '#/products/new')
    await p.getByPlaceholder('Short sleeve t-shirt').fill(title)
    await p.getByLabel(/^Price/).fill(price)
    await p.getByLabel('Quantity', { exact: true }).first().fill('50')
    await p.getByLabel('Weight (g)').fill(grams)
    const status = p.locator('label', { hasText: 'Status' }).locator('select')
    await status.selectOption('ACTIVE')
    await p.locator('label.check-row', { hasText: 'Cà phê hạt' }).locator('input').check()
    await p.getByRole('button', { name: 'Save' }).click()
    await p.waitForURL(/#\/products\/(?!new)/, { timeout: 10000 })
  })
}
await step('AI sinh trang chủ từ brief', async () => {
  await p.goto(ADMIN + '#/pages')
  await p.getByText('Generate a page with AI').waitFor()
  await p.getByPlaceholder(/Home page for a coffee/).fill('Trang chủ cho tiệm cà phê Mộc Coffee, phong cách ấm áp, có banner "Giảm 10% cho đơn đầu tiên", giới thiệu câu chuyện quán và lưới sản phẩm Cà phê hạt')
  await p.getByRole('button', { name: 'Generate', exact: true }).click()
  await p.getByRole('button', { name: /Use as home page|Create page from result/ }).first().waitFor({ timeout: 60000 })
})
await step('Tạo trang từ kết quả và mở editor', async () => {
  await p.getByRole('button', { name: /Use as home page|Create page from result/ }).first().click()
  await p.waitForURL(/#\/pages\/.+/)
  await p.getByRole('button', { name: 'Publish' }).waitFor({ timeout: 20000 })
})
await step('Publish', async () => {
  await p.getByRole('button', { name: 'Publish' }).click()
  await p.waitForTimeout(2000)
  await p.goto(ADMIN + '#/pages')
  await p.getByRole('row', { name: /Home/ }).getByText(/Published v1/).waitFor()
})
fs.writeFileSync(`${OUT}/state.json`, JSON.stringify(state))
console.log(JSON.stringify(state), errors.length ? '\n' + errors.join('\n') : '')
await b.close()
