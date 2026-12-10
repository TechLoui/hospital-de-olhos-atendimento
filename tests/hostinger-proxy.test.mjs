import assert from 'node:assert/strict';
import test from 'node:test';
import { createServer, request } from 'node:http';
import { Readable } from 'node:stream';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const php = process.env.HOSPITAL_PHP_BINARY || 'php';
const available = spawnSync(php, ['-r', 'exit(extension_loaded("curl") ? 0 : 1);'], { windowsHide: true }).status === 0;

test('Hostinger gateway preserves sessions, isolates origins and streams concurrent viewers', { skip: !available && 'Set HOSPITAL_PHP_BINARY to PHP 8.2+ with cURL.' }, async context => {
  const requests = [];
  const releases = [];
  const sessionA = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa~tokenA';
  const sessionB = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb~tokenB';
  const upstream = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    requests.push({ path: req.url, headers: req.headers, body: Buffer.concat(chunks).toString() });
    if (req.url === '/api/login') {
      res.setHeader('Set-Cookie', `__Host-ho_session=${sessionA}; Path=/; HttpOnly; SameSite=Strict; Max-Age=28800; Secure`);
    }
    if (req.url === '/api/events') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      res.write('retry: 2000\n\n');
      await new Promise(resolve => releases.push(resolve));
      res.end(`event: state\ndata: ${JSON.stringify({ owner: req.headers.cookie?.includes('tokenA') ? 'A' : 'B' })}\n\n`);
    } else if (req.url === '/api/logout') {
      res.setHeader('Set-Cookie', '__Host-ho_session=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0; Secure');
      res.setHeader('Content-Type', 'application/json');
      res.end('{"ok":true}');
    } else if (req.url === '/api/media/example') {
      res.setHeader('Content-Type', 'application/octet-stream');
      res.setHeader('Content-Disposition', 'attachment; filename="exame.bin"');
      if (req.headers.range === 'bytes=1-2') {
        res.writeHead(206, { 'Content-Range': 'bytes 1-2/4' });
        res.end(Buffer.from([255, 15]));
      } else res.end(Buffer.from([0, 255, 15, 10]));
    } else if (req.url === '/api/redirect') {
      res.writeHead(302, { Location: '/api/do-not-follow' });
      res.end();
    } else {
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ mode: 'production', body: Buffer.concat(chunks).toString() }));
    }
  });
  upstream.listen(0, '127.0.0.1');
  await once(upstream, 'listening');
  context.after(() => { releases.forEach(resolve => resolve()); upstream.closeAllConnections(); upstream.close(); });
  const apiOrigin = `http://127.0.0.1:${upstream.address().port}`;
  const original = await readFile(new URL('../deploy/hostinger/_hospital_api.php', import.meta.url), 'utf8');
  assert.match(original, /CURLOPT_SSL_VERIFYPEER => true/);
  assert.match(original, /CURLOPT_SSL_VERIFYHOST => 2/);
  assert.match(original, /CURLOPT_PROTOCOLS => CURLPROTO_HTTPS/);
  const fixture = original.replace("'https://atendimentohospitaldeolhos.com.br'", "'http://central.test'")
    .replace("'https://hospital-atendimento-production.up.railway.app'", `'${apiOrigin}'`)
    .replace('CURLOPT_PROTOCOLS => CURLPROTO_HTTPS', 'CURLOPT_PROTOCOLS => CURLPROTO_HTTP');
  const directory = await mkdtemp(join(tmpdir(), 'hospital-hostinger-qa-'));
  await writeFile(join(directory, '_hospital_api.php'), fixture);
  await writeFile(join(directory, 'router.php'), '<?php require __DIR__ . "/_hospital_api.php";');
  async function worker() {
    const probe = createServer();
    probe.listen(0, '127.0.0.1');
    await once(probe, 'listening');
    const port = probe.address().port;
    await new Promise(resolve => probe.close(resolve));
    const child = spawn(php, ['-S', `127.0.0.1:${port}`, '-t', directory, join(directory, 'router.php')], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    context.after(() => child.kill());
    await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('PHP test server did not start.')), 8000);
      child.once('error', error => { clearTimeout(timeout); reject(error); });
      child.stderr.on('data', chunk => { if (chunk.toString().includes('Development Server')) { clearTimeout(timeout); resolve(); } });
    });
    return (path, options = {}) => new Promise((resolve, reject) => {
      const req = request(`http://127.0.0.1:${port}${path}`, {
        method: options.method || 'GET', signal: AbortSignal.timeout(5000),
        headers: { Host: 'central.test', ...options.headers },
      }, res => resolve(new Response(Readable.toWeb(res), { status: res.statusCode, headers: res.headers })));
      req.once('error', reject);
      req.end(options.body);
    });
  }
  const [agentA, agentB] = await Promise.all([worker(), worker()]);
  const post = body => ({ method: 'POST', headers: { Origin: 'http://central.test', 'Content-Type': 'application/json', 'Sec-Fetch-Site': 'same-origin' }, body: JSON.stringify(body) });
  const config = await agentA('/api/config');
  assert.equal(config.status, 200);
  assert.equal((await config.json()).mode, 'production');
  const login = await agentA('/api/login', post({ email: 'agent@example.test', password: 'fixture-only' }));
  assert.equal(login.status, 200);
  assert.match(login.headers.get('set-cookie'), /__Host-ho_session=.*HttpOnly; SameSite=Strict;.*Secure/);
  await login.text();
  assert.equal(requests.at(-1).headers.origin, apiOrigin);
  assert.equal(JSON.parse(requests.at(-1).body).email, 'agent@example.test');
  for (const headers of [{ Origin: 'https://other.test' }, { Origin: 'http://central.test', 'Sec-Fetch-Site': 'cross-site' }, { Origin: '' }]) {
    const before = requests.length;
    const options = post({});
    const response = await agentA('/api/actions', { ...options, headers: { ...options.headers, ...headers } });
    assert.equal(response.status, 403);
    assert.equal(requests.length, before, 'Rejected origins must never reach the backend.');
  }
  const badHost = await agentA('/api/config', { headers: { Host: 'other.test' } });
  assert.equal(badHost.status, 403);
  assert.equal((await agentA('/_hospital_api.php?url=https://other.test')).status, 404);
  assert.equal((await agentA('/api/config', { method: 'PUT' })).status, 405);
  const media = await agentA('/api/media/example', { headers: { Cookie: `__Host-ho_session=${sessionA}; unrelated=private` } });
  assert.deepEqual(Buffer.from(await media.arrayBuffer()), Buffer.from([0, 255, 15, 10]));
  assert.match(media.headers.get('content-disposition'), /exame.bin/);
  assert.equal(requests.at(-1).headers.cookie, `__Host-ho_session=${sessionA}`);
  const partial = await agentA('/api/media/example', { headers: { Range: 'bytes=1-2' } });
  assert.equal(partial.status, 206);
  assert.equal(partial.headers.get('content-range'), 'bytes 1-2/4');
  assert.match(partial.headers.get('content-security-policy'), /sandbox/);
  assert.deepEqual(Buffer.from(await partial.arrayBuffer()), Buffer.from([255, 15]));
  const redirect = await agentA('/api/redirect');
  assert.equal(redirect.status, 302);
  assert.equal(requests.some(request => request.path === '/api/do-not-follow'), false);
  assert.equal(redirect.headers.get('location'), null);
  const [streamA, streamB] = await Promise.all([
    agentA('/api/events', { headers: { Cookie: `__Host-ho_session=${sessionA}` } }),
    agentB('/api/events', { headers: { Cookie: `__Host-ho_session=${sessionB}` } }),
  ]);
  assert.match(streamA.headers.get('content-type'), /text\/event-stream/);
  const readers = [streamA.body.getReader(), streamB.body.getReader()];
  for (const reader of readers) assert.match(new TextDecoder().decode((await reader.read()).value), /retry: 2000/);
  assert.equal(releases.length, 2, 'Two viewers must have independent upstream streams.');
  releases.forEach(resolve => resolve());
  const events = await Promise.all(readers.map(async reader => {
    let body = '';
    for (;;) { const chunk = await reader.read(); if (chunk.done) return body; body += new TextDecoder().decode(chunk.value); }
  }));
  assert.match(events[0], /"owner":"A"/);
  assert.match(events[1], /"owner":"B"/);
  const logout = await agentA('/api/logout', post({}));
  assert.match(logout.headers.get('set-cookie'), /Max-Age=0/);
  await logout.text();
});
