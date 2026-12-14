import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join, resolve, sep } from 'node:path';
import test from 'node:test';
import { createHospitalServer } from '../server/http.mjs';
import { applyAction, initialState } from '../src/operations.js';
import { renderOperationModal, renderTransferOutcome } from '../src/inbox.js';

const flush = () => new Promise(resolve => setImmediate(resolve));

test('HTTP transfer preserves bounded internal context and rejects invalid notes before committing', async context => {
  const state = { ...initialState(), revision: 1 };
  const actions = [];
  const origin = await launch(context, {
    accounts: { async verify() { return state.users.find(user => user.id === 'admin'); } },
    store: { subscribe: () => () => {}, async act(uid, action) { actions.push({ uid, action }); return state; } },
  });
  const request = notes => fetch(origin + '/api/actions', {
    method: 'POST', headers: { Origin: 'http://127.0.0.1', Cookie: 'ho_local_session=admin', 'Content-Type': 'application/json' },
    body: JSON.stringify({ type: 'transfer', id: 'ativo-4', departmentId: 'exames', notes }),
  });
  assert.equal((await request('Conferir o pedido recebido.')).status, 200);
  assert.deepEqual(actions[0], { uid: 'admin', action: { type: 'transfer', id: 'ativo-4', departmentId: 'exames', notes: 'Conferir o pedido recebido.' } });
  assert.equal((await request('x'.repeat(1001))).status, 400);
  assert.equal((await request({ forged: 'payload' })).status, 400);
  assert.equal(actions.length, 1);
});

