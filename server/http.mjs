import { createServer } from 'node:http';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';
import { can, canSupportReception, currentUser, getVisibleConversations, getVisibleLeads } from '../src/operations.js';
import { HttpError, normalizeEmail, sessionMs } from './accounts.mjs';
import { normalizeAutomation } from '../src/automation.js';
import { visibleQuickReplies } from '../src/quick-replies.js';
import { accountThemes } from '../src/account-profile.js';

const contentTypes = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
};
const legalAssets = new Set([
  '/legal/privacidade.html', '/legal/exclusao.html', '/legal/legal.css',
  '/favicon.svg', '/brand/mark-3d.svg', '/brand/fonts/inter-latin.woff2',
]);
const idPattern = /^[a-zA-Z0-9_-]{1,128}$/;
const sensitiveMethods = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
const badInput = () => new HttpError(400, 'Confira os dados enviados.');

function sendJson(res, status, value) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(value));
}

async function body(req, maxBytes = 32 * 1024) {
  if (Number(req.headers['content-length']) > maxBytes) {
    req.resume();
    throw new HttpError(413, 'O corpo da solicitação ultrapassa o limite.');
  }
  // Keep draining an oversized request without buffering it. Throwing from a
  // for-await iterator would destroy the socket before returning the 413.
  return new Promise((resolveBody, rejectBody) => {
    const chunks = [];
    let total = 0;
    req.on('data', chunk => {
      total += chunk.length;
      if (total <= maxBytes) chunks.push(chunk);
      else if (chunks.length) chunks.length = 0;
    });
    req.once('end', () => {
      if (total > maxBytes) rejectBody(new HttpError(413, 'O corpo da solicitação ultrapassa o limite.'));
      else resolveBody(Buffer.concat(chunks));
    });
    req.once('error', rejectBody);
    req.once('aborted', () => rejectBody(new HttpError(400, 'Envio interrompido.')));
  });
}

async function jsonBody(req, limit) {
  if (!/^application\/json(?:;|$)/i.test(req.headers['content-type'] ?? '')) throw new HttpError(415, 'Envie os dados em JSON.');
  const raw = await body(req, limit);
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw badInput();
    return parsed;
  } catch {
    throw badInput();
  }
}

function publicProfile(user, includeEmail) {
  const { email, avatarVersion, mustChangePassword, notificationsReadAt, accountTheme, ...visible } = user;
  return {
    ...visible,
    ...(includeEmail && { email }),
    ...(avatarVersion && { avatarUrl: `/api/avatars/${encodeURIComponent(user.id)}?v=${encodeURIComponent(avatarVersion)}` }),
  };
}

function userFacingState(state, whatsappConfigured) {
  const actor = currentUser(state);
  if (!actor?.active) throw new HttpError(401, 'Entre novamente para continuar.');
  const managesUsers = can(state, 'manageUsers');
  const users = state.users.filter(user => managesUsers || user.id === actor.id
    || (actor.role === 'supervisor' && user.departmentIds.some(id => actor.departmentIds.includes(id))))
    .map(user => ({
      ...publicProfile(user, managesUsers || user.id === actor.id),
      ...(user.id === actor.id && accountThemes.includes(user.accountTheme) && { accountTheme: user.accountTheme }),
    }));
  if (actor.mustChangePassword) {
    return {
      mode: 'production',
      revision: state.revision,
      currentUserId: actor.id,
      mustChangePassword: true,
      users: [publicProfile(actor, true)],
      conversations: [],
      leads: [],
      departments: [],
      categories: [],
      audit: [],
      flow: { options: [] },
      settings: {},
    };
  }
  const departmentScope = actor.role === 'admin' ? state.departments : state.departments.filter(d =>
    actor.departmentIds.includes(d.id) || (d.active && canSupportReception(actor, d.id)));
  const conversations = getVisibleConversations(state).map(item => {
    const { recipient, intakeOptionId, ...visible } = item;
    return visible;
  });
  return {
    mode: 'production',
    revision: state.revision,
    currentUserId: actor.id,
    mustChangePassword: false,
    notificationsReadAt: actor.notificationsReadAt ?? null,
    users,
    departments: departmentScope,
    ...(can(state, 'operate') && { transferDepartments: state.departments.filter(d => d.active).map(({ id, name }) => ({ id, name })) }),
    categories: state.categories,
    conversations,
    leads: getVisibleLeads(state),
    audit: can(state, 'viewAudit') ? state.audit : [],
    flow: can(state, 'manageFlow') ? state.flow : { options: [] },
    settings: state.settings,
    quickReplies: visibleQuickReplies(state),
    whatsapp: {
      configured: whatsappConfigured,
      connected: Boolean(whatsappConfigured && state.whatsappLastInboundAt),
      mode: state.whatsappChannel?.mode ?? 'active',
      operationalSince: state.whatsappChannel?.operationalSince ?? null,
    },
    automation: can(state, 'manageSettings') ? normalizeAutomation(state.automation) : { topics: normalizeAutomation(state.automation).topics.filter(topic => actor.departmentIds.includes(topic.departmentId)), campaigns: [], settings: {} },
  };
}

