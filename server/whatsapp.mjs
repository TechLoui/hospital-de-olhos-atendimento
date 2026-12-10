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
const mediaTypes = new Set(['image', 'audio', 'document', 'video', 'sticker']);
export const MAX_MEDIA_BYTES = 20 * 1024 * 1024;

function mimeType(value) {
  const mime = trimmed(value).split(';')[0].trim().toLowerCase();
  return /^[a-z0-9][a-z0-9!#$&^_.+-]{0,126}\/[a-z0-9][a-z0-9!#$&^_.+-]{0,126}$/.test(mime) ? mime : 'application/octet-stream';
}

export function normalizeInboundMedia(value, type = value?.type) {
  if (!mediaTypes.has(type) || typeof value?.id !== 'string' || !digits.test(value.id)) return null;
  const caption = trimmed(value.caption).slice(0, 4096);
  const filename = trimmed(value.filename).replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, '').slice(0, 240).toWellFormed();
  const sha256 = trimmed(value.sha256);
  return {
    id: value.id, type, mimeType: mimeType(value.mime_type ?? value.mimeType),
    ...(caption && { caption }), ...(filename && { filename }),
    ...(/^(?:[a-fA-F0-9]{64}|[A-Za-z0-9+/]{43}=)$/.test(sha256) && { sha256 }),
  };
}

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
  const media = normalizeInboundMedia(message[type], type);
  return { id, from, phone, userId, name, at, type, text: text || 'Mensagem recebida pelo WhatsApp', optionId, ...(media && { media }) };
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
  const handovers = new Map();
  if (payload?.object !== 'whatsapp_business_account') return { messages: [], statuses: [], echoes: [], handovers: [] };
  for (const entry of list(payload.entry)) {
    if (entry?.id !== wabaId) continue;
    for (const change of list(entry.changes)) {
      const value = change?.value;
      if (change.field === 'messaging_handovers') {
        const type = value?.type;
        const phone = parsePhone(value?.sender?.phone_number);
        const at = unixTime(value?.timestamp);
        const roles = value?.[type];
        if (value?.messaging_product === 'whatsapp' && value?.recipient?.phone_number_id === phoneNumberId
          && ['control_passed', 'control_taken'].includes(type) && phone && at
          && /^[a-z_]{1,64}$/.test(roles?.previous_owner_role ?? '') && /^[a-z_]{1,64}$/.test(roles?.new_owner_role ?? '')) {
          const id = 'handover:' + createHash('sha256').update(JSON.stringify([phone, type, at, roles.previous_owner_role, roles.new_owner_role])).digest('hex');
          handovers.set(id, { id, phone, type, at, owned: type === 'control_passed' });
        }
        continue;
      }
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
    handovers: [...handovers.values()].sort(ascending),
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

export class WhatsAppMediaError extends Error {
  constructor(status, message) {
    super(message);
    this.name = 'WhatsAppMediaError';
    this.status = status;
  }
}

function downloadUrl(value, base) {
  let url;
  try { url = new URL(value, base); } catch { throw new WhatsAppMediaError(502, 'Destino de anexo inválido.'); }
  // Download URLs are fetched only from Meta's media host, never webhook URLs or
  // caller input. Redirects are checked before the Bearer header can be forwarded.
  if (url.protocol !== 'https:' || url.hostname !== 'lookaside.fbsbx.com' || (url.port && url.port !== '443')
    || url.username || url.password || url.hash) throw new WhatsAppMediaError(502, 'Destino de anexo não autorizado.');
  return url;
}

async function mediaBytes(response, limit, signal, oversizedStatus = 413) {
  const tooLarge = () => new WhatsAppMediaError(oversizedStatus, 'Este arquivo ultrapassa o limite de 20 MB.');
  const announced = response.headers.get('content-length');
  if (announced !== null && (!/^\d+$/.test(announced) || Number(announced) > limit)) {
    await response.body?.cancel();
    throw tooLarge();
  }
  const reader = response.body?.getReader();
  if (!reader) throw new WhatsAppMediaError(502, 'A Meta não retornou o conteúdo do anexo.');
  let abort;
  const aborted = new Promise((_, reject) => {
    abort = () => {
      void reader.cancel().catch(() => {});
      reject(new WhatsAppMediaError(504, 'A consulta do anexo excedeu o tempo limite.'));
    };
    signal.addEventListener('abort', abort, { once: true });
    if (signal.aborted) abort();
  });
  try {
    return await Promise.race([aborted, (async () => {
      const chunks = [];
      let total = 0;
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > limit) { await reader.cancel(); throw tooLarge(); }
        chunks.push(Buffer.from(value));
      }
      return Buffer.concat(chunks, total);
    })()]);
  } finally { signal.removeEventListener('abort', abort); }
}

