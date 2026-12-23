import { fileURLToPath, pathToFileURL } from 'node:url';
import { connectFirebase, createAccounts, HttpError } from './accounts.mjs';
import { createHospitalServer } from './http.mjs';
import { createStore } from './store.mjs';
import { createOutbox } from './outbox.mjs';
import { createWhatsAppClient, parseWebhook, verifyChallenge, verifySignature } from './whatsapp.mjs';
import { createClassifier, getAutomationCapabilities } from './automation.mjs';
import { createIntakeRouter } from './intake-routing.mjs';
import { createMetaConnection } from './meta-connection.mjs';
import { createMetaTokenRotation } from './meta-token-rotation.mjs';
import { createDeviceConnection, readDeviceConfig } from './whatsapp-device.mjs';
import { campaignInterval, createCampaigns } from './campaigns.mjs';

export function createWebhook(store, outbox, config) {
  const { verifyToken, appSecret, wabaId, phoneNumberId } = config;
  return async (req, res, url, readBody) => {
    if (req.method === 'GET') {
      const challenge = verifyChallenge(url.searchParams, verifyToken);
      if (challenge === null) throw new HttpError(403, 'Verificação recusada.');
      res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
      return res.end(challenge);
    }
    if (req.method !== 'POST') throw new HttpError(405, 'Método não permitido.');
    const raw = await readBody(req, 3 * 1024 * 1024);
    if (!verifySignature(raw, req.headers['x-hub-signature-256'], appSecret)) {
      throw new HttpError(403, 'Assinatura inválida.');
    }
    let events;
    try {
      events = parseWebhook(raw, { wabaId, phoneNumberId });
    } catch {
      throw new HttpError(400, 'Evento do WhatsApp inválido.');
    }
    for (const handover of events.handovers) {
      await store.act('system', {
        type: 'handover', phone: handover.phone, owned: handover.owned,
        externalAt: handover.at, externalMessageId: handover.id,
      });
    }
    for (const message of events.messages) {
      await store.act('system', {
        type: 'receive',
        recipient: message.from,
        phone: message.phone,
        name: message.name,
        text: message.text,
        optionId: message.optionId,
        externalAt: message.at,
        externalMessageId: message.id,
        ...(message.media && { media: message.media }),
      });
      outbox.wake?.();
    }
    for (const echo of events.echoes) {
      await store.act('system', {
        type: 'echo',
        recipient: echo.to,
        phone: echo.phone,
        text: echo.text,
        externalAt: echo.at,
        externalMessageId: echo.id,
      });
    }
    for (const event of events.statuses) await outbox.handleStatus(event);
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end('OK');
  };
}

export function readWhatsAppConfig(env) {
  const config = {
    appSecret: env.META_APP_SECRET,
    verifyToken: env.META_WEBHOOK_VERIFY_TOKEN,
    wabaId: env.META_WABA_ID,
    phoneNumberId: env.META_PHONE_NUMBER_ID,
    accessToken: env.META_ACCESS_TOKEN,
    apiVersion: env.META_GRAPH_API_VERSION,
  };
  const values = Object.values(config);
  if (values.every(value => !value)) return undefined;
  if (values.some(value => !value)) throw new Error('Complete todas as variáveis META_* ou deixe o canal desabilitado.');
  if (!/^\d+$/.test(config.wabaId) || !/^\d+$/.test(config.phoneNumberId) || config.verifyToken.length < 16) {
    throw new Error('Confira os identificadores do WhatsApp e o token de verificação do webhook.');
  }
  return config;
}

export function readChannelMode(env) {
  const mode = env.WHATSAPP_CHANNEL_MODE || (env.WHATSAPP_TRANSPORT === 'device' ? 'observe' : env.META_CHANNEL_MODE || 'active');
  if (!['active', 'observe'].includes(mode)) throw new Error('O modo do WhatsApp deve ser active ou observe.');
  return mode;
}