function string(value, max, required = false) {
  if (typeof value !== 'string' || value.length > max || (required && !value.trim())) throw badInput();
  return value;
}

function id(value) {
  if (typeof value !== 'string' || !idPattern.test(value)) throw badInput();
  return value;
}

function optionalId(value) {
  return value ? id(value) : undefined;
}

function boolean(value) {
  if (typeof value !== 'boolean') throw badInput();
  return value;
}

function profilePhoto(base64) {
  if (base64 === null) return null;
  const invalid = () => new HttpError(400, 'Escolha uma foto JPEG válida de até 120 KB.');
  if (typeof base64 !== 'string' || base64.length > 163840 || base64.length % 4 !== 0 || !/^[a-zA-Z0-9+/]+={0,2}$/.test(base64)) throw invalid();
  const data = Buffer.from(base64, 'base64');
  if (data.length < 12 || data.readUInt16BE(0) !== 0xffd8 || data.readUInt16BE(data.length - 2) !== 0xffd9) throw invalid();
  let offset = 2;
  while (offset + 10 < data.length && data[offset] === 0xff) {
    const marker = data[offset + 1];
    const length = data.readUInt16BE(offset + 2);
    if (length < 2 || offset + 2 + length > data.length) break;
    if ([0xc0, 0xc1, 0xc2].includes(marker)) {
      const height = data.readUInt16BE(offset + 5);
      const width = data.readUInt16BE(offset + 7);
      if (length < 8 || width !== 256 || height !== 256) break;
      return { data, mime: 'image/jpeg' };
    }
    offset += 2 + length;
  }
  throw invalid();
}

function integer(value) {
  if (!Number.isSafeInteger(value)) throw badInput();
  return value;
}

function cleanAction(input) {
  const { type } = input;
  switch (type) {
    case 'saveTopic':
    case 'saveAutomationSettings':
    case 'saveCampaign':
      return { type, ...(type === 'saveTopic' ? { topic: input.topic } : type === 'saveCampaign' ? { campaign: input.campaign } : { settings: input.settings }) };
    case 'saveIntakeRule': {
      const item = input.rule;
      if (!item || !Array.isArray(item.phrases) || item.phrases.length > 12) throw badInput();
      return { type, rule: { optionId: id(item.optionId), phrases: item.phrases.map(phrase => string(phrase, 80, true)) } };
    }
    case 'saveQuickReply': {
      const item = input.quickReply;
      if (!item || !Array.isArray(item.departmentIds) || item.departmentIds.length > 50) throw badInput();
      return { type, quickReply: { id: optionalId(item.id), title: string(item.title, 80, true), shortcut: string(item.shortcut, 33, true),
        body: string(item.body, 2000, true), active: boolean(item.active), departmentIds: item.departmentIds.map(id) } };
    }
    case 'classifyLead':
      return { type, id: id(input.id) };
    case 'reviewLeadClassification':
      return { type, id: id(input.id), topicId: id(input.topicId) };
    case 'saveLeadConsent':
      return { type, id: id(input.id), allowed: boolean(input.allowed), source: string(input.source, 200, true) };
    case 'claim':
      return { type, id: id(input.id) };
    case 'takeOver':
      return { type, id: id(input.id), expectedAgentId: input.expectedAgentId === '' ? '' : id(input.expectedAgentId),
        expectedAssignedAt: string(input.expectedAssignedAt, 40) };
    case 'reply':
      return { type, id: id(input.id), text: string(input.text, 2000, true) };
    case 'close':
      return { type, id: id(input.id), categoryId: id(input.categoryId), notes: string(input.notes ?? '', 1000) };
    case 'transfer':
      return { type, id: id(input.id), departmentId: id(input.departmentId), notes: string(input.notes ?? '', 1000) };
    case 'setPresence':
      return { type, status: string(input.status, 20, true) };
    case 'updateLead':
      return { type, id: id(input.id), status: string(input.status, 20, true) };
    case 'reassignLead':
      return { type, id: id(input.id), departmentId: id(input.departmentId), expectedDepartmentId: id(input.expectedDepartmentId), notes: string(input.notes ?? '', 500) };
    case 'saveUser': {
      const user = input.user;
      if (!user || !Array.isArray(user.departmentIds) || user.departmentIds.length > 50) throw badInput();
      return { type, user: {
        id: optionalId(user.id),
        name: string(user.name, 100, true),
        email: normalizeEmail(string(user.email, 254, true)),
        role: string(user.role, 20, true),
        status: string(user.status, 20, true),
        active: boolean(user.active),
        capacity: user.capacity == null ? undefined : integer(user.capacity),
        departmentIds: user.departmentIds.map(id),
        receptionBackup: user.receptionBackup === undefined ? undefined : boolean(user.receptionBackup),
        initialPassword: user.id ? undefined : string(user.initialPassword, 128, true),
      } };
    }
    case 'saveDepartment': {
      const item = input.department;
      if (!item) throw badInput();
      return { type, department: {
        id: optionalId(item.id), name: string(item.name, 80, true), description: string(item.description ?? '', 300),
        color: string(item.color, 7, true), active: boolean(item.active),
      } };
    }
    case 'saveCategory': {
      const item = input.category;
      if (!item) throw badInput();
      return { type, category: {
        id: optionalId(item.id), name: string(item.name, 80, true),
        leadDepartmentId: optionalId(item.leadDepartmentId) ?? null, active: boolean(item.active),
      } };
    }
    case 'saveFlow': {
      const item = input.flow;
      if (!item || !Array.isArray(item.options) || item.options.length > 10) throw new HttpError(400, 'O menu do WhatsApp aceita até 10 opções.');
      return { type, flow: {
        welcome: string(item.welcome, 600, true), afterHours: string(item.afterHours ?? '', 600),
        fallbackDepartmentId: id(item.fallbackDepartmentId),
        options: item.options.map(option => {
          if (!option) throw badInput();
          return { id: optionalId(option.id), label: string(option.label, 24, true), departmentId: id(option.departmentId) };
        }),
      } };
    }
    case 'saveSettings': {
      const item = input.settings;
      if (!item || typeof item !== 'object' || Array.isArray(item)) throw badInput();
      const settings = {};
      if (Object.hasOwn(item, 'routing')) settings.routing = string(item.routing, 20, true);
      if (Object.hasOwn(item, 'capacity')) settings.capacity = integer(item.capacity);
      if (Object.hasOwn(item, 'slaMinutes')) settings.slaMinutes = integer(item.slaMinutes);
      if (Object.keys(settings).length === 0) throw badInput();
      return { type, settings };
    }
    default:
      throw new HttpError(400, 'Ação não disponível no ambiente de atendimento.');
  }
}

