import assert from 'node:assert/strict';
import test from 'node:test';
import { createMetaConnection } from '../server/meta-connection.mjs';
import { connectMetaBusiness, prepareMetaBusiness } from '../src/meta-connect.js';

const root = 'hospitalOperations/main';
const recordPath = root + '/whatsappConnections/current';
const profile = { id: 'admin', role: 'admin', active: true, sessionId: 'a'.repeat(64) };
const now = Date.parse('2026-12-06T12:00:00Z');
const env = {
  META_EMBEDDED_SIGNUP_ENABLED: 'true', META_EMBEDDED_SIGNUP_APPROVED: 'true',
  META_CHANNEL_MODE: 'observe',
  META_APP_ID: '1650797566794445', META_APP_SECRET: 'a'.repeat(32), META_EMBEDDED_SIGNUP_CONFIG_ID: '123456789',
  META_GRAPH_API_VERSION: 'v27.0', META_WABA_ID: '4410011432650335', META_PHONE_NUMBER_ID: '1041569885698137',
  META_CONNECTION_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString('base64'), META_ACCESS_TOKEN: 'ENV_OLD_FAKE_TOKEN_' + 'a'.repeat(50),
};
const newToken = 'NEW_FAKE_META_TOKEN_' + 'b'.repeat(50);

function database() {
  let docs = new Map([
    [root, { revision: 1, whatsappChannel: { mode: 'active', generation: 'old' } }],
    [root + '/users/' + profile.id, { id: profile.id, role: 'admin', active: true, mustChangePassword: false }],
    ...['a', 'b'].map(value => [root + '/sessions/' + value.repeat(64), { userId: profile.id, expiresAt: new Date(now + 8 * 60 * 60_000).toISOString() }]),
  ]);
  const reads = [];
  let tail = Promise.resolve();
  const snapshot = (values, path) => ({ exists: values.has(path), data: () => structuredClone(values.get(path)) });
  function ref(path) {
    return { path, collection: name => ({ doc: id => ref(path + '/' + name + '/' + id) }),
      async get() { reads.push(path); return snapshot(docs, path); },
      async set(value) { docs.set(path, structuredClone(value)); },
      async update(value) { assert.ok(docs.has(path)); docs.set(path, { ...docs.get(path), ...structuredClone(value) }); } };
  }
  return { doc: ref, reads,
    value: path => structuredClone(docs.get(path)),
    async write(path, data) { docs.set(path, structuredClone(data)); },
    async remove(path) { docs.delete(path); },
    runTransaction(work) {
      const job = tail.then(async () => {
        const next = structuredClone(docs); let wrote = false;
        const result = await work({
          async get(target) { assert.equal(wrote, false); return snapshot(next, target.path); },
          set(target, value) { wrote = true; next.set(target.path, structuredClone(value)); },
          update(target, value) { wrote = true; assert.ok(next.has(target.path)); next.set(target.path, { ...next.get(target.path), ...structuredClone(value) }); },
        });
        docs = next; return result;
      });
      tail = job.catch(() => {}); return job;
    },
  };
}

function metaFetch({ appId = env.META_APP_ID, permissions = ['whatsapp_business_management', 'whatsapp_business_messaging'], phoneInWaba = true, onBusinessApp = true, subscribe = true, expiresAt = Math.floor(now / 1000) + 60 * 86_400, fail } = {}) {
  const calls = [];
  async function fetchImpl(input, options) {
    const url = new URL(input); calls.push({ url, options });
    assert.equal(url.origin, 'https://graph.facebook.com');
    assert.equal(options.redirect, 'error');
    assert.ok(options.signal);
    if (fail) return new Response('raw_error_containing_' + newToken, { status: 400 });
    let result;
    if (url.pathname.endsWith('/oauth/access_token')) {
      assert.equal(url.searchParams.get('client_id'), env.META_APP_ID);
      assert.equal(url.searchParams.get('client_secret'), env.META_APP_SECRET);
      result = { access_token: newToken, token_type: 'bearer' };
    } else if (url.pathname.endsWith('/debug_token')) {
      assert.equal(options.headers.Authorization, 'Bearer ' + env.META_APP_ID + '|' + env.META_APP_SECRET);
      result = { data: { is_valid: true, app_id: appId, scopes: permissions, expires_at: expiresAt } };
    } else {
      assert.equal(options.headers.Authorization, 'Bearer ' + newToken);
      if (url.pathname.endsWith('/phone_numbers')) result = { data: phoneInWaba ? [{ id: env.META_PHONE_NUMBER_ID }] : [{ id: '999' }] };
      else if (url.pathname.endsWith('/subscribed_apps')) { assert.equal(options.method, 'POST'); result = { success: subscribe }; }
      else result = { id: env.META_PHONE_NUMBER_ID, display_phone_number: '+55 64 9974-8080', platform_type: 'CLOUD_API', is_on_biz_app: onBusinessApp };
    }
    return Response.json(result);
  }
  return { fetchImpl, calls };
}

