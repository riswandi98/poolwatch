// Local dev server (production uses Vercel serverless functions in api/).
//   COINGECKO_API_KEY=... npm run dev   →  http://localhost:3000
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import briefings from './api/briefings.js';
import investigate from './api/investigate.js';

const html = readFileSync(new URL('./index.html', import.meta.url), 'utf8');
const port = process.env.PORT || 3000;

function wrap(res) {
  return {
    status(code) { res.statusCode = code; return this; },
    json(obj) { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(obj)); },
  };
}

createServer(async (req, res) => {
  const { pathname } = new URL(req.url, 'http://x');
  if (pathname === '/api/briefings') return briefings(req, wrap(res));
  if (pathname === '/api/investigate') return investigate(req, wrap(res));
  res.setHeader('Content-Type', 'text/html');
  res.end(html);
}).listen(port, () => console.log(`Poolwatch dev server: http://localhost:${port}`));
