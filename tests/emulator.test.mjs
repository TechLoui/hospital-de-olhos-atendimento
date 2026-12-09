import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { EventEmitter, once } from 'node:events';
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
  const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(90_000)]);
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
  skip: !enabled, timeout: 120_000,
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
  let outbox;
  context.after(async () => {
    await outbox?.stop();
    await Promise.all([deleteApp(auth.app), deleteApp(firestoreApp)]);
  });
  let presenceClockOffset = 0;
  const storeOptions = { now: () => Date.now() + presenceClockOffset };
  const store = createStore(db, storeOptions);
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
  let mediaDownloads = 0;
  const sentEvents = new EventEmitter();
  const fakeSend = (kind) => async (to, content, { callbackData }) => {
    const id = 'wamid.qa-' + callbackData;
    const sent = { kind, to, content, callbackData, id };
    sends.push(sent);
    sentEvents.emit('sent', sent);
    return { id, status: 'accepted' };
  };
  // Long timers make these sends depend on the production enqueue wake hooks,
  // rather than accidentally passing on the next scheduled worker poll.
  outbox = createOutbox(db, { sendMenu: fakeSend('menu'), sendText: fakeSend('text') }, {
    intervalMs: 60_000, idleIntervalMs: 60_000,
  });
  async function waitForSend(predicate) {
    const existing = sends.find(predicate);
    if (existing) return existing;
    const signal = AbortSignal.timeout(5_000);
    for (;;) {
      const [sent] = await once(sentEvents, 'sent', { signal });
      if (predicate(sent)) return sent;
    }
  }
  const webhook = createWebhook(store, outbox, provider);
  const port = Number(process.env.HOSPITAL_EMULATOR_TEST_PORT ?? 4189);
  const origin = `http://127.0.0.1:${port}`;
  let race;
  const httpStore = {
    ...store,
    async act(actorId, action, options) {
      const competing = race;
      if (competing?.type === action.type && competing.expected.get(actorId) === action.id) {
        competing.arrivals.add(actorId);
        if (competing.arrivals.size === competing.expected.size) competing.release();
        await competing.gate;
      }
      try {
        return await store.act(actorId, action, options);
      } catch (error) {
        if (typeof error.code === 'number') context.diagnostic(`Firestore ${action.type} failed (${error.code}): ${error.details ?? error.message}`);
        throw error;
      }
    },
  };
  const server = createHospitalServer({
    store: httpStore, accounts, webhook, appOrigin: origin,
    staticDirectory: fileURLToPath(new URL('../dist/', import.meta.url)),
    wakeOutbox: () => outbox.wake(),
    mediaClient: { async getMedia(media) {
      assert.equal(media.id, '9000000001');
      mediaDownloads++;
      return { data: Buffer.from('%PDF local emulator fixture'), mimeType: 'application/octet-stream', inline: false };
    } },
  });
  server.listen(port, '127.0.0.1');
  await once(server, 'listening');
  outbox.start();
  const watchers = [];
  context.after(async () => {
    for (const watcher of watchers) watcher.stop();
    server.stopStreams();
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  });

  async function request(path, { cookie, body, status = 200, baseOrigin = origin } = {}) {
    const response = await fetch(baseOrigin + path, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { Origin: origin, ...(cookie && { Cookie: cookie }), ...(body !== undefined && { 'Content-Type': 'application/json' }) },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(10_000),
    });
    const payload = await response.json();
    const expected = Array.isArray(status) ? status : [status];
    assert.ok(expected.includes(response.status), `${path}: expected ${expected.join(' or ')}, got ${response.status}: ${JSON.stringify(payload)}`);
    return {
      ...payload,
      httpStatus: response.status,
      cookie: response.headers.get('set-cookie')?.split(';')[0],
      setCookie: response.headers.get('set-cookie'),
    };
  }
  const action = (cookie, body, status) => request('/api/actions', { cookie, body, status });
  async function concurrentActions(type, attempts, fields, expectedStatus) {
    const { promise: gate, resolve: release } = Promise.withResolvers();
    const arrivals = new Set();
    const expected = new Map(attempts.map(([agent, id]) => [agent.id, id]));
    race = { type, expected, arrivals, gate, release };
    try {
      const results = await Promise.all(attempts.map(([agent, id]) =>
        action(agent.cookie, { type, id, ...fields }, expectedStatus)));
      assert.deepEqual(arrivals, new Set(expected.keys()), 'Both authenticated requests must reach the store before either proceeds.');
      return results;
    } finally {
      race = undefined;
      release();
    }
  }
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
    return { cookie: updated.cookie, id: updated.state.currentUserId, email };
  }
  const first = await operator('primeiro');
  const second = await operator('segundo');
  assert.notEqual(first.id, second.id);
  assert.notEqual(first.cookie, second.cookie);
  await action(first.cookie, { type: 'setPresence', status: 'available' });
  await action(first.cookie, { type: 'saveSettings', settings: { routing: 'least_load', capacity: 2, slaMinutes: 10 } }, 403);

  const [adminStream, agentStream, secondStream] = await Promise.all([
    watchState(origin, adminCookie), watchState(origin, first.cookie), watchState(origin, second.cookie),
  ]);
  watchers.push(adminStream, agentStream, secondStream);
  const [adminBefore, agentBefore, secondBefore] = await Promise.all(watchers.map(stream => stream.find(() => true)));
  assert.equal(agentBefore.currentUserId, first.id);
  assert.equal(secondBefore.currentUserId, second.id);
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
  await waitForSend(({ kind, to }) => kind === 'menu' && to === phoneOne);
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
  const queuedForSecond = await secondStream.find((state) => state.revision > secondBefore.revision
    && selected(state).some((item) => item.id === waiting.id && item.status === 'queued'));
  assert.deepEqual(selected(queuedForSecond).map(({ id }) => id), [waiting.id]);
  await action(second.cookie, { type: 'setPresence', status: 'available' });
  const assigned = await adminStream.find((state) => selected(state).some((item) => item.id === waiting.id && item.agentId === second.id));
  assert.equal(selected(assigned).filter((item) => item.status === 'active').length, 2);
  await request('/api/conversations/' + waiting.id, { cookie: first.cookie, status: 404 });
  const detail = await request('/api/conversations/' + firstTicket.id, { cookie: first.cookie });
  assert.deepEqual(detail.conversation.messages.filter(({ from }) => from === 'patient').map(({ text }) => text), ['Olá, quero atendimento.', 'Setor de teste']);

  await action(first.cookie, { type: 'reply', id: firstTicket.id, text: 'Como podemos ajudar?' });
  const reply = await waitForSend(({ kind, to }) => kind === 'text' && to === phoneOne);
  assert.equal(reply.content, `*Atendente primeiro - ${departmentName}*\n\nComo podemos ajudar?`);
  await send(webhookBody(null, undefined, [{
    id: reply.id, recipient_id: phoneOne, status: 'delivered', timestamp, biz_opaque_callback_data: reply.callbackData,
  }]));
  const delivered = await request('/api/conversations/' + firstTicket.id, { cookie: first.cookie });
  assert.equal(delivered.conversation.messages.at(-1).deliveryStatus, 'delivered');
  assert.ok(delivered.conversation.deliveryRevision >= 1);
  const deliveredState = await agentStream.find(state => state.conversations.some(item => item.id === firstTicket.id && item.messages.at(-1)?.deliveryStatus === 'delivered'));
  assert.equal(deliveredState.conversations.find(item => item.id === firstTicket.id).deliveryRevision, delivered.conversation.deliveryRevision);

  const echoPayload = JSON.parse(webhookBody(null));
  const echoChange = echoPayload.entry[0].changes[0];
  echoChange.field = 'smb_message_echoes';
  echoChange.value.message_echoes = [{
    from: '15550783881', to: phoneOne, to_user_id: 'BR.Qa_' + run,
    // A later app message must sort after the millisecond-precision API reply.
    // The receiver clamps this slightly future second to its current clock.
    id: 'wamid.app-echo-' + run, timestamp: String(Math.floor(Date.now() / 1000) + 1), type: 'text',
    text: { body: 'Continuação enviada no aplicativo Business.' },
  }];
  const echoBefore = (await request('/api/state', { cookie: first.cookie })).state;
  const beforeJobs = await db.doc('hospitalOperations/main').collection('whatsappOutbox').get();
  await send(JSON.stringify(echoPayload));
  await send(JSON.stringify(echoPayload));
  const echoAfter = await agentStream.find(state => state.revision > echoBefore.revision);
  assert.equal(echoAfter.revision, echoBefore.revision + 1);
  const echoed = (await request('/api/conversations/' + firstTicket.id, { cookie: first.cookie })).conversation;
  const { messages, messageCount, lastMessage, ...summary } = echoed;
  const { messages: priorMessages, messageCount: priorCount, lastMessage: priorLast, ...priorSummary } = delivered.conversation;
  assert.deepEqual(summary, priorSummary);
  assert.equal(messageCount, priorCount + 1);
  const echoMessage = messages.find(message => message.externalMessageId === echoChange.value.message_echoes[0].id);
  assert.equal(echoMessage.from, 'agent');
  assert.equal(echoMessage.source, 'business_app');
  assert.equal((await db.doc('hospitalOperations/main').collection('whatsappOutbox').get()).size, beforeJobs.size);

  const deliveryBeforeRead = echoed.deliveryRevision;
  await send(webhookBody(null, undefined, [{ id: reply.id, recipient_id: phoneOne, status: 'read', timestamp, biz_opaque_callback_data: reply.callbackData }]));
  const readState = await agentStream.find(state => state.conversations.some(item => item.id === firstTicket.id && item.deliveryRevision > deliveryBeforeRead));
  const readSummary = readState.conversations.find(item => item.id === firstTicket.id);
  assert.equal(readSummary.messages.at(-1).source, 'business_app', 'A receipt for an older message must not replace the latest preview.');
  assert.equal(readSummary.messageCount, messageCount);
  const readDetail = await request('/api/conversations/' + firstTicket.id, { cookie: first.cookie });
  assert.equal(readDetail.conversation.messages.find(item => item.outboxId === reply.callbackData).deliveryStatus, 'read');

  const meta = db.doc('hospitalOperations/main');
  const conversations = meta.collection('conversations');
  async function assertSingleAssignment(id, agentId) {
    const ref = conversations.doc(id);
    const [summary, messages] = await Promise.all([ref.get(), ref.collection('messages').where('from', '==', 'system').get()]);
    assert.equal(summary.data().status, 'active');
    assert.equal(summary.data().agentId, agentId);
    const assignments = messages.docs.map(doc => doc.data()).filter(message => message.text.startsWith('Atendimento atribuído a '));
    assert.equal(assignments.length, 1);
  }
  const phoneThree = '5562' + run.slice(-9);
  await send(webhookBody(choice(phoneThree, 3), 'Contato aguardando dois atendentes'));
  const waitingForEither = (state) => selected(state).find((item) => item.phone === phoneThree && item.status === 'queued');
  const [queuedFirst, queuedSecond] = await Promise.all([agentStream.find(waitingForEither), secondStream.find(waitingForEither)]);
  const automatic = waitingForEither(queuedFirst);
  assert.equal(waitingForEither(queuedSecond).id, automatic.id);
  const closed = await concurrentActions('close', [[first, firstTicket.id], [second, waiting.id]], { categoryId: 'resolvido' });
  const closeRevision = Math.max(...closed.map(({ state }) => state.revision));
  const [autoFirst, autoSecond] = await Promise.all([agentStream, secondStream].map(stream =>
    stream.find(state => state.revision >= closeRevision)));
  const owners = [autoFirst, autoSecond].flatMap(state => selected(state).filter(item => item.id === automatic.id));
  assert.equal(owners.length, 1, 'Only one attendant session may retain the case once it leaves the queue.');
  assert.equal(owners[0].status, 'active');
  await assertSingleAssignment(automatic.id, owners[0].agentId);
  const automaticWinner = [first, second].find(agent => agent.id === owners[0].agentId);
  await action(automaticWinner.cookie, { type: 'close', id: automatic.id, categoryId: 'resolvido' });

  // Regular inbound messages assign immediately when attendants are free. Seed one
  // waiting case in the isolated test database to exercise simultaneous manual claims.
  const manualId = `qa-claim-${run}`;
  const manualRef = conversations.doc(manualId);
  const at = new Date().toISOString();
  const manualPhone = '5561' + run.slice(-9);
  const incoming = { id: '1', sequence: 1, from: 'patient', text: 'Teste da disputa pela fila.', at };
  const manualRevision = await db.runTransaction(async (transaction) => {
    const { revision } = (await transaction.get(meta)).data();
    transaction.create(manualRef, {
      id: manualId, name: 'Contato da disputa manual', phone: manualPhone, recipient: manualPhone, channel: 'whatsapp',
      departmentId, agentId: null, status: 'queued', createdAt: at, queuedAt: at, assignedAt: null,
      firstResponseAt: null, closedAt: null, categoryId: null, notes: '', lastInboundAt: at,
      messageCount: 1, lastMessage: incoming,
    });
    transaction.create(manualRef.collection('messages').doc(incoming.id), incoming);
    transaction.update(meta, { revision: revision + 1 });
    return revision + 1;
  });
  const beforeClaim = await Promise.all([agentStream, secondStream].map(stream =>
    stream.find(state => state.revision >= manualRevision && state.conversations.some(item => item.id === manualId && item.status === 'queued'))));
  for (const snapshot of beforeClaim) {
    assert.equal(snapshot.users.find(user => user.id === snapshot.currentUserId).status, 'available');
    assert.equal(selected(snapshot).filter(item => item.status === 'active').length, 0);
  }
  const claims = await concurrentActions('claim', [[first, manualId], [second, manualId]], {}, [200, 404]);
  assert.deepEqual(claims.map(({ httpStatus }) => httpStatus).sort(), [200, 404]);
  const winner = [first, second][claims.findIndex(({ httpStatus }) => httpStatus === 200)];
  const loser = [first, second].find(agent => agent.id !== winner.id);
  const afterClaim = await Promise.all([agentStream, secondStream].map(stream =>
    stream.find(state => state.revision > manualRevision)));
  const winnerView = afterClaim.find(state => state.currentUserId === winner.id);
  const loserView = afterClaim.find(state => state.currentUserId === loser.id);
  assert.equal(winnerView.revision, manualRevision + 1);
  assert.equal(loserView.revision, winnerView.revision);
  assert.equal(winnerView.conversations.find(item => item.id === manualId)?.agentId, winner.id);
  assert.equal(loserView.conversations.some(item => item.id === manualId), false);
  await request('/api/conversations/' + manualId, { cookie: loser.cookie, status: 404 });
  await assertSingleAssignment(manualId, winner.id);

  const picture = jpeg();
  const avatar = await request('/api/profile/photo', { cookie: first.cookie, body: { data: picture.toString('base64') } });
  const { avatarUrl } = avatar.state.users.find(({ id }) => id === first.id);
  assert.match(avatarUrl, /^\/api\/avatars\/[\w-]+\?v=[\w-]+$/);
  const image = await fetch(origin + avatarUrl, { headers: { Cookie: first.cookie } });
  assert.equal(image.status, 200);
  assert.deepEqual(Buffer.from(await image.arrayBuffer()), picture);
  const notifications = await request('/api/notifications/read', { cookie: first.cookie, body: {} });
  assert.ok(notifications.state.notificationsReadAt);
  await action(second.cookie, { type: 'setPresence', status: 'offline' });
  const firstProfile = await store.getUser(first.id);
  await action(adminCookie, { type: 'saveUser', user: { ...firstProfile, capacity: 3 } });
  const anotherLogin = await request('/api/login', { body: { email: first.email, password: testPassword + '-changed' } });
  assert.notEqual(anotherLogin.cookie, first.cookie, 'Separate browser logins must have distinct server sessions.');
  const peerStore = createStore(db, storeOptions);
  const peerServer = createHospitalServer({
    store: peerStore, accounts: createAccounts(auth, peerStore), appOrigin: origin,
    staticDirectory: fileURLToPath(new URL('../dist/', import.meta.url)),
  });
  peerServer.listen(0, '127.0.0.1');
  await once(peerServer, 'listening');
  context.after(async () => {
    peerServer.stopStreams();
    peerServer.closeAllConnections();
    await new Promise(resolve => peerServer.close(resolve));
  });
  const peerOrigin = `http://127.0.0.1:${peerServer.address().port}`;
  const anotherStream = await watchState(peerOrigin, anotherLogin.cookie);
  watchers.push(anotherStream);
  await anotherStream.find(state => state.currentUserId === first.id);
  const originalClaim = (await manualRef.get()).data();
  const loggedOut = await request('/api/logout', { cookie: first.cookie, body: {} });
  assert.match(loggedOut.setCookie, /Max-Age=0/i);
  await request('/api/state', { cookie: first.cookie, status: 401 });
  await request('/api/presence/heartbeat', { cookie: first.cookie, body: {}, status: 401 });
  await request('/api/state', { cookie: anotherLogin.cookie, baseOrigin: peerOrigin });
  assert.equal((await store.getUser(first.id)).status, 'available');
  assert.deepEqual((await manualRef.get()).data(), originalClaim, 'Logging out must preserve the current ticket owner.');

  const phoneFour = '5560' + run.slice(-9);
  await send(webhookBody(choice(phoneFour, 4), 'Contato com outra sessão ativa'));
  const withAnother = (await request('/api/state', { cookie: adminCookie })).state.conversations.find(item => item.phone === phoneFour);
  assert.equal(withAnother.agentId, first.id, 'A valid lease from another service instance keeps the user eligible.');
  const activeBeforeLoss = await store.readConversation(admin.uid, withAnother.id);
  presenceClockOffset += 120_001;
  const phoneFive = '5565' + run.slice(-9);
  await send(webhookBody(choice(phoneFive, 5), 'Contato durante perda de rede'));
  const afterLoss = (await request('/api/state', { cookie: adminCookie })).state.conversations.find(item => item.phone === phoneFive);
  assert.equal(afterLoss.status, 'queued', 'An open but unconfirmed SSE cannot renew presence after network loss.');
  assert.equal(afterLoss.agentId, null);
  assert.deepEqual(await store.readConversation(admin.uid, withAnother.id), activeBeforeLoss);

  await request('/api/presence/heartbeat', { cookie: anotherLogin.cookie, body: {}, baseOrigin: peerOrigin });
  const resumed = await store.readConversation(admin.uid, afterLoss.id);
  assert.equal(resumed.agentId, first.id);
  assert.equal(resumed.status, 'active');
  await assertSingleAssignment(afterLoss.id, first.id);
  assert.deepEqual(await store.readConversation(admin.uid, withAnother.id), activeBeforeLoss);
  const beforeKeepalive = (await meta.get()).data().revision;
  presenceClockOffset += 60_001;
  await request('/api/presence/heartbeat', { cookie: anotherLogin.cookie, body: {}, baseOrigin: peerOrigin });
  assert.equal((await meta.get()).data().revision, beforeKeepalive, 'A regular authenticated heartbeat must not reload every dashboard.');
  await request('/api/logout', { cookie: anotherLogin.cookie, body: {} });
  await request('/api/state', { cookie: anotherLogin.cookie, baseOrigin: peerOrigin, status: 401 });
  const phoneSix = '5566' + run.slice(-9);
  await send(webhookBody(choice(phoneSix, 6), 'Contato após última sessão sair'));
  const afterLastLogout = (await request('/api/state', { cookie: adminCookie })).state.conversations.find(item => item.phone === phoneSix);
  assert.equal(afterLastLogout.status, 'queued');
  assert.deepEqual((await manualRef.get()).data(), originalClaim);
  const jobsBeforeObserve = (await meta.collection('whatsappOutbox').get()).size;
  await store.configureChannelMode('observe');
  const mediaPhone = '5567' + run.slice(-9);
  const inboundMedia = webhookBody({ id: 'wamid.document-' + run, from: mediaPhone, timestamp, type: 'document', document: {
    id: '9000000001', mime_type: 'application/pdf', filename: 'pedido.pdf', caption: 'Pedido de exame',
  } }, 'Contato com anexo');
  await send(inboundMedia);
  await send(inboundMedia);
  const observedMedia = (await request('/api/state', { cookie: adminCookie })).state;
  assert.equal(observedMedia.whatsapp.mode, 'observe');
  const mediaTicket = observedMedia.conversations.find(item => item.phone === mediaPhone);
  const mediaHistory = (await request('/api/conversations/' + mediaTicket.id, { cookie: adminCookie })).conversation;
  const mediaMessage = mediaHistory.messages.find(message => message.media);
  assert.equal(mediaHistory.messages.filter(message => message.media).length, 1);
  assert.equal(mediaMessage.media.id, '9000000001');
  const attachmentPath = `/api/conversations/${mediaTicket.id}/messages/${mediaMessage.id}/media`;
  await request(attachmentPath, { cookie: second.cookie, status: 404 });
  assert.equal(mediaDownloads, 0);
  const attachment = await fetch(origin + attachmentPath, { headers: { Cookie: adminCookie } });
  assert.equal(attachment.status, 200);
  assert.match(attachment.headers.get('content-disposition'), /^attachment;/);
  assert.equal(await attachment.text(), '%PDF local emulator fixture');
  assert.equal(mediaDownloads, 1);
  assert.equal((await meta.collection('whatsappOutbox').get()).size, jobsBeforeObserve, 'Observe cannot create menus for future replay.');
  await action(adminCookie, { type: 'claim', id: mediaTicket.id });
  await action(adminCookie, { type: 'reply', id: mediaTicket.id, text: 'Bloqueado em observação' }, 409);
  await store.configureChannelMode('active');
  const handover = JSON.stringify({ object: 'whatsapp_business_account', entry: [{ id: provider.wabaId, changes: [{
    field: 'messaging_handovers', value: { messaging_product: 'whatsapp',
      recipient: { phone_number_id: provider.phoneNumberId }, sender: { phone_number: mediaPhone },
      timestamp, type: 'control_taken', control_taken: { previous_owner_role: 'customer_service', new_owner_role: 'escalation' },
    },
  }] }] });
  await send(handover);
  const blocked = (await request('/api/conversations/' + mediaTicket.id, { cookie: adminCookie })).conversation;
  assert.equal(blocked.threadOwned, false);
  await action(adminCookie, { type: 'reply', id: mediaTicket.id, text: 'Bloqueado por outro provedor' }, 409);

  // Validate the transfer form's new context through HTTP and real local Firestore.
  const transferPhone = '5559' + run.slice(-9);
  await send(webhookBody(choice(transferPhone, 7), 'Contato de transferência'));
  const transferTicket = (await request('/api/state', { cookie: adminCookie })).state.conversations.find(item => item.phone === transferPhone);
  await action(adminCookie, { type: 'claim', id: transferTicket.id });
  const jobsBeforeTransfer = (await meta.collection('whatsappOutbox').get()).size;
  await action(adminCookie, { type: 'transfer', id: transferTicket.id, departmentId: 'exames', notes: 'Confirmar o encaminhamento combinado.' });
  const transferred = (await request('/api/conversations/' + transferTicket.id, { cookie: adminCookie })).conversation;
  assert.equal(transferred.departmentId, 'exames');
  assert.equal(transferred.messages.at(-1).from, 'system');
  assert.equal(transferred.messages.at(-1).text, 'Contexto da transferência: Confirmar o encaminhamento combinado.');
  assert.equal((await meta.collection('whatsappOutbox').get()).size, jobsBeforeTransfer, 'Internal handover context must not create a patient message.');
  await action(adminCookie, { type: 'claim', id: transferTicket.id });
  const closedForLead = await action(adminCookie, { type: 'close', id: transferTicket.id, categoryId: 'interesse-exame' });
  const leadForRouting = closedForLead.state.leads.find(item => item.conversationId === transferTicket.id);
  const routing = await Promise.all(['recepcao', 'agendamentos'].map(async departmentId => {
    const response = await fetch(origin + '/api/actions', { method: 'POST', headers: { Origin: origin, Cookie: adminCookie, 'Content-Type': 'application/json' }, body: JSON.stringify({
      type: 'reassignLead', id: leadForRouting.id, departmentId, expectedDepartmentId: 'exames', notes: 'Acompanhamento de teste',
    }) });
    return response.status;
  }));
  assert.deepEqual(routing.sort(), [200, 409]);
  const routedLead = (await request('/api/state', { cookie: adminCookie })).state.leads.find(item => item.id === leadForRouting.id);
  assert.equal(routedLead.status, 'new');
  assert.equal(routedLead.assignmentNote, 'Acompanhamento de teste');
  assert.equal((await meta.collection('whatsappOutbox').get()).size, jobsBeforeTransfer, 'Lead routing must not send WhatsApp messages.');
  await request('/api/state', { status: 401 });
});
