import assert from 'node:assert/strict';
import test from 'node:test';
import { createStore } from '../server/store.mjs';
import { conversationQuickReplies } from '../src/quick-replies.js';
import { createOutbox } from '../server/outbox.mjs';
import { SUPPORT_WHATSAPP } from '../src/support-report.js';

const root = 'hospitalOperations/main';
const bootstrap = { id: 'root-admin', name: 'Admin inicial', email: 'admin@example.com' };

test('quick reply persistence is atomic, audited, scoped, and rejects concurrent duplicate shortcuts', async()=>{
  const db=firestoreFixture();const store=createStore(db);await store.init(bootstrap);
  const agent={id:'reply-agent',name:'Atendente',email:'agent@example.com',role:'agent',active:true,status:'offline',capacity:2,departmentIds:['exames']};
  await store.act(bootstrap.id,{type:'saveUser',user:agent},{allowCreateWithId:true});await store.setPasswordChanged(agent.id);
  const quickReply={title:'Resultado',shortcut:'resultado',body:'Podemos orientar sobre a retirada do resultado.',departmentIds:['exames'],active:true};
  const attempts=await Promise.allSettled([store.act(bootstrap.id,{type:'saveQuickReply',quickReply}),store.act(bootstrap.id,{type:'saveQuickReply',quickReply})]);
  assert.equal(attempts.filter(item=>item.status==='fulfilled').length,1);assert.equal(attempts.filter(item=>item.status==='rejected').length,1);
  const state=await store.read(bootstrap.id);assert.equal(state.quickReplies.length,1);assert.ok(state.audit.some(item=>item.description.includes('Mensagem rápida criada')));
  assert.equal(conversationQuickReplies(await store.read(agent.id),'exames').length,1);
  await assert.rejects(store.act(agent.id,{type:'saveQuickReply',quickReply:{...quickReply,shortcut:'outro'}}),error=>error.status===403);
  const item=state.quickReplies[0];await store.act(bootstrap.id,{type:'saveQuickReply',quickReply:{...item,active:false}});
  assert.equal(conversationQuickReplies(await store.read(agent.id),'exames').length,0);
  assert.equal((await store.read(bootstrap.id)).quickReplies[0].active,false);
});

// The fixture enforces Firestore's read-before-write rule and commits writes
// together. No Firebase credentials or external calls are needed.
function firestoreFixture() {
  let documents = new Map();
  let tail = Promise.resolve();
  const listeners = new Map();

  function ref(path) {
    return {
      path, id: path.split('/').at(-1),
      collection: (name) => query(`${path}/${name}`),
      get: async () => snapshot(documents, path),
      onSnapshot(callback) {
        const callbacks = listeners.get(path) ?? new Set();
        listeners.set(path, callbacks);
        callbacks.add(callback);
        queueMicrotask(() => { if (callbacks.has(callback)) callback(snapshot(documents, path)); });
        return () => callbacks.delete(callback);
      },
    };
  }

  function snapshot(data, path) {
    return { ref: ref(path), id: ref(path).id, exists: data.has(path), data: () => structuredClone(data.get(path)) };
  }

  function query(path, filters = [], sort, maximum = Infinity) {
    return {
      path, filters, sort, maximum,
      get: async () => read(documents, query(path, filters, sort, maximum)),
      doc: (id) => ref(`${path}/${id}`),
      where: (...filter) => query(path, [...filters, filter], sort, maximum),
      orderBy: (field, direction = 'asc') => query(path, filters, [field, direction], maximum),
      limit: (count) => query(path, filters, sort, count),
    };
  }

  function read(data, target) {
    if (!target.filters) return snapshot(data, target.path);
    const matching = [...data.entries()].filter(([path, doc]) => path.startsWith(`${target.path}/`)
      && !path.slice(target.path.length + 1).includes('/')
      && target.filters.every(([field, operator, value]) => {
        if (operator === 'in') return value.includes(doc[field]);
        if (operator === '==') return doc[field] === value;
        if (operator === '>=') return doc[field] >= value;
        if (operator === '>') return doc[field] > value;
        if (operator === '<=') return doc[field] <= value;
        if (operator === '<') return doc[field] < value;
        throw new Error(`Unexpected query operator: ${operator}`);
      }));
    if (target.sort) {
      const [field, direction] = target.sort;
      const sign = direction === 'desc' ? -1 : 1;
      matching.sort(([, left], [, right]) => sign * (left[field] < right[field] ? -1 : Number(left[field] > right[field])));
    }
    return { docs: matching.slice(0, target.maximum).map(([path]) => snapshot(data, path)) };
  }

  function runTransaction(work, options) {
    const committed = tail.then(async () => {
      const draft = structuredClone(documents);
      const changed = new Set();
      function write(target, value) {
        assert.equal(options?.readOnly, undefined);
        changed.add(target.path);
        if (value === undefined) draft.delete(target.path);
        else draft.set(target.path, structuredClone(value));
      }
      const result = await work({
        get: async (target) => {
          assert.equal(changed.size, 0, 'all reads must occur before writes');
          return read(draft, target);
        },
        create(target, value) {
          assert.equal(draft.has(target.path), false);
          write(target, value);
        },
        update(target, value) {
          assert.equal(draft.has(target.path), true);
          write(target, { ...draft.get(target.path), ...value });
        },
        set: write,
        delete: (target) => write(target),
      });
      documents = draft;
      for (const path of changed) {
        for (const callback of listeners.get(path) ?? []) callback(snapshot(documents, path));
      }
      return result;
    });
    tail = committed.catch(() => {});
    return committed;
  }

  return {
    doc: ref, runTransaction,
    collectionRows(path) { return read(documents, query(path)).docs.map((doc) => doc.data()); },
  };
}

function inbound(id, options = {}) {
  return {
    type: 'receive', externalMessageId: id, name: 'Contato de teste',
    recipient: '5564900000000', phone: '5564900000000', text: 'Olá', ...options,
  };
}

test('intake routes free text once and preserves explicit options, ownership and observation mode', async () => {
  const db = firestoreFixture();
  const seen = [];
  const store = createStore(db, { automaticTyping: true, routeIntake: async value => {
    seen.push(value);
    return 'menu-exames';
  } });
  await store.init(bootstrap);
  await store.configureChannelMode('active');
  const phone = '5564900000001';
  const request = inbound('wamid.free-text', { recipient: phone, phone, text: 'Quero agendar um exame' });
  await store.act('system', request);
  await store.act('system', request);
  await store.act('system', inbound('wamid.existing', { recipient: phone, phone, text: 'Quero comprar lentes' }));
  await store.act('system', inbound('wamid.explicit', { optionId: 'menu-recepcao', text: 'Exames' }));
  const conversations = (await store.read(bootstrap.id)).conversations;
  assert.equal(conversations.find(item => item.recipient === phone).departmentId, 'exames');
  assert.equal(conversations.find(item => item.recipient === '5564900000000').departmentId, 'recepcao');
  const jobs = db.collectionRows(`${root}/whatsappOutbox`);
  assert.equal(jobs.length, 1);
  assert.equal(jobs[0].typingMessageId, request.externalMessageId);
  assert.match(jobs[0].body, /Exames/);
  await store.configureChannelMode('observe');
  await store.act('system', inbound('wamid.observing', { recipient: '5564900000002', phone: '5564900000002', text: 'Exame' }));
  assert.equal(db.collectionRows(`${root}/whatsappOutbox`).length, 1);
  assert.deepEqual(seen, ['Quero agendar um exame']);
});

