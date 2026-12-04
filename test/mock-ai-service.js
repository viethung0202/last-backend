// Stand-in for the AI service, for smoke-ai.sh. Usage: node test/mock-ai-service.js <port> <api-key>
// Echoes a valid page that links to the first collection sent. Fails (502) while /tmp/mock-ai-fail exists
// and returns an invalid page while /tmp/mock-ai-bad exists. /generate-section {type} answers one section of that type,
// or 404 while /tmp/mock-ai-old exists (an ai-service from before that endpoint).
const http = require('http');
const fs = require('fs');
const [port, key] = [process.argv[2], process.argv[3]];
const hero = { title: 'Mock hero', subtitle: '', buttonLabel: '', buttonLink: '', imageUrl: '', height: 'medium', align: 'center' };
http.createServer((req, res) => {
  let raw = '';
  req.on('data', (c) => (raw += c));
  req.on('end', () => {
    const send = (code, body) => { res.statusCode = code; res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(body)); };
    if (!['/generate', '/generate-section'].includes(req.url) || req.headers['x-api-key'] !== key) return send(401, { detail: 'bad key' });
    const { brief, collections, type } = JSON.parse(raw);
    if (req.url === '/generate-section' && fs.existsSync('/tmp/mock-ai-old')) return send(404, { detail: 'Not Found' });
    if (req.url === '/generate-section') {
      const props = { Hero: hero, Banner: { text: brief.slice(0, 30), link: '', tone: 'accent' }, RichText: { heading: 'H', text: 'T', align: 'left' },
        ImageWithText: { imageUrl: '', title: brief.slice(0, 30), text: 'T', buttonLabel: '', buttonLink: '', imagePosition: 'right' } }[type];
      return props ? send(200, { page: { root: { props: {} }, content: [{ type, props: { ...props, id: `${type}-1` } }] }, backend: 'mock', model: 'mock', seconds: 0.1, attempts: 1 }) : send(422, { detail: 'bad type' });
    }
    {
      if (fs.existsSync('/tmp/mock-ai-fail')) return send(502, { detail: { message: 'The model did not produce a valid page', errors: ['section 1: unknown type'] } });
      const slug = collections[0] ? collections[0].slug : 'all';
      const content = [{ type: 'Hero', props: { ...hero, title: brief.slice(0, 30), id: 'Hero-1' } }, { type: 'ProductGrid', props: { title: 'Grid', collection: slug, limit: 4, columns: 4, id: 'ProductGrid-1' } }];
      if (fs.existsSync('/tmp/mock-ai-bad')) content.push({ type: 'Script', props: {} });
      send(200, { page: { root: { props: {} }, content }, backend: 'mock', model: 'mock', seconds: 0.1, attempts: 1 });
    }
  });
}).listen(port);