const input = nonce => ({ nonce, code: 'FAKE_EXCHANGE_CODE', wabaId: env.META_WABA_ID, phoneNumberId: env.META_PHONE_NUMBER_ID, event: 'FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING' });

test('Embedded Signup remains unavailable without explicit enablement, approval, observation mode and encryption key', async () => {
  for (const patch of [{ META_EMBEDDED_SIGNUP_ENABLED: 'false' }, { META_EMBEDDED_SIGNUP_APPROVED: 'false' }, { META_CHANNEL_MODE: 'active' }, { META_CHANNEL_MODE: undefined }, { META_CONNECTION_ENCRYPTION_KEY: '' }, { META_EMBEDDED_SIGNUP_CONFIG_ID: '' }]) {
    const db = database(); let called = false;
    const connector = createMetaConnection({ env: { ...env, ...patch }, db, fetchImpl: async () => { called = true; }, now: () => now });
    const config = connector.publicConfig();
    assert.equal(config.configured, false); assert.ok(config.reason);
    assert.equal(JSON.stringify(config).includes(env.META_APP_SECRET), false);
    await assert.rejects(connector.begin(profile), error => error.status === 503);
    assert.equal(called, false);
  }
});

test('successful coexistence verifies scoped assets, encrypts the token, pauses sends and subscribes only its own app', async () => {
  const db = database(); const graph = metaFetch();
  const connector = createMetaConnection({ env, db, ...graph, now: () => now });
  const start = await connector.begin(profile);
  assert.equal(Date.parse(start.expiresAt) - now, 300_000);
  assert.equal(connector.publicConfig().phoneNumberId, env.META_PHONE_NUMBER_ID);
  const result = await connector.complete(profile, input(start.nonce));
  assert.equal(result.connected, true); assert.equal(result.mode, 'observe'); assert.equal(result.onBusinessApp, true);
  assert.equal(JSON.stringify(result).includes(newToken), false);
  const saved = db.value(recordPath);
  assert.equal(saved.status, 'connected'); assert.equal(saved.token.algorithm, 'aes-256-gcm');
  assert.equal(JSON.stringify(saved).includes(newToken), false);
  assert.equal(db.value(root).whatsappChannel.mode, 'observe');
  assert.deepEqual(db.value(root).whatsappConnection, {
    status: 'connected', phoneNumberId: result.phoneNumberId, wabaId: result.wabaId,
    displayPhoneNumber: result.displayPhoneNumber, expiresAt: result.expiresAt,
  });
  assert.notEqual(db.value(root).whatsappChannel.generation, 'old');
  assert.equal(await connector.getAccessToken(), newToken);
  assert.equal(await connector.getAccessToken(), newToken);
  assert.equal(db.reads.filter(path => path === recordPath).length, 1, 'Decryption result is briefly reused.');
  assert.equal(graph.calls.filter(call => call.options.method === 'POST').length, 1);
  assert.ok(graph.calls.every(call => !/\/register|\/deregister/.test(call.url.pathname)));
  assert.ok(graph.calls.every(call => call.options.method !== 'DELETE'));
  const activated = createMetaConnection({ env: { ...env, META_CHANNEL_MODE: 'active' }, db, ...graph, now: () => now });
  assert.equal(activated.publicConfig().configured, false, 'Activation disables a new onboarding flow.');
  assert.equal(await activated.getAccessToken(), newToken, 'The verified connection remains usable after coordinated activation.');
  await assert.rejects(activated.begin(profile), error => error.status === 503);
  await assert.rejects(connector.complete(profile, input(start.nonce)), error => error.status === 409);
  assert.equal(graph.calls.length, 5, 'A replay never exchanges the Meta code again.');
});

