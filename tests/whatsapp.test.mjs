import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { once } from 'node:events';
import test from 'node:test';
import { createHospitalServer } from '../server/http.mjs';
import { initialState } from '../src/operations.js';
import { createOutbox } from '../server/outbox.mjs';
import { createWebhook } from '../server/main.mjs';
import {
  createWhatsAppClient, parseWebhook, verifyChallenge, verifySignature, WhatsAppSendError,
} from '../server/whatsapp.mjs';

const account = { wabaId: '1234567890', phoneNumberId: '2345678901' };
const phone = '5564990000001';
const userId = 'BR.243301029182990';
const at = '2026-01-01T00:00:00.000Z';
const seconds = String(Date.parse(at) / 1000);

test('Meta verifies an unchanged challenge and signs the exact UTF-8 body', () => {
  const query = new URLSearchParams({ 'hub.mode': 'subscribe', 'hub.verify_token': 'secret', 'hub.challenge': '00021' });
  assert.equal(verifyChallenge(query, 'secret'), '00021');
  assert.equal(verifyChallenge(query, 'wrong'), null);
  query.append('hub.verify_token', 'secret');
  assert.equal(verifyChallenge(query, 'secret'), null);

  const raw = Buffer.from('{"texto": "opção"}\n');
  const signature = 'sha256=' + createHmac('sha256', 'app-secret').update(raw).digest('hex');
  assert.equal(verifySignature(raw, signature, 'app-secret'), true);
  assert.equal(verifySignature(Buffer.from('{"texto":"opção"}'), signature, 'app-secret'), false);
  assert.equal(verifySignature(raw, signature + '0', 'app-secret'), false);
  assert.equal(verifySignature(raw, signature, ''), false);
  assert.equal(verifySignature(raw.toString(), signature, 'app-secret'), false);
});

test('normalizes unique inbound events and requires the configured WABA and number', () => {
  const menu = {
    id: 'wamid.intake', from_user_id: userId, type: 'interactive', timestamp: seconds,
    interactive: { type: 'list_reply', list_reply: { id: 'exames', title: 'Exames' } },
  };
  const status = {
    id: 'wamid.outbound', recipient_id: phone, recipient_user_id: userId, status: 'failed', timestamp: seconds,
    biz_opaque_callback_data: 'job-id', errors: [{ code: 131047, message: 'private detail' }],
  };
  const value = {
    messaging_product: 'whatsapp', metadata: { phone_number_id: account.phoneNumberId },
    contacts: [{ user_id: userId, profile: { name: 'Carla' } }],
    messages: [menu, menu, { ...menu, id: 'wamid.react', type: 'reaction' }], statuses: [status, status],
  };
  const entry = {
    id: account.wabaId,
    changes: [
      { field: 'messages', value },
      { field: 'smb_message_echoes', value: { ...value, messages: [{ ...menu, id: 'wamid.echo' }] } },
      { field: 'messages', value: { ...value, metadata: { phone_number_id: '1111' }, messages: [{ ...menu, id: 'wamid.wrong-number' }] } },
    ],
  };
  const raw = Buffer.from(JSON.stringify({ object: 'whatsapp_business_account', entry: [
    entry,
    { ...entry, id: '1111', changes: [{ field: 'messages', value: { ...value, messages: [{ ...menu, id: 'wamid.wrong-waba' }] } }] },
  ] }));
  assert.deepEqual(parseWebhook(raw, account), {
    messages: [{ id: 'wamid.intake', from: userId, phone: null, userId, name: 'Carla', type: 'interactive', optionId: 'exames', at, text: 'Exames' }],
    statuses: [{ id: 'wamid.outbound', to: userId, phone, userId, status: 'failed', at, callbackData: 'job-id', errors: [{ code: 131047 }] }],
    echoes: [],
    handovers: [],
  });
  assert.throws(() => parseWebhook(Buffer.from('x'), account), SyntaxError);
  assert.throws(() => parseWebhook(raw, { ...account, phoneNumberId: '' }), TypeError);
});

