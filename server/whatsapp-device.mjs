import { mkdir, rm, stat } from 'node:fs/promises';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import QRCode from 'qrcode';
import { WhatsAppSendError } from './whatsapp.mjs';

const phonePattern = /^[1-9]\d{6,14}$/;
const directAddress = /^(\d+)(?::\d+)?@(s\.whatsapp\.net|lid)$/;
const workspace = fileURLToPath(new URL('../', import.meta.url));
const silentLogger = { level: 'silent', trace() {}, debug() {}, info() {}, warn() {}, error() {}, fatal() {}, child() { return this; } };

function phoneFromAddress(address) {
  const match = directAddress.exec(address ?? '');
  return match?.[2] === 's.whatsapp.net' && phonePattern.test(match[1]) ? match[1] : null;
}

export function deviceInbound(message, content) {
  const { id, fromMe, remoteJid, remoteJidAlt } = message.key ?? {};
  const address = directAddress.exec(remoteJid ?? '');
  const phone = phoneFromAddress(remoteJid) ?? phoneFromAddress(remoteJidAlt);
  const at = Number(message.messageTimestamp) * 1000;
  if (!address || typeof id !== 'string' || !/^[\w-]{1,128}$/.test(id) || fromMe || !at || !Number.isFinite(new Date(at).getTime())) return null;
  const labels = { imageMessage: 'Imagem', videoMessage: 'Vídeo', audioMessage: 'Áudio', documentMessage: 'Documento', stickerMessage: 'Figurinha' };
  const mediaType = Object.keys(labels).find(type => content?.[type]);
  const body = content?.conversation ?? content?.extendedTextMessage?.text ?? content?.[mediaType]?.caption;
  const text = (typeof body === 'string' && body.trim()) || (mediaType ? `${labels[mediaType]} · Anexo recebido` : '');
  if (!text) return null;
  return {
    type: 'receive', recipient: phone ?? `${address[1]}@lid`, phone,
    name: message.pushName, text: text.slice(0, 4096),
    externalAt: new Date(at).toISOString(), externalMessageId: `device:${id}`,
  };
}

export function readDeviceConfig(env) {
  if (env.WHATSAPP_TRANSPORT !== 'device' && env.WHATSAPP_DEVICE_PAIRING_ENABLED !== 'true') return undefined;
  const expectedPhone = env.WHATSAPP_DEVICE_PHONE ?? '';
  const configuredPath = env.WHATSAPP_DEVICE_SESSION_PATH ?? '';
  if (!phonePattern.test(expectedPhone) || !isAbsolute(configuredPath)) {
    throw new Error('Configure WHATSAPP_DEVICE_PHONE e o caminho absoluto WHATSAPP_DEVICE_SESSION_PATH.');
  }
  const path = resolve(configuredPath);
  const fromWorkspace = relative(workspace, path);
  if ((!isAbsolute(fromWorkspace) && fromWorkspace !== '..' && !fromWorkspace.startsWith('..' + sep)) || path === resolve(path, '..')) {
    throw new Error('Guarde a sessão do WhatsApp em uma pasta privada fora do projeto.');
  }
  if (env.RAILWAY_ENVIRONMENT) {
    const mount = env.RAILWAY_VOLUME_MOUNT_PATH ?? '';
    const fromMount = relative(mount, path);
    if (!isAbsolute(mount) || isAbsolute(fromMount) || fromMount === '..' || fromMount.startsWith('..' + sep)) {
      throw new Error('Monte o volume do WhatsApp no Railway e aponte a sessão para dentro dele.');
    }
  }
  return { expectedPhone, authDirectory: join(path, `device-${expectedPhone}`) };
}