test('an automatic reply checks the channel again after showing the typing indicator', async () => {
  const db = firestoreFixture();
  const store = createStore(db, { automaticTyping: true });
  await store.init(bootstrap);
  await store.configureChannelMode('active');
  await store.act('system', inbound('wamid.typing'));
  const calls = [];
  const worker = createOutbox(db, {
    async showTyping(id) {
      calls.push(id);
      await store.configureChannelMode('observe');
      return true;
    },
    async sendMenu() { calls.push('sent'); return { id: 'wamid.outbound' }; },
  }, { typingDelayMs: 0 });
  await worker.runOnce();
  assert.deepEqual(calls, ['wamid.typing']);
  assert.equal(db.collectionRows(`${root}/whatsappOutbox`)[0].status, 'cancelled');
});

test('Meta cutover routes new and returning contacts without sending automatic messages', async () => {
  let now = Date.parse('2026-12-20T13:00:00Z');
  const db = firestoreFixture();
  const store = createStore(db, {
    now: () => now,
    automaticIntakeReplies: false,
    routeIntake: async message => message.includes('exame') ? 'menu-exames' : null,
  });
  await store.init(bootstrap);
  await store.configureChannelMode('observe');
  await store.act('system', inbound('wamid.previous'));
  const before = (await store.read(bootstrap.id)).conversations[0];
  now += 60_000;
  const channel = await store.configureChannelMode('active');
  assert.equal(channel.operationalSince, new Date(now).toISOString());
  const greetingPhone = '5564900000001';
  now += 1_000;
  await store.act('system', inbound('wamid.greeting', { recipient: greetingPhone, phone: greetingPhone }));
  let state = await store.read(bootstrap.id);
  assert.equal(state.conversations.find(item => item.recipient === greetingPhone).departmentId, state.flow.fallbackDepartmentId);
  await store.act('system', inbound('wamid.return', { text: 'Quero marcar um exame' }));
  state = await store.read(bootstrap.id);
  const returned = state.conversations.find(item => item.id === before.id);
  assert.equal(returned.departmentId, 'exames');
  assert.equal(returned.lastInboundAt, new Date(now).toISOString());
  assert.equal(returned.intakeOptionId, 'menu-exames');
  assert.equal(db.collectionRows(`${root}/whatsappOutbox`).length, 0);

  await store.act(bootstrap.id, { type: 'claim', id: returned.id });
  await store.act(bootstrap.id, { type: 'reply', id: returned.id, text: 'Resposta da equipe' });
  const jobs = db.collectionRows(`${root}/whatsappOutbox`);
  assert.equal(jobs.length, 1);
  assert.match(jobs[0].body, /Resposta da equipe/);
});

