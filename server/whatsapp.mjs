import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

const digits = /^\d{1,30}$/;
const phoneNumber = /^[1-9]\d{6,14}$/;
const businessUserId = /^[A-Z]{2}\.(?:ENT\.)?[A-Za-z0-9_-]{1,64}$/;
const deliveryStatuses = new Set(['sent', 'delivered', 'read', 'played', 'failed', 'deleted']);
const retryableMetaCodes = new Set([4, 17, 32, 613, 130429, 131056]);
const mediaLabels = {
  image: 'Imagem recebida', video: 'Vídeo recebido', audio: 'Áudio recebido',
  document: 'Documento recebido', sticker: 'Figurinha recebida', location: 'Localização recebida',
  contacts: 'Contato compartilhado',
};

function list(value) {
  return Array.isArray(value) ? value : [];
}

function trimmed(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function unixTime(value) {
  if (!(typeof value === 'number' || typeof value === 'string') || !/^\d{1,11}$/.test(String(value))) return null;
  return new Date(Number(value) * 1_000).toISOString();
}

function parsePhone(value) {
  return typeof value === 'string' && phoneNumber.test(value) ? value : null;
}

function parseUserId(value) {
  return typeof value === 'string' && businessUserId.test(value) ? value : null;
}

function opaqueId(value, limit) {
  return typeof value === 'string' && value.length <= limit && value.trim() === value && value ? value : null;
}

function digest(value) {
  return createHash('sha256').update(value, 'utf8').digest();
}

/** Return the unchanged, plain-text challenge, or null if the subscription request is invalid. */
export function verifyChallenge(searchParams, verifyToken) {
  if (!(searchParams instanceof URLSearchParams) || typeof verifyToken !== 'string' || !verifyToken) return null;
  const modes = searchParams.getAll('hub.mode');
  const tokens = searchParams.getAll('hub.verify_token');
  const challenges = searchParams.getAll('hub.challenge');
  if (modes.length !== 1 || modes[0] !== 'subscribe' || tokens.length !== 1 || challenges.length !== 1 || !challenges[0]) return null;
  return timingSafeEqual(digest(tokens[0]), digest(verifyToken)) ? challenges[0] : null;
}

/** Check the original bytes from the HTTP request before decoding or parsing the body. */
export function verifySignature(rawBody, signature, appSecret) {
  if (!(rawBody instanceof Uint8Array) || typeof appSecret !== 'string' || !appSecret ||
      typeof signature !== 'string' || !/^sha256=[a-f0-9]{64}$/i.test(signature)) return false;
  const expected = createHmac('sha256', appSecret).update(rawBody).digest();
  return timingSafeEqual(expected, Buffer.from(signature.slice(7), 'hex'));
}

function normalizeMessage(message, contacts) {
  const id = opaqueId(message?.id, 512);
  const phone = parsePhone(message?.from);
  const userId = parseUserId(message?.from_user_id) || parseUserId(message?.from_parent_user_id);
  const from = userId || phone;
  const at = unixTime(message?.timestamp);
  const type = trimmed(message?.type);
  if (!id || !from || !at || !type || type === 'system' || type === 'reaction') return null;

  const contact = contacts.find((item) => (phone && item?.wa_id === phone) || (userId && item?.user_id === userId));
  const name = trimmed(contact?.profile?.name) || trimmed(contact?.profile?.username) || 'Contato do WhatsApp';
  let text = '';
  let optionId = null;
  if (type === 'text') {
    text = trimmed(message.text?.body);
  } else if (type === 'interactive') {
    const replyType = message.interactive?.type;
    const reply = replyType === 'list_reply' || replyType === 'button_reply' ? message.interactive[replyType] : null;
    optionId = opaqueId(reply?.id, 256);
    text = trimmed(reply?.title);
  } else if (type === 'button') {
    optionId = opaqueId(message.button?.payload, 256);
    text = trimmed(message.button?.text);
  } else if (Object.hasOwn(mediaLabels, type)) {
    const caption = trimmed(message[type]?.caption);
    text = caption ? `${mediaLabels[type]}: ${caption}` : mediaLabels[type];
  }
  if (type === 'text' && !text) return null;
  return { id, from, phone, userId, name, at, type, text: text || 'Mensagem recebida pelo WhatsApp', optionId };
}

function normalizeStatus(event) {
  const id = opaqueId(event?.id, 512);
  const at = unixTime(event?.timestamp);
  const status = event?.status;
  if (!id || !at || !deliveryStatuses.has(status)) return null;
  const phone = parsePhone(event.recipient_id);
  const userId = parseUserId(event.recipient_user_id) || parseUserId(event.recipient_parent_user_id);
  const callbackData = opaqueId(event.biz_opaque_callback_data, 512);
  const errors = list(event.errors)
    .map((error) => error?.code)
    .filter((code) => Number.isSafeInteger(code))
    .map((code) => ({ code }));
  return { id, to: userId || phone, phone, userId, status, at, errors, callbackData };
}

function normalizeEcho(message) {
  const id = opaqueId(message?.id, 512);
  const phone = parsePhone(trimmed(message?.to).replace(/^\+/, ''));
  const userId = parseUserId(message?.to_user_id) || parseUserId(message?.to_parent_user_id);
  const at = unixTime(message?.timestamp);
  const text = trimmed(message?.text?.body);
  if (message?.type !== 'text' || !id || !(userId || phone) || !at || !text || Array.from(text).length > 4096) return null;
  return { id, to: userId || phone, phone, userId, at, text };
}

/** Accept messages and Business app text echoes for the configured WABA and business phone. Deduplication across
 * requests belongs in the durable intake/outbox store, before returning HTTP 200 to Meta. */
export function parseWebhook(rawBody, { wabaId, phoneNumberId } = {}) {
  if (typeof wabaId !== 'string' || !digits.test(wabaId) ||
      typeof phoneNumberId !== 'string' || !digits.test(phoneNumberId)) {
    throw new TypeError('Configure os IDs da conta e do número do WhatsApp.');
  }
  const payload = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(rawBody));
  const messages = new Map();
  const statuses = new Map();
  const echoes = new Map();
  if (payload?.object !== 'whatsapp_business_account') return { messages: [], statuses: [], echoes: [] };
  for (const entry of list(payload.entry)) {
    if (entry?.id !== wabaId) continue;
    for (const change of list(entry.changes)) {
      const value = change?.value;
      if (value?.messaging_product !== 'whatsapp' ||
          value?.metadata?.phone_number_id !== phoneNumberId) continue;
      if (change.field === 'smb_message_echoes') {
        for (const item of list(value.message_echoes)) {
          const echo = normalizeEcho(item);
          if (echo && !echoes.has(echo.id)) echoes.set(echo.id, echo);
        }
        continue;
      }
      if (change.field !== 'messages') continue;
      const contacts = list(value.contacts);
      for (const item of list(value.messages)) {
        const message = normalizeMessage(item, contacts);
        if (message && !messages.has(message.id)) messages.set(message.id, message);
      }
      for (const item of list(value.statuses)) {
        const event = normalizeStatus(item);
        if (event) statuses.set(JSON.stringify([event.id, event.status, event.at]), event);
      }
    }
  }
  const ascending = (left, right) => left.at.localeCompare(right.at);
  return {
    messages: [...messages.values()].sort(ascending),
    statuses: [...statuses.values()].sort(ascending),
    echoes: [...echoes.values()].sort(ascending),
  };
}