test('normalizes the official Business app echo payload separately from inbound messages', () => {
  // Meta smb_message_echoes reference, text example and BSUID-only syntax.
  const example = {
    from: '15550783881', to: '16505551234', to_user_id: 'US.13491208655302741918',
    id: 'wamid.HBgLMTY0NjcwNDM1OTUVAgARGBIyNDlBOEI5QUQ4NDc0N0FCNjMA',
    timestamp: '1739321024', type: 'text',
    text: { body: "Here's the info you requested! https://www.meta.com/quest/quest-3/" },
  };
  const value = {
    messaging_product: 'whatsapp', metadata: { phone_number_id: account.phoneNumberId },
    message_echoes: [
      example, example,
      { ...example, id: 'wamid.bsuid-only', to: undefined, to_user_id: undefined, to_parent_user_id: 'US.ENT.11815799212886844830' },
      { ...example, id: 'wamid.media', type: 'image' },
      { ...example, id: 'wamid.edit', type: 'edit' },
      { ...example, id: 'wamid.revoke', type: 'revoke' },
    ],
  };
  const payload = {
    object: 'whatsapp_business_account', entry: [{
      id: account.wabaId,
      changes: [
        { field: 'smb_message_echoes', value },
        { field: 'smb_message_echoes', value: { ...value, metadata: { phone_number_id: '9999' } } },
        { field: 'history', value },
        { field: 'smb_app_state_sync', value },
      ],
    }, { id: '9999', changes: [{ field: 'smb_message_echoes', value }] }],
  };
  const parsed = parseWebhook(Buffer.from(JSON.stringify(payload)), account);
  assert.deepEqual(parsed.messages, []);
  assert.deepEqual(parsed.statuses, []);
  assert.deepEqual(parsed.echoes, [
    {
      id: example.id, to: example.to_user_id, phone: example.to, userId: example.to_user_id,
      at: '2025-02-12T00:43:44.000Z', text: example.text.body,
    },
    {
      id: 'wamid.bsuid-only', to: 'US.ENT.11815799212886844830', phone: null,
      userId: 'US.ENT.11815799212886844830', at: '2025-02-12T00:43:44.000Z', text: example.text.body,
    },
  ]);
});

test('routes signed app echoes to the append-only system action', async () => {
  const calls = [];
  const echo = {
    id: 'wamid.phone-app', to: phone, timestamp: seconds, type: 'text', text: { body: 'Enviado no celular.' },
  };
  const raw = Buffer.from(JSON.stringify({
    object: 'whatsapp_business_account', entry: [{
      id: account.wabaId, changes: [{
        field: 'smb_message_echoes',
        value: { messaging_product: 'whatsapp', metadata: { phone_number_id: account.phoneNumberId }, message_echoes: [echo] },
      }],
    }],
  }));
  const webhook = createWebhook({ act: async (...args) => calls.push(args) }, {
    handleStatus: async () => assert.fail('Echo must not update API delivery jobs.'),
  }, { ...account, appSecret: 'app-secret' });
  let status;
  let responseBody;
  await webhook({
    method: 'POST', headers: { 'x-hub-signature-256': 'sha256=' + createHmac('sha256', 'app-secret').update(raw).digest('hex') },
  }, {
    writeHead: (code) => { status = code; }, end: (value) => { responseBody = value; },
  }, new URL('https://example.test/webhooks/whatsapp'), async () => raw);
  assert.equal(status, 200);
  assert.equal(responseBody, 'OK');
  assert.deepEqual(calls, [['system', {
    type: 'echo', recipient: phone, phone, text: 'Enviado no celular.', externalAt: at, externalMessageId: echo.id,
  }]]);
  await assert.rejects(webhook({ method: 'POST', headers: { 'x-hub-signature-256': 'invalid' } }, {}, new URL('https://example.test'), async () => raw), {
    status: 403,
  });
  assert.equal(calls.length, 1);
});

