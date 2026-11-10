import { cp, mkdir } from 'node:fs/promises';
const root = new URL('../', import.meta.url);
const dir = new URL('dist/', root);
await mkdir(dir, { recursive: true });
for (const [from, to] of [['index.html','index.html'],['src/','src/'],['public/','']]) {
  await cp(new URL(from, root), new URL(to, dir), { recursive: true, force: true });
}
console.log('Protótipo preparado em dist/.');
