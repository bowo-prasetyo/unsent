// Serves dist/ the way GitHub Pages does: plain static files under a
// sub-path, "/x" served from "x.html" without a redirect, directory
// index.html, no single-page-app fallback, and 404.html (status 404) for
// anything missing. Usage: node e2e/static-server.mjs <port> <base> [dir]
import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';

const [port = '4173', base = '/unsent/', dir = 'dist'] = process.argv.slice(2);
const root = new URL(`../${dir}/`, import.meta.url).pathname;
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.json': 'application/json', '.map': 'application/json', '.xml': 'application/xml', '.txt': 'text/plain', '.wasm': 'application/wasm' };

async function file(path) {
  const s = await stat(path).catch(() => null);
  if (s?.isDirectory()) return file(join(path, 'index.html'));
  return s?.isFile() ? path : null;
}

createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  let found = null;
  if (url.pathname.startsWith(base)) {
    const rel = normalize(decodeURIComponent(url.pathname.slice(base.length))).replace(/^(\.\.[/\\])+/, '');
    found = (await file(join(root, rel))) ?? (rel && !rel.endsWith('/') ? await file(join(root, `${rel}.html`)) : null);
  }
  const status = found ? 200 : 404;
  const path = found ?? join(root, '404.html');
  res.writeHead(status, { 'Content-Type': types[extname(path)] ?? 'application/octet-stream' });
  res.end(await readFile(path));
}).listen(Number(port), () => console.log(`Serving ${dir} at http://localhost:${port}${base}`));
