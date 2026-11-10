import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { once } from 'node:events';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const enabled = process.env.RUN_FIREBASE_EMULATOR_TESTS === '1';
const adminEmail = 'qa.administracao@example.test';
const testPassword = 'only-for-local-qa';
const local = /^(?:127\.0\.0\.1|localhost):\d{1,5}$/;
const provider = {
  verifyToken: 'local-webhook-verification', appSecret: 'local-signing-secret',
  wabaId: '123456', phoneNumberId: '234567',
};
const hex = (value) => Buffer.from(value, 'hex');

function jpeg() {
  // Constant gray 256 × 256 baseline JPEG with one component and zero DCT coefficients.
  return Buffer.concat([
    hex('ffd8ffdb004300'), Buffer.alloc(64, 1), hex('ffc0000b080100010001011100'),
    hex('ffc400140001'), Buffer.alloc(16), hex('ffc400141001'), Buffer.alloc(16),
    hex('ffda0008010100003f00'), Buffer.alloc(256), hex('ffd9'),
  ]);
}

function webhookBody(message, name = 'Contato de teste', statuses = []) {
  return JSON.stringify({
    object: 'whatsapp_business_account',
    entry: [{
      id: provider.wabaId,
      changes: [{
        field: 'messages',
        value: {
          messaging_product: 'whatsapp',
          metadata: { phone_number_id: provider.phoneNumberId },
          contacts: message ? [{ wa_id: message.from, profile: { name } }] : [],
          messages: message ? [message] : [],
          statuses,
        },
      }],
    }],
  });
}

async function watchState(origin, cookie) {
  const controller = new AbortController();
  const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(25_000)]);
  const response = await fetch(origin + '/api/events', { headers: { Cookie: cookie }, signal });
  assert.equal(response.status, 200);
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = '';
  return {
    stop() { controller.abort(); },
    async find(predicate) {
      for (;;) {
        const separator = buffer.indexOf('\n\n');
        if (separator < 0) {
          const result = await reader.read();
          assert.equal(result.done, false, 'SSE stream ended before the expected update');
          buffer += result.value;
          continue;
        }
        const frame = buffer.slice(0, separator);
        buffer = buffer.slice(separator + 2);
        const data = frame.split('\n').find((line) => line.startsWith('data: '));
        if (!data) continue;
        const { state } = JSON.parse(data.slice(6));
        if (predicate(state)) return state;
      }
    },
  };
}

