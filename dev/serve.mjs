// Local dev server: serves the repo and proxies /api/puzzle like the Supabase function does.
// Run: npm run dev  ->  http://localhost:8080
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';

const root = normalize(join(import.meta.dirname, '..'));
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json' };

http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  if (url.pathname === '/api/puzzle') {
    const date = url.searchParams.get('date') ?? '';
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return res.writeHead(400).end('bad date');
    const r = await fetch(`https://www.nytimes.com/svc/crosswords/v6/puzzle/daily/${date}.json`).catch(() => ({ ok: false, status: 0 }));
    if (!r.ok) return res.writeHead(r.status === 404 ? 404 : 502).end(`nyt ${r.status}`);
    const d = await r.json();
    delete d.body[0].board; delete d.body[0].SVG;
    return res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(d));
  }
  const file = normalize(join(root, url.pathname === '/' ? 'index.html' : url.pathname));
  if (!file.startsWith(root)) return res.writeHead(403).end();
  const body = await readFile(file).catch(() => null);
  if (!body) return res.writeHead(404).end('not found');
  res.writeHead(200, { 'content-type': types[extname(file)] ?? 'application/octet-stream' }).end(body);
}).listen(8080, () => console.log('http://localhost:8080'));
