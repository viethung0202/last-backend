// Stand-in for the GHN API (2-level addresses), for smoke-shipping.sh. Usage: node test/mock-ghn.js <port> <token>
// Shop 777 belongs to <token>. Fee = 20000 + 5000 per started 500 g. Shipments live in memory;
// POST /mock/status {order_code, status} moves one (stands in for the courier), GET /mock/orders lists them.
// /v2/switch-status/cancel works before pickup only (ready_to_pick, picking).
// A street starting with "999 " is "not in the ward" (GHN: To address conflict), on /preview and /create.
const http = require('http');
const [port, token] = [process.argv[2], process.argv[3]];
const PROVINCES = [{ _id: 1000001, name: 'Hồ Chí Minh', status: 1 }, { _id: 1000002, name: 'Hà Nội', status: 1 }];
const WARDS = { 1000001: [{ _id: 1003506, name: 'Phường Sài Gòn', status: 1 }, { _id: 1003507, name: 'Phường Cũ', status: 10 }], 1000002: [{ _id: 1001001, name: 'Phường Hoàn Kiếm', status: 1 }] };
const orders = new Map(); // order_code -> create body + status
let previews = 0;
http.createServer((req, res) => {
  let raw = '';
  req.on('data', (c) => (raw += c));
  req.on('end', () => {
    const send = (code, data, message = code === 200 ? 'Success' : 'Error') => {
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ code, message, data }));
    };
    const url = new URL(req.url, 'http://x');
    const body = JSON.parse(raw || '{}');
    if (url.pathname === '/mock/status') return orders.has(body.order_code) ? (orders.get(body.order_code).status = body.status, send(200, true)) : send(400, null, 'no such order');
    if (url.pathname === '/mock/orders') return send(200, [...orders.entries()].map(([code, o]) => ({ order_code: code, ...o })));
    if (url.pathname === '/mock/previews') return send(200, previews);
    if (req.headers.token !== token) return send(401, null, 'Token is not valid');
    if (url.pathname === '/v2/shop/all') return send(200, { shops: [{ _id: 777, name: 'Mock shop' }] });
    if (req.headers.shopid !== '777') return send(400, null, 'CLIENT_NOT_OWNER_OF_SHOP');
    if (url.pathname === '/v3/master-data/province/all') return send(200, PROVINCES);
    if (url.pathname === '/v3/master-data/ward/all-by-province-id') return send(200, WARDS[url.searchParams.get('province_id')] ?? null);
    if (url.pathname === '/v2/shipping-order/fee') {
      const ward = Object.values(WARDS).flat().find((w) => w._id === body.to_ward_id_v2);
      if (!body.is_new_to_address || !ward || !body.to_address_v2?.includes(ward.name)) return send(400, null, 'WARD_IS_INVALID');
      if (!(body.weight > 0)) return send(400, null, 'weight is required');
      return send(200, { total: 20000 + 5000 * Math.ceil(body.weight / 500) });
    }
    if (url.pathname === '/v2/shipping-order/create' || url.pathname === '/v2/shipping-order/preview') {
      const preview = url.pathname.endsWith('preview');
      const missing = [...(preview ? [] : ['client_order_code']), 'to_name', 'to_phone', 'to_address', 'to_ward_name', 'to_province_name', 'required_note'].filter((k) => !body[k]);
      if (missing.length || !body.is_new_to_address || body.to_district_name || !(body.weight > 0) || !body.items?.every((i) => i.name)) return send(400, null, 'USER_ERR_COMMON ' + missing.join(','));
      if (!Object.values(WARDS).flat().some((w) => w.name === body.to_ward_name)) return send(400, null, 'WARD_IS_INVALID');
      if (body.to_address.startsWith('999 ')) return send(400, null, 'To address conflict');
      previews += preview ? 1 : 0;
      if (preview) return send(200, { total_fee: 20000 + 5000 * Math.ceil(body.weight / 500) });
      const existing = [...orders.entries()].find(([, o]) => o.client_order_code === body.client_order_code);
      const code = existing ? existing[0] : 'MOCK' + (orders.size + 1);
      if (!existing) orders.set(code, { ...body, status: 'ready_to_pick' });
      return send(200, { order_code: code, total_fee: 20000 + 5000 * Math.ceil(body.weight / 500) });
    }
    if (url.pathname === '/v2/switch-status/cancel') {
      return send(200, (body.order_codes ?? []).map((code) => {
        const o = orders.get(code);
        const ok = o && ['ready_to_pick', 'picking', 'cancel'].includes(o.status);
        if (ok) o.status = 'cancel';
        return { order_code: code, result: !!ok, message: ok ? 'OK' : 'Không thể hủy đơn hàng' };
      }));
    }
    if (url.pathname === '/v2/shipping-order/detail') {
      const o = orders.get(url.searchParams.get('order_code'));
      return o ? send(200, { order_code: url.searchParams.get('order_code'), status: o.status, cod_amount: o.cod_amount }) : send(400, null, 'Đơn hàng không tồn tại');
    }
    send(404, null, 'not found');
  });
}).listen(port);
