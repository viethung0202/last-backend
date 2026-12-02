// Shopper journey against NGINX: home page -> product list -> product detail; 1 in 10 iterations places a COD order.
// docker run --rm --network host -v $PWD/test/load:/load grafana/k6 run -e VUS=100 -e DURATION=60s /load/shop.js
import http from 'k6/http'
import { check, sleep } from 'k6'

const BASE = __ENV.BASE || 'http://localhost:8080'
const seed = JSON.parse(open('./seed.json'))
const S = `${BASE}/stores/${seed.slug}`

export const options = {
  vus: Number(__ENV.VUS || 100),
  duration: __ENV.DURATION || '60s',
  summaryTrendStats: ['avg', 'med', 'p(95)', 'p(99)', 'max'],
}

export default function () {
  const p = seed.products[Math.floor(Math.random() * seed.products.length)]
  check(http.get(`${S}/site/home`, { tags: { name: 'home' } }), { home: (r) => r.status === 200 })
  check(http.get(`${S}/products`, { tags: { name: 'list' } }), { list: (r) => r.status === 200 })
  check(http.get(`${S}/products/${p.id}`, { tags: { name: 'detail' } }), { detail: (r) => r.status === 200 })
  if (Math.random() < Number(__ENV.ORDER_RATE ?? 0.1)) {
    const body = JSON.stringify({ guestEmail: 'k6@t.test', guestName: 'K6', shippingPhone: '0901234567', shippingAddress: '1 Le Loi, Ben Thanh, Ho Chi Minh', items: [{ variantId: p.variant, quantity: 1 }] })
    const r = http.post(`${S}/orders`, body, { headers: { 'content-type': 'application/json' }, tags: { name: 'order' } })
    check(r, { order: (r) => r.status === 201 })
  }
  sleep(Number(__ENV.THINK || 0.1))
}

// One line of JSON per run, appended by run.sh into results.jsonl.
export function handleSummary(data) {
  const m = data.metrics
  const out = {
    label: __ENV.LABEL || '',
    vus: options.vus,
    rps: Math.round(m.http_reqs.values.rate),
    requests: m.http_reqs.values.count,
    failed: m.http_req_failed.values.rate,
    p50_ms: Math.round(m.http_req_duration.values.med),
    p95_ms: Math.round(m.http_req_duration.values['p(95)']),
    p99_ms: Math.round(m.http_req_duration.values['p(99)']),
  }
  return { stdout: JSON.stringify(out) + '\n' }
}
