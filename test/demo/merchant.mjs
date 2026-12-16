// Demo part 1 (merchant, admin UI): register -> store (VND) -> collection -> 2 products -> AI home page -> publish.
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
p.on('response', (r) => r.status() >= 400 && errors.push(`http ${r.status()}: ${r.request().method()} ${r.url()}`))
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
  await p.getByRole('link', { name: 'Page Builder' }).waitFor()
})
await step('Tạo collection', async () => {
  await p.goto(ADMIN + '#/collections')
  await p.getByPlaceholder('New collection name').fill('Cà phê hạt')
  await p.getByRole('button', { name: 'Add', exact: true }).click()
  await p.getByText('Cà phê hạt').first().waitFor()
})
for (const [title, price] of [['Arabica Cầu Đất 250g', '185000'], ['Robusta Buôn Ma Thuột 500g', '160000']]) {
  await step(`Tạo sản phẩm ${title}`, async () => {
    await p.goto(ADMIN + '#/products/new')
    await p.getByPlaceholder('Short sleeve t-shirt').fill(title)
    await p.getByLabel(/^Price/).fill(price)
    await p.getByLabel('Quantity', { exact: true }).first().fill('50')
    const status = p.locator('label', { hasText: 'Status' }).locator('select')
    await status.selectOption('ACTIVE')
    await p.locator('label.check-row', { hasText: 'Cà phê hạt' }).locator('input').check()
    await p.getByRole('button', { name: 'Save' }).click()
    await p.waitForURL(/#\/products\/(?!new)/, { timeout: 10000 })
  })
}
await step('AI sinh trang chủ từ brief', async () => {
  await p.goto(ADMIN + '#/pages')
  await p.getByPlaceholder(/Home page for a coffee/).fill('Trang chủ cho tiệm cà phê Mộc Coffee, phong cách ấm áp, có banner "Giảm 10% cho đơn đầu tiên", giới thiệu câu chuyện quán và lưới sản phẩm Cà phê hạt')
  await p.getByRole('button', { name: 'Generate', exact: true }).click()
  await p.getByRole('button', { name: /Use as home page|Create page from result/ }).first().waitFor({ timeout: 60000 })
})
await step('Tạo trang từ kết quả và mở editor', async () => {
  await p.getByRole('button', { name: /Use as home page|Create page from result/ }).first().click()
  await p.waitForURL(/#\/pages\/.+/)
  await p.getByRole('button', { name: 'Publish' }).waitFor({ timeout: 20000 })
  // first visit: the editor tour
  await p.getByRole('button', { name: 'Skip' }).click({ timeout: 5000 }).catch(() => {})
})
await step('Publish', async () => {
  await p.getByRole('button', { name: 'Publish' }).click()
  await p.waitForTimeout(2000)
  await p.goto(ADMIN + '#/pagelist')
  await p.getByRole('row', { name: /Home/ }).getByText(/Published v1/).waitFor()
})
// Template picker: a new page from a platform template (cards of the admin's language first)
await step('Trang mới từ template', async () => {
  await p.goto(ADMIN + '#/pagelist')
  await p.getByLabel('New page title').fill('About')
  await p.getByRole('radio', { name: /Cozy coffee shop/ }).click()
  await p.getByRole('button', { name: 'Add page' }).click()
  await p.waitForURL(/#\/pages\/.+/)
  await p.frameLocator('#preview-frame').getByText('Coffee roasted every morning').waitFor({ timeout: 20000 })
})
// Section AI in the editor, real model when the ai-service runs AI_BACKEND=llama (each call up to a minute on CPU)
const canvas = p.frameLocator('#preview-frame')
const ai = p.locator('.ai-section >> visible=true') // the section AI box above the block fields
const writing = async (click) => {
  await click()
  await ai.getByText(/^Writing…/).first().waitFor()
  await ai.getByText(/^Writing…/).first().waitFor({ state: 'hidden', timeout: 180000 })
}
await step('Tạo bằng AI: khối FAQ mới', async () => {
  await ai.getByLabel('Section type').selectOption('FAQ')
  await ai.getByPlaceholder(/Summer sale/).fill('Quán cà phê Mộc: hỏi về giờ mở cửa, giao hàng và cách bảo quản cà phê hạt')
  await writing(() => ai.getByRole('button', { name: 'Create with AI' }).click())
  await p.getByText('Section added at the end of the page').waitFor()
  await canvas.locator('[data-puck-component^="FAQ-"]').first().waitFor({ state: 'attached' }) // the template has no FAQ
})
await step('Viết lại bằng AI: Hero', async () => {
  await canvas.getByText('Coffee roasted every morning').click()
  await ai.getByRole('button', { name: 'Rewrite with AI' }).waitFor()
  await ai.getByPlaceholder(/Optional: what to change/).fill('ấm áp hơn, nhắc giao hàng miễn phí')
  await writing(() => ai.getByRole('button', { name: 'Rewrite with AI' }).click())
  await p.getByText(/Section rewritten/).first().waitFor()
  if (await canvas.getByText('Coffee roasted every morning').count()) throw new Error('Hero heading unchanged')
})
await step('Nút nhanh AI: Shorter', async () => {
  await writing(() => ai.getByRole('button', { name: 'Shorter' }).click())
  await p.getByText(/Section rewritten/).first().waitFor()
})
fs.writeFileSync(`${OUT}/state.json`, JSON.stringify(state))
console.log(JSON.stringify(state), errors.length ? '\n' + errors.join('\n') : '')
await b.close()