function client(fetchImpl, timeoutMs) {
  return createWhatsAppClient({ phoneNumberId: account.phoneNumberId, accessToken: 'test-credential', apiVersion: 'v26.0', fetchImpl, timeoutMs });
}

test('typing uses the WhatsApp read receipt for an incoming message, without sending a text', async () => {
  const api = client(async (url, options) => {
    assert.match(url, /\/messages$/);
    assert.deepEqual(JSON.parse(options.body), {
      messaging_product: 'whatsapp', status: 'read', message_id: 'wamid.inbound', typing_indicator: { type: 'text' },
    });
    return Response.json({ success: true });
  });
  assert.equal(await api.showTyping('wamid.inbound'), true);
});

test('sends an official Graph request for text and lists with callback correlation', async () => {
  const requests = [];
  const api = client(async (url, options) => {
    requests.push({ url, ...options, body: JSON.parse(options.body) });
    return Response.json({ messages: [{ id: 'wamid.accepted' }] });
  });
  assert.deepEqual(await api.sendText('+' + phone, 'Olá', { replyTo: 'wamid.inbound', callbackData: 'job-text' }), {
    id: 'wamid.accepted', status: 'accepted',
  });
  await api.sendMenu(userId, { body: 'Escolha um departamento', options: [{ id: 'agendamentos', label: 'Agendamentos' }] }, { callbackData: 'job-menu' });
  assert.equal(requests[0].url, 'https://graph.facebook.com/v26.0/2345678901/messages');
  assert.equal(requests[0].headers.Authorization, 'Bearer test-credential');
  assert.equal(requests[0].redirect, 'error');
  assert.deepEqual(requests[0].body, {
    messaging_product: 'whatsapp', recipient_type: 'individual', to: phone,
    type: 'text', text: { body: 'Olá', preview_url: false },
    context: { message_id: 'wamid.inbound' }, biz_opaque_callback_data: 'job-text',
  });
  assert.equal(requests[1].body.recipient, userId);
  assert.deepEqual(requests[1].body.interactive.action.sections[0].rows, [{ id: 'agendamentos', title: 'Agendamentos' }]);
  assert.throws(() => api.sendMenu(phone, {
    body: 'Escolha', options: [{ id: 'one', label: 'One' }, { id: 'one', label: 'Another' }],
  }), /ID único/);
  assert.equal(requests.length, 2);
});

test('keeps retryable Graph rejection separate from an ambiguous send', async () => {
  const limited = client(async () => Response.json({ error: { code: 130429, message: 'private error' } }, { status: 429 }));
  await assert.rejects(limited.sendText(phone, 'Mensagem'), {
    name: 'WhatsAppSendError', outcome: 'rejected', retryable: true, code: 130429,
  });
  const unavailable = client(async () => Response.json({ error: { code: 1 } }, { status: 503 }));
  await assert.rejects(unavailable.sendText(phone, 'Mensagem'), {
    name: 'WhatsAppSendError', outcome: 'unknown', retryable: false,
  });
  const timeout = client(async (_url, { signal }) => new Promise((_resolve, reject) => {
    signal.addEventListener('abort', () => reject(signal.reason), { once: true });
  }), 5);
  await assert.rejects(timeout.sendText(phone, 'Mensagem'), {
    name: 'WhatsAppSendError', outcome: 'unknown', retryable: false,
  });
});

