// Stand-in for the AI service, for smoke-ai.sh. Usage: node test/mock-ai-service.js <port> <api-key>
// Echoes a valid page that links to the first collection sent. Fails (502) while /tmp/mock-ai-fail exists
// and returns an invalid page while /tmp/mock-ai-bad exists.
const http = require('http');
const fs = require('fs');
const [port, key] = [process.argv[2], process.argv[3]];
const hero = { title: 'Mock hero', subtitle: '', buttonLabel: '', buttonLink: '', imageUrl: '', height: 'medium', align: 'center' };
http.createServer((req, res) => {
  let raw = '';
  req.on('data', (c) => (raw += c));
  req.on('end', () => {
    const send = (code, body) => { res.statusCode = code; res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(body)); };
    if (req.url !== '/generate' || req.headers['x-api-key'] !== key) return send(401, { detail: 'bad key' });
    const { brief, collections } = JSON.parse(raw);
    {
      if (fs.existsSync('/tmp/mock-ai-fail')) return send(502, { detail: { message: 'The model did not produce a valid page', errors: ['section 1: unknown type'] } });
      const slug = collections[0] ? collections[0].slug : 'all';
      const content = [{ type: 'Hero', props: { ...hero, title: brief.slice(0, 30), id: 'Hero-1' } }, { type: 'ProductGrid', props: { title: 'Grid', collection: slug, limit: 4, columns: 4, id: 'ProductGrid-1' } }];
      if (fs.existsSync('/tmp/mock-ai-bad')) content.push({ type: 'Script', props: {} });
      send(200, { page: { root: { props: {} }, content }, backend: 'mock', model: 'mock', seconds: 0.1, attempts: 1 });
    }
  });
}).listen(port);