test('nonce is bound to the administrator session, expires after five minutes, and unauthorized profiles cannot begin', async () => {
  const db = database(); const graph = metaFetch(); let time = now;
  const connector = createMetaConnection({ env, db, ...graph, now: () => time });
  await assert.rejects(connector.begin({ ...profile, role: 'agent' }), error => error.status === 403);
  await assert.rejects(connector.begin({ ...profile, sessionId: undefined }), error => error.status === 403);
  const start = await connector.begin(profile);
  await assert.rejects(connector.complete({ ...profile, sessionId: 'b'.repeat(64) }, input(start.nonce)), error => error.status === 409);
  time += 300_001;
  await assert.rejects(connector.complete(profile, input(start.nonce)), error => error.status === 409);
  assert.equal(graph.calls.length, 0);
});

test('begin and nonce consumption require a current active administrator and registered unexpired session', async () => {
  const userPath = root + '/users/' + profile.id;
  const sessionPath = root + '/sessions/' + profile.sessionId;
  const mutations = [
    db => db.write(userPath, { ...db.value(userPath), active: false }),
    db => db.write(userPath, { ...db.value(userPath), role: 'agent' }),
    db => db.write(userPath, { ...db.value(userPath), mustChangePassword: true }),
    db => db.remove(sessionPath),
    db => db.write(sessionPath, { userId: profile.id, expiresAt: new Date(now - 1).toISOString() }),
    db => db.write(sessionPath, { userId: 'another-user', expiresAt: new Date(now + 60_000).toISOString() }),
  ];
  for (const phase of ['begin', 'consume']) {
    for (const revoke of mutations) {
      const db = database(); const graph = metaFetch();
      const connector = createMetaConnection({ env, db, ...graph, now: () => now });
      const attempt = phase === 'consume' ? await connector.begin(profile) : null;
      await revoke(db);
      await assert.rejects(phase === 'begin' ? connector.begin(profile) : connector.complete(profile, input(attempt.nonce)), error => error.status === 403);
      assert.equal(graph.calls.length, 0, 'A revoked session never exchanges a Meta code.');
      assert.equal(db.value(recordPath), undefined);
    }
  }
});

test('logout or administrative access revocation during Graph verification prevents token persistence and subscription', async () => {
  const userPath = root + '/users/' + profile.id;
  for (const change of ['logout', 'deactivate', 'demote']) {
    const db = database(); const graph = metaFetch();
    const connector = createMetaConnection({ env, db, now: () => now, fetchImpl: async (url, options) => {
      const response = await graph.fetchImpl(url, options);
      if (new URL(url).pathname.endsWith('/' + env.META_PHONE_NUMBER_ID)) {
        if (change === 'logout') await db.remove(root + '/sessions/' + profile.sessionId);
        else await db.write(userPath, { ...db.value(userPath), ...(change === 'deactivate' ? { active: false } : { role: 'agent' }) });
      }
      return response;
    } });
    const attempt = await connector.begin(profile);
    await assert.rejects(connector.complete(profile, input(attempt.nonce)), error => error.status === 403);
    assert.equal(db.value(recordPath), undefined, 'A stale authenticated profile cannot save a protected credential.');
    assert.equal(db.value(root).whatsappChannel.generation, 'old', 'The previous channel configuration is preserved.');
    assert.equal(graph.calls.some(call => call.url.pathname.endsWith('/subscribed_apps')), false);
    assert.equal(await connector.getAccessToken(), env.META_ACCESS_TOKEN);
  }
});

test('wrong assets and non-coexistence events cannot exchange a code', async () => {
  const db = database(); const graph = metaFetch();
  const connector = createMetaConnection({ env, db, ...graph, now: () => now });
  const start = await connector.begin(profile);
  for (const patch of [{ wabaId: '999' }, { phoneNumberId: '999' }, { event: 'FINISH' }]) {
    await assert.rejects(connector.complete(profile, { ...input(start.nonce), ...patch }), error => error.status === 400);
  }
  assert.equal(graph.calls.length, 0);
  assert.equal(db.value(recordPath), undefined);
});

