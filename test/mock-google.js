// Stand-in for Google's token endpoint, for smoke-accounts.sh. Usage: node test/mock-google.js <port>
// The authorization "code" is the email to sign in as; an email starting with "unverified" comes back
// with email_verified=false. The ID token is unsigned (the API takes it straight from the token endpoint).
const http = require('http');
http
  .createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => {
      const p = new URLSearchParams(raw);
      const email = p.get('code') ?? '';
      const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
      const claims = { iss: 'https://accounts.google.com', aud: p.get('client_id'), exp: Math.floor(Date.now() / 1000) + 300, sub: `g-${email}`, email, email_verified: !email.startsWith('unverified'), name: `Google ${email.split('@')[0]}` };
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ id_token: `${b64({ alg: 'RS256' })}.${b64(claims)}.sig` }));
    });
  })
  .listen(Number(process.argv[2] ?? 4996));