function safeInline(media, mime, bytes) {
  const starts = value => bytes.subarray(0, value.length).equals(Buffer.from(value));
  if (media.type === 'image' || media.type === 'sticker') {
    return (mime === 'image/jpeg' && starts([255, 216, 255]))
      || (mime === 'image/png' && starts([137, 80, 78, 71, 13, 10, 26, 10]))
      || (mime === 'image/webp' && starts('RIFF') && bytes.toString('ascii', 8, 12) === 'WEBP')
      || (mime === 'image/gif' && (starts('GIF87a') || starts('GIF89a')));
  }
  if (media.type !== 'audio') return false;
  return (mime === 'audio/ogg' && starts('OggS')) || (mime === 'audio/flac' && starts('fLaC'))
    || (mime === 'audio/amr' && starts('#!AMR')) || (mime === 'audio/wav' && starts('RIFF') && bytes.toString('ascii', 8, 12) === 'WAVE')
    || (mime === 'audio/mp4' && bytes.toString('ascii', 4, 8) === 'ftyp')
    || (mime === 'audio/webm' && starts([26, 69, 223, 163]))
    || (mime === 'audio/mpeg' && (starts('ID3') || (bytes[0] === 255 && (bytes[1] & 224) === 224)))
    || (mime === 'audio/aac' && bytes[0] === 255 && (bytes[1] & 240) === 240);
}

/** The version and token come from server config. Successful Graph responses acknowledge
 * acceptance only; sent/delivered/read are learned from webhooks. */
