import { createHash, randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { applyAction, can, canSupportReception, dispatchAvailable, getVisibleConversations, getVisibleLeads, initialState, isObservedEntry } from '../src/operations.js';
import { normalizeInboundMedia } from './whatsapp.mjs';
import { applyAutomationAction, attachLeadClassification, classifyText, normalizeAutomation } from '../src/automation.js';
import { applyQuickReplyAction } from '../src/quick-replies.js';
import { signedWhatsAppText } from '../src/message-signature.js';
import { SUPPORT_WHATSAPP, supportMessage } from '../src/support-report.js';
import { intakePlan } from './intake-routing.mjs';
import { accountThemes } from '../src/account-profile.js';

const DAY = 86_400_000;
const MAX_PHOTO_BYTES = 512 * 1024;
const SYSTEM = 'system';
const openActions = new Set(['receive', 'claim', 'takeOver', 'close', 'transfer', 'setPresence', 'saveUser', 'saveDepartment', 'saveSettings']);
const teamActions = new Set(['receive', 'takeOver', 'close', 'transfer', 'setPresence', 'saveUser', 'saveDepartment', 'saveSettings']);
const conversationActions = new Set(['claim', 'takeOver', 'reply', 'close', 'transfer']);
const actionPermissions = {
  claim: 'operate', takeOver: 'takeOver', reply: 'operate', close: 'operate', transfer: 'operate', setPresence: 'operate',
  saveUser: 'manageUsers', saveDepartment: 'manageDepartments', saveCategory: 'manageCategories',
  saveFlow: 'manageFlow', saveSettings: 'manageSettings', updateLead: 'viewLeads', reassignLead: 'viewLeads',
};
const iso = (timestamp = Date.now()) => new Date(timestamp).toISOString();
const text = (value) => typeof value === 'string' ? value.trim() : '';
const digest = (value) => createHash('sha256').update(value).digest('hex');
const phoneDigits = (value) => text(value).replace(/\D/g, '');

export class StoreError extends Error {
  constructor(code, status, message) {
    super(message);
    this.name = 'StoreError';
    this.code = code;
    this.status = status;
  }
}

function invalid(message) {
  throw new StoreError('invalid_action', 400, message);
}

function requireProfile(user) {
  if (!user?.active) throw new StoreError('forbidden', 403, 'Este perfil está indisponível.');
  return user;
}

function requireSession(user) {
  requireProfile(user);
  if (user.mustChangePassword) throw new StoreError('password_change_required', 403, 'Altere a senha inicial para acessar o painel.');
  return user;
}

function requireMetadata(snapshot) {
  if (!snapshot.exists) throw new StoreError('not_initialized', 503, 'A operação do hospital ainda não foi configurada.');
  return snapshot.data();
}

function validId(id) {
  return typeof id === 'string' && id.length > 0 && Buffer.byteLength(id) <= 1500
    && !id.includes('/') && id !== '.' && id !== '..' && !/^__.*__$/.test(id);
}

function documentData(snapshot) {
  return snapshot.exists ? { ...snapshot.data(), id: snapshot.id } : undefined;
}

async function rows(transaction, query) {
  return (await transaction.get(query)).docs.map(documentData);
}

function preview(summary) {
  return { ...summary, messages: summary.lastMessage ? [summary.lastMessage] : [] };
}

function firstMessageAt(value, now) {
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) ? iso(Math.min(timestamp, now)) : iso(now);
}

function validateFlow(draft) {
  if (draft?.options !== undefined && (!Array.isArray(draft.options) || draft.options.length > 10
    || draft.options.some((option) => Array.from(text(option?.label)).length > 24 || text(option?.id).length > 200))) {
    invalid('O menu do WhatsApp aceita até 10 opções e 24 caracteres por título.');
  }
  if (Array.from(text(draft?.welcome)).length > 1024) invalid('A mensagem de boas-vindas pode ter até 1024 caracteres.');
}

function outboxData(kind, to, body, at, extra) {
  return { kind, to, body, status: 'pending', createdAt: at, nextAttemptAt: at, attempts: 0, ...extra };
}

function compareActivity(left, right) {
  return (right.lastMessage?.at ?? right.createdAt).localeCompare(left.lastMessage?.at ?? left.createdAt);
}

function compareMessages(left, right) {
  return left.at.localeCompare(right.at) || left.sequence - right.sequence;
}

function latestMessage(previous, next) {
  return !previous || compareMessages(previous, next) <= 0 ? next : previous;
}

function jpegBytes(photo) {
  if (photo?.mime !== 'image/jpeg') invalid('Escolha uma imagem JPEG.');
  const data = photo.data;
  const isBase64 = typeof data === 'string' && data.length <= Math.ceil(MAX_PHOTO_BYTES / 3) * 4
    && /^[A-Za-z0-9+/]+={0,2}$/.test(data);
  const bytes = Buffer.isBuffer(data) ? data : isBase64 ? Buffer.from(data, 'base64') : null;
  if (!bytes || bytes.length < 4 || bytes.length > MAX_PHOTO_BYTES
    || bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[2] !== 0xff) {
    invalid('Escolha uma imagem JPEG de até 512 KB.');
  }
  return bytes;
}

