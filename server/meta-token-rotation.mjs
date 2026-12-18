import { randomUUID } from 'node:crypto';
import { boundedJson, decrypt, encrypt, encryptionKey } from './meta-connection.mjs';

const DAY = 86_400_000;
const tokenPattern = /^[\x21-\x7e]{20,4096}$/;
const requiredScopes = ['whatsapp_business_management', 'whatsapp_business_messaging'];

function tokenScope(debug) {
  return JSON.stringify([
    [...(debug.scopes ?? [])].sort(),
    (debug.granular_scopes ?? []).map(item => [item.scope, [...(item.target_ids ?? [])].sort()]).sort(),
  ]);
}

/** Rotate the production system user's token in place, preserving its scope and
 * keeping the preceding token usable while the replacement is verified. */
export function createMetaTokenRotation({ env, db, now = Date.now, fetchImpl = globalThis.fetch, logger = console }) {
  if (env.META_TOKEN_ROTATION_ENABLED !== 'true') return undefined;
  const { META_APP_ID: appId, META_APP_SECRET: secret, META_SYSTEM_USER_APP_SCOPED_ID: systemId,
    META_GRAPH_API_VERSION: version, META_WABA_ID: wabaId, META_PHONE_NUMBER_ID: phoneId } = env;
  const key = encryptionKey(env.META_SYSTEM_TOKEN_ENCRYPTION_KEY);
  const seed = { value: env.META_ACCESS_TOKEN, expiresAt: Date.parse(env.META_TOKEN_EXPIRES_AT) };
  if (!key || !tokenPattern.test(seed.value ?? '') || !Number.isFinite(seed.expiresAt)
    || ![appId, systemId, wabaId, phoneId].every(value => /^\d+$/.test(value ?? ''))
    || !secret || !/^v\d+\.\d+$/.test(version ?? '')) {
    throw new Error('Configure a credencial e a chave privada de renovação da Meta.');
  }
  const record = db.doc('hospitalOperations/main/whatsappConnections/systemToken');
  const binding = `hospital-system-token:${appId}:${systemId}:${wabaId}:${phoneId}`;
  let cache;
  let timer;
  let inFlight;

  function newest(saved) {
    if (saved?.expiresAt > seed.expiresAt) {
      const value = decrypt(saved.token, key, binding);
      if (!tokenPattern.test(value)) throw new Error('Credencial de renovação inválida.');
      return { value, expiresAt: saved.expiresAt };
    }
    return seed;
  }

  async function getAccessToken() {
    if (!(cache?.until > now()) || !(cache.expiresAt > now())) {
      try {
        cache = { ...newest((await record.get()).data()), until: now() + 30_000 };
      } catch {
        if (!(cache?.expiresAt > now())) cache = { ...seed, until: now() + 5_000 };
      }
    }
    if (!(cache.expiresAt > now())) throw new Error('A credencial da Meta expirou.');
    return cache.value;
  }

  async function graph(path, params, bearer) {
    const url = new URL(`https://graph.facebook.com/${version}/${path}`);
    for (const [name, value] of Object.entries(params)) url.searchParams.set(name, value);
    const response = await fetchImpl(url.href, { redirect: 'error', signal: AbortSignal.timeout(10_000),
      headers: bearer ? { Authorization: `Bearer ${bearer}` } : {} });
    if (!response.ok) {
      await response.body?.cancel();
      throw new Error(`A Meta recusou a consulta de renovação (HTTP ${response.status}).`);
    }
    return boundedJson(response);
  }

  async function inspect(token) {
    const { data } = await graph('debug_token', { input_token: token }, `${appId}|${secret}`);
    if (!data?.is_valid || data.type !== 'SYSTEM_USER' || String(data.app_id) !== appId || String(data.user_id) !== systemId
      || !Array.isArray(data.scopes) || !requiredScopes.every(scope => data.scopes.includes(scope))
      || !(data.expires_at * 1000 > now())) throw new Error('A Meta não confirmou a credencial do usuário de sistema.');
    return data;
  }

  async function rotate() {
    const leaseId = randomUUID();
    const current = await db.runTransaction(async transaction => {
      const saved = (await transaction.get(record)).data();
      const active = newest(saved);
      if (saved?.leaseUntil > now() || active.expiresAt - now() > 40 * DAY) return null;
      transaction.set(record, { leaseId, leaseUntil: now() + 60_000 }, { merge: true });
      return active;
    });
    if (!current) return false;
    try {
      const previous = await inspect(current.value);
      const result = await graph('oauth/access_token', { grant_type: 'fb_exchange_token', client_id: appId,
        client_secret: secret, set_token_expires_in_60_days: 'true', fb_exchange_token: current.value });
      if (!tokenPattern.test(result.access_token ?? '')) throw new Error('A Meta não retornou a credencial renovada.');
      const renewed = await inspect(result.access_token);
      const expiresAt = renewed.expires_at * 1000;
      if (expiresAt <= current.expiresAt || expiresAt > now() + 61 * DAY || tokenScope(renewed) !== tokenScope(previous)) {
        throw new Error('A credencial renovada tem validade ou permissões divergentes.');
      }
      const saved = await db.runTransaction(async transaction => {
        if ((await transaction.get(record)).data()?.leaseId !== leaseId) return false;
        transaction.set(record, { token: encrypt(result.access_token, key, binding), expiresAt, rotatedAt: now() });
        return true;
      });
      if (saved) {
        cache = { value: result.access_token, expiresAt, until: now() + 30_000 };
        logger.info(`Credencial da Meta renovada. Validade até ${new Date(expiresAt).toISOString()}.`);
      }
      return saved;
    } finally {
      await db.runTransaction(async transaction => {
        if ((await transaction.get(record)).data()?.leaseId === leaseId) {
          transaction.set(record, { leaseUntil: 0, leaseId: null }, { merge: true });
        }
      });
    }
  }

  function check() {
    inFlight ??= rotate().catch(() => {
      logger.error('Falha ao renovar a credencial da Meta. Nova tentativa será feita automaticamente.');
      return false;
    }).finally(() => { inFlight = undefined; });
    return inFlight;
  }

  return {
    getAccessToken, check,
    start() {
      if (timer) return;
      void check();
      timer = setInterval(() => void check(), DAY / 2);
      timer.unref();
    },
    stop() { clearInterval(timer); timer = undefined; },
  };
}