function requireText(value, max, label) {
  if (typeof value !== 'string' || !value.trim() || Array.from(value).length > max) {
    throw new TypeError(`${label} deve ter de 1 a ${max} caracteres.`);
  }
  return value;
}

function address(recipient) {
  const phone = parsePhone(typeof recipient === 'string' ? recipient.replace(/^\+/, '') : recipient);
  if (phone) return { to: phone };
  if (parseUserId(recipient)) return { recipient };
  throw new TypeError('O destinatário do WhatsApp deve ser um número internacional ou um ID de usuário válido.');
}

function listMessage({ body, options, buttonText = 'Escolher setor', header, footer }) {
  if (!Array.isArray(options) || options.length === 0 || options.length > 10) {
    throw new TypeError('O menu do WhatsApp deve ter de 1 a 10 opções.');
  }
  const ids = new Set();
  const rows = options.map((option) => {
    const id = requireText(option?.id, 200, 'O ID da opção');
    if (id !== id.trim() || ids.has(id)) throw new TypeError('Cada opção do WhatsApp precisa de um ID único.');
    ids.add(id);
    return {
      id, title: requireText(option.label, 24, 'O título da opção'),
      ...(option.description ? { description: requireText(option.description, 72, 'A descrição da opção') } : {}),
    };
  });
  return {
    type: 'list',
    body: { text: requireText(body, 1024, 'O texto do menu') },
    ...(header ? { header: { type: 'text', text: requireText(header, 60, 'O cabeçalho do menu') } } : {}),
    ...(footer ? { footer: { text: requireText(footer, 60, 'O rodapé do menu') } } : {}),
    action: {
      button: requireText(buttonText, 20, 'O título do botão'),
      sections: [{ title: 'Departamentos', rows }],
    },
  };
}

