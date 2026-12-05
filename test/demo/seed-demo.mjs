// Demo data: 3 shops (coffee, fashion, ceramics) with collections, products and an AI home page (published).
// Goes through the real API, then backdates the store's createdAt with Prisma.
// Server must run against the target DB with AI_SERVICE_URL set. A shop whose slug exists is skipped.
// Usage (from backend/, .env loaded): API=http://localhost:3998 node test/demo/seed-demo.mjs
import { createRequire } from 'module'
const require = createRequire(import.meta.url)
const { PrismaClient } = require('@prisma/client')
const API = process.env.API ?? 'http://localhost:3998'
const PASSWORD = 'hulademo123'
const prisma = new PrismaClient()
const img = (id) => `https://images.unsplash.com/photo-${id}?w=1000&q=80&auto=format&fit=crop`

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

const SHOPS = [
  {
    owner: ['Chủ quán Mộc', 'moc@hula.demo'], name: 'Mộc Coffee', slug: 'moc-coffee',
    collections: ['Cà phê hạt', 'Dụng cụ pha', 'Quà tặng'],
    products: [
      ['Arabica Cầu Đất 250g', 185000, 220000, 300, 0, '1559056199-641a0ac8b55e', 'Hạt Arabica trồng ở độ cao 1.500m, rang vừa, hậu vị chua thanh và hương trái cây.'],
      ['Robusta Buôn Ma Thuột 500g', 160000, null, 550, 0, '1447933601403-0c6688de566e', 'Robusta Đắk Lắk rang đậm, đậm đà, hợp pha phin và cà phê sữa đá.'],
      ['Culi rang mộc 250g', 120000, null, 300, 0, '1511920170033-f8396924c348', 'Hạt culi tròn, rang mộc không tẩm, vị đắng sâu và thơm nồng.'],
      ['Espresso Blend Mộc 1kg', 390000, 450000, 1100, 0, '1497935586351-b67a49e012bf', 'Phối 70% Robusta – 30% Arabica, crema dày, dành cho máy pha espresso.'],
      ['Cold Brew chai 330ml', 45000, null, 400, 0, '1461023058943-07fcbe16d735', 'Ủ lạnh 18 giờ, ít đắng, bảo quản ngăn mát 7 ngày.'],
      ['Bạc xỉu hòa tan (hộp 10 gói)', 89000, null, 250, 0, '1517701604599-bb29b565090c', 'Bạc xỉu 3in1 vị sữa béo, pha nhanh với nước nóng hoặc đá.'],
      ['Bộ pour-over V60', 350000, 420000, 900, 1, '1545665225-b23b99e4d45e', 'Phễu V60, bình thủy tinh 600ml và 40 giấy lọc.'],
      ['Bộ pha Chemex 6 cốc', 1250000, null, 1500, 1, '1442512595331-e89e73853f31', 'Bình Chemex thủy tinh chịu nhiệt kèm ấm rót cổ ngỗng.'],
      ['Hộp quà Mộc (cà phê + cốc sứ)', 450000, 520000, 1200, 2, '1544787219-7f47ccb76574', 'Một túi Arabica 250g, một cốc sứ và thiệp viết tay. Gói quà miễn phí.'],
    ],
    brief: 'Trang chủ cho tiệm cà phê rang xay Mộc Coffee ở Đà Lạt, phong cách ấm áp mộc mạc, banner "Giảm 10% đơn đầu tiên với mã MOC10", câu chuyện về hạt Cầu Đất và lưới sản phẩm Cà phê hạt',
    images: { hero: img('1495474472287-4d71bcdd2085'), story: img('1501339847302-ac426a4a7cbb') },
  },
  {
    owner: ['Linh Trần', 'linh@hula.demo'], name: 'Linh Studio', slug: 'linh-studio',
    collections: ['Áo', 'Quần & Váy', 'Phụ kiện'],
    products: [
      ['Áo thun cotton basic trắng', 190000, null, 220, 0, '1521572163474-6864f9cf17ab', 'Cotton 100% định lượng 250gsm, form regular.', true],
      ['Áo thun xanh rêu oversize', 220000, 260000, 230, 0, '1523381210434-271e8be1f52b', 'Form oversize, vải cotton co giãn nhẹ.', true],
      ['Áo sơ mi chambray chấm bi', 390000, null, 280, 0, '1596755094514-f87e34085b2c', 'Vải chambray mềm, chấm bi nhỏ, phối được cả đi làm và đi chơi.', true],
      ['Áo len móc thủ công', 450000, 550000, 350, 0, '1434389677669-e08b4cac3105', 'Len móc tay, dáng poncho, màu kem.', false],
      ['Áo khoác denim wash', 690000, null, 800, 0, '1551537482-f2075a1d41f2', 'Denim 12oz wash nhẹ, túi ngực đôi.', true],
      ['Quần jeans rách gối', 520000, null, 600, 1, '1541099649105-f69ad21f3246', 'Dáng slim, rách gối nhẹ, co giãn 2%.', true],
      ['Váy đỏ thắt eo', 590000, 690000, 400, 1, '1572804013309-59a88b7e92f1', 'Váy xòe đỏ, thắt eo, dài qua gối.', true],
      ['Túi tote canvas', 220000, null, 300, 2, '1544816155-12df9643f363', 'Canvas dày, quai dài, có túi trong.', false],
      ['Mũ lưỡi trai trắng', 150000, null, 120, 2, '1588850561407-ed78c282e89b', 'Mũ cotton, khóa điều chỉnh phía sau.', false],
    ],
    brief: 'Trang chủ cho shop thời trang nữ tối giản Linh Studio, tông màu trung tính, banner bộ sưu tập Thu Đông với mã LINH15 giảm 15%, giới thiệu chất liệu tự nhiên và lưới sản phẩm Áo',
    images: { hero: img('1490481651871-ab68de25d43d'), story: img('1523381210434-271e8be1f52b') },
  },
  {
    owner: ['Nghệ nhân Hòa', 'gom@hula.demo'], name: 'Gốm Xưa', slug: 'gom-xua',
    collections: ['Bình hoa', 'Bát đĩa', 'Ấm chén'],
    products: [
      ['Bình gốm men trắng ngà', 650000, null, 1600, 0, '1612196808214-b8e1d6145a8c', 'Bình dáng tròn, men trắng ngà, cao 28cm.'],
      ['Bộ 3 bình men xám', 890000, 990000, 2200, 0, '1565193566173-7a0ee3dbe261', 'Ba bình cao thấp, men xám mờ, cắm cành khô rất đẹp.'],
      ['Bình gốm nặn tay', 480000, null, 1300, 0, '1493106641515-6b5631de4bb9', 'Nặn tay trên bàn xoay, mỗi chiếc một dáng riêng.'],
      ['Bộ đĩa men lam (4 chiếc)', 420000, null, 1800, 1, '1578749556568-bc2c40e68b61', 'Đĩa 22cm men lam loang, dùng được máy rửa bát.'],
      ['Bộ bát đĩa họa tiết 6 người', 1350000, 1600000, 4500, 1, '1576020799627-aeac74d58064', '18 món: bát cơm, đĩa, bát canh, họa tiết vẽ tay.'],
      ['Bộ chén gốm mộc (4 chiếc)', 260000, null, 800, 2, '1610701596007-11502861dcfa', 'Chén gốm mộc men nửa, uống trà hoặc làm cốc espresso.'],
      ['Cốc sứ trắng có quai', 95000, null, 350, 2, '1514228742587-6b1558fcca3d', 'Cốc sứ 350ml, men trắng bóng.'],
    ],
    brief: 'Trang chủ cho xưởng gốm thủ công Gốm Xưa ở Bát Tràng, phong cách tinh tế cổ điển, banner "Bộ sưu tập Tết - giảm 100k cho đơn từ 1 triệu", câu chuyện nghệ nhân làm gốm và lưới sản phẩm Bình hoa',
    images: { hero: img('1565193566173-7a0ee3dbe261'), story: img('1493106641515-6b5631de4bb9') },
  },
]