export function createWhatsAppClient({
  phoneNumberId, accessToken, apiVersion, timeoutMs = 10_000, mediaTimeoutMs = 20_000, fetchImpl = globalThis.fetch, accessTokenProvider,
} = {}) {
  if (typeof phoneNumberId !== 'string' || !digits.test(phoneNumberId) ||
      typeof apiVersion !== 'string' || !/^v\d{1,3}\.\d{1,2}$/.test(apiVersion) ||
      typeof accessToken !== 'string' || !/^[\x21-\x7E]+$/.test(accessToken) ||
      !Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 120_000 ||
      !Number.isInteger(mediaTimeoutMs) || mediaTimeoutMs < 1 || mediaTimeoutMs > 120_000 ||
      typeof fetchImpl !== 'function' || (accessTokenProvider !== undefined && typeof accessTokenProvider !== 'function')) {
    throw new TypeError('Configure o ID do número, o token de acesso e a versão da Graph API.');
  }
  const endpoint = `https://graph.facebook.com/${apiVersion}/${phoneNumberId}/messages`;
  async function bearerToken() {
    const value = accessTokenProvider ? await accessTokenProvider() : accessToken;
    if (typeof value !== 'string' || !/^[\x21-\x7E]{1,4096}$/.test(value)) throw new TypeError('Credencial do canal indisponível.');
    return value;
  }

  async function getMedia(input, { signal: callerSignal } = {}) {
    const media = normalizeInboundMedia(input);
    if (!media) throw new WhatsAppMediaError(404, 'Anexo indisponível.');
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), mediaTimeoutMs);
    const signal = callerSignal ? AbortSignal.any([controller.signal, callerSignal]) : controller.signal;
    const check = async response => {
      if (response.status === 404 || response.status === 410) {
        await response.body?.cancel();
        throw new WhatsAppMediaError(410, 'Este anexo não está mais disponível na Meta.');
      }
      if (!response.ok) {
        await response.body?.cancel();
        throw new WhatsAppMediaError(502, 'Não foi possível consultar o anexo na Meta.');
      }
      return response;
    };
    try {
      const options = { method: 'GET', redirect: 'manual', headers: { Authorization: `Bearer ${await bearerToken()}` }, signal };
      const metadataResponse = await check(await fetchImpl(`https://graph.facebook.com/${apiVersion}/${media.id}?phone_number_id=${phoneNumberId}`, options));
      let metadata;
      try { metadata = JSON.parse((await mediaBytes(metadataResponse, 64 * 1024, signal, 502)).toString('utf8')); }
      catch (error) { if (error instanceof WhatsAppMediaError) throw error; throw new WhatsAppMediaError(502, 'Metadados do anexo inválidos.'); }
      if (metadata?.id !== media.id || (metadata.messaging_product && metadata.messaging_product !== 'whatsapp')) {
        throw new WhatsAppMediaError(502, 'Metadados do anexo inválidos.');
      }
      const size = Number(metadata.file_size);
      if (!Number.isSafeInteger(size) || size < 1) throw new WhatsAppMediaError(502, 'Tamanho do anexo inválido.');
      if (size > MAX_MEDIA_BYTES) throw new WhatsAppMediaError(413, 'Este arquivo ultrapassa o limite de 20 MB.');
      let url = downloadUrl(metadata.url);
      let response;
      for (let redirects = 0; ; redirects++) {
        response = await fetchImpl(url.href, options);
        if (![301, 302, 303, 307, 308].includes(response.status)) break;
        const location = response.headers.get('location');
        await response.body?.cancel();
        if (!location || redirects >= 2) throw new WhatsAppMediaError(502, 'Redirecionamento do anexo recusado.');
        url = downloadUrl(location, url);
      }
      await check(response);
      const data = await mediaBytes(response, MAX_MEDIA_BYTES, signal);
      if (!data.length || data.length !== size) throw new WhatsAppMediaError(502, 'O anexo retornado está incompleto.');
      const expected = metadata.sha256 || media.sha256;
      if (expected && /^(?:[a-fA-F0-9]{64}|[A-Za-z0-9+/]{43}=)$/.test(expected)) {
        const hash = Buffer.from(expected, expected.length === 64 ? 'hex' : 'base64');
        if (!createHash('sha256').update(data).digest().equals(hash)) throw new WhatsAppMediaError(502, 'Não foi possível conferir a integridade do anexo.');
      }
      const mime = mimeType(metadata.mime_type);
      const headerMime = mimeType(response.headers.get('content-type'));
      const inline = (headerMime === mime || headerMime === 'application/octet-stream') && safeInline(media, mime, data);
      return { data, mimeType: inline ? mime : 'application/octet-stream', inline };
    } catch (error) {
      if (error instanceof WhatsAppMediaError) throw error;
      throw new WhatsAppMediaError(signal.aborted ? 504 : 502, 'Não foi possível obter o anexo na Meta.');
    } finally { clearTimeout(timer); }
  }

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
        headers: { Authorization: `Bearer ${await bearerToken()}`, 'Content-Type': 'application/json' },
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
    getMedia,
    async showTyping(messageId) {
      const id = opaqueId(messageId, 512);
      if (!id) throw new TypeError('O indicador de digitação precisa de uma mensagem recebida.');
      const response = await fetchImpl(endpoint, {
        method: 'POST', headers: { Authorization: `Bearer ${await bearerToken()}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ messaging_product: 'whatsapp', status: 'read', message_id: id, typing_indicator: { type: 'text' } }),
        redirect: 'error', signal: AbortSignal.timeout(Math.min(timeoutMs, 2_000)),
      });
      await response.body?.cancel();
      return response.ok;
    },
    sendText(to, text, options) {
      return send(to, { type: 'text', text: { body: requireText(text, 4096, 'A mensagem'), preview_url: false } }, options);
    },
    sendMenu(to, menu, options) {
      return send(to, { type: 'interactive', interactive: listMessage(menu) }, options);
    },
    sendTemplate(to, template, options) {
      if (!template || typeof template.name !== 'string' || !/^[a-z][a-z0-9_]{0,511}$/.test(template.name)
        || typeof template.language !== 'string' || !/^[a-z]{2,3}(?:_[A-Z]{2})?$/.test(template.language)
        || Object.keys(template).some(key => !['name', 'language'].includes(key))) throw new TypeError('Confira o nome e o idioma do modelo aprovado.');
      return send(to, { type: 'template', template: { name: template.name, language: { code: template.language } } }, options);
    },
  };
}