export function createDeviceConnection({ authDirectory, expectedPhone, onReceive, onConnectionChange = () => {},
  load = () => import('@whiskeysockets/baileys'), now = Date.now }) {
  let sdk, socket, starting, closing, retry, pairingTimer;
  let stopped = false;
  let status = 'idle';
  let qr, expiresAt, qrGeneration = 0;
  let pairingUntil = 0;
  let retryDelay = 2_000;
  let events = Promise.resolve();
  const recentContacts = new Map();

  function snapshot({ includeQr = false } = {}) {
    return { configured: true, status,
      ...(status === 'connected' && { phone: `+${expectedPhone}` }),
      ...(includeQr && status === 'qr' && qr && expiresAt > now() && { qr, expiresAt }),
    };
  }

  function clearQr() {
    qr = undefined;
    expiresAt = undefined;
    qrGeneration++;
  }

  function endPairing() {
    pairingUntil = 0;
    clearTimeout(pairingTimer);
    clearQr();
  }

  function fail() {
    const previous = socket;
    socket = undefined;
    if (status === 'connected') onConnectionChange(false);
    status = 'error';
    endPairing();
    previous?.end();
  }

  function reconnect() {
    clearTimeout(retry);
    retry = setTimeout(() => void start(), retryDelay);
    retry.unref();
    retryDelay = Math.min(retryDelay * 2, 30_000);
  }

  async function connect() {
    sdk ??= await load();
    await mkdir(authDirectory, { recursive: true, mode: 0o700 });
    const { state: auth, saveCreds } = await sdk.useMultiFileAuthState(authDirectory);
    if (stopped || (!auth.creds.registered && pairingUntil <= now())) {
      status = 'idle';
      return;
    }
    status = 'connecting';
    const readyMessages = [];
    const active = sdk.makeWASocket({ auth, logger: silentLogger,
      browser: sdk.Browsers.macOS('Desktop'), syncFullHistory: false, shouldSyncHistoryMessage: () => false,
      markOnlineOnConnect: false, connectTimeoutMs: 20_000, defaultQueryTimeoutMs: 20_000, qrTimeout: 26_000,
      shouldIgnoreJid: jid => !directAddress.test(jid), getMessage: async () => undefined,
    });
    socket = active;
    let writes = Promise.resolve();
    active.ev.on('creds.update', () => {
      if (active !== socket) return;
      writes = writes.then(saveCreds).catch(() => { if (active === socket) fail(); });
    });
    function enqueue(message) {
      const action = deviceInbound(message, sdk.normalizeMessageContent(message.message));
      if (!action) return;
      events = events.then(async () => {
        const address = message.key.remoteJid;
        if (recentContacts.size >= 512) recentContacts.delete(recentContacts.keys().next().value);
        recentContacts.set(action.externalMessageId, address);
        await onReceive(action);
      }).catch(() => console.error('Falha ao salvar uma mensagem recebida pelo aparelho conectado.'));
    }
    active.ev.on('messages.upsert', ({ type, messages }) => {
      if (active !== socket || type !== 'notify') return;
      for (const message of messages) {
        if (status === 'connected') enqueue(message);
        else if (readyMessages.length < 100) readyMessages.push(message);
      }
    });
    active.ev.on('connection.update', update => {
      if (active !== socket) return;
      if (update.connection === 'close') {
        socket = undefined;
        clearQr();
        if (status === 'connected') onConnectionChange(false);
        status = 'connecting';
        closing = writes.then(async () => {
          if (stopped) return;
          const code = update.lastDisconnect?.error?.output?.statusCode;
          if ([401, 411, 500].includes(code)) {
            endPairing();
            await rm(authDirectory, { recursive: true, force: true });
            status = 'idle';
          } else if ([403, 440].includes(code)) {
            endPairing();
            status = 'error';
          } else {
            reconnect();
          }
        }).catch(fail).finally(() => { closing = undefined; });
        return;
      }
      void (async () => {
        if (update.connection === 'open') {
          endPairing();
          await writes;
          if (active !== socket) return;
          if (phoneFromAddress(active.user?.id) !== expectedPhone) {
            socket = undefined;
            closing = active.logout().catch(() => active.end()).then(async () => {
              await rm(authDirectory, { recursive: true, force: true });
              status = 'wrong_number';
            }).catch(fail).finally(() => { closing = undefined; });
            return;
          }
          retryDelay = 2_000;
          status = 'connected';
          onConnectionChange(true);
          for (const message of readyMessages.splice(0)) enqueue(message);
        } else if (update.qr && pairingUntil > now()) {
          clearQr();
          const generation = qrGeneration;
          const image = await QRCode.toDataURL(update.qr, { margin: 4, width: 288, errorCorrectionLevel: 'M' });
          if (active !== socket || generation !== qrGeneration || pairingUntil <= now()) return;
          qr = image;
          expiresAt = Math.min(now() + 25_000, pairingUntil);
          status = 'qr';
        }
      })().catch(fail);
    });
  }

  function start() {
    if (stopped || socket) return Promise.resolve();
    if (closing) return closing.then(start);
    clearTimeout(retry);
    starting ??= connect().catch(fail).finally(() => { starting = undefined; });
    return starting;
  }

  async function restore() {
    const saved = await stat(join(authDirectory, 'creds.json')).catch(error => {
      if (error.code !== 'ENOENT') throw error;
    });
    if (saved?.isFile()) await start();
  }

  function begin() {
    if (stopped || status === 'connected') return snapshot({ includeQr: true });
    if (closing) return snapshot();
    if (pairingUntil > now()) return snapshot({ includeQr: true });
    pairingUntil = now() + 150_000;
    status = 'connecting';
    pairingTimer = setTimeout(() => {
      if (status === 'connected') return;
      const previous = socket;
      socket = undefined;
      endPairing();
      status = 'idle';
      previous?.end();
    }, 150_000);
    pairingTimer.unref();
    void start();
    return snapshot();
  }

  async function sendText(to, text) {
    if (status !== 'connected' || !socket) throw new WhatsAppSendError('Aparelho desconectado.', { outcome: 'rejected', retryable: true });
    const address = phonePattern.test(to) ? `${to}@s.whatsapp.net` : /^\d+@lid$/.test(to) ? to : null;
    if (!address) throw new TypeError('Destinatário não disponível no aparelho conectado.');
    const sent = await socket.sendMessage(address, { text });
    if (!sent?.key?.id) throw new WhatsAppSendError('O aparelho não confirmou a mensagem.', { outcome: 'unknown' });
    return { id: `device:${sent.key.id}`, status: 'accepted' };
  }

  return {
    snapshot, begin, restore, connected: () => status === 'connected',
    stop() {
      stopped = true;
      clearTimeout(retry);
      endPairing();
      const previous = socket;
      socket = undefined;
      previous?.end();
    },
    client: {
      sendText,
      sendMenu: (to, { body, options }) => sendText(to, `${body}\n\n${options.map(({ label }, index) => `${index + 1}. ${label}`).join('\n')}`),
      async showTyping(messageId) {
        const jid = recentContacts.get(messageId);
        if (!jid || status !== 'connected') return false;
        await socket.sendPresenceUpdate('composing', jid);
        return true;
      },
    },
  };
}