test('Firebase emulators exercise signed intake, concurrent sessions, queue capacity, and profile updates', {
  skip: !enabled, timeout: 60_000,
}, async (context) => {
  assert.match(process.env.FIREBASE_AUTH_EMULATOR_HOST ?? '', local);
  assert.match(process.env.FIRESTORE_EMULATOR_HOST ?? '', local);
  assert.match(process.env.FIREBASE_PROJECT_ID ?? '', /^demo-[\w-]+$/);
  process.env.METADATA_SERVER_DETECTION = 'none';
  const [{ deleteApp, initializeApp }, { getFirestore }, { connectFirebase, createAccounts }, { createHospitalServer }, { createWebhook }, { createOutbox }, { createStore }] = await Promise.all([
    import('firebase-admin/app'), import('firebase-admin/firestore'), import('../server/accounts.mjs'), import('../server/http.mjs'),
    import('../server/main.mjs'), import('../server/outbox.mjs'), import('../server/store.mjs'),
  ]);
  const { auth } = connectFirebase();
  const firestoreApp = initializeApp({ projectId: 'demo-hospital-e2e' }, 'hospital-e2e');
  const db = getFirestore(firestoreApp);
  context.after(() => Promise.all([deleteApp(auth.app), deleteApp(firestoreApp)]));
  const store = createStore(db);
  let admin;
  try {
    admin = await auth.getUserByEmail(adminEmail);
  } catch (error) {
    if (error.code !== 'auth/user-not-found') throw error;
    admin = await auth.createUser({ email: adminEmail, password: testPassword, displayName: 'Admin de teste' });
  }
  await store.init({ id: admin.uid, email: adminEmail, name: admin.displayName });
  assert.equal((await store.getUser(admin.uid))?.role, 'admin', 'Use um projeto de emulador dedicado a este teste.');
  const accounts = createAccounts(auth, store);
  const sends = [];
  const fakeSend = (kind) => async (to, content, { callbackData }) => {
    const id = 'wamid.qa-' + callbackData;
    sends.push({ kind, to, content, callbackData, id });
    return { id, status: 'accepted' };
  };
  const outbox = createOutbox(db, { sendMenu: fakeSend('menu'), sendText: fakeSend('text') });
  const webhook = createWebhook(store, outbox, provider);
  const port = Number(process.env.HOSPITAL_EMULATOR_TEST_PORT ?? 4189);
  const origin = `http://127.0.0.1:${port}`;
  const server = createHospitalServer({
    store, accounts, webhook, appOrigin: origin,
    staticDirectory: fileURLToPath(new URL('../dist/', import.meta.url)),
  });
  server.listen(port, '127.0.0.1');
  await once(server, 'listening');
  const watchers = [];
  context.after(async () => {
    for (const watcher of watchers) watcher.stop();
    server.stopStreams();
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  });

  async function request(path, { cookie, body, status = 200 } = {}) {
    const response = await fetch(origin + path, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { Origin: origin, ...(cookie && { Cookie: cookie }), ...(body !== undefined && { 'Content-Type': 'application/json' }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const payload = await response.json();
    assert.equal(response.status, status, `${path}: ${JSON.stringify(payload)}`);
    return {
      ...payload,
      cookie: response.headers.get('set-cookie')?.split(';')[0],
      setCookie: response.headers.get('set-cookie'),
    };
  }
  const action = (cookie, body, status) => request('/api/actions', { cookie, body, status });
  const adminLogin = await request('/api/login', { body: { email: adminEmail, password: testPassword } });
  const adminCookie = adminLogin.cookie;
  const run = String(Date.now());
  const departmentName = `Setor QA ${run}`;
  const options = adminLogin.state.flow.options.filter(({ id }) => !id.startsWith('menu-qa-'));
  const { state: withDepartment } = await action(adminCookie, {
    type: 'saveDepartment', department: { name: departmentName, description: 'Setor isolado para teste local.', active: true, color: '#42678a' },
  });
  const departmentId = withDepartment.departments.find(({ name }) => name === departmentName).id;
  const optionId = `menu-qa-${run}`;
  await action(adminCookie, {
    type: 'saveFlow', flow: { ...adminLogin.state.flow, options: [...options, { id: optionId, label: 'Setor de teste', departmentId }] },
  });

  async function operator(label) {
    const email = `qa.${label}.${run}@example.test`;
    await action(adminCookie, {
      type: 'saveUser',
      user: {
        name: `Atendente ${label}`, email, role: 'agent', status: 'offline', active: true,
        capacity: 1, departmentIds: [departmentId], initialPassword: testPassword,
      },
    });
    const initial = await request('/api/login', { body: { email, password: testPassword } });
    assert.equal(initial.state.mustChangePassword, true);
    await action(initial.cookie, { type: 'setPresence', status: 'available' }, 403);
    const updated = await request('/api/password', {
      cookie: initial.cookie, body: { currentPassword: testPassword, newPassword: testPassword + '-changed' },
    });
    assert.equal(updated.state.mustChangePassword, false);
    return { cookie: updated.cookie, id: updated.state.currentUserId };
  }
  const first = await operator('primeiro');
  const second = await operator('segundo');
  await action(first.cookie, { type: 'setPresence', status: 'available' });
  await action(first.cookie, { type: 'saveSettings', settings: { routing: 'least_load', capacity: 2, slaMinutes: 10 } }, 403);

  const [adminStream, agentStream] = await Promise.all([watchState(origin, adminCookie), watchState(origin, first.cookie)]);
  watchers.push(adminStream, agentStream);
  const [adminBefore, agentBefore] = await Promise.all([adminStream.find(() => true), agentStream.find(() => true)]);
  assert.equal(agentBefore.conversations.filter((item) => item.departmentId === departmentId).length, 0);

  const phoneOne = '5564' + run.slice(-9);
  const phoneTwo = '5563' + run.slice(-9);
  const timestamp = String(Math.floor(Date.now() / 1000));
  const plain = { id: 'wamid.in-' + run, from: phoneOne, timestamp, type: 'text', text: { body: 'Olá, quero atendimento.' } };
  const choice = (from, number) => ({
    id: `wamid.select-${run}-${number}`, from, timestamp, type: 'interactive',
    interactive: { type: 'list_reply', list_reply: { id: optionId, title: 'Setor de teste' } },
  });
  async function send(raw, expected = 200) {
    const signature = expected === 403 ? 'invalid' : 'sha256=' + createHmac('sha256', provider.appSecret).update(raw).digest('hex');
    const response = await fetch(origin + '/webhooks/whatsapp', {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Hub-Signature-256': signature }, body: raw,
    });
    assert.equal(response.status, expected, await response.text());
  }

  await send(webhookBody(plain), 403);
  await send(webhookBody(plain));
  await send(webhookBody(plain));
  await outbox.runOnce();
  assert.equal(sends.filter(({ kind, to }) => kind === 'menu' && to === phoneOne).length, 1);
  await send(webhookBody(choice(phoneOne, 1), 'Primeiro contato'));
  await send(webhookBody(choice(phoneTwo, 2), 'Segundo contato'));

  const selected = ({ conversations }) => conversations.filter((item) => item.departmentId === departmentId);
  const [adminAfter, agentAfter] = await Promise.all([
    adminStream.find((state) => state.revision > adminBefore.revision && selected(state).length === 2),
    agentStream.find((state) => state.revision > agentBefore.revision && selected(state).length === 2),
  ]);
  const firstTicket = selected(adminAfter).find((item) => item.status === 'active');
  const waiting = selected(agentAfter).find((item) => item.status === 'queued');
  assert.equal(firstTicket.agentId, first.id);
  assert.ok(waiting, 'O segundo contato espera enquanto o atendente único está no limite.');
  await action(second.cookie, { type: 'setPresence', status: 'available' });
  const assigned = await adminStream.find((state) => selected(state).some((item) => item.id === waiting.id && item.agentId === second.id));
  assert.equal(selected(assigned).filter((item) => item.status === 'active').length, 2);
  await request('/api/conversations/' + waiting.id, { cookie: first.cookie, status: 404 });
  const detail = await request('/api/conversations/' + firstTicket.id, { cookie: first.cookie });
  assert.deepEqual(detail.conversation.messages.filter(({ from }) => from === 'patient').map(({ text }) => text), ['Olá, quero atendimento.', 'Setor de teste']);

  await action(first.cookie, { type: 'reply', id: firstTicket.id, text: 'Como podemos ajudar?' });
  await outbox.runOnce();
  const reply = sends.find(({ kind, to }) => kind === 'text' && to === phoneOne);
  assert.equal(reply.content, 'Como podemos ajudar?');
  await send(webhookBody(null, undefined, [{
    id: reply.id, recipient_id: phoneOne, status: 'delivered', timestamp, biz_opaque_callback_data: reply.callbackData,
  }]));
  const delivered = await request('/api/conversations/' + firstTicket.id, { cookie: first.cookie });
  assert.equal(delivered.conversation.messages.at(-1).deliveryStatus, 'delivered');

  const picture = jpeg();
  const avatar = await request('/api/profile/photo', { cookie: first.cookie, body: { data: picture.toString('base64') } });
  const { avatarUrl } = avatar.state.users.find(({ id }) => id === first.id);
  assert.match(avatarUrl, /^\/api\/avatars\/[\w-]+\?v=[\w-]+$/);
  const image = await fetch(origin + avatarUrl, { headers: { Cookie: first.cookie } });
  assert.equal(image.status, 200);
  assert.deepEqual(Buffer.from(await image.arrayBuffer()), picture);
  const notifications = await request('/api/notifications/read', { cookie: first.cookie, body: {} });
  assert.ok(notifications.state.notificationsReadAt);
  const loggedOut = await request('/api/logout', { cookie: first.cookie, body: {} });
  assert.match(loggedOut.setCookie, /Max-Age=0/i);
  await request('/api/state', { status: 401 });
});
