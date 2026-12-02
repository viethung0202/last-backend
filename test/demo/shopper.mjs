// Demo part 2 (shopper, storefront): home page from AI -> product -> cart -> COD order -> VNPAY order paid on the real sandbox.
// localhost cannot receive VNPAY's IPN, so the IPN is replayed from the signed return URL (same params, same signature).
import { createRequire } from 'module'
import fs from 'fs'
const require = createRequire(process.env.PLAYWRIGHT_DIR ?? '/home/lit/.npm/_npx/e41f203b7505f1fb/node_modules/')
const { chromium } = require('playwright-core')
const OUT = process.argv[2]
const state = JSON.parse(fs.readFileSync(`${OUT}/state.json`, 'utf8'))
const SHOP = `http://${state.slug}.localhost:5175/`
const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome' })
const p = await b.newPage({ viewport: { width: 1280, height: 900 } })
const errors = []
p.on('pageerror', (e) => errors.push('pageerror: ' + e.message))
p.on('console', (m) => m.type() === 'error' && errors.push('console: ' + m.text().slice(0, 200)))
let n = 0
async function step(name, fn) {
  n++
  const t = Date.now()
  try {
    await fn()
    await p.screenshot({ path: `${OUT}/s${String(n).padStart(2, '0')}.png` })
    console.log(`PASS ${n}. ${name} (${Date.now() - t} ms)`)
  } catch (e) {
    await p.screenshot({ path: `${OUT}/s${String(n).padStart(2, '0')}-FAIL.png` })
    console.log(`FAIL ${n}. ${name}: ${e.message.split('\n')[0]}`)
    console.log(errors.join('\n'))
    await b.close()
    process.exit(1)
  }
}
async function buy(method) {
  await p.goto(SHOP)
  await p.locator('a.card').first().click()
  await p.getByRole('button', { name: 'Add to cart' }).click()
  await p.getByRole('link', { name: 'Check out' }).click()
  await p.getByLabel('Full name').fill('Nguyen Van A')
  await p.getByLabel('Email').fill('khach@t.test')
  await p.getByLabel('Phone').fill('0901234567')
  await p.waitForTimeout(800) // shipping options load first
  if (await p.getByLabel('Province / city').isVisible()) { // store ships with GHN
    await p.getByLabel('Province / city').selectOption({ label: 'Hồ Chí Minh' })
    await p.getByLabel('Ward / commune').locator('option', { hasText: 'Phường Sài Gòn' }).waitFor({ state: 'attached' })
    await p.getByLabel('Ward / commune').selectOption({ label: 'Phường Sài Gòn' })
    await p.getByLabel('Address').fill('12 Nguyễn Huệ')
    await p.locator('.summary .total-line', { hasText: 'Shipping (GHN)' }).getByText(/\d{2}[.,]\d{3}/).waitFor({ timeout: 15000 })
  } else {
    await p.getByLabel('Address').fill('12 Nguyễn Huệ, phường Sài Gòn, TP. Hồ Chí Minh')
  }
  await p.getByLabel(method).check()
  await p.getByRole('button', { name: 'Place order' }).click()
}

await step('Trang chủ hiện trang AI đã publish', async () => {
  await p.goto(SHOP)
  await p.getByText('Giảm 10% cho đơn đầu tiên').first().waitFor({ timeout: 10000 })
  await p.locator('a.card').first().waitFor()
})
await step('Đặt đơn COD', async () => {
  await buy('Cash on delivery')
  await p.getByText('Payment: COD PENDING').waitFor()
  await p.locator('.total-line', { hasText: 'Shipping' }).getByText(/\d{2}[.,]\d{3}/).waitFor()
  await p.getByText(/Ship to: 12 Nguyễn Huệ/).waitFor()
})
let ret = null
p.on('request', (r) => { if (r.url().startsWith(SHOP) && r.url().includes('vnp_ResponseCode')) ret = r.url() })
await step('Đặt đơn VNPAY -> sang cổng sandbox', async () => {
  await buy('VNPAY')
  await p.waitForURL(/vnpaytest\.vn/, { waitUntil: 'commit', timeout: 20000 })
  await p.waitForTimeout(3000)
})
await step('Thanh toán thẻ NCB test trên sandbox', async () => {
  await p.locator('text=Thẻ nội địa và tài khoản ngân hàng').click()
  await p.waitForTimeout(3000)
  await p.mouse.click(670, 729) // NCB tile
  await p.waitForURL(/Ncb/, { timeout: 15000 })
  await p.waitForTimeout(1500)
  await p.locator('input:visible').nth(0).fill('9704198526191432198')
  await p.locator('input:visible').nth(1).fill('NGUYEN VAN A')
  await p.locator('input:visible').nth(2).fill('07/15')
  await p.mouse.click(900, 668) // Tiếp tục
  await p.waitForTimeout(1500)
  await p.mouse.click(730, 694) // accept terms
  const otp = p.locator('input[placeholder="Nhập mã OTP"]:visible')
  await otp.waitFor({ timeout: 15000 })
  await otp.fill('123456')
  await p.waitForFunction(() => !document.elementFromPoint(943, 322)?.closest('.loading'), null, { timeout: 15000 }) // spinner overlay
  await p.mouse.click(943, 322) // "Thanh toán" (the sandbox page resists selectors)
  await p.waitForURL((u) => u.href.startsWith(SHOP), { timeout: 30000 })
  if (!ret) throw new Error('no return URL')
  if (!ret.includes('vnp_ResponseCode=00')) throw new Error('VNPAY result: ' + ret.match(/vnp_ResponseCode=\d+/))
})
await step('Replay IPN (localhost không nhận được IPN thật)', async () => {
  const q = new URL(ret).search
  const r = await (await fetch('http://localhost:3999/payments/vnpay/ipn' + q)).json()
  if (r.RspCode !== '00') throw new Error('IPN: ' + JSON.stringify(r))
  await p.reload()
  await p.getByText(/Order PAID/).waitFor({ timeout: 10000 })
})
console.log(errors.length ? errors.join('\n') : 'no browser errors')
await b.close()