export function createStore(db, { now: clock = Date.now, presenceMs = 120_000, renewAfterMs = 60_000, readCacheMs = 1000, classifier, routeIntake, automaticTyping = false, automaticIntakeReplies = true } = {}) {
  const meta = db.doc('hospitalOperations/main');
  const collection = (name) => meta.collection(name);
  const users = collection('users');
  const photos = collection('photos');
  const sessions = collection('sessions');
  const departments = collection('departments');
  const categories = collection('categories');
  const conversations = collection('conversations');
  const leads = collection('leads');
  const audit = collection('audit');
  const processed = collection('processedMessages');
  const intake = collection('pendingIntake');
  const intakeEvidence = collection('intakeEvidence');
  const pendingEchoes = collection('pendingEchoes');
  const outbox = collection('whatsappOutbox');
  const threadOwners = collection('whatsappThreadOwners');
  const openConversations = conversations.where('status', 'in', ['queued', 'active']);
  // Share only revision-bound collection snapshots. Authentication and the
  // requesting profile are checked in Firestore on every read, outside this
  // cache. Presence leases are never included in the cached data.
  const readSnapshots = new Map();
  const readLoads = new Map();

  async function sharedRead(transaction, metadata, kind, load) {
    const revision = metadata.revision;
    if (!Number.isSafeInteger(revision) || !(readCacheMs > 0)) return load();
    const at = clock();
    const key = `${revision}:${kind}`;
    const cached = readSnapshots.get(key);
    if (cached && cached.expiresAt > at) return cached.data;
    const pending = readLoads.get(key);
    if (pending) return pending;
    const promise = load().then(data => {
      // Keep memory bounded when revisions arrive continuously. A late load
      // may repopulate an older revision, but it can never serve a newer one.
      for (const [savedKey, saved] of readSnapshots) {
        if (saved.revision < revision || saved.expiresAt <= clock()) readSnapshots.delete(savedKey);
      }
      readSnapshots.set(key, { revision, expiresAt: clock() + readCacheMs, data });
      while (readSnapshots.size > 4) readSnapshots.delete(readSnapshots.keys().next().value);
      return data;
    });
    readLoads.set(key, promise);
    try { return await promise; }
    finally { if (readLoads.get(key) === promise) readLoads.delete(key); }
  }

  async function getUser(id) {
    if (!validId(id) || id === SYSTEM) return undefined;
    return documentData(await users.doc(id).get());
  }

  function sessionRef(id) {
    if (typeof id !== 'string' || !/^[a-f0-9]{64}$/.test(id)) {
      throw new StoreError('session_ended', 401, 'Entre novamente para continuar.');
    }
    return sessions.doc(id);
  }

  function requireRegistered(snapshot, userId, at = iso(clock())) {
    const session = snapshot.data();
    if (!snapshot.exists || session.userId !== userId || !(session.expiresAt > at)) {
      throw new StoreError('session_ended', 401, 'Entre novamente para continuar.');
    }
    return session;
  }

  async function registerSession(userId, id, expiresAt) {
    const ref = sessionRef(id);
    const at = iso(clock());
    if (typeof expiresAt !== 'string' || !Number.isFinite(Date.parse(expiresAt)) || expiresAt <= at) invalid('Sessão inválida.');
    await db.runTransaction(async transaction => {
      requireProfile(documentData(await transaction.get(profileRef(userId))));
      const expired = await rows(transaction, sessions.where('expiresAt', '<=', at).orderBy('expiresAt').limit(25));
      for (const session of expired) transaction.delete(sessions.doc(session.id));
      transaction.create(ref, { userId, expiresAt, presenceUntil: iso(0) });
    });
  }

  async function getSession(id) {
    return documentData(await sessionRef(id).get());
  }

  async function endSession(id) {
    const ref = sessionRef(id);
    return db.runTransaction(async transaction => {
      const metadata = requireMetadata(await transaction.get(meta));
      const session = await transaction.get(ref);
      if (!session.exists) return false;
      transaction.delete(ref);
      transaction.update(meta, { revision: metadata.revision + 1 });
      return true;
    });
  }

  async function renewPresence(userId, id, { email } = {}) {
    const ref = sessionRef(id);
    return db.runTransaction(async transaction => {
      const at = iso(clock());
      const [snapshot, profile] = await Promise.all([
        transaction.get(ref), transaction.get(profileRef(userId)),
      ]);
      const session = requireRegistered(snapshot, userId, at);
      const user = requireSession(documentData(profile));
      if (email !== undefined && user.email !== email) throw new StoreError('session_ended', 401, 'Entre novamente para continuar.');
      const until = iso(Math.min(Date.parse(session.expiresAt), Date.parse(at) + presenceMs));
      if (session.presenceUntil > iso(Date.parse(at) + presenceMs - renewAfterMs)) return false;

      let state;
      let next;
      if (!(session.presenceUntil > at) && user.status === 'available' && user.role !== 'admin') {
        const others = await rows(transaction, sessions.where('userId', '==', userId));
        if (!others.some(other => other.presenceUntil > at && other.expiresAt > at)) {
          const metadata = requireMetadata(await transaction.get(meta));
          state = await actionState(transaction, metadata, userId, user, { type: 'setPresence' });
          state.onlineUserIds = [...new Set([...state.onlineUserIds, userId])];
          next = dispatchAvailable(state, { at });
        }
      }
      transaction.update(ref, { presenceUntil: until });
      if (next && !isDeepStrictEqual(state.conversations, next.conversations)) writeState(transaction, state, next);
      return true;
    });
  }

  async function init(bootstrapUser) {
    return db.runTransaction(async (transaction) => {
      const snapshot = await transaction.get(meta);
      if (snapshot.exists) return snapshot.data().revision;
      const id = bootstrapUser?.id ?? bootstrapUser?.uid;
      const email = text(bootstrapUser?.email).toLowerCase();
      const name = text(bootstrapUser?.name);
      if (!validId(id) || id === SYSTEM || !email || !name) {
        throw new StoreError('not_initialized', 503, 'Configure a conta administrativa inicial antes de iniciar a operação.');
      }
      const defaults = initialState();
      transaction.create(meta, { revision: 1, flow: defaults.flow, settings: defaults.settings });
      transaction.create(users.doc(id), {
        id, name, email, role: 'admin', departmentIds: [], status: 'available',
        active: true, capacity: defaults.settings.capacity, mustChangePassword: false,
      });
      for (const department of defaults.departments) transaction.create(departments.doc(department.id), department);
      for (const category of defaults.categories) transaction.create(categories.doc(category.id), category);
      return 1;
    });
  }

  async function configureChannelMode(mode, transport = 'meta') {
    if (!['active', 'observe'].includes(mode)) invalid('Modo do canal inválido.');
    return db.runTransaction(async transaction => {
      const metadata = requireMetadata(await transaction.get(meta));
      if (metadata.whatsappChannel?.mode === mode && (metadata.whatsappChannel.transport ?? 'meta') === transport) return metadata.whatsappChannel;
      const changedAt = iso(clock());
      const operationalSince = mode === 'active' && metadata.whatsappChannel?.mode === 'observe'
        ? changedAt : metadata.whatsappChannel?.operationalSince;
      const channel = { mode, transport, generation: randomUUID(), changedAt, ...(operationalSince && { operationalSince }) };
      transaction.update(meta, { whatsappChannel: channel, revision: metadata.revision + 1 });
      return channel;
    });
  }

  async function publishDeviceConnection(connected) {
    return db.runTransaction(async transaction => {
      const metadata = requireMetadata(await transaction.get(meta));
      if (metadata.whatsappChannel?.transport !== 'device' || metadata.whatsappDeviceConnected === connected) return;
      transaction.update(meta, { whatsappDeviceConnected: connected, revision: metadata.revision + 1 });
    });
  }

  function channelFields(metadata) {
    return metadata.whatsappChannel?.generation ? { channelGeneration: metadata.whatsappChannel.generation } : {};
  }

  function ownershipRef(recipient, phone) {
    return threadOwners.doc(digest(phone || recipient));
  }

  async function receiveHandover(action) {
    const phone = phoneDigits(action.phone);
    if (!/^[1-9]\d{6,14}$/.test(phone) || typeof action.owned !== 'boolean' || !Number.isFinite(Date.parse(action.externalAt))) invalid('Transferência de controle inválida.');
    const at = iso(Date.parse(action.externalAt));
    const ref = ownershipRef(phone, phone);
    return db.runTransaction(async transaction => {
      const metadata = requireMetadata(await transaction.get(meta));
      const previous = (await transaction.get(ref)).data();
      if (previous && (previous.at > at || (previous.at === at && (previous.owned === false || action.owned === previous.owned)))) return { revision: metadata.revision, duplicate: true };
      const candidates = (await customerRecords(transaction, conversations, phone, phone)).filter(item => item.status !== 'closed');
      transaction.set(ref, { recipient: phone, owned: action.owned, at, receivedAt: iso(clock()) });
      for (const item of candidates) transaction.update(conversations.doc(item.id), { threadOwned: action.owned, threadOwnershipAt: at });
      transaction.update(meta, { revision: metadata.revision + 1 });
      return { revision: metadata.revision + 1 };
    });
  }

  function profileRef(actorId) {
    if (!validId(actorId) || actorId === SYSTEM) requireProfile(undefined);
    return users.doc(actorId);
  }

  async function queueSupportReport(actorId, { requestId, page, description }, { sessionId } = {}) {
    if (!/^[a-f0-9-]{36}$/.test(requestId) || !/^[\p{L}\p{N} .&-]{1,50}$/u.test(page)
      || text(description).length < 8 || description.length > 600) invalid('Descreva o problema com 8 a 600 caracteres.');
    const job = outbox.doc(digest(JSON.stringify(['support', actorId, requestId])));
    return db.runTransaction(async transaction => {
      if (sessionId) requireRegistered(await transaction.get(sessionRef(sessionId)), actorId);
      const actor = requireSession(documentData(await transaction.get(profileRef(actorId))));
      if (actor.role !== 'admin') throw new StoreError('forbidden', 403, 'Reporte disponível para a administração.');
      if ((await transaction.get(job)).exists) return;
      const metadata = requireMetadata(await transaction.get(meta));
      const now = clock();
      if (!metadata.whatsappLastInboundAt || metadata.whatsappChannel?.mode !== 'active') {
        throw new StoreError('channel_unavailable', 409, 'O canal ainda não está liberado para envio.');
      }
      const [records, pending, owner] = await Promise.all([
        customerRecords(transaction, conversations, SUPPORT_WHATSAPP, SUPPORT_WHATSAPP),
        transaction.get(intake.doc(digest(SUPPORT_WHATSAPP))),
        transaction.get(ownershipRef(SUPPORT_WHATSAPP, SUPPORT_WHATSAPP)),
      ]);
      if (owner.data()?.owned === false) throw new StoreError('thread_not_owned', 409, 'O contato de suporte está em outro provedor.');
      const inbound = Math.max(0, ...[pending.data()?.at, ...records.map(item => item.lastInboundAt)]
        .map(value => Date.parse(value)).filter(value => Number.isFinite(value) && value <= now));
      const expires = inbound + DAY;
      if (expires <= now) throw new StoreError('whatsapp_window_closed', 409, 'A janela de envio ao suporte está fechada. Abra a conversa no WhatsApp.');
      transaction.create(job, outboxData('text', SUPPORT_WHATSAPP, supportMessage(page, description), iso(now), {
        ...channelFields(metadata), phone: SUPPORT_WHATSAPP, supportExpiresAt: iso(expires),
      }));
    });
  }

  async function read(actorId, { sessionId } = {}) {
    const actorRef = profileRef(actorId);
    return db.runTransaction(async (transaction) => {
      const metadata = requireMetadata(await transaction.get(meta));
      if (sessionId) requireRegistered(await transaction.get(sessionRef(sessionId)), actorId);
      const actor = requireProfile(documentData(await transaction.get(actorRef)));
      if (actor.mustChangePassword) {
        return {
          revision: metadata.revision, currentUserId: actorId, users: [actor],
          conversations: [], leads: [], departments: [], categories: [], audit: [],
          flow: { options: [] }, settings: {},
        };
      }
      const [snapshot, recentAudit] = await Promise.all([
        sharedRead(transaction, metadata, 'state', async () => {
          const cutoff = iso(clock() - 31 * DAY);
          const [team, sectors, reasons, open, recent, recentLeads, activeLeads] = await Promise.all([
            rows(transaction, users), rows(transaction, departments), rows(transaction, categories),
            rows(transaction, openConversations), rows(transaction, conversations.where('closedAt', '>=', cutoff)),
            rows(transaction, leads.where('createdAt', '>=', cutoff)),
            rows(transaction, leads.where('status', 'in', ['new', 'in_progress'])),
          ]);
          const visibleLeads = [...new Map([...activeLeads, ...recentLeads].map((lead) => [lead.id, lead])).values()];
          return {
            users: team, departments: sectors, categories: reasons,
            conversations: [...open, ...recent].sort(compareActivity).map(preview),
            leads: visibleLeads.sort((left, right) => right.createdAt.localeCompare(left.createdAt)),
          };
        }),
        actor.role === 'admin'
          ? sharedRead(transaction, metadata, 'audit', () => rows(transaction, audit.orderBy('at', 'desc').limit(150)))
          : [],
      ]);
      // Never expose mutable references from one response to another caller.
      const data = structuredClone(snapshot);
      const actorIndex = data.users.findIndex(user => user.id === actorId);
      if (actorIndex < 0) data.users.push(actor);
      else data.users[actorIndex] = actor;
      return {
        ...metadata, ...data, currentUserId: actorId,
        audit: structuredClone(recentAudit),
      };
    }, { readOnly: true });
  }

  async function readConversation(actorId, id, { sessionId } = {}) {
    const actorRef = profileRef(actorId);
    if (!validId(id)) throw new StoreError('not_found', 404, 'Atendimento indisponível.');
    const ref = conversations.doc(id);
    return db.runTransaction(async (transaction) => {
      const [actorSnapshot, itemSnapshot] = await Promise.all([transaction.get(actorRef), transaction.get(ref)]);
      const actor = requireSession(documentData(actorSnapshot));
      if (sessionId) requireRegistered(await transaction.get(sessionRef(sessionId)), actorId);
      const item = documentData(itemSnapshot);
      if (!await canReadConversation(transaction, actor, item)) {
        throw new StoreError('not_found', 404, 'Atendimento indisponível.');
      }
      const messages = (await rows(transaction, ref.collection('messages').orderBy('sequence'))).sort(compareMessages);
      await Promise.all(messages.filter((message) => message.outboxId).map(async (message) => {
        const delivery = (await transaction.get(outbox.doc(message.outboxId))).data();
        if (delivery) message.deliveryStatus = delivery.deliveryStatus ?? delivery.status;
      }));
      return { ...item, messages };
    }, { readOnly: true });
  }

  async function canReadConversation(transaction, actor, item) {
    if (!item) return false;
    const visibility = { currentUserId: actor.id, users: [actor], conversations: [item] };
    if (item.status === 'queued' && canSupportReception(actor, item.departmentId) && !actor.departmentIds.includes(item.departmentId)) {
      const [channel, department] = await Promise.all([
        transaction.get(meta), transaction.get(departments.doc(item.departmentId)),
      ]);
      visibility.whatsappChannel = requireMetadata(channel).whatsappChannel;
      visibility.departments = [documentData(department)].filter(Boolean);
    }
    return getVisibleConversations(visibility).length > 0;
  }

  async function readMedia(actorId, conversationId, messageId, { sessionId } = {}) {
    const actorRef = profileRef(actorId);
    if (!validId(conversationId) || !validId(messageId)) throw new StoreError('not_found', 404, 'Anexo indisponível.');
    const ref = conversations.doc(conversationId);
    return db.runTransaction(async transaction => {
      const [actorSnapshot, itemSnapshot] = await Promise.all([transaction.get(actorRef), transaction.get(ref)]);
      const actor = requireSession(documentData(actorSnapshot));
      if (sessionId) requireRegistered(await transaction.get(sessionRef(sessionId)), actorId);
      const item = documentData(itemSnapshot);
      if (!await canReadConversation(transaction, actor, item)) {
        throw new StoreError('not_found', 404, 'Anexo indisponível.');
      }
      const message = documentData(await transaction.get(ref.collection('messages').doc(messageId)));
      const media = message?.from === 'patient' ? normalizeInboundMedia(message.media) : null;
      if (!media) throw new StoreError('not_found', 404, 'Anexo indisponível.');
      return media;
    }, { readOnly: true });
  }

  async function actionState(transaction, metadata, actorId, actor, action) {
    const type = action.type;
    const [team, sectors, reasons, subjects, leadSnapshot, liveSessions, departmentLeads] = await Promise.all([
      teamActions.has(type) ? rows(transaction, users) : actor ? [actor] : [],
      rows(transaction, departments),
      ['close', 'saveDepartment', 'saveCategory'].includes(type) ? rows(transaction, categories) : [],
      openActions.has(type) ? rows(transaction, openConversations)
        : type === 'reply' ? transaction.get(conversations.doc(action.id)).then(documentData).then((item) => item ? [item] : []) : [],
      ['updateLead', 'reassignLead'].includes(type) ? transaction.get(leads.doc(action.id)) : null,
      openActions.has(type) ? rows(transaction, sessions.where('presenceUntil', '>', iso(clock()))) : [],
      type === 'saveDepartment' && action.department?.active === false && validId(action.department.id) ? rows(transaction, leads.where('departmentId', '==', action.department.id)) : [],
    ]);
    return {
      ...metadata, currentUserId: actorId, users: team, departments: sectors, categories: reasons,
      onlineUserIds: [...new Set(liveSessions.filter(session => session.expiresAt > iso(clock())).map(session => session.userId))],
      conversations: subjects.map(preview), leads: leadSnapshot?.exists ? [documentData(leadSnapshot)] : departmentLeads, audit: [],
    };
  }

  function writeRows(transaction, target, previous, next) {
    const before = new Map(previous.map((item) => [item.id, item]));
    for (const item of next) {
      const existing = before.get(item.id);
      if (!existing) transaction.create(target.doc(item.id), item);
      else if (!isDeepStrictEqual(item, existing)) transaction.set(target.doc(item.id), item);
    }
  }

  function writeConversations(transaction, previous, next) {
    const before = new Map(previous.map((item) => [item.id, item]));
    for (const item of next) {
      const existing = before.get(item.id);
      if (isDeepStrictEqual(item, existing)) continue;
      const ref = conversations.doc(item.id);
      const { messages, messageCount = 0, lastMessage = null, ...fields } = item;
      let sequence = messageCount;
      let latest = lastMessage;
      for (const message of messages.slice(existing?.messages.length ?? 0)) {
        const id = String(++sequence);
        const saved = { ...message, id, sequence };
        latest = latestMessage(latest, saved);
        transaction.create(ref.collection('messages').doc(id), saved);
      }
      const summary = { ...fields, messageCount: sequence, lastMessage: latest };
      if (existing) transaction.set(ref, summary);
      else transaction.create(ref, summary);
    }
  }

  function writeState(transaction, previous, next, update = {}) {
    const revision = previous.revision + 1;
    writeRows(transaction, users, previous.users, next.users);
    writeRows(transaction, departments, previous.departments, next.departments);
    writeRows(transaction, categories, previous.categories, next.categories);
    writeRows(transaction, leads, previous.leads, next.leads);
    writeRows(transaction, audit, previous.audit, next.audit);
    writeConversations(transaction, previous.conversations, next.conversations);
    transaction.update(meta, {
      revision,
      ...(!isDeepStrictEqual(previous.flow, next.flow) ? { flow: next.flow } : {}),
      ...(!isDeepStrictEqual(previous.settings, next.settings) ? { settings: next.settings } : {}),
      ...update,
    });
    return revision;
  }

  function perform(state, action, options) {
    try {
      return applyAction(state, action, options);
    } catch (error) {
      throw new StoreError('invalid_action', 400, error.message);
    }
  }

  function whatsappEvent(action) {
    const externalId = text(action.externalMessageId);
    const recipient = text(action.recipient) || phoneDigits(action.phone);
    const phone = phoneDigits(action.phone);
    if (!externalId || externalId.length > 512 || !recipient || recipient.length > 256) invalid('Evento de mensagem inválido.');
    return { externalId, recipient, phone, eventRef: processed.doc(digest(externalId)) };
  }

  function matchingConversation(items, recipient, phone) {
    return items.find(item => item.channel === 'whatsapp' && item.recipient === recipient)
      ?? (phone && items.find(item => item.channel === 'whatsapp' && phoneDigits(item.phone) === phone));
  }

  function businessAppMessage(echo) {
    return {
      text: echo.text, from: 'agent', at: echo.at,
      source: 'business_app', externalMessageId: echo.externalMessageId,
    };
  }

  async function customerRecords(transaction, target, recipient, phone) {
    const [primary, aliases] = await Promise.all([
      rows(transaction, target.where('recipient', '==', recipient)),
      phone ? rows(transaction, target.where('phone', '==', phone)) : [],
    ]);
    return [...new Map([...primary, ...aliases].map(item => [item.id, item])).values()];
  }

  async function readPendingEchoes(transaction, recipient, phone) {
    return (await customerRecords(transaction, pendingEchoes, recipient, phone))
      .sort((left, right) => left.at.localeCompare(right.at));
  }

  async function observeIntakeState(transaction, metadata, recipient, phone) {
    const [sectors, customer] = await Promise.all([
      rows(transaction, departments),
      customerRecords(transaction, conversations, recipient, phone),
    ]);
    const open = customer.filter(item => item.status === 'queued' || item.status === 'active')
      .sort((left, right) => right.createdAt.localeCompare(left.createdAt));
    const existing = matchingConversation(open, recipient, phone);
    // Observation records intake but cannot send or distribute work. Query only
    // this contact's episodes; the live queue/team scan belongs to active mode.
    return {
      ...metadata, currentUserId: SYSTEM, users: [], departments: sectors, categories: [],
      conversations: existing ? [preview(existing)] : [], leads: [], audit: [], onlineUserIds: [],
    };
  }

  async function receiveEcho(action) {
    const { externalId, recipient, phone, eventRef } = whatsappEvent(action);
    const body = text(action.text);
    if (!body || Array.from(body).length > 4096 || !Number.isFinite(Date.parse(action.externalAt))) {
      invalid('Eco de mensagem inválido.');
    }
    return db.runTransaction(async transaction => {
      const at = iso(clock());
      const metadata = requireMetadata(await transaction.get(meta));
      if ((await transaction.get(eventRef)).exists) return { revision: metadata.revision, duplicate: true };
      const echo = { recipient, phone, externalMessageId: externalId, text: body, at: iso(Date.parse(action.externalAt)) };
      const candidates = (await customerRecords(transaction, conversations, recipient, phone))
        .filter(item => item.createdAt <= echo.at && (item.status !== 'closed' || echo.at <= item.closedAt))
        .sort((left, right) => right.createdAt.localeCompare(left.createdAt));
      const conversation = matchingConversation(candidates, recipient, phone);
      transaction.create(eventRef, { receivedAt: at, kind: 'echo' });
      if (!conversation) {
        transaction.create(pendingEchoes.doc(digest(externalId)), echo);
        return { revision: metadata.revision, pending: true };
      }
      const ref = conversations.doc(conversation.id);
      const sequence = (conversation.messageCount ?? 0) + 1;
      const message = { ...businessAppMessage(echo), id: String(sequence), sequence };
      transaction.create(ref.collection('messages').doc(message.id), message);
      transaction.update(ref, { messageCount: sequence, lastMessage: latestMessage(conversation.lastMessage, message) });
      transaction.update(meta, { revision: metadata.revision + 1 });
      return { revision: metadata.revision + 1 };
    });
  }

  async function receiveWhatsapp(action) {
    const { externalId, recipient, phone, eventRef } = whatsappEvent(action);
    const recipientRef = intake.doc(digest(recipient));
    const phoneRef = phone && phone !== recipient ? intake.doc(digest(phone)) : null;
    let inferredId;
    let inferencePlan;
    const persist = () => db.runTransaction(async (transaction) => {
      const now = clock();
      const at = iso(now);
      const inboundAt = firstMessageAt(action.externalAt, now);
      const metadata = requireMetadata(await transaction.get(meta));
      if ((await transaction.get(eventRef)).exists) return { revision: metadata.revision, duplicate: true };
      const [state, pending, alias, echoes] = await Promise.all([
        metadata.whatsappChannel?.mode === 'observe'
          ? observeIntakeState(transaction, metadata, recipient, phone)
          : actionState(transaction, metadata, SYSTEM, null, action),
        transaction.get(recipientRef),
        phoneRef ? transaction.get(phoneRef) : null,
        readPendingEchoes(transaction, recipient, phone),
      ]);
      const ownership = (await transaction.get(ownershipRef(recipient, phone))).data();
      const maySend = metadata.whatsappChannel?.mode !== 'observe' && ownership?.owned !== false;
      const existing = matchingConversation(state.conversations, recipient, phone);
      const activePending = [pending, alias].find((snapshot) => snapshot?.exists
        && Date.parse(snapshot.data().storedAt) > now - DAY);
      const explicitId = text(action.optionId);
      const body = text(action.text).slice(0, 4096);
      const numeric = /^[1-9]\d?$/.test(body) ? Number(body) : 0;
      const selectedId = explicitId || metadata.flow.options[numeric - 1]?.id;
      const media = normalizeInboundMedia(action.media);
      const observedReturn = existing && isObservedEntry(state, existing);
      const newIntake = maySend && (!existing || (observedReturn && inboundAt >= metadata.whatsappChannel.operationalSince))
        && Date.parse(inboundAt) > now - DAY;
      if (routeIntake && inferredId === undefined && newIntake && !selectedId && !numeric && !media && body) {
        return { plan: intakePlan(state) };
      }
      const inferred = newIntake && !selectedId && inferredId && isDeepStrictEqual(inferencePlan, intakePlan(state)) && metadata.flow.options.find(option => option.id === inferredId
        && state.departments.some(department => department.id === option.departmentId && department.active));
      const optionId = selectedId || inferred?.id;
      // Menu expiry controls whether to start a fresh intake. It must not
      // discard patient context that has not reached a conversation yet.
      const retained = new Map();
      for (const snapshot of [pending, alias]) {
        if (!snapshot?.exists) continue;
        const saved = snapshot.data();
        const previous = Array.isArray(saved.previousMessages) ? saved.previousMessages : [];
        const messages = [...previous, { text: saved.text, from: 'patient', at: saved.at, ...(saved.media && { media: saved.media }) }];
        for (const message of messages) {
          const key = digest(JSON.stringify([message.at, message.text, message.media?.id ?? null]));
          retained.set(key, message);
        }
      }
      const pendingMessages = [...retained.values()].sort((left, right) => left.at.localeCompare(right.at));
      const name = text(action.name).slice(0, 120) || 'Contato do WhatsApp';
      const update = { whatsappLastInboundAt: at };
      const responseFields = {
        ...channelFields(metadata), ...(phone && { phone }),
        supportExpiresAt: iso(Date.parse(inboundAt) + DAY),
        ...(automaticTyping && { typingMessageId: externalId }),
      };
      transaction.create(eventRef, { receivedAt: at });

      if (automaticIntakeReplies && newIntake && !activePending && !optionId) {
        transaction.set(recipientRef, {
          storedAt: at, text: body || 'Mensagem recebida.', at: inboundAt, ...(media && { media }),
          ...(pendingMessages.length && { previousMessages: pendingMessages }),
        });
        if (alias?.exists) transaction.delete(phoneRef);
        transaction.create(outbox.doc(randomUUID()), outboxData('menu', recipient, metadata.flow.welcome, at, {
          options: metadata.flow.options.map(({ id, label }) => ({ id, label })),
          ...responseFields,
        }));
        const revision = metadata.revision + 1;
        transaction.update(meta, { ...update, revision });
        return { revision };
      }

      const next = perform(state, {
        type: 'receive', name, phone, text: body || 'Mensagem recebida.',
        optionId,
      }, {
        at,
        whatsapp: {
          recipient, at: inboundAt, existingConversationId: existing?.id,
          resumeObserved: Boolean(newIntake && observedReturn),
          ...(media && { media }),
          firstMessages: !existing || observedReturn ? pendingMessages : [],
        },
      });
      const subject = matchingConversation(next.conversations, recipient, phone);
      if (inferred) {
        subject.intakeOptionId = inferred.id;
        if (automaticIntakeReplies) {
          const department = state.departments.find(item => item.id === subject.departmentId);
          transaction.create(outbox.doc(randomUUID()), outboxData('text', recipient,
            `Recebemos sua mensagem. Encaminhamos seu atendimento para ${department.name}.`, at, responseFields));
        }
      }
      if (ownership) {
        subject.threadOwned = ownership.owned;
        subject.threadOwnershipAt = ownership.at;
      }
      if (echoes.length) {
        const conversation = matchingConversation(next.conversations, recipient, phone);
        const matching = echoes.filter(echo => echo.at >= conversation.createdAt);
        conversation.messages.push(...matching.map(businessAppMessage));
        if (!existing) conversation.messages.sort((left, right) => left.at.localeCompare(right.at));
        for (const echo of matching) transaction.delete(pendingEchoes.doc(echo.id));
      }
      if (pending.exists) transaction.delete(recipientRef);
      if (alias?.exists) transaction.delete(phoneRef);
      return { revision: writeState(transaction, state, next, update) };
    });
    const result = await persist();
    if (!result.plan) return result;
    // The provider call happens outside the retryable transaction. The second
    // pass rechecks the conversation, ownership and saved menu before committing.
    inferencePlan = result.plan;
    try { inferredId = await routeIntake(text(action.text).slice(0, 4096), inferencePlan) || null; }
    catch { inferredId = null; }
    return persist();
  }

  async function act(actorId, action, { allowCreateWithId = false, sessionId } = {}) {
    if (actorId === SYSTEM) {
      if (action?.type === 'echo') return receiveEcho(action);
      if (action?.type === 'handover') return receiveHandover(action);
      if (action?.type !== 'receive') invalid('Ação de sistema inválida.');
      return receiveWhatsapp(action);
    }
    const actorRef = profileRef(actorId);
    if (action?.type === 'saveQuickReply') return actQuickReply(actorId, action, { sessionId });
    if (['saveTopic', 'saveIntakeRule', 'saveAutomationSettings', 'classifyLead', 'saveCampaign', 'reviewLeadClassification', 'saveLeadConsent'].includes(action?.type)) {
      return actAutomation(actorId, action, { sessionId });
    }
    if (!action || !Object.hasOwn(actionPermissions, action.type)) invalid('Ação indisponível na operação.');
    if ((conversationActions.has(action.type) || ['updateLead', 'reassignLead'].includes(action.type)) && !validId(action.id)) invalid('Identificador inválido.');
    if (action.type === 'saveUser' && (!validId(action.user?.id) || action.user.id === SYSTEM)) invalid('Vincule uma conta de acesso válida.');
    if (action.type === 'saveFlow') validateFlow(action.flow);

    let createdLeads = [];
    await db.runTransaction(async (transaction) => {
      const metadata = requireMetadata(await transaction.get(meta));
      if (sessionId) requireRegistered(await transaction.get(sessionRef(sessionId)), actorId);
      const actor = requireSession(documentData(await transaction.get(actorRef)));
      if (!can({ currentUserId: actorId, users: [actor] }, actionPermissions[action.type])) {
        throw new StoreError('forbidden', 403, 'Seu perfil não tem permissão para esta ação.');
      }
      const state = await actionState(transaction, metadata, actorId, actor, action);
      const subject = conversationActions.has(action.type)
        ? getVisibleConversations(state).find((item) => item.id === action.id) : null;
      if (conversationActions.has(action.type) && !subject) throw new StoreError('not_found', 404, 'Atendimento indisponível.');
      if (action.type === 'reassignLead') {
        const lead = getVisibleLeads(state).find(item => item.id === action.id);
        if (!lead) throw new StoreError('not_found', 404, 'Lead indisponível.');
        if (actor.role !== 'admin' && !actor.departmentIds.includes(action.departmentId)) throw new StoreError('forbidden', 403, 'Escolha um departamento sob sua supervisão.');
        if (lead.departmentId !== action.expectedDepartmentId) throw new StoreError('lead_changed', 409, 'Este lead mudou de departamento. Atualize a lista antes de tentar novamente.');
      }
      if (action.type === 'saveUser' && !allowCreateWithId) {
        const existing = state.users.find((user) => user.id === action.user.id);
        if (existing && action.user.email !== undefined && text(action.user.email).toLowerCase() !== existing.email) {
          invalid('O e-mail de acesso não pode ser alterado nesta tela.');
        }
      }
      const at = iso(clock());
      if (action.type === 'reply') {
        if (metadata.whatsappChannel?.mode === 'observe') throw new StoreError('channel_observe', 409, 'Canal em observação. O envio está desabilitado.');
        if (subject.channel !== 'whatsapp' || !subject.recipient) invalid('Este atendimento não tem um canal de envio ativo.');
        const ownership = (await transaction.get(ownershipRef(subject.recipient, subject.phone))).data();
        if (ownership?.owned === false) throw new StoreError('thread_not_owned', 409, 'Esta conversa está sob controle de outro provedor.');
        if (!(Date.parse(subject.lastInboundAt) + DAY > Date.parse(at))) {
          throw new StoreError('whatsapp_window_closed', 409, 'A janela de 24 horas terminou. Aguarde uma nova mensagem do contato.');
        }
        if (Array.from(text(action.text)).length > 4096) invalid('A mensagem pode ter até 4096 caracteres.');
      }
      const next = perform(state, action, { at, allowCreateWithId: action.type === 'saveUser' && allowCreateWithId });
      createdLeads = action.type === 'close' ? next.leads.filter(lead => !state.leads.some(previous => previous.id === lead.id)).map(lead => lead.id) : [];
      if (action.type === 'close' && validId(subject.intakeOptionId)) {
        const ref = intakeEvidence.doc(subject.intakeOptionId);
        const previous = documentData(await transaction.get(ref))?.departments ?? [];
        const counts = new Map(previous.map(({ id, count }) => [id, count]));
        counts.set(subject.departmentId, (counts.get(subject.departmentId) ?? 0) + 1);
        const departments = [...counts].map(([id, count]) => ({ id, count })).sort((a, b) => b.count - a.count).slice(0, 50);
        const total = departments.reduce((sum, row) => sum + row.count, 0);
        const suggestedDepartmentId = total >= 5 && departments[0].count / total >= 0.8 ? departments[0].id : null;
        transaction.set(ref, { departments, suggestedDepartmentId, updatedAt: at });
      }
      if (action.type === 'reply') {
        const outboxRef = outbox.doc(randomUUID());
        const message = next.conversations.find((item) => item.id === action.id).messages.at(-1);
        const body = signedWhatsAppText(message);
        if (Array.from(body).length > 4096) invalid('A mensagem com identificação pode ter até 4096 caracteres.');
        message.outboxId = outboxRef.id;
        message.deliveryStatus = 'pending';
        transaction.create(outboxRef, outboxData('text', subject.recipient, body, at, {
          conversationId: subject.id,
          messageId: String((subject.messageCount ?? 0) + 1),
          ...channelFields(metadata), ...(subject.phone && { phone: subject.phone }),
        }));
      }
      writeState(transaction, state, next);
    });
    for (const leadId of createdLeads) {
      try { await classifyCreatedLead(leadId, action.id); }
      catch { /* Optional classification must never undo a completed attendance. */ }
    }
    return read(actorId, { sessionId });
  }

  async function classifyCreatedLead(leadId, conversationId) {
    const input = await db.runTransaction(async transaction => {
      const metadata = requireMetadata(await transaction.get(meta));
      const automation = normalizeAutomation(metadata.automation);
      if (!automation.settings.classificationEnabled) return null;
      const lead = documentData(await transaction.get(leads.doc(leadId)));
      if (!lead || lead.conversationId !== conversationId || lead.classification?.source === 'human') return null;
      const [sectors, messages] = await Promise.all([
        rows(transaction, departments),
        rows(transaction, conversations.doc(conversationId).collection('messages').orderBy('sequence', 'desc').limit(12)),
      ]);
      const topics = automation.topics.filter(topic => topic.active && sectors.some(sector => sector.id === topic.departmentId && sector.active));
      const message = messages.find(item => item.from === 'patient' && !item.media);
      return { lead, automation: metadata.automation, settings: { ...automation.settings, provider: 'rules' }, topics, text: message?.text ?? '' };
    }, { readOnly: true });
    if (!input) return;
    const result = classifier ? await classifier.classify({ text: input.text, topics: input.topics, settings: input.settings })
      : input.settings.provider === 'rules' ? classifyText(input.text, input.topics) : null;
    await db.runTransaction(async transaction => {
      const metadata = requireMetadata(await transaction.get(meta));
      const lead = documentData(await transaction.get(leads.doc(leadId)));
      if (!isDeepStrictEqual(lead, input.lead) || !isDeepStrictEqual(metadata.automation, input.automation)) return;
      const destination = result && input.topics.find(topic => topic.id === result.topicId);
      if (destination && !documentData(await transaction.get(departments.doc(destination.departmentId)))?.active) return;
      const classified = attachLeadClassification(lead, result, input.settings, iso(clock()));
      if (destination && input.settings.requireReview === false) classified.departmentId = destination.departmentId;
      transaction.set(leads.doc(leadId), classified);
      transaction.update(meta, { revision: metadata.revision + 1 });
    });
  }

  async function actAutomation(actorId, action, { sessionId } = {}) {
    const actorRef = profileRef(actorId);
    await db.runTransaction(async transaction => {
      const metadata = requireMetadata(await transaction.get(meta));
      if (sessionId) requireRegistered(await transaction.get(sessionRef(sessionId)), actorId);
      const actor = requireSession(documentData(await transaction.get(actorRef)));
      const [sectors, leadSnapshot] = await Promise.all([
        rows(transaction, departments),
        action.id ? transaction.get(leads.doc(String(action.id))) : null,
      ]);
      const lead = leadSnapshot?.exists ? documentData(leadSnapshot) : null;
      let subjects = [];
      if (action.type === 'classifyLead' && lead?.conversationId) {
        const conversation = documentData(await transaction.get(conversations.doc(lead.conversationId)));
        if (conversation) {
          const messages = await rows(transaction, conversations.doc(lead.conversationId).collection('messages').orderBy('sequence', 'desc').limit(12));
          subjects = [{ ...conversation, messages }];
        }
      }
      const state = { ...metadata, currentUserId: actorId, users: [actor], departments: sectors, conversations: subjects, leads: lead ? [lead] : [], audit: [], automation: normalizeAutomation(metadata.automation) };
      const next = applyAutomationAction(state, action, { actorId, now: iso(clock()) });
      transaction.update(meta, { automation: next.automation, revision: metadata.revision + 1 });
      writeRows(transaction, leads, state.leads, next.leads);
      writeRows(transaction, audit, [], next.audit);
    });
    return read(actorId, { sessionId });
  }

  async function actQuickReply(actorId, action, { sessionId } = {}) {
    await db.runTransaction(async transaction => {
      const metadata = requireMetadata(await transaction.get(meta));
      if (sessionId) requireRegistered(await transaction.get(sessionRef(sessionId)), actorId);
      const actor = requireSession(documentData(await transaction.get(profileRef(actorId))));
      const sectors = await rows(transaction, departments);
      const state = { ...metadata, currentUserId: actorId, users: [actor], departments: sectors, audit: [] };
      const next = applyQuickReplyAction(state, action, { at: iso(clock()) });
      transaction.update(meta, { quickReplies: next.quickReplies, revision: metadata.revision + 1 });
      writeRows(transaction, audit, [], next.audit);
    });
    return read(actorId, { sessionId });
  }

  async function classifyLead(actorId, leadId, { classifier, sessionId } = {}) {
    const snapshot = await read(actorId, { sessionId });
    const actor = requireSession(snapshot.users.find(user => user.id === actorId));
    if (!['admin', 'supervisor'].includes(actor.role)) throw new StoreError('forbidden', 403, 'Seu perfil não pode classificar leads.');
    const lead = snapshot.leads.find(item => item.id === leadId && (actor.role === 'admin' || actor.departmentIds.includes(item.departmentId)));
    if (!lead) throw new StoreError('not_found', 404, 'Lead indisponível.');
    if (lead.classification?.source === 'human') return snapshot;
    const automation = normalizeAutomation(snapshot.automation);
    if (!automation.settings.classificationEnabled) return snapshot;
    const conversation = await readConversation(actorId, lead.conversationId, { sessionId });
    const message = [...conversation.messages].reverse().find(item => item.from === 'patient' && !item.media);
    const topics = automation.topics.filter(topic => topic.active && snapshot.departments.some(department => department.active && department.id === topic.departmentId));
    const settings = { ...automation.settings, provider: 'rules' };
    const result = classifier ? await classifier.classify({ text: message?.text ?? '', topics, settings }) : classifyText(message?.text ?? '', topics);
    await db.runTransaction(async transaction => {
      const metadata = requireMetadata(await transaction.get(meta));
      if (sessionId) requireRegistered(await transaction.get(sessionRef(sessionId)), actorId);
      const freshActor = requireSession(documentData(await transaction.get(profileRef(actorId))));
      const freshLead = documentData(await transaction.get(leads.doc(leadId)));
      if (!freshLead || !['admin', 'supervisor'].includes(freshActor.role) || (freshActor.role !== 'admin' && !freshActor.departmentIds.includes(freshLead.departmentId))) throw new StoreError('forbidden', 403, 'Lead indisponível.');
      if (!isDeepStrictEqual(metadata.automation, snapshot.automation) || !isDeepStrictEqual(freshLead, lead)) throw new StoreError('conflict', 409, 'O lead mudou. Atualize e tente novamente.');
      const destination = result && topics.find(topic => topic.id === result.topicId);
      if (destination && !documentData(await transaction.get(departments.doc(destination.departmentId)))?.active) throw new StoreError('conflict', 409, 'O departamento do assunto mudou. Atualize e tente novamente.');
      const classified = attachLeadClassification(freshLead, result, automation.settings, iso(clock()));
      if (destination && automation.settings.requireReview === false && (freshActor.role === 'admin' || freshActor.departmentIds.includes(destination.departmentId))) classified.departmentId = destination.departmentId;
      transaction.set(leads.doc(leadId), classified);
      transaction.update(meta, { revision: metadata.revision + 1 });
    });
    return read(actorId, { sessionId });
  }

  async function setPasswordChanged(id) {
    const ref = profileRef(id);
    return db.runTransaction(async (transaction) => {
      const metadata = requireMetadata(await transaction.get(meta));
      const user = requireProfile(documentData(await transaction.get(ref)));
      if (!user.mustChangePassword) return user;
      transaction.update(ref, { mustChangePassword: false });
      transaction.update(meta, { revision: metadata.revision + 1 });
      return { ...user, mustChangePassword: false };
    });
  }

  async function updateUserPreference(id, change) {
    const ref = profileRef(id);
    return db.runTransaction(async (transaction) => {
      const metadata = requireMetadata(await transaction.get(meta));
      const user = requireSession(documentData(await transaction.get(ref)));
      const next = change(user, transaction);
      transaction.set(ref, next);
      transaction.update(meta, { revision: metadata.revision + 1 });
      return next;
    });
  }

  async function setProfilePhoto(id, photo) {
    const data = photo === null ? null : jpegBytes(photo);
    return updateUserPreference(id, (user, transaction) => {
      const ref = photos.doc(id);
      if (!data) {
        const { avatarVersion, ...profile } = user;
        transaction.delete(ref);
        return profile;
      }
      const version = randomUUID();
      transaction.set(ref, { data, mime: 'image/jpeg', version });
      return { ...user, avatarVersion: version };
    });
  }

  async function setAccountTheme(id, theme) {
    if (!accountThemes.includes(theme)) invalid('Selecione um tema válido.');
    return updateUserPreference(id, user => ({ ...user, accountTheme: theme }));
  }

  async function getProfilePhoto(id) {
    if (!validId(id) || id === SYSTEM) return undefined;
    const photo = (await photos.doc(id).get()).data();
    return photo ? { ...photo, data: Buffer.from(photo.data) } : undefined;
  }

  async function markNotificationsRead(id) {
    return updateUserPreference(id, (user) => {
      const at = iso();
      return { ...user, notificationsReadAt: user.notificationsReadAt > at ? user.notificationsReadAt : at };
    });
  }

  function subscribe(onRevision, onError) {
    return meta.onSnapshot((snapshot) => {
      if (snapshot.exists) onRevision(snapshot.data().revision);
    }, onError);
  }

  return {
    init, read, act, getUser, readConversation, readMedia, setPasswordChanged, subscribe,
    registerSession, getSession, endSession, renewPresence,
    configureChannelMode, publishDeviceConnection, queueSupportReport,
    classifyLead,
    setProfilePhoto, getProfilePhoto, setAccountTheme, markNotificationsRead,
  };
}