function fakeStore(seed, { afterQuery } = {}) {
  const data = new Map(Object.entries({ 'hospitalOperations/main': { revision: 1 }, ...seed }));
  const queries = [];
  const snapshot = (id) => ({ ref: { id }, data: () => structuredClone(data.get(id)) });
  function query(filter = () => true, key, count = Infinity) {
    return {
      doc: (id) => ({ id, collection: () => query() }),
      where(field, operator, value) {
        return query((item) => filter(item) && (
          operator === '==' ? item[field] === value : typeof item[field] === 'string' && item[field] <= value
        ), key, count);
      },
      orderBy: (field) => query(filter, field, count),
      limit: (length) => query(filter, key, length),
      async get() {
        queries.push(key);
        const matches = [...data].filter(([, value]) => filter(value));
        if (key) matches.sort((left, right) => left[1][key].localeCompare(right[1][key]));
        const docs = matches.slice(0, count).map(([id]) => snapshot(id));
        await afterQuery?.(key);
        return { docs };
      },
    };
  }
  let chain = Promise.resolve();
  return {
    data,
    queries,
    doc: (id) => ({ id, collection: () => query() }),
    runTransaction(work) {
      const transaction = chain.then(async () => {
        const writes = new Map();
        const result = await work({
          get: async ({ id }) => snapshot(id),
          set: ({ id }, value) => writes.set(id, value),
          update: ({ id }, value) => writes.set(id, { ...data.get(id), ...value }),
        });
        for (const [id, value] of writes) data.set(id, value);
        return result;
      });
      chain = transaction.catch(() => {});
      return transaction;
    },
  };
}

test('outbox leases jobs once across workers and keeps the highest delivery receipt', async () => {
  const job = { status: 'pending', nextAttemptAt: at, attempts: 0, to: phone, kind: 'text', body: 'Bem-vinda', conversationId: 'case-1' };
  const db = fakeStore({ welcome: job });
  let sends = 0;
  const api = { async sendText(_to, _text, { callbackData }) {
    sends++;
    assert.equal(callbackData, 'welcome');
    return { id: 'wamid.welcome', status: 'accepted' };
  } };
  const [first, second] = Array.from({ length: 2 }, () => createOutbox(db, api, { now: () => Date.parse(at) }));
  await Promise.all([first.runOnce(), second.runOnce()]);
  assert.equal(sends, 1);
  assert.equal(db.data.get('welcome').status, 'accepted');
  assert.equal(db.data.get('hospitalOperations/main').revision, 2);
  const event = { id: 'wamid.welcome', to: phone, status: 'read', at, callbackData: 'welcome' };
  assert.equal(await first.handleStatus(event), true);
  assert.equal(await second.handleStatus({ ...event, status: 'sent' }), false);
  assert.equal(await second.handleStatus({ ...event, status: 'failed' }), false);
  assert.equal(db.data.get('welcome').deliveryStatus, 'read');
  assert.equal(db.data.get('hospitalOperations/main').revision, 3);
});

test('outbox retries explicit transient rejection but not timeout or expired lease', async () => {
  const pending = { status: 'pending', nextAttemptAt: at, attempts: 0, kind: 'text', body: 'Olá' };
  const db = fakeStore({
    retry: { ...pending, to: '5564990000002' },
    timeout: { ...pending, to: phone },
    abandoned: { status: 'sending', leaseUntil: at, attempts: 1, kind: 'text', to: phone },
  });
  let now = Date.parse(at);
  const attempted = [];
  const outbox = createOutbox(db, { async sendText(_to, _text, { callbackData }) {
    attempted.push(callbackData);
    if (callbackData === 'retry' && attempted.filter((id) => id === 'retry').length === 1) {
      throw new WhatsAppSendError('Rate limited', { outcome: 'rejected', code: 130429, retryable: true });
    }
    if (callbackData === 'timeout') throw new WhatsAppSendError('Timeout', { outcome: 'unknown' });
    return { id: 'wamid.retry', status: 'accepted' };
  } }, { now: () => now });
  await outbox.runOnce();
  assert.equal(db.data.get('abandoned').status, 'unknown');
  assert.equal(db.data.get('timeout').status, 'unknown');
  assert.equal(db.data.get('retry').status, 'pending');
  now += 6_000;
  await outbox.runOnce();
  assert.deepEqual(attempted.sort(), ['retry', 'retry', 'timeout']);
  assert.equal(db.data.get('retry').status, 'accepted');
  assert.equal(await outbox.handleStatus({ id: 'wamid.timeout', to: phone, status: 'delivered', at, callbackData: 'timeout' }), true);
  assert.equal(db.data.get('timeout').deliveryStatus, 'delivered');
});

