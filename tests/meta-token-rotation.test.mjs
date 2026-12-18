import assert from 'node:assert/strict';
import test from 'node:test';
import { createMetaTokenRotation } from '../server/meta-token-rotation.mjs';

const day = 86_400_000;
const clock = Date.UTC(2026, 11, 18);
const oldToken = 'local-example-system-token-before';
const newToken = 'local-example-system-token-after';
const scopes = ['whatsapp_business_management', 'whatsapp_business_messaging'];
const config = {
  META_TOKEN_ROTATION_ENABLED: 'true',
  META_SYSTEM_TOKEN_ENCRYPTION_KEY: Buffer.alloc(32, 5).toString('base64'),
  META_APP_ID: '123',
  META_APP_SECRET: 'local-secret',
  META_SYSTEM_USER_APP_SCOPED_ID: '234',
  META_GRAPH_API_VERSION: 'v27.0',
  META_WABA_ID: '345',
  META_PHONE_NUMBER_ID: '456',
  META_ACCESS_TOKEN: oldToken,
  META_TOKEN_EXPIRES_AT: new Date(clock + 35 * day).toISOString(),
};

function fixture() {
  let saved;
  let tail = Promise.resolve();
  const snapshot = () => ({ data: () => structuredClone(saved) });
  return {
    doc: () => ({ get: async () => snapshot() }),
    snapshot,
    runTransaction(callback) {
      const run = tail.then(async () => {
        let next = saved;
        const result = await callback({
          get: async () => snapshot(),
          set(_ref, value, { merge } = {}) { next = merge ? { ...next, ...value } : value; },
        });
        saved = next;
        return result;
      });
      tail = run.catch(() => {});
      return run;
    },
  };
}

function provider(fetchImpl, db) {
  return createMetaTokenRotation({ env: config, db, now: () => clock, fetchImpl, logger: { info() {}, error() {} } });
}

function graph({ differentAssets = false } = {}) {
  let rotations = 0;
  return {
    rotations: () => rotations,
    fetchImpl(input) {
      const url = new URL(input);
      if (url.pathname.endsWith('/oauth/access_token')) {
        rotations++;
        assert.equal(url.searchParams.get('set_token_expires_in_60_days'), 'true');
        assert.equal(url.searchParams.get('fb_exchange_token'), oldToken);
        return Promise.resolve(Response.json({ access_token: newToken }));
      }
      const renewed = url.searchParams.get('input_token') === newToken;
      return Promise.resolve(Response.json({ data: {
        is_valid: true, type: 'SYSTEM_USER', app_id: '123', user_id: '234', scopes,
        granular_scopes: [{ scope: scopes[0], target_ids: [renewed && differentAssets ? '789' : '345'] }],
        expires_at: (clock + (renewed ? 60 : 35) * day) / 1000,
      } }));
    },
  };
}

test('one instance rotates the restricted token and another instance can restore the encrypted replacement', async () => {
  const db = fixture();
  const { fetchImpl, rotations } = graph();
  const one = provider(fetchImpl, db);
  const two = provider(fetchImpl, db);
  assert.equal(await one.getAccessToken(), oldToken);
  assert.deepEqual((await Promise.all([one.check(), two.check()])).sort(), [false, true]);
  assert.equal(rotations(), 1);
  assert.equal(db.snapshot().data().expiresAt, clock + 60 * day);
  assert.equal(JSON.stringify(db.snapshot().data()).includes(newToken), false);
  assert.equal(await provider(fetchImpl, db).getAccessToken(), newToken);
  assert.equal(await one.check(), false);
  assert.equal(rotations(), 1);
});

test('a token covering different assets is rejected and the preceding token remains available', async () => {
  const db = fixture();
  const { fetchImpl } = graph({ differentAssets: true });
  const rotation = provider(fetchImpl, db);
  assert.equal(await rotation.check(), false);
  assert.equal(await rotation.getAccessToken(), oldToken);
  assert.equal(db.snapshot().data().leaseUntil, 0);
  assert.equal(db.snapshot().data().token, undefined);
});
