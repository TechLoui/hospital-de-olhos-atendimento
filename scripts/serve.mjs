import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { resolve, sep, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = fileURLToPath(new URL('../', import.meta.url));
const types = {'.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8','.js':'text/javascript; charset=utf-8','.svg':'image/svg+xml','.woff2':'font/woff2','.png':'image/png','.webp':'image/webp'};
const port = Number(process.env.PORT || 4173);
createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    const aliases = { '/privacidade': '/legal/privacidade.html', '/exclusao': '/legal/exclusao.html', '/api/profile/default-photo': '/brand/hospital-profile.png' };
    const pathname = decodeURIComponent(url.pathname);
    const path = Object.hasOwn(aliases, pathname) ? aliases[pathname] : pathname;
    const file = resolve(root, path === '/' ? 'index.html' : path.startsWith('/src/') ? '.' + path : 'public' + path);
    if (!file.startsWith(root.endsWith(sep) ? root : root + sep)) throw new Error('Invalid path');
    const bytes = await readFile(file);
    res.writeHead(200, {'Content-Type':types[extname(file)] || 'application/octet-stream','Cache-Control':'no-store'});
    res.end(bytes);
  } catch {
    res.writeHead(404, {'Content-Type':'text/plain; charset=utf-8'}).end('Página não encontrada.');
  }
}).listen(port, '127.0.0.1', () => console.log('http://127.0.0.1:' + port));