const flush = () => new Promise(resolve => setImmediate(resolve));
const pendingJob = () => ({ status: 'pending', nextAttemptAt: at, attempts: 0, to: phone, kind: 'text', body: 'Olá' });

test('outbox polls an idle queue every 15 seconds but wakes immediately for a durable enqueue', async context => {
  context.mock.timers.enable({ apis: ['setTimeout'] });
  const db = fakeStore({});
  const sent = [];
  const outbox = createOutbox(db, { async sendText(_to, _body, { callbackData }) {
    sent.push(callbackData);
    return { id: 'wamid.' + callbackData, status: 'accepted' };
  } }, { now: () => Date.parse(at) });
  context.after(() => outbox.stop());
  outbox.start();
  await flush();
  assert.equal(db.queries.length, 2);
  context.mock.timers.tick(14_999);
  await flush();
  assert.equal(db.queries.length, 2, 'An idle worker must not poll every second.');
  context.mock.timers.tick(1);
  await flush();
  assert.equal(db.queries.length, 4);

  db.data.set('local', pendingJob());
  outbox.wake();
  outbox.wake();
  await flush();
  assert.deepEqual(sent, ['local']);
  assert.equal(db.data.get('local').attempts, 1);
  const idleQueries = db.queries.length;
  context.mock.timers.tick(14_999);
  await flush();
  assert.equal(db.queries.length, idleQueries, 'An exhausted batch returns to the idle interval.');
});

test('outbox revisits an in-flight empty snapshot when a new job wakes it', async context => {
  context.mock.timers.enable({ apis: ['setTimeout'] });
  let release;
  let notify;
  const blocked = new Promise(resolve => { notify = resolve; });
  const gate = new Promise(resolve => { release = resolve; });
  let first = true;
  const db = fakeStore({}, { async afterQuery(field) {
    if (field !== 'nextAttemptAt' || !first) return;
    first = false;
    notify();
    await gate;
  } });
  const sent = [];
  const outbox = createOutbox(db, { async sendText(_to, _body, { callbackData }) {
    sent.push(callbackData);
    return { id: 'wamid.' + callbackData, status: 'accepted' };
  } }, { now: () => Date.parse(at) });
  context.after(() => outbox.stop());
  outbox.start();
  await blocked;
  db.data.set('during-query', pendingJob());
  outbox.wake();
  release();
  await flush();
  assert.deepEqual(sent, ['during-query'], 'A stale in-flight query cannot consume the enqueue wake.');
});

test('another worker finds a persisted job within the idle interval when the source worker stops', async context => {
  context.mock.timers.enable({ apis: ['setTimeout'] });
  const db = fakeStore({});
  const sent = [];
  const api = { async sendText(_to, _body, { callbackData }) {
    sent.push(callbackData);
    return { id: 'wamid.' + callbackData, status: 'accepted' };
  } };
  const source = createOutbox(db, api, { now: () => Date.parse(at) });
  const survivor = createOutbox(db, api, { now: () => Date.parse(at) });
  context.after(() => { source.stop(); return survivor.stop(); });
  source.start();
  survivor.start();
  await flush();
  await source.stop();
  db.data.set('persisted-before-crash', pendingJob());
  context.mock.timers.tick(14_999);
  await flush();
  assert.deepEqual(sent, []);
  context.mock.timers.tick(1);
  await flush();
  assert.deepEqual(sent, ['persisted-before-crash']);
  assert.equal(db.data.get('persisted-before-crash').attempts, 1);
});

