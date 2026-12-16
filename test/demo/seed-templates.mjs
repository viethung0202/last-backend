// Industry page templates (templates.json: 16 home pages in Vietnamese + the same 16 in English, block order modelled on 30 real shop home pages, see
// ai/eval/real_briefs.jsonl). Published, so merchants see them in "Add page". Matched by name: re-running updates them.
// Usage (from backend/, .env loaded): node test/demo/seed-templates.mjs
import { createRequire } from 'module'
import { readFileSync } from 'fs'
const require = createRequire(import.meta.url)
const { PrismaClient } = require('@prisma/client')
const prisma = new PrismaClient()
const templates = JSON.parse(readFileSync(new URL('./templates.json', import.meta.url), 'utf8'))

try {
  for (const t of templates) {
    const data = { ...t, source: 'PLATFORM', published: true }
    const old = await prisma.template.findFirst({ where: { name: t.name, source: 'PLATFORM' } })
    if (old) await prisma.template.update({ where: { id: old.id }, data })
    else await prisma.template.create({ data })
    console.log(old ? 'updated' : 'created', t.category, t.name)
  }
} finally {
  await prisma.$disconnect()
}