test('support reports queue once to the fixed contact and stop when the messaging window expires', async () => {
  let now = Date.parse('2026-12-10T14:00:00Z');
  const db = firestoreFixture();
  const store = createStore(db, { now: () => now });
  await store.init(bootstrap);
  await store.configureChannelMode('observe');
  const report = {
    requestId: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
    page: 'Visão geral',
    description: 'A exportação não termina.',
  };
  const phone = SUPPORT_WHATSAPP;
  await store.act('system', inbound('wamid.support', { recipient: phone, phone, externalAt: new Date(now).toISOString() }));
  await assert.rejects(store.queueSupportReport(bootstrap.id, report), { code: 'channel_unavailable' });
  await store.configureChannelMode('active');
  await Promise.all([
    store.queueSupportReport(bootstrap.id, report),
    store.queueSupportReport(bootstrap.id, report),
  ]);
  const jobs = () => db.collectionRows(`${root}/whatsappOutbox`);
  assert.equal(jobs().length, 1);
  assert.equal(jobs()[0].to, phone);
  assert.match(jobs()[0].body, /Aba: Visão geral/);
  now += 86_400_000;
  const worker = createOutbox(db, { sendText: () => assert.fail('Expired support report must not reach Meta.') }, { now: () => now });
  await worker.runOnce();
  assert.equal(jobs()[0].status, 'cancelled');
  await assert.rejects(store.queueSupportReport(bootstrap.id, { ...report, requestId: 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb' }), { code: 'whatsapp_window_closed' });
});

test('preserves deduplicated inbound media through intake and enforces conversation-scoped file access', async () => {
  const db = firestoreFixture();
  const store = createStore(db);
  await store.init(bootstrap);
  const photo = { id: '12340001', type: 'image', mimeType: 'image/jpeg', caption: '<exame>', filename: 'imagem.jpg' };
  await store.act('system', inbound('wamid.media-first', { text: 'Imagem recebida: <exame>', media: photo }));
  await store.act('system', inbound('wamid.media-first', { media: photo }));
  assert.deepEqual(db.collectionRows(`${root}/pendingIntake`)[0].media, photo);
  await store.act('system', inbound('wamid.media-choice', { optionId: 'menu-exames' }));
  const conversation = (await store.read(bootstrap.id)).conversations[0];
  await store.act('system', inbound('wamid.media-audio', { text: 'Áudio recebido', media: { id: '12340002', type: 'audio', mimeType: 'audio/ogg' } }));
  await store.act('system', inbound('wamid.media-document', { text: 'Documento recebido', media: { id: '12340003', type: 'document', mimeType: 'application/pdf', filename: 'pedido.pdf' } }));
  const detail = await store.readConversation(bootstrap.id, conversation.id);
  assert.equal(detail.messages.filter(message => message.media).length, 3);
  const attachment = detail.messages.find(message => message.media?.id === photo.id);
  assert.deepEqual(await store.readMedia(bootstrap.id, conversation.id, attachment.id), photo);
  const outsider = { id: 'media-outsider', name: 'Outra equipe', email: 'media-other@example.test', role: 'agent', departmentIds: ['recepcao'] };
  await store.act(bootstrap.id, { type: 'saveUser', user: outsider }, { allowCreateWithId: true });
  await store.setPasswordChanged(outsider.id);
  await assert.rejects(store.readMedia(outsider.id, conversation.id, attachment.id), error => error.status === 404);
  await assert.rejects(store.readMedia(bootstrap.id, conversation.id, photo.id), error => error.status === 404);
});

test('a choice after 25 hours retains pending media while using current routing and the new inbound response window', async () => {
  const db = firestoreFixture();
  let now = Date.now();
  const store = createStore(db, { now: () => now });
  await store.init(bootstrap);
  const media = { id: '990001', type: 'image', mimeType: 'image/jpeg', caption: 'Primeiro exame' };
  await store.act('system', inbound('wamid.old-intake-photo', { text: 'Imagem recebida: Primeiro exame', media, externalAt: new Date(now).toISOString() }));
  const flow = (await store.read(bootstrap.id)).flow;
  await store.act(bootstrap.id, { type: 'saveFlow', flow: {
    ...flow, welcome: 'Menu atual', fallbackDepartmentId: 'recepcao',
    options: [{ id: 'current-exams', label: 'Exames atuais', departmentId: 'exames' }],
  } });
  now += 25 * 3_600_000;
  await store.act('system', inbound('wamid.choice-after-25h', { optionId: 'menu-exames', text: 'Escolha do menu antigo', externalAt: new Date(now).toISOString() }));
  const conversation = (await store.read(bootstrap.id)).conversations[0];
  const detail = await store.readConversation(bootstrap.id, conversation.id);
  assert.equal(conversation.departmentId, 'recepcao', 'An expired menu option cannot restore the old routing configuration.');
  assert.deepEqual(detail.messages.filter(message => message.media).map(message => message.media), [media]);
  assert.equal(Date.parse(detail.lastInboundAt), now, 'Historical intake does not restore its expired WhatsApp reply window.');
  assert.deepEqual(db.collectionRows(`${root}/pendingIntake`), []);
});

test('a fresh menu after 25 hours preserves older pending media and transfers all context to the eventual conversation', async () => {
  const db = firestoreFixture();
  let now = Date.now();
  const store = createStore(db, { now: () => now });
  await store.init(bootstrap);
  const media = { id: '990002', type: 'document', mimeType: 'application/pdf', filename: 'pedido.pdf' };
  await store.act('system', inbound('wamid.old-intake-document', { text: 'Documento recebido', media, externalAt: new Date(now).toISOString() }));
  const flow = (await store.read(bootstrap.id)).flow;
  await store.act(bootstrap.id, { type: 'saveFlow', flow: { ...flow, welcome: 'Um novo menu para continuar' } });
  now += 25 * 3_600_000;
  await store.act('system', inbound('wamid.new-message-after-25h', { text: 'Voltei para continuar', externalAt: new Date(now).toISOString() }));
  assert.deepEqual((await store.read(bootstrap.id)).conversations, [], 'Expired intake must start a new menu rather than resume the expired flow.');
  const pending = db.collectionRows(`${root}/pendingIntake`)[0];
  assert.deepEqual(pending.previousMessages[0].media, media);
  assert.equal(pending.storedAt, new Date(now).toISOString());
  assert.equal(db.collectionRows(`${root}/whatsappOutbox`).length, 2);
  assert.ok(db.collectionRows(`${root}/whatsappOutbox`).some(job => job.body === 'Um novo menu para continuar'));
  await store.act('system', inbound('wamid.current-choice', { optionId: 'menu-exames', text: 'Exames atuais', externalAt: new Date(now).toISOString() }));
  const conversation = (await store.read(bootstrap.id)).conversations[0];
  const detail = await store.readConversation(bootstrap.id, conversation.id);
  assert.deepEqual(detail.messages.filter(message => message.from === 'patient').map(message => message.text), ['Documento recebido', 'Voltei para continuar', 'Exames atuais']);
  assert.equal(detail.messages.filter(message => message.media).length, 1);
  assert.deepEqual(await store.readMedia(bootstrap.id, conversation.id, detail.messages.find(message => message.media).id), media);
  assert.deepEqual(db.collectionRows(`${root}/pendingIntake`), []);
});

test('observe ingests media without menus or outbound replies and activation changes the outbound generation', async () => {
  const db = firestoreFixture();
  const store = createStore(db);
  await store.init(bootstrap);
  const first = await store.configureChannelMode('active');
  await store.act('system', inbound('wamid.old-menu'));
  assert.equal(db.collectionRows(`${root}/whatsappOutbox`)[0].channelGeneration, first.generation);
  const observed = await store.configureChannelMode('observe');
  assert.notEqual(observed.generation, first.generation);
  await store.act('system', inbound('wamid.observe-media', { recipient: '5564900000001', phone: '5564900000001', media: { id: '77771', type: 'audio', mimeType: 'audio/ogg' } }));
  const state = await store.read(bootstrap.id);
  const conversation = state.conversations[0];
  assert.equal(conversation.phone, '5564900000001');
  assert.ok((await store.readConversation(bootstrap.id, conversation.id)).messages[0].media);
  assert.equal(db.collectionRows(`${root}/whatsappOutbox`).length, 1, 'Observe must not queue a menu for later replay.');
  await store.act(bootstrap.id, { type: 'claim', id: conversation.id });
  await assert.rejects(store.act(bootstrap.id, { type: 'reply', id: conversation.id, text: 'Não enviar' }), error => error.code === 'channel_observe');
  const active = await store.configureChannelMode('active');
  assert.notEqual(active.generation, observed.generation);
  await store.act(bootstrap.id, { type: 'reply', id: conversation.id, text: 'Envio após ativação' });
  assert.equal(db.collectionRows(`${root}/whatsappOutbox`).find(job => job.kind === 'text').channelGeneration, active.generation);
});

test('handover ownership is chronological, blocks replies, and never lets inbound delivery regain known lost control', async () => {
  const db = firestoreFixture();
  const store = createStore(db);
  await store.init(bootstrap);
  await store.act('system', inbound('wamid.owned-in', { optionId: 'menu-exames' }));
  const conversation = (await store.read(bootstrap.id)).conversations[0];
  await store.act(bootstrap.id, { type: 'claim', id: conversation.id });
  const at = Date.now();
  const event = (owned, offset) => ({ type: 'handover', phone: conversation.phone, owned, externalAt: new Date(at + offset).toISOString() });
  const before = await store.readConversation(bootstrap.id, conversation.id);
  const lost = await store.act('system', event(false, 0));
  const duplicate = await store.act('system', event(false, 0));
  assert.equal(duplicate.revision, lost.revision);
  await store.act('system', event(true, -1000));
  assert.equal((await store.readConversation(bootstrap.id, conversation.id)).threadOwned, false);
  assert.equal((await store.readConversation(bootstrap.id, conversation.id)).lastInboundAt, before.lastInboundAt);
  await store.act('system', inbound('wamid.late-normal', { text: 'Mensagem normal após troca' }));
  await assert.rejects(store.act(bootstrap.id, { type: 'reply', id: conversation.id, text: 'Bloquear' }), error => error.code === 'thread_not_owned');
  await store.act('system', event(true, 1000));
  await store.act('system', event(false, 0));
  assert.equal((await store.readConversation(bootstrap.id, conversation.id)).threadOwned, true);
  await store.act(bootstrap.id, { type: 'reply', id: conversation.id, text: 'Controle devolvido' });
  assert.equal(db.collectionRows(`${root}/whatsappOutbox`).length, 1);
});

async function presenceFixture() {
  const db = firestoreFixture();
  let now = Date.now();
  const options = { now: () => now, presenceMs: 120_000, renewAfterMs: 60_000 };
  const store = createStore(db, options);
  const peer = createStore(db, options);
  await store.init(bootstrap);
  const agent = {
    id: 'presence-agent', name: 'Atendente com sessão', email: 'presence@example.test',
    role: 'agent', status: 'available', departmentIds: ['exames'], capacity: 3,
  };
  await store.act(bootstrap.id, { type: 'saveUser', user: agent }, { allowCreateWithId: true });
  await store.setPasswordChanged(agent.id);
  let serial = 0;
  return {
    db, store, peer, agent,
    advance(milliseconds) { now += milliseconds; },
    async session(id, lifetime = 8 * 3_600_000, target = store) {
      await target.registerSession(agent.id, id, new Date(now + lifetime).toISOString());
      return id;
    },
    async receive(target = store) {
      const number = ++serial;
      const phone = '556490000' + String(number).padStart(4, '0');
      await target.act('system', inbound('wamid.presence-' + number, {
        recipient: phone, phone, optionId: 'menu-exames', externalAt: new Date(now).toISOString(),
      }));
      return (await target.read(bootstrap.id)).conversations.find(item => item.phone === phone);
    },
  };
}

test('available preference alone cannot receive automatic assignments and logout revokes routing eligibility without moving an active ticket', async () => {
  const { store, agent, session, receive } = await presenceFixture();
  const first = await receive();
  assert.equal(first.status, 'queued');
  assert.equal(first.agentId, null);
  const sid = await session('a'.repeat(64));
  assert.equal((await store.read(bootstrap.id)).conversations[0].status, 'queued', 'Registering a login alone does not prove a live connection.');
  await store.renewPresence(agent.id, sid);
  const assigned = await store.readConversation(bootstrap.id, first.id);
  assert.equal(assigned.agentId, agent.id);
  assert.equal(assigned.status, 'active');

  await store.endSession(sid);
  assert.equal(await store.getSession(sid), undefined);
  assert.equal((await store.getUser(agent.id)).status, 'available', 'Availability remains the user preference.');
  await assert.rejects(store.renewPresence(agent.id, sid), error => error.status === 401);
  await assert.rejects(store.read(agent.id, { sessionId: sid }), error => error.status === 401);
  await assert.rejects(store.act(agent.id, { type: 'setPresence', status: 'available' }, { sessionId: sid }), error => error.status === 401);
  const second = await receive();
  assert.equal(second.status, 'queued');
  assert.equal(second.agentId, null);
  assert.deepEqual(await store.readConversation(bootstrap.id, first.id), assigned, 'Logout must not silently transfer an already active attendance.');
});

test('another live session on a different service instance keeps an attendant eligible after one logout', async () => {
  const { store, peer, agent, session, receive } = await presenceFixture();
  const firstSession = await session('b'.repeat(64));
  const secondSession = await session('c'.repeat(64), 8 * 3_600_000, peer);
  await Promise.all([
    store.renewPresence(agent.id, firstSession), peer.renewPresence(agent.id, secondSession),
  ]);
  await store.endSession(firstSession);
  assert.ok(await peer.getSession(secondSession));
  assert.equal((await peer.read(agent.id, { sessionId: secondSession })).currentUserId, agent.id);
  const first = await receive(peer);
  assert.equal(first.status, 'active');
  assert.equal(first.agentId, agent.id);
  await peer.endSession(secondSession);
  const waiting = await receive(store);
  assert.equal(waiting.status, 'queued');
  assert.equal((await store.readConversation(bootstrap.id, first.id)).agentId, agent.id);
});

test('network-loss expiry excludes an absent attendant and valid presence returning dispatches only waiting tickets', async () => {
  const { store, peer, agent, session, receive, advance } = await presenceFixture();
  const sid = await session('d'.repeat(64));
  await store.renewPresence(agent.id, sid);
  const first = await receive();
  const original = await store.readConversation(bootstrap.id, first.id);
  assert.equal(original.agentId, agent.id);
  const revisionBeforeRenew = (await store.read(bootstrap.id)).revision;
  advance(60_001);
  await peer.renewPresence(agent.id, sid);
  assert.equal((await store.read(bootstrap.id)).revision, revisionBeforeRenew, 'Routine keepalive cannot force every dashboard to reload.');
  advance(120_001);
  const waiting = await receive(peer);
  assert.equal(waiting.status, 'queued');
  assert.equal(waiting.agentId, null);
  assert.deepEqual(await store.readConversation(bootstrap.id, first.id), original);

  await store.renewPresence(agent.id, sid);
  const resumed = await peer.readConversation(bootstrap.id, waiting.id);
  assert.equal(resumed.status, 'active');
  assert.equal(resumed.agentId, agent.id);
  assert.equal(resumed.messages.filter(message => message.text.startsWith('Atendimento atribuído a ')).length, 1);
  assert.deepEqual(await store.readConversation(bootstrap.id, first.id), original, 'Returning presence must preserve the active ticket owner and history.');
});

test('presence cannot outlive its authenticated session or be renewed for another account', async () => {
  const { store, agent, session, receive, advance } = await presenceFixture();
  const sid = await session('e'.repeat(64), 30_000);
  await assert.rejects(store.renewPresence(bootstrap.id, sid), error => error.status === 401);
  await store.renewPresence(agent.id, sid);
  advance(30_001);
  const waiting = await receive();
  assert.equal(waiting.status, 'queued');
  assert.equal(waiting.agentId, null);
  await assert.rejects(store.renewPresence(agent.id, sid), error => error.status === 401);
  await assert.rejects(store.read(agent.id, { sessionId: sid }), error => error.status === 401);
});

test('initializes a clean workspace and forces provisioned users to change the initial password', async () => {
  const db = firestoreFixture();
  const store = createStore(db);
  assert.equal(await store.init(bootstrap), 1);
  assert.equal(await store.init({ ...bootstrap, id: 'other' }), 1);
  const initial = await store.read(bootstrap.id);
  assert.deepEqual(initial.users.map(({ id }) => id), [bootstrap.id]);
  assert.deepEqual(initial.conversations, []);
  assert.deepEqual(initial.leads, []);

  const user = { id: 'agente-1', name: 'Operador', email: 'operador@example.com', departmentIds: ['exames'] };
  await assert.rejects(store.act(bootstrap.id, { type: 'saveUser', user }), { code: 'invalid_action' });
  await store.act(bootstrap.id, { type: 'saveUser', user }, { allowCreateWithId: true });
  assert.equal((await store.read(user.id)).users[0].mustChangePassword, true);
  assert.deepEqual((await store.read(user.id)).departments, []);
  await assert.rejects(store.act(user.id, { type: 'setPresence', status: 'available' }), { code: 'password_change_required' });
  await store.setPasswordChanged(user.id);
  assert.equal((await store.getUser(user.id)).mustChangePassword, false);
  await assert.rejects(store.act(user.id, { type: 'saveSettings', settings: { capacity: 2 } }), { code: 'forbidden' });
});

test('deduplicates inbound webhooks, retains the intake message, and links replies to the durable outbox', async () => {
  const db = firestoreFixture();
  const store = createStore(db);
  await store.init(bootstrap);
  const revisions = [];
  const unsubscribe = store.subscribe((revision) => revisions.push(revision));
  try {
    const [accepted, replayed] = await Promise.all([
      store.act('system', inbound('wamid.first')), store.act('system', inbound('wamid.first')),
    ]);
    assert.equal(accepted.revision, replayed.revision);
    assert.equal(replayed.duplicate, true);
    assert.deepEqual((await store.read(bootstrap.id)).conversations, []);
    assert.equal(db.collectionRows(`${root}/whatsappOutbox`).length, 1);

    await store.act('system', inbound('wamid.choice', { text: 'Exames', optionId: 'menu-exames' }));
    const [conversation] = (await store.read(bootstrap.id)).conversations;
    assert.equal(conversation.departmentId, 'exames');
    assert.equal(conversation.status, 'queued');
    assert.equal(conversation.messages.length, 1);
    assert.deepEqual((await store.readConversation(bootstrap.id, conversation.id)).messages.map(({ text }) => text), ['Olá', 'Exames']);
    await store.act(bootstrap.id, { type: 'claim', id: conversation.id });
    await store.act(bootstrap.id, { type: 'reply', id: conversation.id, text: 'Vamos agendar.' });
    const detail = await store.readConversation(bootstrap.id, conversation.id);
    const last = detail.messages.at(-1);
    const job = (await db.doc(`${root}/whatsappOutbox/${last.outboxId}`).get()).data();
    assert.equal(last.deliveryStatus, 'pending');
    assert.equal(job.messageId, last.id);
    assert.equal(job.conversationId, conversation.id);
    assert.equal(job.body, '*Admin inicial - Exames*\n\nVamos agendar.');
    assert.equal(last.text, 'Vamos agendar.');
    assert.equal(last.signature.userId, bootstrap.id);
    assert.equal(last.signature.departmentId, 'exames');
    assert.equal(last.signature.label, 'Admin inicial - Exames');
    assert.ok(revisions.every((revision, index) => !index || revisions[index - 1] < revision));
  } finally {
    unsubscribe();
  }
});

test('commits one claim when two accounts compete for the same waiting conversation', async () => {
  const db = firestoreFixture();
  const store = createStore(db);
  await store.init(bootstrap);
  const other = { id: 'other-admin', name: 'Segundo admin', email: 'second@example.com', role: 'admin', status: 'available' };
  await store.act(bootstrap.id, { type: 'saveUser', user: other }, { allowCreateWithId: true });
  await store.setPasswordChanged(other.id);
  await store.act('system', inbound('wamid.selection', { optionId: 'menu-convenios' }));
  const [conversation] = (await store.read(bootstrap.id)).conversations;
  const claim = { type: 'claim', id: conversation.id };
  const results = await Promise.allSettled([store.act(bootstrap.id, claim), store.act(other.id, claim)]);
  assert.equal(results.filter((result) => result.status === 'fulfilled').length, 1);
  const detail = await store.readConversation(bootstrap.id, conversation.id);
  assert.equal(detail.status, 'active');
  assert.equal(detail.messages.filter((message) => message.text.includes('atribuído')).length, 1);
});

test('Reception backups can claim an operational conversation once without receiving automatic assignments', async () => {
  let now = Date.parse('2026-12-20T13:00:00Z');
  const db = firestoreFixture();
  const store = createStore(db, { now: () => now });
  await store.init(bootstrap);
  await store.configureChannelMode('observe');
  await store.act('system', inbound('wamid.reception-observed'));
  const [observed] = (await store.read(bootstrap.id)).conversations;
  now += 60_000;
  await store.configureChannelMode('active');
  for (const [id, number] of [['backup-a', '1'], ['backup-b', '2']]) {
    await store.act(bootstrap.id, { type: 'saveUser', user: {
      id, name: id, email: `${id}@example.test`, role: 'agent', status: 'available',
      departmentIds: ['exames'], receptionBackup: true,
    } }, { allowCreateWithId: true });
    await store.setPasswordChanged(id);
    const session = number.repeat(64);
    await store.registerSession(id, session, new Date(now + 60_000).toISOString());
    await store.renewPresence(id, session);
  }
  const phone = '5564900000042';
  await store.act('system', inbound('wamid.reception-current', {
    recipient: phone, phone, optionId: 'menu-recepcao',
  }));
  const waiting = (await store.read(bootstrap.id)).conversations.find(item => item.recipient === phone);
  assert.equal(waiting.status, 'queued');
  assert.equal(waiting.agentId, null);
  await assert.rejects(store.readConversation('backup-a', observed.id), { status: 404 });
  await assert.rejects(store.act('backup-a', { type: 'claim', id: observed.id }), { status: 404 });
  assert.equal((await store.readConversation('backup-a', waiting.id)).status, 'queued');

  const outcomes = await Promise.allSettled(['backup-a', 'backup-b'].map(id =>
    store.act(id, { type: 'claim', id: waiting.id })));
  assert.equal(outcomes.filter(item => item.status === 'fulfilled').length, 1);
  const detail = await store.readConversation(bootstrap.id, waiting.id);
  const winner = detail.agentId;
  const other = winner === 'backup-a' ? 'backup-b' : 'backup-a';
  assert.equal(detail.status, 'active');
  await assert.rejects(store.readConversation(other, waiting.id), { status: 404 });
  await store.act(bootstrap.id, { type: 'saveUser', user: { id: winner, receptionBackup: false } });
  assert.equal((await store.readConversation(bootstrap.id, waiting.id)).status, 'queued');
  await assert.rejects(store.readConversation(winner, waiting.id), { status: 404 });
});

test('two administrators cannot take over the same assignment from a stale view', async () => {
  const db = firestoreFixture();
  const store = createStore(db);
  await store.init(bootstrap);
  const otherAdmins = ['admin-2', 'admin-3'];
  for (const id of otherAdmins) {
    await store.act(bootstrap.id, { type: 'saveUser', user: { id, name: id, email: `${id}@example.test`, role: 'admin' } }, { allowCreateWithId: true });
    await store.setPasswordChanged(id);
  }
  await store.act('system', inbound('wamid.takeover', { optionId: 'menu-exames' }));
  const [queued] = (await store.read(bootstrap.id)).conversations;
  const [assigned] = (await store.act(bootstrap.id, { type: 'claim', id: queued.id })).conversations;
  const action = { type: 'takeOver', id: assigned.id, expectedAgentId: bootstrap.id, expectedAssignedAt: assigned.assignedAt };
  const results = await Promise.allSettled(otherAdmins.map(id => store.act(id, action)));
  assert.equal(results.filter(result => result.status === 'fulfilled').length, 1);
  assert.match(results.find(result => result.status === 'rejected').reason.message, /responsável mudou/);
  const detail = await store.readConversation(bootstrap.id, assigned.id);
  assert.equal(detail.departmentId, assigned.departmentId);
  assert.ok(otherAdmins.includes(detail.agentId));
  assert.equal(detail.messages.filter(message => message.from === 'system').length, 2);
});

test('blocks human sends outside the WhatsApp window without creating an outbox job', async () => {
  const db = firestoreFixture();
  const store = createStore(db);
  await store.init(bootstrap);
  await store.act('system', inbound('wamid.late', { externalAt: new Date(Date.now() - 25 * 3_600_000).toISOString() }));
  const [conversation] = (await store.read(bootstrap.id)).conversations;
  await store.act(bootstrap.id, { type: 'claim', id: conversation.id });
  await assert.rejects(store.act(bootstrap.id, { type: 'reply', id: conversation.id, text: 'Olá!' }), { code: 'whatsapp_window_closed' });
  assert.deepEqual(db.collectionRows(`${root}/whatsappOutbox`), []);
});

test('transfer context persists in the internal transcript without creating any WhatsApp send', async () => {
  const db = firestoreFixture();
  const store = createStore(db);
  await store.init(bootstrap);
  await store.act('system', inbound('wamid.transfer-notes', { optionId: 'menu-exames' }));
  const [conversation] = (await store.read(bootstrap.id)).conversations;
  await store.act(bootstrap.id, { type: 'claim', id: conversation.id });
  const before = db.collectionRows(`${root}/whatsappOutbox`);
  await store.act(bootstrap.id, { type: 'transfer', id: conversation.id, departmentId: 'recepcao', notes: '  Confirmar o horário solicitado.  ' });
  const detail = await store.readConversation(bootstrap.id, conversation.id);
  assert.equal(detail.departmentId, 'recepcao');
  assert.equal(detail.status, 'queued');
  assert.equal(detail.messages.at(-1).from, 'system');
  assert.equal(detail.messages.at(-1).text, 'Contexto da transferência: Confirmar o horário solicitado.');
  assert.deepEqual(db.collectionRows(`${root}/whatsappOutbox`), before);
});

test('concurrent category deactivations commit only while another active reason remains', async () => {
  const db = firestoreFixture();
  const store = createStore(db);
  await store.init(bootstrap);
  const categories = (await store.read(bootstrap.id)).categories;
  for (const category of categories.slice(2)) await store.act(bootstrap.id, { type: 'saveCategory', category: { id: category.id, active: false } });
  const results = await Promise.allSettled(categories.slice(0, 2).map(category => store.act(bootstrap.id, { type: 'saveCategory', category: { id: category.id, active: false } })));
  assert.equal(results.filter(item => item.status === 'fulfilled').length, 1);
  assert.equal(results.filter(item => item.status === 'rejected').length, 1);
  assert.equal((await store.read(bootstrap.id)).categories.filter(item => item.active).length, 1);
});

test('department deactivation checks active AI topics from shared metadata in the transaction', async () => {
  const db = firestoreFixture();
  const store = createStore(db);
  await store.init(bootstrap);
  let state = await store.act(bootstrap.id, { type: 'saveDepartment', department: { name: 'Retornos', active: true } });
  const department = state.departments.find(item => item.name === 'Retornos');
  state = await store.act(bootstrap.id, { type: 'saveTopic', topic: { name: 'Retorno', keywords: ['retorno'], departmentId: department.id, active: true } });
  const topic = state.automation.topics.find(item => item.name === 'Retorno');
  await assert.rejects(store.act(bootstrap.id, { type: 'saveDepartment', department: { id: department.id, active: false } }), /assuntos ativos/);
  assert.equal((await store.read(bootstrap.id)).departments.find(item => item.id === department.id).active, true);
  await store.act(bootstrap.id, { type: 'saveTopic', topic: { ...topic, active: false } });
  state = await store.act(bootstrap.id, { type: 'saveDepartment', department: { id: department.id, active: false } });
  assert.equal(state.departments.find(item => item.id === department.id).active, false);
});

test('retiring a department requires reassigning active team members who have no other active department', async () => {
  const db = firestoreFixture();
  const store = createStore(db);
  await store.init(bootstrap);
  let state = await store.act(bootstrap.id, { type: 'saveDepartment', department: { name: 'Setor temporário', active: true } });
  const department = state.departments.find(item => item.name === 'Setor temporário');
  const user = { id: 'temporary-agent', name: 'Atendente de teste', email: 'temporary@example.test', role: 'agent', active: true, departmentIds: [department.id] };
  await store.act(bootstrap.id, { type: 'saveUser', user }, { allowCreateWithId: true });
  await assert.rejects(store.act(bootstrap.id, { type: 'saveDepartment', department: { id: department.id, active: false } }), /departamentos da equipe/);
  await store.act(bootstrap.id, { type: 'saveUser', user: { ...user, departmentIds: ['exames'] } });
  state = await store.act(bootstrap.id, { type: 'saveDepartment', department: { id: department.id, active: false } });
  assert.equal(state.departments.find(item => item.id === department.id).active, false);
});

test('concurrent lead routing has one winner and unresolved leads block retirement until redirected', async () => {
  const db = firestoreFixture();
  const store = createStore(db);
  await store.init(bootstrap);
  await store.act('system', inbound('wamid.lead-routing', { optionId: 'menu-exames' }));
  const [conversation] = (await store.read(bootstrap.id)).conversations;
  await store.act(bootstrap.id, { type: 'claim', id: conversation.id });
  let state = await store.act(bootstrap.id, { type: 'close', id: conversation.id, categoryId: 'interesse-exame' });
  const [lead] = state.leads;
  const outboxBefore = db.collectionRows(`${root}/whatsappOutbox`);
  const results = await Promise.allSettled(['recepcao', 'agendamentos'].map(departmentId => store.act(bootstrap.id, {
    type: 'reassignLead', id: lead.id, expectedDepartmentId: 'exames', departmentId, notes: 'Contexto interno de teste',
  })));
  assert.equal(results.filter(item => item.status === 'fulfilled').length, 1);
  assert.equal(results.find(item => item.status === 'rejected').reason.status, 409);
  assert.deepEqual(db.collectionRows(`${root}/whatsappOutbox`), outboxBefore);
  state = await store.act(bootstrap.id, { type: 'saveDepartment', department: { name: 'Destino de acompanhamento', active: true } });
  const department = state.departments.find(item => item.name === 'Destino de acompanhamento');
  const currentLead = state.leads.find(item => item.id === lead.id);
  await store.act(bootstrap.id, { type: 'reassignLead', id: lead.id, expectedDepartmentId: currentLead.departmentId, departmentId: department.id });
  await assert.rejects(store.act(bootstrap.id, { type: 'saveDepartment', department: { id: department.id, active: false } }), /leads pendentes/);
  state = await store.act(bootstrap.id, { type: 'reassignLead', id: lead.id, expectedDepartmentId: department.id, departmentId: 'exames' });
  assert.equal(state.leads.find(item => item.id === lead.id).status, 'new');
  state = await store.act(bootstrap.id, { type: 'saveDepartment', department: { id: department.id, active: false } });
  assert.equal(state.departments.find(item => item.id === department.id).active, false);
});

test('stores avatar bytes separately and preserves personal preferences on a user edit', async () => {
  const db = firestoreFixture();
  const store = createStore(db);
  await store.init(bootstrap);
  const data = Buffer.from([0xff, 0xd8, 0xff, 0xd9]);
  const photo = await store.setProfilePhoto(bootstrap.id, { data: data.toString('base64'), mime: 'image/jpeg' });
  const read = await store.markNotificationsRead(bootstrap.id);
  await store.setAccountTheme(bootstrap.id, 'dark');
  await assert.rejects(store.setAccountTheme(bootstrap.id, 'invalid'), { code: 'invalid_action' });
  await store.act(bootstrap.id, {
    type: 'saveUser',
    user: { id: bootstrap.id, name: 'Novo nome', avatarVersion: 'ignorado', notificationsReadAt: 'ignorado', accountTheme: 'light' },
  });
  const state = await store.read(bootstrap.id);
  const [user] = state.users;
  assert.equal(state.revision, 5);
  assert.equal(user.name, 'Novo nome');
  assert.equal(user.avatarVersion, photo.avatarVersion);
  assert.equal(user.notificationsReadAt, read.notificationsReadAt);
  assert.equal(user.accountTheme, 'dark');
  assert.equal(user.mustChangePassword, false);
  assert.equal(Object.hasOwn(user, 'data'), false);
  assert.deepEqual(await store.getProfilePhoto(bootstrap.id), { data, mime: 'image/jpeg', version: photo.avatarVersion });

  await assert.rejects(store.setProfilePhoto(bootstrap.id, { data: 'invalid', mime: 'image/jpeg' }), { code: 'invalid_action' });
  await store.setProfilePhoto(bootstrap.id, null);
  assert.equal(await store.getProfilePhoto(bootstrap.id), undefined);
  assert.equal((await store.getUser(bootstrap.id)).avatarVersion, undefined);
});

test('app text echoes append once without changing queue ownership, response window, metrics or outbox', async () => {
  const db = firestoreFixture();
  const store = createStore(db);
  await store.init(bootstrap);
  await store.act('system', inbound('wamid.patient-start', {
    recipient: 'BR.243301029182990',
    optionId: 'menu-exames', externalAt: new Date(Date.now() - 25 * 3_600_000).toISOString(),
  }));
  const [conversation] = (await store.read(bootstrap.id)).conversations;
  await store.act(bootstrap.id, { type: 'claim', id: conversation.id });
  const before = await store.readConversation(bootstrap.id, conversation.id);
  const stateBefore = await store.read(bootstrap.id);
  const echo = {
    type: 'echo', recipient: 'BR.243301029182990', phone: null,
    externalMessageId: 'wamid.business-reply', externalAt: new Date().toISOString(), text: 'Respondemos pelo celular.',
  };
  const [received, duplicate] = await Promise.all([store.act('system', echo), store.act('system', echo)]);
  await assert.rejects(store.act(bootstrap.id, echo), { code: 'invalid_action' });
  assert.equal(duplicate.duplicate, true);
  assert.equal(received.revision, stateBefore.revision + 1);
  assert.equal(duplicate.revision, received.revision);
  const after = await store.readConversation(bootstrap.id, conversation.id);
  const { messages: beforeMessages, messageCount: beforeCount, lastMessage: beforeLast, ...beforeFields } = before;
  const { messages: afterMessages, messageCount: afterCount, lastMessage: afterLast, ...afterFields } = after;
  assert.deepEqual(afterFields, beforeFields);
  assert.equal(afterCount, beforeCount + 1);
  assert.deepEqual(afterMessages.at(-1), {
    id: String(afterCount), sequence: afterCount,
    text: echo.text, from: 'agent', at: echo.externalAt, source: 'business_app', externalMessageId: echo.externalMessageId,
  });
  const stateAfter = await store.read(bootstrap.id);
  assert.deepEqual(stateAfter.audit, stateBefore.audit);
  assert.deepEqual(stateAfter.leads, stateBefore.leads);
  assert.equal(stateAfter.whatsappLastInboundAt, stateBefore.whatsappLastInboundAt);
  assert.deepEqual(db.collectionRows(`${root}/whatsappOutbox`), []);
  assert.deepEqual(db.collectionRows(`${root}/pendingEchoes`), []);
  await assert.rejects(store.act(bootstrap.id, { type: 'reply', id: conversation.id, text: 'Resposta pela API.' }), {
    code: 'whatsapp_window_closed',
  });
});

test('unmatched echoes wait durably for a real contact and reconcile without creating an extra conversation', async () => {
  const db = firestoreFixture();
  const store = createStore(db);
  await store.init(bootstrap);
  const echo = {
    type: 'echo', recipient: 'BR.243301029182990', phone: '5564900000000',
    externalMessageId: 'wamid.unmatched-app', externalAt: new Date(Date.now() - 60_000).toISOString(),
    text: 'Mensagem anterior enviada no aplicativo.',
  };
  const result = await store.act('system', echo);
  assert.deepEqual(result, { revision: 1, pending: true });
  assert.deepEqual((await store.read(bootstrap.id)).conversations, []);
  assert.equal(db.collectionRows(`${root}/pendingEchoes`).length, 1);
  assert.deepEqual(db.collectionRows(`${root}/whatsappOutbox`), []);
  await store.act('system', inbound('wamid.real-start', {
    externalAt: new Date(Date.now() - 120_000).toISOString(),
  }));
  assert.deepEqual((await store.read(bootstrap.id)).conversations, []);
  assert.equal(db.collectionRows(`${root}/pendingEchoes`).length, 1);
  await store.act('system', inbound('wamid.real-choice', { optionId: 'menu-exames', text: 'Exames' }));
  const [conversation] = (await store.read(bootstrap.id)).conversations;
  const detail = await store.readConversation(bootstrap.id, conversation.id);
  assert.equal(detail.status, 'queued');
  assert.equal(detail.agentId, null);
  assert.equal(detail.firstResponseAt, null);
  assert.equal(detail.messages[1].source, 'business_app');
  assert.equal(detail.messages[1].externalMessageId, echo.externalMessageId);
  assert.equal(detail.messages.filter(({ from }) => from === 'patient').length, 2);
  assert.deepEqual(db.collectionRows(`${root}/pendingEchoes`), []);
  assert.equal(db.collectionRows(`${root}/whatsappOutbox`).length, 1);
  assert.equal((await store.act('system', echo)).duplicate, true);
  assert.equal((await store.readConversation(bootstrap.id, conversation.id)).messageCount, 3);
});

test('late app echoes keep the latest preview and order transcript by sent time with append-only ids', async () => {
  const db = firestoreFixture();
  const store = createStore(db);
  await store.init(bootstrap);
  const patientAt = new Date(Date.now() - 60_000).toISOString();
  await store.act('system', inbound('wamid.latest-patient', { optionId: 'menu-exames', externalAt: patientAt, text: 'Mensagem mais recente.' }));
  const [conversation] = (await store.read(bootstrap.id)).conversations;
  const echo = {
    type: 'echo', recipient: conversation.recipient, externalMessageId: 'wamid.delayed-app',
    externalAt: new Date(Date.now() - 30_000).toISOString(), text: 'Resposta anterior enviada no celular.',
  };
  await store.act('system', inbound('wamid.newer-patient', { text: 'Última mensagem do paciente.' }));
  const beforeEcho = await store.readConversation(bootstrap.id, conversation.id);
  await store.act('system', echo);
  const detail = await store.readConversation(bootstrap.id, conversation.id);
  assert.deepEqual(detail.messages.map(({ id }) => id), ['1', '3', '2']);
  assert.deepEqual(detail.lastMessage, beforeEcho.lastMessage);
  assert.equal(detail.messageCount, 3);

  await store.act('system', { ...echo, externalMessageId: 'wamid.tied-app', externalAt: detail.lastMessage.at });
  const tied = await store.readConversation(bootstrap.id, conversation.id);
  assert.deepEqual(tied.messages.map(({ id }) => id), ['1', '3', '2', '4']);
  assert.equal(tied.lastMessage.id, '4');
  assert.equal(tied.messageCount, 4);
});

test('pending app echoes matched after an identity change preserve the newer inbound preview', async () => {
  const db = firestoreFixture();
  const store = createStore(db);
  await store.init(bootstrap);
  await store.act('system', {
    type: 'echo', recipient: 'BR.MigratedCustomer', externalMessageId: 'wamid.pending-identity',
    externalAt: new Date(Date.now() - 120_000).toISOString(), text: 'Mensagem anterior do aplicativo.',
  });
  await store.act('system', inbound('wamid.phone-conversation', {
    optionId: 'menu-exames', externalAt: new Date(Date.now() - 180_000).toISOString(),
  }));
  const [conversation] = (await store.read(bootstrap.id)).conversations;
  await store.act('system', inbound('wamid.identity-update', {
    recipient: 'BR.MigratedCustomer', text: 'Mensagem mais recente do contato.',
  }));
  const detail = await store.readConversation(bootstrap.id, conversation.id);
  assert.equal(detail.messageCount, 3);
  assert.deepEqual(detail.messages.map(({ id }) => id), ['1', '3', '2']);
  assert.equal(detail.lastMessage.id, '2');
  assert.equal(detail.lastMessage.from, 'patient');
  assert.equal(detail.lastMessage.text, 'Mensagem mais recente do contato.');
  assert.deepEqual(db.collectionRows(`${root}/pendingEchoes`), []);
});

test('echoes stay within the correct episode when a late webhook arrives after closure', async () => {
  const db = firestoreFixture();
  const store = createStore(db);
  await store.init(bootstrap);
  const start = Date.now() - 300_000;
  const at = offset => new Date(start + offset).toISOString();
  const archived = {
    id: 'closed-episode', name: 'Contato anterior', phone: '5564900000000', recipient: '5564900000000', channel: 'whatsapp',
    departmentId: 'exames', agentId: bootstrap.id, status: 'closed', createdAt: at(0), queuedAt: at(0), assignedAt: at(10_000),
    firstResponseAt: null, closedAt: at(120_000), categoryId: 'resolvido', notes: '', lastInboundAt: at(0),
    messageCount: 1, lastMessage: { id: '1', sequence: 1, from: 'patient', text: 'Conversa anterior.', at: at(0) },
  };
  const recent = {
    ...archived, id: 'current-episode', name: 'Contato atual', status: 'queued', agentId: null,
    createdAt: at(240_000), queuedAt: at(240_000), assignedAt: null, closedAt: null, categoryId: null,
    lastInboundAt: at(240_000), lastMessage: { ...archived.lastMessage, text: 'Conversa atual.', at: at(240_000) },
  };
  await db.runTransaction(async transaction => {
    for (const item of [archived, recent]) {
      const ref = db.doc(`${root}/conversations/${item.id}`);
      transaction.create(ref, item);
      transaction.create(ref.collection('messages').doc('1'), item.lastMessage);
    }
  });
  const echo = {
    type: 'echo', recipient: archived.recipient, externalMessageId: 'wamid.old-episode',
    externalAt: at(60_000), text: 'Resposta anterior entregue pelo webhook com atraso.',
  };
  await store.act('system', echo);
  const closed = await store.readConversation(bootstrap.id, archived.id);
  const current = await store.readConversation(bootstrap.id, recent.id);
  assert.equal(closed.status, 'closed');
  assert.equal(closed.closedAt, archived.closedAt);
  assert.equal(closed.messageCount, 2);
  assert.equal(closed.messages.at(-1).externalMessageId, echo.externalMessageId);
  assert.deepEqual(current, { ...recent, messages: [recent.lastMessage] });

  const betweenEpisodes = { ...echo, externalMessageId: 'wamid.between-episodes', externalAt: at(180_000) };
  assert.equal((await store.act('system', betweenEpisodes)).pending, true);
  await store.act('system', inbound('wamid.current-patient'));
  assert.equal(db.collectionRows(`${root}/pendingEchoes`).length, 1);
  assert.equal((await store.readConversation(bootstrap.id, recent.id)).messages.some(message =>
    message.externalMessageId === betweenEpisodes.externalMessageId), false);
});

test('echo lookup finds the current ticket after more than one hundred prior episodes', async () => {
  const db = firestoreFixture();
  const store = createStore(db);
  await store.init(bootstrap);
  const now = Date.now();
  await db.runTransaction(async transaction => {
    for (let index = 0; index < 101; index++) {
      const id = `archived-${String(index).padStart(3, '0')}`;
      transaction.create(db.doc(`${root}/conversations/${id}`), {
        id, channel: 'whatsapp', recipient: 'BR.ReturningCustomer', status: 'closed',
        createdAt: new Date(now - 1_000_000 - index * 1000).toISOString(),
        closedAt: new Date(now - 500_000 - index * 1000).toISOString(),
      });
    }
  });
  await store.act('system', inbound('wamid.returning-patient', {
    recipient: 'BR.ReturningCustomer', optionId: 'menu-exames',
    externalAt: new Date(now - 60_000).toISOString(),
  }));
  const state = await store.read(bootstrap.id);
  const conversation = state.conversations.find(item => item.status === 'queued');
  await store.act('system', {
    type: 'echo', recipient: 'BR.ReturningCustomer', externalMessageId: 'wamid.returning-echo',
    externalAt: new Date(now).toISOString(), text: 'Resposta do aplicativo no atendimento atual.',
  });
  const detail = await store.readConversation(bootstrap.id, conversation.id);
  assert.equal(detail.messages.at(-1).externalMessageId, 'wamid.returning-echo');
  assert.deepEqual(db.collectionRows(`${root}/pendingEchoes`), []);
});