export function start(env = process.env) {
  const port = Number(env.PORT || 4174);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('PORT inválida.');
  const appOrigin = env.APP_ORIGIN || (env.FIREBASE_AUTH_EMULATOR_HOST ? `http://127.0.0.1:${port}` : '');
  const origin = new URL(appOrigin);
  const local = ['127.0.0.1', 'localhost', '[::1]'].includes(origin.hostname);
  if ((!local || env.RAILWAY_ENVIRONMENT) && origin.protocol !== 'https:') throw new Error('Defina APP_ORIGIN com a URL HTTPS do serviço.');
  if (origin.origin !== appOrigin || origin.username || origin.password) throw new Error('APP_ORIGIN deve conter somente esquema, host e porta.');
  const panelOrigin = env.PANEL_ORIGIN || undefined;
  if (panelOrigin) {
    const panel = new URL(panelOrigin);
    if (panel.protocol !== 'https:' || panel.origin !== panelOrigin || panelOrigin === appOrigin) {
      throw new Error('Defina PANEL_ORIGIN com a origem HTTPS da Hostinger, sem barra final.');
    }
  }

  const transport = env.WHATSAPP_TRANSPORT || 'meta';
  if (!['meta', 'device'].includes(transport)) throw new Error('WHATSAPP_TRANSPORT deve ser meta ou device.');
  const deviceTransport = transport === 'device';
  const deviceConfig = readDeviceConfig(env);
  const whatsapp = transport === 'meta' ? readWhatsAppConfig(env) : undefined;
  const channelMode = readChannelMode(env);
  const { auth, db } = connectFirebase(env);
  const classifier = createClassifier({ env });
  const metaConnection = transport === 'meta' ? createMetaConnection({ env, db }) : undefined;
  const tokenRotation = transport === 'meta' && env.META_EMBEDDED_SIGNUP_ENABLED !== 'true' ? createMetaTokenRotation({ env, db }) : undefined;
  const accessTokenProvider = env.META_EMBEDDED_SIGNUP_ENABLED === 'true' ? metaConnection?.getAccessToken : tokenRotation?.getAccessToken;
  const campaigns = transport === 'meta' ? createCampaigns({ env, db, getAccessToken: accessTokenProvider ?? (() => env.META_ACCESS_TOKEN) }) : undefined;
  const automaticIntakeReplies = env.WHATSAPP_AUTOMATIC_INTAKE_REPLIES !== 'false';
  const store = createStore(db, { classifier,
    routeIntake: env.WHATSAPP_INTAKE_ROUTING_ENABLED === 'true' ? createIntakeRouter(classifier) : undefined,
    automaticTyping: env.WHATSAPP_AUTOMATIC_TYPING === 'true',
    automaticIntakeReplies,
  });
  const accounts = createAccounts(auth, store, env);
  const mediaClient = whatsapp ? createWhatsAppClient({ ...whatsapp, accessTokenProvider }) : undefined;
  let deviceStatusUpdate = Promise.resolve();
  const device = deviceConfig ? createDeviceConnection({ ...deviceConfig,
    async onReceive(action) {
      if (!deviceTransport) return;
      await store.act('system', action);
      outbox?.wake();
    },
    onConnectionChange(connected) {
      if (!deviceTransport) return;
      if (connected) outbox?.wake();
      deviceStatusUpdate = deviceStatusUpdate.then(() => store.publishDeviceConnection(connected))
        .catch(() => console.error('Falha ao publicar o status do aparelho conectado.'));
    },
  }) : undefined;
  const sender = deviceTransport ? device.client : mediaClient;
  const outbox = sender ? createOutbox(db, sender, {
    campaignsEnabled: transport === 'meta' && env.WHATSAPP_CAMPAIGNS_ENABLED === 'true',
    campaignRoutingConfirmed: env.META_CAMPAIGNS_ROUTING_CONFIRMED === 'true',
    campaignIntervalMs: campaignInterval(env.WHATSAPP_CAMPAIGN_INTERVAL_SECONDS),
    available: deviceTransport ? device.connected : undefined,
    preferPhone: deviceTransport,
  }) : null;
  const webhook = whatsapp ? createWebhook(store, outbox, whatsapp) : undefined;
  let initialized = false;
  let healthCache;
  let healthPromise;
  async function ready() {
    if (!initialized) return false;
    if (healthCache?.until > Date.now()) return healthCache.ok;
    if (healthPromise) return healthPromise;
    healthPromise = db.doc('hospitalOperations/main').get().then(snapshot => {
      healthCache = { until: Date.now() + 15_000, ok: snapshot.exists };
      return snapshot.exists;
    }).catch(() => {
      healthCache = { until: Date.now() + 30_000, ok: false };
      return false;
    }).finally(() => { healthPromise = undefined; });
    return healthPromise;
  }
  const server = createHospitalServer({
    store,
    accounts,
    webhook,
    device,
    deviceTransport,
    appOrigin,
    panelOrigin,
    staticDirectory: fileURLToPath(new URL('../dist/', import.meta.url)),
    ready,
    wakeOutbox: () => outbox?.wake(),
    mediaClient,
    classifier,
    automationCapabilities: getAutomationCapabilities(env),
    automaticIntakeReplies,
    metaDisplayPhone: whatsapp && (env.META_DISPLAY_PHONE_NUMBER ?? '').trim(),
    metaConnection,
    campaigns,
  });
  const host = local && !env.RAILWAY_ENVIRONMENT ? '127.0.0.1' : '0.0.0.0';
  let stopping = false;
  let initializationTimer;
  let retryMs = 30_000;
  async function initializeChannel() {
    try {
      await store.configureChannelMode(channelMode, transport);
      if (stopping) return;
      if (deviceTransport) await store.publishDeviceConnection(false);
      if (stopping) return;
      initialized = true;
      tokenRotation?.start();
      if (channelMode === 'active') outbox?.start();
      void device?.restore().catch(() => console.error('Falha ao reabrir a sessão do aparelho conectado.'));
    } catch (error) {
      if (stopping) return;
      console.error('O banco está indisponível. O canal aguarda recuperação.', error.code ?? error.name);
      initializationTimer = setTimeout(initializeChannel, retryMs);
      initializationTimer.unref();
      retryMs = Math.min(retryMs * 2, 300_000);
    }
  }
  server.listen(port, host, () => {
    console.log(`Central de atendimento em ${appOrigin}`);
    void initializeChannel();
  });
  const stop = () => {
    stopping = true;
    clearTimeout(initializationTimer);
    tokenRotation?.stop();
    outbox?.stop();
    device?.stop();
    server.stopStreams();
    server.close();
  };
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    start();
  } catch (error) {
    console.error(error instanceof TypeError ? 'Confira a configuração APP_ORIGIN e as variáveis do servidor.' : error.message);
    process.exitCode = 1;
  }
}