test('intake wakes the outbox only after the inbound action has been persisted', async () => {
  const order = [];
  const raw = Buffer.from(JSON.stringify({
    object: 'whatsapp_business_account', entry: [{ id: account.wabaId, changes: [{
      field: 'messages', value: {
        messaging_product: 'whatsapp', metadata: { phone_number_id: account.phoneNumberId },
        messages: [{ id: 'wamid.intake-wake', from: phone, timestamp: seconds, type: 'text', text: { body: 'Olá' } }],
      },
    }] }],
  }));
  const webhook = createWebhook({ async act() { order.push('persisted'); } }, {
    wake() { order.push('wake'); },
  }, { ...account, appSecret: 'app-secret' });
  await webhook({ method: 'POST', headers: {
    'x-hub-signature-256': 'sha256=' + createHmac('sha256', 'app-secret').update(raw).digest('hex'),
  } }, { writeHead() {}, end() { order.push('acknowledged'); } }, new URL('https://example.test'), async () => raw);
  assert.deepEqual(order, ['persisted', 'wake', 'acknowledged']);
});

test('HTTP webhook accepts signed payloads above 1 MiB and rejects bodies above 3 MiB', async context => {
  const webhook = createWebhook({ act: async () => assert.fail('An empty batch must not create a conversation.') }, {}, {
    ...account, appSecret: 'app-secret',
  });
  const server = createHospitalServer({
    store: { subscribe: () => () => {} }, accounts: {}, webhook,
    appOrigin: 'http://127.0.0.1', staticDirectory: process.cwd(),
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  context.after(async () => {
    server.stopStreams();
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  });
  const url = `http://127.0.0.1:${server.address().port}/webhooks/whatsapp`;
  const send = raw => fetch(url, { method: 'POST', headers: {
    'Content-Type': 'application/json',
    'X-Hub-Signature-256': 'sha256=' + createHmac('sha256', 'app-secret').update(raw).digest('hex'),
  }, body: raw, signal: AbortSignal.timeout(5_000) });
  const accepted = await send(Buffer.from(JSON.stringify({
    object: 'whatsapp_business_account', entry: [], padding: 'x'.repeat(1024 * 1024),
  })));
  assert.equal(accepted.status, 200);
  assert.equal(await accepted.text(), 'OK');
  const rejected = await send(Buffer.alloc(3 * 1024 * 1024 + 1, 32));
  assert.equal(rejected.status, 413);
  await rejected.arrayBuffer();
});

test('HTTP reply wakes the local worker after commit and never after a rejected reply', async context => {
  const state = initialState();
  const profile = state.users.find(user => user.id === state.currentUserId);
  const order = [];
  let rejectReply = false;
  const server = createHospitalServer({
    store: {
      subscribe: () => () => {},
      async act(_actor, action) {
        assert.equal(action.type, 'reply');
        if (rejectReply) throw Object.assign(new Error('Janela expirada.'), { status: 409 });
        order.push('persisted');
        return state;
      },
    },
    accounts: { verify: async () => profile },
    appOrigin: 'http://127.0.0.1', staticDirectory: process.cwd(),
    wakeOutbox: () => order.push('wake'),
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  context.after(async () => {
    server.stopStreams();
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  });
  const reply = () => fetch(`http://127.0.0.1:${server.address().port}/api/actions`, {
    method: 'POST', headers: { Origin: 'http://127.0.0.1', 'Content-Type': 'application/json' },
    body: JSON.stringify({ type: 'reply', id: 'case-1', text: 'Olá' }), signal: AbortSignal.timeout(5_000),
  });
  const accepted = await reply();
  assert.equal(accepted.status, 200);
  await accepted.arrayBuffer();
  assert.deepEqual(order, ['persisted', 'wake']);
  rejectReply = true;
  const rejected = await reply();
  assert.equal(rejected.status, 409);
  await rejected.arrayBuffer();
  assert.deepEqual(order, ['persisted', 'wake']);
});