test('reception can forward its own conversation to a secretary without seeing the secretary queue', async context => {
  const reception = 'beatriz';
  const secretary = 'secretaria-medica';
  const archived = 'secretaria-desativada';
  let state = { ...initialState(), revision: 1 };
  state.users.find(user => user.id === reception).departmentIds = ['recepcao'];
  state.users.push({ id: 'secretaria', name: 'Secretária', role: 'agent', departmentIds: [secretary], active: true, status: 'offline' });
  state.departments.push(
    { id: secretary, name: 'Secretaria médica', active: true, description: 'Detalhe interno do setor' },
    { id: archived, name: 'Secretaria antiga', active: false },
  );
  state.conversations.push({ ...state.conversations.find(item => item.id === 'fila-4'), id: 'fila-secretaria', departmentId: secretary });
  const origin = await launch(context, {
    accounts: { async verify(cookie) { return state.users.find(user => user.id === cookie); } },
    store: {
      subscribe: () => () => {},
      async read(uid) { return { ...state, currentUserId: uid }; },
      async act(uid, action) {
        state = applyAction({ ...state, currentUserId: uid }, action);
        return state;
      },
    },
  });
  const read = async uid => (await (await fetch(origin + '/api/state', { headers: { Cookie: `ho_local_session=${uid}` } })).json()).state;
  const before = await read(reception);
  assert.deepEqual(before.departments.map(d => d.id), ['recepcao']);
  assert.equal(before.conversations.some(item => item.id === 'fila-secretaria'), false);
  assert.deepEqual(before.transferDepartments.find(d => d.id === secretary), { id: secretary, name: 'Secretaria médica' });
  assert.equal(before.transferDepartments.some(d => d.id === archived), false);
  assert.match(renderOperationModal('transfer', before, 'ativo-4'), /<option value="secretaria-medica">Secretaria médica<\/option>/);
  assert.match(renderTransferOutcome(before, secretary), /Encaminhar para Secretaria médica/);

  const transfer = await fetch(origin + '/api/actions', {
    method: 'POST', headers: { Origin: 'http://127.0.0.1', Cookie: `ho_local_session=${reception}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ type: 'transfer', id: 'ativo-4', departmentId: secretary, notes: 'Confirmar o retorno.' }),
  });
  assert.equal(transfer.status, 200);
  assert.equal((await transfer.json()).state.conversations.some(item => item.id === 'ativo-4'), false);
  const moved = (await read('secretaria')).conversations.find(item => item.id === 'ativo-4');
  assert.equal(moved.departmentId, secretary);
  assert.equal(moved.status, 'queued');
  assert.ok(moved.messages.some(item => item.text === 'Contexto da transferência: Confirmar o retorno.'));
});

test('HTTP lead routing forwards the expected destination and rejects missing concurrency checks', async context => {
  const state = { ...initialState(), revision: 1 };
  const actions = [];
  const origin = await launch(context, {
    accounts: { async verify() { return state.users.find(user => user.id === 'admin'); } },
    store: { subscribe: () => () => {}, async act(uid, action) { actions.push(action); return state; } },
  });
  const request = body => fetch(origin + '/api/actions', { method: 'POST', headers: { Origin: 'http://127.0.0.1', Cookie: 'ho_local_session=admin', 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const action = { type: 'reassignLead', id: 'lead-1', expectedDepartmentId: 'exames', departmentId: 'recepcao', notes: 'Retorno pendente' };
  assert.equal((await request(action)).status, 200);
  assert.deepEqual(actions[0], action);
  assert.equal((await request({ ...action, expectedDepartmentId: undefined })).status, 400);
  assert.equal((await request({ ...action, notes: 'x'.repeat(501) })).status, 400);
  assert.equal(actions.length, 1);
});

async function launch(context, options = {}) {
  const server = createHospitalServer({
    store: { subscribe: () => () => {} }, accounts: {},
    appOrigin: 'http://127.0.0.1', staticDirectory: process.cwd(), ...options,
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  context.after(async () => {
    server.stopStreams();
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  });
  return `http://127.0.0.1:${server.address().port}`;
}

async function openStream(context, origin, uid) {
  const controller = new AbortController();
  context.after(() => controller.abort());
  const response = await fetch(origin + '/api/events', {
    headers: { Cookie: 'ho_local_session=' + uid },
    signal: AbortSignal.any([controller.signal, AbortSignal.timeout(5_000)]),
  });
  assert.equal(response.status, 200);
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  return {
    async next() {
      for (;;) {
        const split = buffer.indexOf('\n\n');
        if (split >= 0) {
          const frame = buffer.slice(0, split);
          buffer = buffer.slice(split + 2);
          const event = /^event: (.+)$/m.exec(frame)?.[1];
          const data = /^data: (.+)$/m.exec(frame)?.[1];
          if (event && data) return { event, ...JSON.parse(data) };
          continue;
        }
        const { value, done } = await reader.read();
        if (done) return undefined;
        buffer += decoder.decode(value, { stream: true });
      }
    },
  };
}

async function realtime(context) {
  context.mock.timers.enable({ apis: ['setInterval'] });
  const state = { ...initialState(), revision: 1 };
  const profiles = state.users.filter(user => user.role === 'agent').slice(0, 2);
  assert.equal(profiles.length, 2);
  const reads = new Map();
  const checks = new Map();
  const revoked = new Set();
  let notify;
  let fail;
  const origin = await launch(context, {
    store: {
      subscribe(onRevision, onError) {
        notify = onRevision;
        fail = onError;
        onRevision(state.revision);
        return () => {};
      },
      async read(uid) {
        reads.set(uid, (reads.get(uid) ?? 0) + 1);
        return structuredClone({ ...state, currentUserId: uid });
      },
    },
    accounts: {
      async verify(uid) {
        checks.set(uid, (checks.get(uid) ?? 0) + 1);
        const profile = profiles.find(user => user.id === uid);
        if (!profile || revoked.has(uid)) throw Object.assign(new Error('Sessão revogada.'), { status: 401 });
        return profile;
      },
    },
  });
  return { state, profiles, reads, checks, revoked, origin, notify, fail };
}

test('SSE rechecks both sessions without rereading unchanged state, publishes new revisions, and closes a revoked session', async context => {
  const fixture = await realtime(context);
  const { state, profiles, reads, checks, revoked, origin, notify } = fixture;
  const [first, second] = profiles.map(profile => profile.id);
  const streams = await Promise.all(profiles.map(profile => openStream(context, origin, profile.id)));
  for (const stream of streams) assert.equal((await stream.next()).state.revision, 1);
  assert.equal(reads.get(first), 1);
  assert.equal(reads.get(second), 1);

  context.mock.timers.tick(60_000);
  await flush();
  for (const uid of [first, second]) {
    assert.equal(checks.get(uid), 2, 'An unchanged revision must still verify the session.');
    assert.equal(reads.get(uid), 1, 'An unchanged revision must not reload operational data.');
  }
  notify(1);
  await flush();
  assert.equal(reads.get(first), 1, 'A duplicate snapshot must not trigger a full read.');

  state.revision = 2;
  notify(2);
  for (const stream of streams) assert.equal((await stream.next()).state.revision, 2);
  assert.equal(reads.get(first), 2);
  assert.equal(reads.get(second), 2);

  revoked.add(first);
  context.mock.timers.tick(60_000);
  await flush();
  assert.equal((await streams[0].next()).event, 'session-ended');
  assert.equal(await streams[0].next(), undefined);
  assert.equal(checks.get(first), 3);
  assert.equal(checks.get(second), 3);
  assert.equal(reads.get(first), 2);
  assert.equal(reads.get(second), 2);

  state.revision = 3;
  notify(3);
  assert.equal((await streams[1].next()).state.revision, 3);
  assert.equal(reads.get(first), 2, 'A revoked session must never receive another state.');
  assert.equal(reads.get(second), 3);
});

test('SSE falls back to periodic scoped reads after a failed Firestore revision listener', async context => {
  const { state, profiles, reads, origin, fail } = await realtime(context);
  const uid = profiles[0].id;
  const first = await openStream(context, origin, uid);
  assert.equal((await first.next()).state.revision, 1);
  fail(new Error('Listener stopped.'));
  assert.equal(await first.next(), undefined);
  const reconnected = await openStream(context, origin, uid);
  assert.equal((await reconnected.next()).state.revision, 1);
  assert.equal(reads.get(uid), 2);

  state.revision = 2;
  context.mock.timers.tick(60_000);
  assert.equal((await reconnected.next()).state.revision, 2);
  assert.equal(reads.get(uid), 3, 'A failed listener must not leave clients on a stale cached revision.');
});

test('public legal aliases serve only allowed static files and reject encoded traversal', async context => {
  const staticDirectory = await mkdtemp(join(tmpdir(), 'hospital-http-'));
  context.after(async () => {
    assert.ok(staticDirectory.startsWith(resolve(tmpdir()) + sep) && basename(staticDirectory).startsWith('hospital-http-'));
    await rm(staticDirectory, { recursive: true, force: true });
  });
  await mkdir(join(staticDirectory, 'legal'));
  await mkdir(join(staticDirectory, 'brand'));
  const visualAsset = Buffer.from('RIFF\x04\x00\x00\x00WEBP');
  await Promise.all([
    writeFile(join(staticDirectory, 'legal', 'privacidade.html'), '<!doctype html><title>Privacidade</title>'),
    writeFile(join(staticDirectory, 'legal', 'exclusao.html'), '<!doctype html><title>Exclusão</title>'),
    writeFile(join(staticDirectory, 'legal', 'legal.css'), 'body { color: navy; }'),
    writeFile(join(staticDirectory, '.env'), 'PRIVATE_TEST_SENTINEL'),
    writeFile(join(staticDirectory, 'brand', 'illustration.webp'), visualAsset),
  ]);
  const origin = await launch(context, { staticDirectory });
  for (const [path, marker] of [['/privacidade', 'Privacidade'], ['/exclusao', 'Exclusão'], ['/legal/privacidade.html', 'Privacidade']]) {
    const response = await fetch(origin + path);
    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-type'), /^text\/html/);
    assert.ok((await response.text()).includes(marker));
  }
  const style = await fetch(origin + '/legal/legal.css');
  assert.equal(style.status, 200);
  assert.match(style.headers.get('content-type'), /^text\/css/);
  await style.arrayBuffer();
  const visual = await fetch(origin + '/brand/illustration.webp');
  assert.equal(visual.status, 200);
  assert.equal(visual.headers.get('content-type'), 'image/webp');
  assert.deepEqual(Buffer.from(await visual.arrayBuffer()), visualAsset);
  const head = await fetch(origin + '/exclusao', { method: 'HEAD' });
  assert.equal(head.status, 200);
  assert.equal(await head.text(), '');
  for (const path of ['/legal/%2e%2e%2f.env', '/legal/%2e%2e%5c.env', '/server/http.mjs', '/.env', '/legal/private.json']) {
    const response = await fetch(origin + path);
    assert.equal(response.status, 404, path);
    assert.ok(!(await response.text()).includes('PRIVATE_TEST_SENTINEL'));
  }
});

test('a separate public panel disables backend UI while preserving API, webhooks and legal pages', async context => {
  const panelOrigin = 'https://painel.example.test';
  const origin = await launch(context, {
    panelOrigin, staticDirectory: join(process.cwd(), 'public'), ready: async () => true,
    webhook(req, res) { res.writeHead(200).end('webhook'); },
  });
  for (const path of ['/', '/index.html?next=https://untrusted.example.test']) {
    const redirect = await fetch(origin + path, { redirect: 'manual' });
    assert.equal(redirect.status, 302);
    assert.equal(redirect.headers.get('location'), panelOrigin + '/');
    assert.equal(await redirect.text(), '');
  }
  for (const path of ['/src/app.js', '/brand/icons-3d-v2.png']) {
    const response = await fetch(origin + path);
    assert.equal(response.status, 404);
    await response.body.cancel();
  }
  for (const path of ['/privacidade', '/exclusao', '/legal/legal.css', '/brand/mark-3d.svg', '/brand/fonts/inter-latin.woff2', '/favicon.svg', '/healthz', '/api/config', '/webhooks/whatsapp']) {
    const response = await fetch(origin + path);
    assert.equal(response.status, 200, path);
    await response.body.cancel();
  }
});