function loginThrottle() {
  const entries = new Map();
  const interval = 10 * 60 * 1000;
  return (key, limit) => {
    const now = Date.now();
    if (entries.size >= 2000) {
      for (const [entryKey, value] of entries) if (value.until <= now) entries.delete(entryKey);
      if (entries.size >= 2000 && !entries.has(key)) throw new HttpError(429, 'Muitas tentativas. Aguarde e tente novamente.');
    }
    const previous = entries.get(key);
    const value = previous?.until > now ? previous : { count: 0, until: now + interval };
    value.count++;
    entries.set(key, value);
    if (value.count > limit) throw new HttpError(429, 'Muitas tentativas. Aguarde e tente novamente.');
  };
}

export function createHospitalServer({ store, accounts, webhook, device, deviceTransport = Boolean(device), appOrigin, panelOrigin, staticDirectory, ready, wakeOutbox = () => {}, mediaClient, classifier, automationCapabilities = {}, automaticIntakeReplies = true, metaDisplayPhone, metaConnection, campaigns }) {
  const intakeTest = createIntakeRouter(classifier);
  const origin = new URL(appOrigin);
  const secure = origin.protocol === 'https:';
  const cookieName = secure ? '__Host-ho_session' : 'ho_local_session';
  const staticRoot = resolve(staticDirectory);
  const viewers = new Set();
  const pendingViewers = new Map();
  let pendingStreams = 0;
  const throttle = loginThrottle();
  let revisionUnsubscribe;
  let observedRevision;
  let revisionListenerHealthy = false;
  let mediaDownloads = 0;

  function setCookie(res, value, maxAge) {
    res.setHeader('Set-Cookie', `${cookieName}=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${secure ? '; Secure' : ''}`);
  }

  function getCookie(req) {
    const cookies = String(req.headers.cookie ?? '').split(';').map(piece => piece.trim());
    return cookies.find(piece => piece.startsWith(cookieName + '='))?.slice(cookieName.length + 1);
  }

  function project(state) {
    const result = userFacingState(state, Boolean(webhook || deviceTransport));
    if (deviceTransport) result.whatsapp.connected = device.connected();
    const actor = currentUser(state);
    if (!actor.mustChangePassword && actor.role === 'admin') {
      Object.assign(result.whatsapp, {
        transport: deviceTransport ? 'device' : 'meta',
        displayPhone: deviceTransport ? device.snapshot().phone : metaDisplayPhone || null,
        lastInboundAt: state.whatsappLastInboundAt ?? null,
        automaticIntakeReplies,
      });
      result.automationCapabilities = { ...automationCapabilities, campaigns: campaigns?.publicConfig() ?? { configured: false, maxRecipients: 100, reason: 'Os envios ainda precisam ser habilitados após a conferência do canal.' } };
      const meta = metaConnection?.publicConfig() ?? { configured: false, reason: 'A conexão pelo WhatsApp Business ainda precisa ser habilitada na Meta.' };
      const registration = state.whatsappConnection;
      const confirmed = registration?.status === 'connected' && registration.phoneNumberId === meta.phoneNumberId
        && registration.wabaId === meta.wabaId && Date.parse(registration.expiresAt) > Date.now();
      result.integrations = { device: device?.snapshot() ?? { configured: false, status: 'disabled' }, meta: { ...meta, ...(confirmed && {
        numberOnBusinessApp: true, displayPhoneNumber: registration.displayPhoneNumber,
      }) } };
      result.supportReport = { automatic: Boolean((deviceTransport ? device.connected() : webhook) && state.whatsappLastInboundAt && state.whatsappChannel?.mode === 'active') };
    }
    return result;
  }

  function closeViewer(viewer) {
    viewers.delete(viewer);
    if (!viewer.res.writableEnded) viewer.res.end();
  }

  async function publish(viewer, checkSession = false) {
    if (!viewers.has(viewer)) return;
    viewer.dirty = true;
    viewer.checkSession ||= checkSession;
    if (viewer.busy) return;
    viewer.busy = true;
    try {
      while (viewer.dirty && viewers.has(viewer)) {
        viewer.dirty = false;
        if (viewer.checkSession) {
          viewer.checkSession = false;
          await accounts.verify(viewer.cookie);
        }
        if (revisionListenerHealthy && viewer.revision !== undefined && viewer.revision === observedRevision) continue;
        const state = project(await store.read(viewer.uid, { sessionId: viewer.sessionId }));
        if (Number.isSafeInteger(state.revision)) observedRevision = Math.max(observedRevision ?? 0, state.revision);
        if (!viewers.has(viewer) || state.revision === viewer.revision) continue;
        viewer.revision = state.revision;
        if (!viewer.res.write(`event: state\ndata: ${JSON.stringify({ state })}\n\n`)) {
          await once(viewer.res, 'drain', { signal: AbortSignal.timeout(10_000) });
        }
      }
    } catch (error) {
      if (viewers.has(viewer) && [401, 403].includes(error.status)) viewer.res.write('event: session-ended\ndata: {}\n\n');
      closeViewer(viewer);
    } finally {
      viewer.busy = false;
    }
  }

  async function stream(req, res, profile) {
    const pending = pendingViewers.get(profile.id) ?? 0;
    if (viewers.size + pendingStreams >= 150 || [...viewers].filter(viewer => viewer.uid === profile.id).length + pending >= 6) {
      throw new HttpError(429, 'Limite de conexões abertas. Feche uma aba e tente novamente.');
    }
    pendingStreams++;
    pendingViewers.set(profile.id, pending + 1);
    try { await accounts.renewPresence?.(profile); }
    finally {
      pendingStreams--;
      const remaining = pendingViewers.get(profile.id) - 1;
      if (remaining) pendingViewers.set(profile.id, remaining);
      else pendingViewers.delete(profile.id);
    }
    if (res.destroyed || res.writableEnded) return;
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-store, no-transform',
      'X-Accel-Buffering': 'no',
    });
    res.flushHeaders();
    res.write('retry: 2000\n\n');
    const viewer = { res, uid: profile.id, sessionId: profile.sessionId, cookie: getCookie(req) };
    viewers.add(viewer);
    res.once('close', () => viewers.delete(viewer));
    void publish(viewer);
  }

  async function staticFile(req, res, url) {
    if (!['GET', 'HEAD'].includes(req.method)) throw new HttpError(405, 'Método não permitido.');
    const aliases = { '/privacidade': '/legal/privacidade.html', '/exclusao': '/legal/exclusao.html' };
    const pathname = decodeURIComponent(url.pathname);
    const decoded = Object.hasOwn(aliases, pathname) ? aliases[pathname] : pathname;
    if (panelOrigin && (decoded === '/' || decoded === '/index.html')) {
      res.writeHead(302, { Location: `${panelOrigin}/`, 'Cache-Control': 'no-store' });
      return res.end();
    }
    if (panelOrigin && !legalAssets.has(decoded)) throw new HttpError(404, 'Página não encontrada.');
    if (decoded.split('/').some(part => part === '.' || part === '..')
      || (!['/', '/favicon.svg'].includes(decoded) && !/^\/(src|brand|legal)\/[a-zA-Z0-9_./-]+$/.test(decoded))) {
      throw new HttpError(404, 'Página não encontrada.');
    }
    const file = resolve(staticRoot, decoded === '/' ? 'index.html' : '.' + decoded);
    const contentType = contentTypes[extname(file)];
    if (!file.startsWith(staticRoot + sep) || !contentType) throw new HttpError(404, 'Página não encontrada.');
    let bytes;
    try {
      bytes = await readFile(file);
    } catch (error) {
      if (error.code === 'ENOENT' || error.code === 'EISDIR') throw new HttpError(404, 'Página não encontrada.');
      throw error;
    }
    res.writeHead(200, { 'Content-Type': contentType, 'Cache-Control': 'no-cache' });
    res.end(req.method === 'HEAD' ? undefined : bytes);
  }

  async function dispatch(req, res) {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Content-Security-Policy', metaConnection?.publicConfig().configured
      ? "default-src 'self'; script-src 'self' https://connect.facebook.net; style-src 'self' 'unsafe-inline'; connect-src 'self' https://www.facebook.com https://graph.facebook.com; img-src 'self' data: https://www.facebook.com; frame-src https://www.facebook.com https://web.facebook.com https://staticxx.facebook.com; media-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'"
      : "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'; img-src 'self' data:; media-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'");
    if (secure) res.setHeader('Strict-Transport-Security', 'max-age=31536000');
    const url = new URL(req.url, origin);
    const { pathname } = url;
    if (req.method === 'GET' && pathname === '/livez') return sendJson(res, 200, { status: 'alive' });
    if (req.method === 'GET' && pathname === '/healthz') {
      if (ready && !await ready()) throw new HttpError(503, 'O banco está indisponível. O atendimento aguarda a recuperação da conexão.');
      return sendJson(res, 200, { status: 'ok' });
    }
    if (pathname === '/webhooks/whatsapp') {
      if (!webhook) throw new HttpError(404, 'Canal ainda indisponível.');
      return webhook(req, res, url, body);
    }
    if (pathname !== '/api' && !pathname.startsWith('/api/')) return staticFile(req, res, url);
    if (sensitiveMethods.has(req.method) && (req.headers.origin !== origin.origin || req.headers['sec-fetch-site'] === 'cross-site')) {
      throw new HttpError(403, 'Origem não permitida.');
    }
    if (req.method === 'GET' && pathname === '/api/config') return sendJson(res, 200, { mode: 'production' });
    if (['GET', 'HEAD'].includes(req.method) && pathname === '/api/profile/default-photo') {
      const asset = await readFile(resolve(staticRoot, 'brand/hospital-profile.png'));
      res.writeHead(200, { 'Content-Type': 'image/png', 'Content-Length': asset.length, 'Cache-Control': 'public, max-age=3600' });
      return res.end(req.method === 'HEAD' ? undefined : asset);
    }
    if (req.method === 'POST' && pathname === '/api/logout') {
      const cookie = getCookie(req);
      await accounts.logout?.(cookie);
      for (const viewer of viewers) if (viewer.cookie === cookie) closeViewer(viewer);
      setCookie(res, '', 0);
      return sendJson(res, 200, { ok: true });
    }
    if (req.method === 'POST' && pathname === '/api/login') {
      const input = await jsonBody(req);
      throttle(`login:${normalizeEmail(input.email).slice(0, 254)}`, 15);
      const { uid, cookie, sessionId } = await accounts.login(input);
      const state = project(await store.read(uid, { sessionId }));
      setCookie(res, cookie, sessionMs / 1000);
      return sendJson(res, 200, { state });
    }
    if (req.method === 'POST' && pathname === '/api/password-reset') {
      const { email } = await jsonBody(req);
      throttle(`reset:${normalizeEmail(email).slice(0, 254)}`, 3);
      await accounts.resetPassword(email);
      return sendJson(res, 200, { ok: true });
    }
    if (req.method === 'POST' && pathname === '/api/presence/heartbeat') {
      await jsonBody(req);
      await accounts.heartbeat(getCookie(req));
      return sendJson(res, 200, { ok: true });
    }
    const profile = await accounts.verify(getCookie(req));
    if (req.method === 'GET' && pathname === '/api/state') return sendJson(res, 200, { state: project(await store.read(profile.id, { sessionId: profile.sessionId })) });
    if (req.method === 'GET' && pathname === '/api/events') return stream(req, res, profile);
    if (req.method === 'POST' && pathname === '/api/password') {
      const input = await jsonBody(req);
      throttle(`password:${profile.id}`, 10);
      const { uid, cookie, sessionId } = await accounts.changePassword(profile, input);
      const state = project(await store.read(uid, { sessionId }));
      setCookie(res, cookie, sessionMs / 1000);
      return sendJson(res, 200, { state });
    }
    if (profile.mustChangePassword) throw new HttpError(403, 'Altere a senha inicial para acessar o painel.');
    if (req.method === 'POST' && pathname === '/api/support/report') {
      if (profile.role !== 'admin') throw new HttpError(403, 'Somente a administração pode reportar problemas pelo canal do hospital.');
      if (!(deviceTransport ? device.connected() : webhook)) throw new HttpError(409, 'O WhatsApp do hospital ainda está desconectado.');
      throttle(`support:${profile.id}`, 4);
      const input = await jsonBody(req, 4096);
      const report = {
        requestId: id(input.requestId),
        page: string(input.page, 50, true),
        description: string(input.description, 600, true),
      };
      await store.queueSupportReport(profile.id, report, { sessionId: profile.sessionId });
      wakeOutbox();
      return sendJson(res, 202, { status: 'queued' });
    }
    if (req.method === 'POST' && pathname === '/api/automation/test') {
      if (profile.role !== 'admin') throw new HttpError(403, 'Somente a administração pode testar a classificação.');
      throttle(`classification:${profile.id}`, 10);
      const input = await jsonBody(req);
      const text = string(input.text, 2000, true);
      const current = await store.read(profile.id, { sessionId: profile.sessionId });
      const automation = normalizeAutomation(current.automation);
      const result = await classifier?.classify({ text, topics: automation.topics.filter(topic => topic.active && current.departments.some(department => department.active && department.id === topic.departmentId)), settings: { ...automation.settings, classificationEnabled: true } });
      return sendJson(res, 200, { result: result ?? null });
    }
    if (req.method === 'POST' && pathname === '/api/automation/intake-test') {
      if (profile.role !== 'admin') throw new HttpError(403, 'Somente a administração pode testar a triagem.');
      throttle(`intake-test:${profile.id}`, 12);
      const input = await jsonBody(req, 4096);
      const sample = string(input.text, 800, true);
      const current = await store.read(profile.id, { sessionId: profile.sessionId });
      const plan = intakePlan(current);
      const match = await intakeTest.inspect(sample, plan);
      const option = plan.options.find(option => option.id === match?.optionId);
      const department = current.departments.find(item => item.id === option?.departmentId);
      return sendJson(res, 200, { result: option && department ? { ...match, departmentName: department.name, optionLabel: option.label } : null,
        aiAvailable: classifier?.capabilities.aiAvailable === true });
    }
    if (req.method === 'POST' && pathname === '/api/automation/draft') {
      if (profile.role !== 'admin') throw new HttpError(403, 'Somente a administração pode preparar mensagens.');
      throttle(`draft:${profile.id}`, 6);
      const input = await jsonBody(req);
      const current = await store.read(profile.id, { sessionId: profile.sessionId });
      const automation = normalizeAutomation(current.automation);
      const draft = await classifier?.draftMessage({ topicId: id(input.topicId), purpose: string(input.purpose, 600, true), topics: automation.topics, settings: automation.settings });
      if (!draft) throw new HttpError(409, 'A DeepSeek não está habilitada ou não retornou um rascunho válido. Confira a configuração e tente novamente.');
      return sendJson(res, 200, { draft });
    }
    if (req.method === 'POST' && ['/api/campaigns/preview', '/api/campaigns/launch'].includes(pathname)) {
      if (profile.role !== 'admin') throw new HttpError(403, 'Somente a administração pode revisar e iniciar campanhas.');
      if (!campaigns) throw new HttpError(503, 'Os envios de campanhas ainda não estão configurados.');
      throttle(`campaign:${profile.id}`, 6);
      const input = await jsonBody(req, 16 * 1024);
      const campaignId = id(input.campaignId);
      if (pathname.endsWith('/preview')) return sendJson(res, 200, { preview: await campaigns.preview(profile, { campaignId }) });
      const result = await campaigns.launch(profile, {
        campaignId, nonce: string(input.nonce, 128, true), confirmName: string(input.confirmName, 100, true), confirmCount: integer(input.confirmCount),
      });
      wakeOutbox();
      return sendJson(res, 200, { result });
    }
    if (pathname === '/api/integrations/device' || pathname === '/api/integrations/device/begin') {
      if (profile.role !== 'admin') throw new HttpError(403, 'Somente a administração pode conectar o canal.');
      if (!device) throw new HttpError(503, 'O pareamento por QR Code ainda precisa ser ativado no servidor.');
      if (req.method === 'GET' && pathname === '/api/integrations/device') {
        throttle(`device-status:${profile.id}`, 120);
        return sendJson(res, 200, device.snapshot({ includeQr: true }));
      }
      if (req.method === 'POST' && pathname === '/api/integrations/device/begin') {
        throttle(`device-begin:${profile.id}`, 6);
        await jsonBody(req, 1024);
        if (ready && !await ready()) throw new HttpError(503, 'Aguarde o servidor da central ficar disponível.');
        return sendJson(res, 202, device.begin());
      }
      throw new HttpError(405, 'Método não permitido.');
    }
    if (req.method === 'POST' && pathname.startsWith('/api/integrations/meta/')) {
      if (profile.role !== 'admin') throw new HttpError(403, 'Somente a administração pode conectar o canal.');
      if (!metaConnection) throw new HttpError(503, 'Conexão com a Meta ainda não configurada.');
      throttle(`meta-connect:${profile.id}`, 6);
      const input = await jsonBody(req, 16 * 1024);
      if (pathname.endsWith('/begin')) return sendJson(res, 200, await metaConnection.begin(profile));
      if (pathname.endsWith('/complete')) return sendJson(res, 200, await metaConnection.complete(profile, input));
      throw new HttpError(404, 'Etapa de conexão não encontrada.');
    }
    const mediaRoute = /^\/api\/conversations\/([^/]+)\/messages\/([^/]+)\/media$/.exec(pathname);
    if (mediaRoute) {
      if (req.method !== 'GET') throw new HttpError(405, 'Método não permitido.');
      const media = await store.readMedia(profile.id, id(decodeURIComponent(mediaRoute[1])), id(decodeURIComponent(mediaRoute[2])), { sessionId: profile.sessionId });
      if (!mediaClient) throw new HttpError(503, 'O canal de anexos ainda não está disponível.');
      if (mediaDownloads >= 4) throw new HttpError(429, 'Aguarde a conclusão dos downloads em andamento.');
      const controller = new AbortController();
      const aborted = () => controller.abort();
      res.once('close', aborted);
      mediaDownloads++;
      let file;
      try { file = await mediaClient.getMedia(media, { signal: controller.signal }); }
      finally { mediaDownloads--; res.removeListener('close', aborted); }
      if (res.destroyed) return;
      const extension = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif', 'audio/ogg': 'ogg', 'audio/mpeg': 'mp3', 'audio/mp4': 'm4a', 'audio/aac': 'aac', 'audio/wav': 'wav', 'audio/amr': 'amr', 'audio/webm': 'webm', 'audio/flac': 'flac', 'application/pdf': 'pdf' }[media.mimeType] || 'bin';
      const filename = (media.filename || `anexo-${media.type}.${extension}`).replace(/[\\/\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, '_').slice(0, 240).toWellFormed();
      const fallback = filename.replace(/[^\x20-\x7e]|["\\]/g, '_');
      const encoded = encodeURIComponent(filename).replace(/[!'()*]/g, char => '%' + char.charCodeAt(0).toString(16).toUpperCase());
      const disposition = file.inline && url.searchParams.get('download') !== '1' ? 'inline' : 'attachment';
      const headers = {
        'Content-Type': file.mimeType, 'Cache-Control': 'private, no-store',
        'Content-Disposition': `${disposition}; filename="${fallback}"; filename*=UTF-8''${encoded}`,
        'Content-Security-Policy': "default-src 'none'; sandbox", 'Accept-Ranges': 'bytes',
      };
      let bytes = file.data;
      let status = 200;
      if (req.headers.range) {
        const match = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range);
        const start = match?.[1] ? Number(match[1]) : match?.[2] ? Math.max(bytes.length - Number(match[2]), 0) : NaN;
        const end = match?.[1] && match[2] ? Math.min(Number(match[2]), bytes.length - 1) : bytes.length - 1;
        if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || start > end || start >= bytes.length) {
          res.writeHead(416, { ...headers, 'Content-Range': `bytes */${bytes.length}` });
          return res.end();
        }
        headers['Content-Range'] = `bytes ${start}-${end}/${bytes.length}`;
        bytes = bytes.subarray(start, end + 1);
        status = 206;
      }
      res.writeHead(status, { ...headers, 'Content-Length': bytes.length });
      return res.end(bytes);
    }
    if (req.method === 'POST' && pathname === '/api/profile/photo') {
      const { data } = await jsonBody(req, 170 * 1024);
      await store.setProfilePhoto(profile.id, profilePhoto(data));
      return sendJson(res, 200, { state: project(await store.read(profile.id, { sessionId: profile.sessionId })) });
    }
    if (req.method === 'POST' && pathname === '/api/profile/preferences') {
      const { theme } = await jsonBody(req, 1024);
      if (!accountThemes.includes(theme)) throw badInput();
      await store.setAccountTheme(profile.id, theme);
      return sendJson(res, 200, { state: project(await store.read(profile.id, { sessionId: profile.sessionId })) });
    }
    if (req.method === 'POST' && pathname === '/api/notifications/read') {
      await store.markNotificationsRead(profile.id);
      return sendJson(res, 200, { state: project(await store.read(profile.id, { sessionId: profile.sessionId })) });
    }
    if (req.method === 'GET' && pathname.startsWith('/api/avatars/')) {
      const owner = await store.getUser(id(decodeURIComponent(pathname.split('/').at(-1))));
      if (!owner || (owner.id !== profile.id && profile.role !== 'admin'
        && !(profile.role === 'supervisor' && owner.departmentIds.some(value => profile.departmentIds.includes(value))))) {
        throw new HttpError(404, 'Foto indisponível.');
      }
      const photo = await store.getProfilePhoto(owner.id);
      if (!photo) throw new HttpError(404, 'Foto indisponível.');
      res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Cache-Control': 'private, no-store' });
      return res.end(photo.data);
    }
    if (req.method === 'GET' && pathname.startsWith('/api/conversations/')) {
      const { recipient, intakeOptionId, ...conversation } = await store.readConversation(profile.id, id(decodeURIComponent(pathname.split('/').at(-1))), { sessionId: profile.sessionId });
      return sendJson(res, 200, { conversation });
    }
    if (req.method === 'POST' && pathname === '/api/actions') {
      const action = cleanAction(await jsonBody(req));
      if (action.type === 'reply' && deviceTransport && !device.connected()) throw new HttpError(409, 'O WhatsApp do hospital está desconectado.');
      let state;
      if (action.type === 'saveUser') {
        if (profile.role !== 'admin') throw new HttpError(403, 'Somente a administração pode gerenciar usuários.');
        if (!action.user.id) {
          state = await accounts.provision(profile.id, action.user, { sessionId: profile.sessionId });
        } else {
          const existing = await store.getUser(action.user.id);
          if (!existing) throw new HttpError(404, 'Usuário não encontrado.');
          if (existing.email !== action.user.email) throw new HttpError(400, 'O e-mail de acesso é fixo após o cadastro.');
          const { initialPassword, ...user } = action.user;
          state = await store.act(profile.id, { ...action, user }, { sessionId: profile.sessionId });
        }
      } else {
        state = action.type === 'classifyLead' && classifier
          ? await store.classifyLead(profile.id, action.id, { classifier, sessionId: profile.sessionId })
          : await store.act(profile.id, action, { sessionId: profile.sessionId });
      }
      if (action.type === 'reply') wakeOutbox();
      return sendJson(res, 200, { state: project(state) });
    }
    throw new HttpError(404, 'Página não encontrada.');
  }

  const server = createServer((req, res) => {
    dispatch(req, res).catch(error => {
      if (res.headersSent || res.destroyed) return res.destroy();
      const status = error.status || (error.code === 8 || error.code === 'resource-exhausted' ? 503 : error instanceof URIError ? 400 : 500);
      if (status >= 500) console.error('Falha no atendimento HTTP', { status, code: error.code ?? error.name });
      sendJson(res, status, { error: status >= 500 ? 'Serviço indisponível no momento. Tente novamente.' : error.message });
    });
  });
  server.requestTimeout = 30_000;
  server.headersTimeout = 15_000;
  server.on('listening', () => {
    revisionUnsubscribe = store.subscribe(
      revision => {
        revisionListenerHealthy = Number.isSafeInteger(revision);
        if (revisionListenerHealthy) observedRevision = Math.max(observedRevision ?? 0, revision);
        for (const viewer of viewers) void publish(viewer);
      },
      () => {
        revisionListenerHealthy = false;
        for (const viewer of viewers) closeViewer(viewer);
      },
    );
  });
  const heartbeat = setInterval(() => {
    for (const viewer of viewers) if (!viewer.res.writableNeedDrain) viewer.res.write(': heartbeat\n\n');
  }, 15_000);
  const sessionCheck = setInterval(() => {
    for (const viewer of viewers) void publish(viewer, true);
  }, 60_000);
  heartbeat.unref();
  sessionCheck.unref();

  server.stopStreams = () => {
    clearInterval(heartbeat);
    clearInterval(sessionCheck);
    revisionUnsubscribe?.();
    for (const viewer of viewers) closeViewer(viewer);
  };
  server.once('close', server.stopStreams);
  return server;
}
import { createIntakeRouter, intakePlan } from './intake-routing.mjs';
