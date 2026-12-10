import { cp, mkdir, mkdtemp, readFile, readdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { createHash } from 'node:crypto';

const root = fileURLToPath(new URL('../', import.meta.url));
const releases = join(root, 'output', 'hostinger');
await mkdir(releases, { recursive: true });
const release = await mkdtemp(join(releases, 'hospital-'));
const target = join(release, 'public_html');
await mkdir(target);
// Explicit allowlist: backend code, credentials, repository history and patient data stay out.
for (const [from, to] of [['index.html', 'index.html'], ['src', 'src'], ['public', ''],
  ['deploy/hostinger/.htaccess', '.htaccess'], ['deploy/hostinger/_hospital_api.php', '_hospital_api.php']]) {
  await cp(join(root, from), join(target, to), { recursive: true });
}
const indexPath = join(target, 'index.html');
const index = await readFile(indexPath, 'utf8');
await writeFile(indexPath, index.replace('<meta charset="utf-8">', '<meta charset="utf-8">\n  <meta name="hospital-runtime" content="production">'));
await cp(join(root, 'docs/hostinger-upload.md'), join(release, 'LEIA-PRIMEIRO.md'));
const files = [];
async function inventory(directory, prefix = '') {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const relative = prefix + entry.name;
    if (entry.isDirectory()) await inventory(join(directory, entry.name), relative + '/');
    else {
      const bytes = await readFile(join(directory, entry.name));
      files.push({ path: relative, bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') });
    }
  }
}
await inventory(target);
await writeFile(join(release, 'manifest.json'), JSON.stringify({
  createdAt: new Date().toISOString(),
  frontend: 'https://atendimentohospitaldeolhos.com.br',
  backend: 'https://hospital-atendimento-production.up.railway.app',
  files,
}, null, 2));
console.log(JSON.stringify({ release, uploadDirectory: target, files: files.length }));