test('token app, scopes, lifetime, phone ownership and Business app status are checked before persistence', async () => {
  for (const options of [{ appId: '999' }, { permissions: ['whatsapp_business_management'] }, { expiresAt: 0 },
    { expiresAt: Math.floor(now / 1000) + 62 * 86_400 }, { phoneInWaba: false }, { onBusinessApp: false }]) {
    const db = database(); const graph = metaFetch(options);
    const connector = createMetaConnection({ env, db, ...graph, now: () => now });
    const start = await connector.begin(profile);
    await assert.rejects(connector.complete(profile, input(start.nonce)), error => [409, 502].includes(error.status));
    assert.equal(db.value(recordPath), undefined);
    assert.equal(db.value(root).whatsappChannel.mode, 'active', 'An unverified result cannot overwrite the existing connection.');
    assert.equal(graph.calls.some(call => call.url.pathname.endsWith('/subscribed_apps')), false);
    await assert.rejects(connector.complete(profile, input(start.nonce)), error => error.status === 409);
  }
});

test('subscription failure and tampered ciphertext fail closed without falling back to an older env token', async () => {
  const db = database(); const graph = metaFetch({ subscribe: false });
  const connector = createMetaConnection({ env, db, ...graph, now: () => now });
  assert.equal(await connector.getAccessToken(), env.META_ACCESS_TOKEN);
  const start = await connector.begin(profile);
  await assert.rejects(connector.complete(profile, input(start.nonce)), error => error.status === 502);
  assert.equal(db.value(recordPath).status, 'error');
  assert.equal(db.value(root).whatsappChannel.mode, 'observe');
  await assert.rejects(connector.getAccessToken(), error => error.status === 503);
  const broken = db.value(recordPath); broken.status = 'connected'; broken.token.tag = Buffer.alloc(16).toString('base64');
  await db.write(recordPath, broken);
  const reloaded = createMetaConnection({ env, db, ...graph, now: () => now });
  await assert.rejects(reloaded.getAccessToken(), error => error.status === 503);
});

test('Meta error bodies and credentials never become public error messages', async () => {
  const db = database(); const graph = metaFetch({ fail: true });
  const connector = createMetaConnection({ env, db, ...graph, now: () => now });
  const start = await connector.begin(profile);
  await assert.rejects(connector.complete(profile, input(start.nonce)), error => error.status === 502
    && !error.message.includes(newToken) && !error.message.includes(env.META_APP_SECRET) && !error.message.includes('FAKE_EXCHANGE_CODE'));
});

function fakeWindow(login) {
  const listeners = new Set();
  return { FB: { init(config) { assert.equal(config.autoLogAppEvents, false); assert.equal(config.xfbml, false); }, login },
    addEventListener(name, listener) { assert.equal(name, 'message'); listeners.add(listener); },
    removeEventListener(name, listener) { assert.equal(name, 'message'); listeners.delete(listener); },
    send(origin, event, data = { waba_id: env.META_WABA_ID }) {
      const message = { origin, data: JSON.stringify({ type: 'WA_EMBEDDED_SIGNUP', event, data }) };
      for (const listener of listeners) listener(message);
    }, count: () => listeners.size };
}

test('client starts Embedded Signup v5 and accepts the verified assets before or after the authorization code', async () => {
  const previousWindow = globalThis.window;
  try {
    for (const order of ['event-first', 'code-first']) {
      let submitted;
      const ui = fakeWindow((callback, options) => {
        assert.deepEqual(options.extras, { version: 'v5' });
        const data = order === 'event-first' ? {
          messaging_account_ids: [env.META_WABA_ID], phone_number_id: env.META_PHONE_NUMBER_ID, is_on_biz_app: true,
        } : { waba_id: env.META_WABA_ID };
        const finish = () => ui.send('https://www.facebook.com', 'FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING', data);
        if (order === 'event-first') finish();
        callback({ authResponse: { code: 'FAKE_CLIENT_EXCHANGE_CODE' } });
        if (order === 'code-first') finish();
      });
      globalThis.window = ui;
      const result = await connectMetaBusiness({ config: createMetaConnection({ env, db: database() }).publicConfig(),
        begin: async () => ({ nonce: 'a'.repeat(64), expiresAt: new Date(Date.now() + 300_000).toISOString() }), complete: async data => { submitted = data; return { connected: true }; } });
      assert.equal(result.connected, true); assert.equal(submitted.phoneNumberId, env.META_PHONE_NUMBER_ID);
      assert.equal(submitted.wabaId, env.META_WABA_ID);
      assert.equal(ui.count(), 0, 'Completion removes the message listener.');
    }
  } finally { globalThis.window = previousWindow; }
});

