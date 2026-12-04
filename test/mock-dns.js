// Stand-in DNS server for domain verification in smoke-admin.sh. Usage: node test/mock-dns.js <port> <records.json>
// Answers TXT queries from records.json ({"_hula-verify.shop.example.com": "hula-verify=..."}, re-read on every
// query so the script can add a record mid-test); every other name gets NXDOMAIN. The API needs DNS_SERVER=127.0.0.1:<port>.
const dgram = require('dgram');
const fs = require('fs');
const [port, file] = [Number(process.argv[2] ?? 4995), process.argv[3] ?? '/tmp/mock-dns.json'];
const server = dgram.createSocket('udp4');
server.on('message', (q, from) => {
  let i = 12; // after the header: the question name as length-prefixed labels
  const labels = [];
  while (q[i]) { labels.push(q.toString('ascii', i + 1, i + 1 + q[i])); i += q[i] + 1; }
  const question = q.subarray(12, i + 5); // name, its 0 terminator, qtype, qclass
  let records = {};
  try { records = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { /* no records yet */ }
  const value = q.readUInt16BE(i + 1) === 16 ? records[labels.join('.').toLowerCase()] : undefined;
  const header = Buffer.alloc(12);
  q.copy(header, 0, 0, 2); // same id
  header.writeUInt16BE(value ? 0x8180 : 0x8183, 2); // response, recursion available; 3 = NXDOMAIN
  header.writeUInt16BE(1, 4); // one question
  header.writeUInt16BE(value ? 1 : 0, 6); // answers
  const parts = [header, question];
  if (value) {
    const txt = Buffer.from(value);
    const rr = Buffer.alloc(12);
    rr.writeUInt16BE(0xc00c, 0); // name: pointer to the question
    rr.writeUInt16BE(16, 2); // TXT
    rr.writeUInt16BE(1, 4); // IN
    rr.writeUInt32BE(60, 6); // ttl
    rr.writeUInt16BE(txt.length + 1, 10);
    parts.push(rr, Buffer.from([txt.length]), txt);
  }
  server.send(Buffer.concat(parts), from.port, from.address);
});
server.bind(port, '127.0.0.1');
