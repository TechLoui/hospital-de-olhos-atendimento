import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID } from 'node:crypto';

const rootPath = 'hospitalOperations/main';
const numericId = /^\d{1,30}$/;
const tokenPattern = /^[\x21-\x7e]{20,4096}$/;
const sessionPattern = /^[a-f0-9]{64}$/;
const finishEvent = 'FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING';
const scopes = ['whatsapp_business_management', 'whatsapp_business_messaging'];
const sha = value => createHash('sha256').update(value).digest('hex');
const iso = value => new Date(value).toISOString();

export class MetaConnectionError extends Error {
  constructor(status, message) { super(message); this.name = 'MetaConnectionError'; this.status = status; }
}

function administrator(profile) {
  if (!profile || profile.role !== 'admin' || profile.active === false || profile.mustChangePassword
    || typeof profile.id !== 'string' || !profile.id || !sessionPattern.test(profile.sessionId ?? '')) {
    throw new MetaConnectionError(403, 'Somente um administrador autenticado pode conectar o WhatsApp.');
  }
}

export function encryptionKey(value) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9+/]{43}=$/.test(value)) return null;
  const decoded = Buffer.from(value, 'base64');
  return decoded.length === 32 && decoded.toString('base64') === value ? decoded : null;
}

export function encrypt(value, key, additionalData) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(additionalData));
  const ciphertext = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
  return { algorithm: 'aes-256-gcm', iv: iv.toString('base64'), ciphertext: ciphertext.toString('base64'), tag: cipher.getAuthTag().toString('base64') };
}

export function decrypt(value, key, additionalData) {
  if (!key || value?.algorithm !== 'aes-256-gcm' || typeof value.iv !== 'string'
    || typeof value.ciphertext !== 'string' || typeof value.tag !== 'string'
    || value.ciphertext.length > 6000) throw new Error('Invalid encrypted connection');
  const iv = Buffer.from(value.iv, 'base64');
  const tag = Buffer.from(value.tag, 'base64');
  if (iv.length !== 12 || tag.length !== 16) throw new Error('Invalid encrypted connection');
  const decipher = createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAAD(Buffer.from(additionalData));
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(Buffer.from(value.ciphertext, 'base64')), decipher.final()]).toString('utf8');
}

export async function boundedJson(response) {
  const length = response.headers.get('content-length');
  if (length !== null && (!/^\d+$/.test(length) || Number(length) > 65_536)) {
    await response.body?.cancel(); throw new Error('Invalid Meta response');
  }
  const reader = response.body?.getReader();
  if (!reader) throw new Error('Invalid Meta response');
  const chunks = []; let size = 0;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > 65_536) { await reader.cancel(); throw new Error('Invalid Meta response'); }
    chunks.push(Buffer.from(value));
  }
  return JSON.parse(Buffer.concat(chunks, size).toString('utf8'));
}

/** Official Embedded Signup only. The endpoint never registers/deletes a phone,
 * exposes a credential to the browser, or changes the existing provider. */