test('client v5 rejects unrelated Messaging accounts, another phone and the non-coexistence flow before completion', async () => {
  const previousWindow = globalThis.window;
  const expected = { messaging_account_ids: [env.META_WABA_ID], phone_number_id: env.META_PHONE_NUMBER_ID, is_on_biz_app: true };
  try {
    for (const [event, data] of [
      ['FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING', { ...expected, messaging_account_ids: ['999'] }],
      ['FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING', { ...expected, phone_number_id: '999' }],
      ['FINISH', { ...expected, is_on_biz_app: false }],
    ]) {
      const ui = fakeWindow(callback => {
        callback({ authResponse: { code: 'FAKE_CLIENT_EXCHANGE_CODE' } });
        ui.send('https://www.facebook.com', event, data);
      });
      globalThis.window = ui;
      let submitted = false;
      await assert.rejects(connectMetaBusiness({ config: createMetaConnection({ env, db: database() }).publicConfig(),
        begin: async () => ({ nonce: 'a'.repeat(64), expiresAt: new Date(Date.now() + 300_000).toISOString() }),
        complete: async () => { submitted = true; },
      }));
      assert.equal(submitted, false);
      assert.equal(ui.count(), 0);
    }
  } finally { globalThis.window = previousWindow; }
});

test('client rejects spoofed Facebook origins, handles cancellation and removes listeners', async () => {
  const previousWindow = globalThis.window; let submits = 0;
  try {
    const ui = fakeWindow(callback => {
      ui.send('https://evilfacebook.com', 'FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING');
      ui.send('https://www.facebook.com.evil.test', 'FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING');
      callback({ authResponse: { code: 'FAKE_CLIENT_EXCHANGE_CODE' } });
      ui.send('https://www.facebook.com', 'CANCEL');
    });
    globalThis.window = ui;
    await assert.rejects(connectMetaBusiness({ config: createMetaConnection({ env, db: database() }).publicConfig(),
      begin: async () => ({ nonce: 'a'.repeat(64), expiresAt: new Date(Date.now() + 300_000).toISOString() }), complete: async () => { submits++; } }), /cancelada/i);
    assert.equal(submits, 0); assert.equal(ui.count(), 0);
  } finally { globalThis.window = previousWindow; }
});

test('prepared connection opens FB.login synchronously on the second click and cannot be launched twice', async () => {
  const previousWindow = globalThis.window;
  let inClick = false; let logins = 0;
  try {
    const ui = fakeWindow(callback => {
      assert.equal(inClick, true, 'SDK login must be called before the click handler returns.');
      logins++;
      callback({ authResponse: { code: 'FAKE_SECOND_CLICK_CODE' } });
      ui.send('https://www.facebook.com', 'FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING');
    });
    globalThis.window = ui;
    const prepared = await prepareMetaBusiness({ config: createMetaConnection({ env, db: database() }).publicConfig(),
      begin: async () => ({ nonce: 'a'.repeat(64), expiresAt: new Date(Date.now() + 300_000).toISOString() }), complete: async () => ({ connected: true }) });
    assert.equal(logins, 0, 'Preparing never opens a popup.');
    inClick = true;
    const pending = prepared.launch();
    inClick = false;
    assert.equal(logins, 1);
    assert.equal((await pending).connected, true);
    assert.throws(() => prepared.launch(), /já foi aberta/);
    assert.equal(ui.count(), 0);
  } finally { globalThis.window = previousWindow; }
});