async function seedShop(s) {
  if (await prisma.store.findUnique({ where: { slug: s.slug } })) return console.log(`skip ${s.slug}: exists`)
  const [ownerName, email] = s.owner
  const { token } = await call('POST', '/auth/register', { email, password: PASSWORD, name: ownerName })
    .catch(() => call('POST', '/auth/login', { email, password: PASSWORD }))
  const S = `/stores/${s.slug}`
  const store = await call('POST', '/stores', { name: s.name, slug: s.slug, currency: 'VND' }, token)
  const cols = []
  for (const name of s.collections) cols.push(await call('POST', `${S}/collections`, { name }, token))

  let count = 0
  for (const [name, price, compareAt, weight, col, image, description, sized] of s.products) {
    const body = { name, description, vendor: s.name, status: 'ACTIVE', weight, collectionIds: [cols[col].id], images: [{ url: img(image), alt: name }] }
    if (sized) {
      body.options = [{ name: 'Size', values: ['S', 'M', 'L'] }]
      body.variants = ['S', 'M', 'L'].map((size) => ({ price, compareAtPrice: compareAt, stock: 30, optionValues: { Size: size } }))
    } else {
      body.variants = [{ price, compareAtPrice: compareAt, stock: 50, optionValues: {} }]
    }
    count += (await call('POST', `${S}/products`, body, token)).variants.length
  }

  // AI home page -> page "home" -> publish
  const job = await call('POST', `${S}/ai/pages`, { brief: s.brief, images: s.images }, token)
  let done
  for (let i = 0; i < 120 && !done; i++) {
    const j = await call('GET', `${S}/ai/pages/${job.id}`, undefined, token)
    if (j.status === 'FAILED') throw new Error(`AI job failed: ${j.error}`)
    if (j.status === 'SUCCEEDED') done = j
    else await new Promise((r) => setTimeout(r, 500))
  }
  if (!done) throw new Error('AI job timed out')
  const page = await call('POST', `${S}/pages`, { title: 'Trang chủ', slug: 'home', data: done.result }, token)
  await call('POST', `${S}/pages/${page.id}/publish`, undefined, token)

  await prisma.store.update({ where: { id: store.id }, data: { createdAt: new Date(Date.now() - 30 * 86400_000) } })
  console.log(`OK ${s.slug}: ${count} variants, home page published`)
}

try {
  for (const s of SHOPS) await seedShop(s)
} finally {
  await prisma.$disconnect()
}