export function createMetaConnection({ env = {}, db, fetchImpl = globalThis.fetch, now = Date.now } = {}) {
  const appId = env.META_APP_ID ?? '';
  const configId = env.META_EMBEDDED_SIGNUP_CONFIG_ID ?? '';
  const graphVersion = env.META_GRAPH_API_VERSION ?? '';
  const wabaId = env.META_WABA_ID ?? '';
  const phoneNumberId = env.META_PHONE_NUMBER_ID ?? '';
  const key = encryptionKey(env.META_CONNECTION_ENCRYPTION_KEY);
  const additionalData = `hospital-whatsapp:${appId}:${wabaId}:${phoneNumberId}`;
  const root = db?.doc(rootPath);
  const connection = db?.doc(rootPath + '/whatsappConnections/current');
  const attempts = root?.collection('whatsappConnectionAttempts');
  let tokenCache;

  function publicConfig() {
    let reason;
    if (env.META_EMBEDDED_SIGNUP_ENABLED !== 'true') reason = 'A conexão pelo WhatsApp Business ainda precisa ser habilitada na configuração do serviço.';
    else if (env.META_EMBEDDED_SIGNUP_APPROVED !== 'true') reason = 'Confirme a habilitação do app para Embedded Signup na Meta e os domínios autorizados.';
    else if (env.META_CHANNEL_MODE !== 'observe') reason = 'Coloque o canal em observação no servidor antes de conectar o WhatsApp Business.';
    else if (!numericId.test(appId) || !numericId.test(configId) || !/^v\d{1,3}\.\d{1,2}$/.test(graphVersion)
      || !tokenPattern.test(env.META_APP_SECRET ?? '') || !numericId.test(wabaId) || !numericId.test(phoneNumberId)) {
      reason = 'A configuração oficial da Meta está incompleta. Informe o app e a configuração de Embedded Signup no servidor.';
    } else if (!key) reason = 'Configure a chave privada de proteção da conexão no servidor.';
    else if (!db || typeof fetchImpl !== 'function') reason = 'O serviço de conexão do WhatsApp está indisponível.';
    return { configured: !reason, appId: numericId.test(appId) ? appId : null,
      configId: numericId.test(configId) ? configId : null, graphVersion: /^v\d{1,3}\.\d{1,2}$/.test(graphVersion) ? graphVersion : null,
      phoneNumberId: numericId.test(phoneNumberId) ? phoneNumberId : null, wabaId: numericId.test(wabaId) ? wabaId : null,
      reason: reason ?? null };
  }

  function configured() {
    const config = publicConfig();
    if (!config.configured) throw new MetaConnectionError(503, config.reason);
  }

  async function authenticated(transaction, profile) {
    administrator(profile);
    const [actorSnapshot, sessionSnapshot] = await Promise.all([
      transaction.get(root.collection('users').doc(profile.id)),
      transaction.get(root.collection('sessions').doc(profile.sessionId)),
    ]);
    const actor = actorSnapshot.data(); const session = sessionSnapshot.data();
    if (actor?.active !== true || actor.role !== 'admin' || actor.mustChangePassword || !session
      || session.userId !== profile.id || !(session.expiresAt > iso(now()))) {
      throw new MetaConnectionError(403, 'Entre novamente com uma conta administrativa para conectar o WhatsApp.');
    }
  }

  async function begin(profile) {
    administrator(profile); configured();
    const nonce = randomBytes(32).toString('hex');
    const createdAt = iso(now()); const expiresAt = iso(now() + 300_000);
    await db.runTransaction(async transaction => {
      await authenticated(transaction, profile);
      transaction.set(attempts.doc(sha(nonce)), { profileId: profile.id, sessionId: profile.sessionId, createdAt, expiresAt, consumed: false });
    });
    return { nonce, expiresAt };
  }

  async function complete(profile, input) {
    administrator(profile); configured();
    if (!input || !/^[a-f0-9]{64}$/.test(input.nonce ?? '') || typeof input.code !== 'string'
      || input.code.length < 8 || input.code.length > 4096 || /[\u0000-\u0020\u007f]/.test(input.code)
      || input.event !== finishEvent || input.wabaId !== wabaId || input.phoneNumberId !== phoneNumberId) {
      throw new MetaConnectionError(400, 'Conclua a conexão do número autorizado na janela oficial da Meta.');
    }
    // The nonce is consumed atomically before credentials are exchanged. A
    // retry must start a fresh flow; concurrent replays cannot reuse the code.
    await db.runTransaction(async transaction => {
      const ref = attempts.doc(sha(input.nonce));
      const [attempt] = await Promise.all([transaction.get(ref), authenticated(transaction, profile)]);
      const saved = attempt.data();
      if (!saved || saved.consumed || saved.profileId !== profile.id || saved.sessionId !== profile.sessionId || !(saved.expiresAt > iso(now()))) {
        throw new MetaConnectionError(409, 'Esta tentativa expirou ou já foi utilizada. Inicie a conexão novamente.');
      }
      transaction.update(ref, { consumed: true, consumedAt: iso(now()) });
    });
    const deadline = Date.now() + 30_000;
    async function graph(path, { method = 'GET', params, accessToken } = {}) {
      const url = new URL(`https://graph.facebook.com/${graphVersion}/${path}`);
      if (params) for (const [name, value] of Object.entries(params)) url.searchParams.set(name, value);
      const remaining = deadline - Date.now();
      if (remaining <= 0) throw new Error('Meta timeout');
      const response = await fetchImpl(url.href, { method, redirect: 'error', signal: AbortSignal.timeout(Math.min(10_000, remaining)),
        headers: { Accept: 'application/json', ...(accessToken && { Authorization: `Bearer ${accessToken}` }) } });
      if (!response.ok) { await response.body?.cancel(); throw new Error('Meta request rejected'); }
      return boundedJson(response);
    }
    let persisted = false;
    const connectionId = randomUUID();
    async function finishConnection(status, summary) {
      return db.runTransaction(async transaction => {
        const [metadataSnapshot, connectionSnapshot] = await Promise.all([transaction.get(root), transaction.get(connection)]);
        const metadata = metadataSnapshot.data();
        if (!Number.isSafeInteger(metadata?.revision) || connectionSnapshot.data()?.connectionId !== connectionId) return false;
        const at = iso(now());
        transaction.update(connection, { status, ...(status === 'connected' ? { connectedAt: at } : { failedAt: at }) });
        transaction.update(root, { whatsappConnection: { status, ...summary }, revision: metadata.revision + 1 });
        return true;
      });
    }
    try {
      const exchange = await graph('oauth/access_token', { params: { client_id: appId, client_secret: env.META_APP_SECRET, code: input.code } });
      const accessToken = exchange.access_token;
      if (!tokenPattern.test(accessToken ?? '')) throw new Error('Invalid token exchange');
      const debug = (await graph('debug_token', { params: { input_token: accessToken }, accessToken: appId + '|' + env.META_APP_SECRET })).data;
      const expiresAtSeconds = Number(debug?.expires_at);
      if (debug?.is_valid !== true || String(debug?.app_id) !== appId || !Array.isArray(debug.scopes)
        || !scopes.every(scope => debug.scopes.includes(scope)) || !Number.isSafeInteger(expiresAtSeconds)
        || expiresAtSeconds * 1000 <= now() || expiresAtSeconds * 1000 > now() + 61 * 86_400_000) throw new Error('Invalid app or token permissions');
      const phones = await graph(wabaId + '/phone_numbers', { params: { fields: 'id' }, accessToken });
      if (!Array.isArray(phones.data) || !phones.data.some(phone => phone.id === phoneNumberId)) throw new Error('Phone not in permitted WABA');
      const phone = await graph(phoneNumberId, { params: { fields: 'id,display_phone_number,platform_type,is_on_biz_app' }, accessToken });
      if (phone.id !== phoneNumberId || phone.platform_type !== 'CLOUD_API' || phone.is_on_biz_app !== true) {
        throw new MetaConnectionError(409, 'A Meta ainda não confirmou este número no WhatsApp Business e na API. A conexão anterior foi preservada.');
      }
      const displayPhoneNumber = typeof phone.display_phone_number === 'string' ? phone.display_phone_number.slice(0, 40) : null;
      const record = {
        connectionId, appId, wabaId, phoneNumberId, status: 'verified',
        token: encrypt(accessToken, key, additionalData), expiresAt: iso(expiresAtSeconds * 1000),
        verifiedAt: iso(now()), verifiedBy: profile.id, onBusinessApp: true,
      };
      await db.runTransaction(async transaction => {
        const [metadataSnapshot] = await Promise.all([transaction.get(root), authenticated(transaction, profile)]);
        const metadata = metadataSnapshot.data();
        if (!Number.isSafeInteger(metadata?.revision)) throw new Error('Operation not initialized');
        transaction.set(connection, record);
        transaction.update(root, { revision: metadata.revision + 1,
          whatsappConnection: { status: 'verifying' },
          whatsappChannel: { mode: 'observe', generation: randomUUID(), changedAt: iso(now()) } });
      });
      persisted = true; tokenCache = undefined;
      const subscribed = await graph(wabaId + '/subscribed_apps', { method: 'POST', accessToken });
      if (subscribed.success !== true) throw new Error('WABA subscription rejected');
      if (!await finishConnection('connected', { phoneNumberId, wabaId, displayPhoneNumber, expiresAt: record.expiresAt })) {
        throw new MetaConnectionError(409, 'Outra tentativa de conexão foi registrada. Confira o estado do canal.');
      }
      return { connected: true, mode: 'observe', onBusinessApp: true, phoneNumberId, wabaId,
        displayPhoneNumber, expiresAt: record.expiresAt };
    } catch (error) {
      tokenCache = undefined;
      if (persisted) await finishConnection('error').catch(() => {});
      if (error instanceof MetaConnectionError) throw error;
      throw new MetaConnectionError(502, 'Não foi possível concluir a conexão na Meta. Confira as permissões do app e tente novamente.');
    }
  }

  async function getAccessToken() {
    if (tokenCache?.until > now()) return tokenCache.value;
    if (!connection) {
      if (tokenPattern.test(env.META_ACCESS_TOKEN ?? '')) return env.META_ACCESS_TOKEN;
      throw new MetaConnectionError(503, 'O WhatsApp ainda não está conectado.');
    }
    try {
      const saved = (await connection.get()).data();
      if (!saved) {
        if (tokenPattern.test(env.META_ACCESS_TOKEN ?? '')) {
          tokenCache = { until: now() + 30_000, value: env.META_ACCESS_TOKEN };
          return env.META_ACCESS_TOKEN;
        }
        throw new Error('Missing connection');
      }
      if (saved.status !== 'connected' || saved.appId !== appId || saved.wabaId !== wabaId
        || saved.phoneNumberId !== phoneNumberId || !(Date.parse(saved.expiresAt) > now())) throw new Error('Unavailable connection');
      const value = decrypt(saved.token, key, additionalData);
      if (!tokenPattern.test(value)) throw new Error('Invalid token');
      tokenCache = { until: Math.min(now() + 30_000, Date.parse(saved.expiresAt)), value };
      return value;
    } catch {
      // A stored connection must never silently fall back to an older token.
      throw new MetaConnectionError(503, 'A credencial protegida do WhatsApp está indisponível. Revise a conexão.');
    }
  }

  return { publicConfig, begin, complete, getAccessToken };
}