export class WhatsAppSendError extends Error {
  constructor(message, { outcome, httpStatus = null, code = null, retryable = false }) {
    super(message);
    this.name = 'WhatsAppSendError';
    this.outcome = outcome;
    this.httpStatus = httpStatus;
    this.code = code;
    this.retryable = retryable;
  }
}

/** The version and token come from server config. Successful Graph responses acknowledge
 * acceptance only; sent/delivered/read are learned from webhooks. */
export function createWhatsAppClient({
  phoneNumberId, accessToken, apiVersion, timeoutMs = 10_000, fetchImpl = globalThis.fetch,
} = {}) {
  if (typeof phoneNumberId !== 'string' || !digits.test(phoneNumberId) ||
      typeof apiVersion !== 'string' || !/^v\d{1,3}\.\d{1,2}$/.test(apiVersion) ||
      typeof accessToken !== 'string' || !/^[\x21-\x7E]+$/.test(accessToken) ||
      !Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 120_000 ||
      typeof fetchImpl !== 'function') {
    throw new TypeError('Configure o ID do número, o token de acesso e a versão da Graph API.');
  }
  const endpoint = `https://graph.facebook.com/${apiVersion}/${phoneNumberId}/messages`;

  async function send(to, message, { replyTo, callbackData } = {}) {
    const payload = {
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      ...address(to),
      ...message,
    };
    if (replyTo != null) payload.context = { message_id: requireText(replyTo, 512, 'O ID da mensagem respondida') };
    if (callbackData != null) payload.biz_opaque_callback_data = requireText(callbackData, 512, 'A referência da mensagem');
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMs);
    let response;
    let data;
    try {
      response = await fetchImpl(endpoint, {
        method: 'POST',
        headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        redirect: 'error',
        signal: controller.signal,
      });
      data = await response.json();
    } catch {
      throw new WhatsAppSendError('A Meta não confirmou o envio da mensagem.', {
        outcome: 'unknown', httpStatus: response?.status ?? null,
      });
    } finally {
      clearTimeout(timeout);
    }

    if (!response.ok || data?.error) {
      const code = Number.isSafeInteger(data?.error?.code) ? data.error.code : null;
      const rejected = response.status >= 400 && response.status < 500 && response.status !== 408 &&
        (code !== null || response.status === 429);
      throw new WhatsAppSendError('A Meta não confirmou o envio da mensagem.', {
        outcome: rejected ? 'rejected' : 'unknown',
        httpStatus: response.status, code,
        retryable: rejected && (response.status === 429 || retryableMetaCodes.has(code)),
      });
    }
    const id = opaqueId(data?.messages?.[0]?.id, 512);
    if (!id) throw new WhatsAppSendError('A Meta não retornou o ID da mensagem.', { outcome: 'unknown', httpStatus: response.status });
    const status = data.messages[0].message_status === 'held_for_quality_assessment' ? 'held_for_quality_assessment' : 'accepted';
    return { id, status };
  }

  return {
    sendText(to, text, options) {
      return send(to, { type: 'text', text: { body: requireText(text, 4096, 'A mensagem'), preview_url: false } }, options);
    },
    sendMenu(to, menu, options) {
      return send(to, { type: 'interactive', interactive: listMessage(menu) }, options);
    },
  };
}
