import assert from 'node:assert/strict';
import test from 'node:test';
import { createStore } from '../server/store.mjs';
import { createClassifier } from '../server/automation.mjs';

const root = 'hospitalOperations/main';
const at = '2026-12-06T12:00:00.000Z';
const admin = { id: 'automation-admin', name: 'Admin fictício', email: 'admin@example.test' };

// Separate in-memory fixture: commits atomically and enforces Firestore reads before writes.
function fixture(seed = {}) {
  let documents = new Map(Object.entries(seed));
  let tail = Promise.resolve();
  const snapshot = (data, path) => ({ id: path.split('/').at(-1), exists: data.has(path), data: () => structuredClone(data.get(path)) });
  const ref = path => ({ path, id: path.split('/').at(-1), collection: name => query(`${path}/${name}`), get: async () => snapshot(documents, path) });
  const query = (path, filters = [], sort, limit = Infinity) => ({
    path, filters, sort, maximum: limit, doc: id => ref(`${path}/${id}`),
    where: (...condition) => query(path, [...filters, condition], sort, limit),
    orderBy: (field, direction = 'asc') => query(path, filters, [field, direction], limit),
    limit: maximum => query(path, filters, sort, maximum),
  });
  function read(data, target) {
    if (!target.filters) return snapshot(data, target.path);
    let found = [...data].filter(([path, value]) => path.startsWith(target.path + '/') && !path.slice(target.path.length + 1).includes('/') && target.filters.every(([field, operation, expected]) => {
      if (operation === 'in') return expected.includes(value[field]);
      if (operation === '==') return value[field] === expected;
      if (operation === '>=') return value[field] >= expected;
      if (operation === '>') return value[field] > expected;
      if (operation === '<=') return value[field] <= expected;
      throw new Error('Unexpected fixture query.');
    }));
    if (target.sort) {
      const [field, direction] = target.sort;
      found.sort((left, right) => (direction === 'desc' ? -1 : 1) * (left[1][field] < right[1][field] ? -1 : Number(left[1][field] > right[1][field])));
    }
    return { docs: found.slice(0, target.maximum).map(([path]) => snapshot(data, path)) };
  }
  return {
    doc: ref,
    rows: path => read(documents, query(path)).docs.map(item => item.data()),
    runTransaction(work, options) {
      const operation = tail.then(async () => {
        const draft = structuredClone(documents);
        let dirty = false;
        const write = (target, value) => { assert.ok(!options?.readOnly); dirty = true; if (value === undefined) draft.delete(target.path); else draft.set(target.path, structuredClone(value)); };
        const result = await work({
          get: async target => { assert.equal(dirty, false, 'Firestore reads precede writes.'); return read(draft, target); },
          create(target, value) { assert.equal(draft.has(target.path), false); write(target, value); },
          set: write,
          update(target, value) { assert.equal(draft.has(target.path), true); write(target, { ...draft.get(target.path), ...value }); },
          delete: target => write(target),
        });
        documents = draft;
        return result;
      });
      tail = operation.catch(() => {});
      return operation;
    },
  };
}

async function setup({ classifier } = {}) {
  const profile = (id, role, departmentIds) => ({ id, name: id, email: `${id}@example.test`, role, departmentIds, active: true, status: 'offline', capacity: 1 });
  const db = fixture({
    [`${root}/users/supervisor`]: profile('supervisor', 'supervisor', ['exames']),
    [`${root}/users/agent`]: profile('agent', 'agent', ['exames']),
    [`${root}/conversations/case`]: { id: 'case', name: 'Contato fictício', phone: '15550783881', departmentId: 'exames', status: 'closed', createdAt: at, closedAt: at, messageCount: 3, messages: [] },
    [`${root}/conversations/case/messages/1`]: { id: '1', sequence: 1, from: 'patient', text: 'agendamento', at: '2026-12-06T10:00:00Z' },
    [`${root}/conversations/case/messages/2`]: { id: '2', sequence: 2, from: 'patient', text: 'Quero meu resultado', at },
    [`${root}/conversations/case/messages/3`]: { id: '3', sequence: 3, from: 'agent', text: 'agendamento', at: '2026-12-06T13:00:00Z' },
    [`${root}/leads/lead`]: { id: 'lead', name: 'Contato fictício', conversationId: 'case', departmentId: 'exames', status: 'new', createdAt: at },
  });
  const store = createStore(db, { now: () => Date.parse(at), classifier });
  await store.init(admin);
  const saved = await store.act(admin.id, { type: 'saveTopic', topic: { name: 'Resultados', keywords: ['resultado'], departmentId: 'exames', active: true } });
  const topicId = saved.automation.topics[0].id;
  return { db, store, topicId };
}

test('automation settings, topic, consent and scoped human review persist atomically with audit', async () => {
  const { db, store, topicId } = await setup();
  await assert.rejects(store.act('supervisor', { type: 'saveAutomationSettings', settings: { classificationEnabled: true } }), error => error.status === 403);
  await assert.rejects(store.act('agent', { type: 'saveLeadConsent', id: 'lead', allowed: true, source: 'Autorização explícita' }), error => error.status === 403);
  await store.act(admin.id, { type: 'saveLeadConsent', id: 'lead', allowed: true, source: 'Autorização explícita de teste' });
  const reviewed = await store.act('supervisor', { type: 'reviewLeadClassification', id: 'lead', topicId });
  assert.equal(reviewed.leads[0].classification.source, 'human');
  assert.equal(reviewed.leads[0].classification.status, 'classified');
  assert.equal(reviewed.leads[0].marketingConsent, true);
  assert.equal(db.rows(`${root}/leads`)[0].marketingConsentSource, 'Autorização explícita de teste');
  assert.ok(db.rows(`${root}/audit`).some(item => item.description.includes('Consentimento')));
  await assert.rejects(store.act(admin.id, { type: 'saveLeadConsent', id: 'missing', allowed: true, source: 'Teste' }), error => [403, 404].includes(error.status));
});

test('manual lead classification respects visibility and uses local rules even with DeepSeek configured', async () => {
  const { db, store, topicId } = await setup();
  let calls = 0;
  const classifier = createClassifier({
    env: { DEEPSEEK_API_KEY: 'test-key', DEEPSEEK_MODEL: 'deepseek-flash', AUTOMATION_EXTERNAL_AI_ALLOWED: 'true' },
    fetchImpl: async () => { calls++; throw new Error('No external call permitted.'); },
  });
  const before = (await db.doc(root).get()).data().revision;
  await store.classifyLead(admin.id, 'lead', { classifier });
  assert.equal((await db.doc(root).get()).data().revision, before);
  await store.act(admin.id, { type: 'saveAutomationSettings', settings: { classificationEnabled: true, provider: 'rules' } });
  const classified = await store.classifyLead('supervisor', 'lead', { classifier });
  assert.equal(classified.leads[0].topicId, topicId);
  assert.equal(classified.leads[0].classification.source, 'rules');
  assert.equal(classified.leads[0].classification.status, 'pending_review');
  await assert.rejects(store.classifyLead('agent', 'lead', { classifier }), error => error.status === 403);
  await db.runTransaction(async transaction => {
    const metadata = (await transaction.get(db.doc(root))).data();
    transaction.update(db.doc(`${root}/leads/lead`), { departmentId: 'recepcao' });
    transaction.update(db.doc(root), { revision: metadata.revision + 1 });
  });
  await assert.rejects(store.classifyLead('supervisor', 'lead', { classifier }), error => error.status === 404);
  await store.act(admin.id, { type: 'saveAutomationSettings', settings: { provider: 'deepseek', externalAiEnabled: true } });
  const local = await store.classifyLead(admin.id, 'lead', { classifier });
  assert.equal(local.leads[0].topicId, topicId);
  assert.equal(local.leads[0].classification.source, 'rules');
  assert.equal(local.leads[0].classification.status, 'pending_review');
  assert.equal(calls, 0);
});

test('async classification rejects a changed lead instead of overwriting a concurrent human review', async () => {
  const { db, store, topicId } = await setup();
  await store.act(admin.id, { type: 'saveAutomationSettings', settings: { classificationEnabled: true } });
  const classifier = { async classify() {
    await store.act(admin.id, { type: 'reviewLeadClassification', id: 'lead', topicId });
    return { topicId, source: 'rules', confidence: 1, matchedKeywords: ['resultado'] };
  } };
  await assert.rejects(store.classifyLead(admin.id, 'lead', { classifier }), error => error.status === 409);
  assert.equal(db.rows(`${root}/leads`)[0].classification.source, 'human');
});

async function prepareAgentClose(options) {
  const current = await setup(options);
  const { db, store } = current;
  await store.act(admin.id, { type: 'saveAutomationSettings', settings: { classificationEnabled: true, provider: 'rules', requireReview: false } });
  const saved = await store.act(admin.id, { type: 'saveCategory', category: { name: 'Encaminhamento de teste', leadDepartmentId: 'recepcao', active: true } });
  const categoryId = saved.categories.find(category => category.name === 'Encaminhamento de teste').id;
  await store.act('agent', { type: 'setPresence', status: 'available' });
  const sessionId = 'a'.repeat(64);
  await store.registerSession('agent', sessionId, '2026-12-06T20:00:00.000Z');
  await store.renewPresence('agent', sessionId);
  await db.runTransaction(async transaction => {
    const metadata = (await transaction.get(db.doc(root))).data();
    transaction.update(db.doc(`${root}/conversations/case`), { status: 'active', agentId: 'agent', closedAt: null, assignedAt: at });
    transaction.create(db.doc(`${root}/conversations/waiting`), { id: 'waiting', name: 'Contato em espera fictício', phone: '15550783882',
      departmentId: 'exames', agentId: null, status: 'queued', createdAt: at, queuedAt: at,
      assignedAt: null, firstResponseAt: null, closedAt: null, categoryId: null, notes: '', messageCount: 1,
      lastMessage: { id: '1', sequence: 1, text: 'Atendimento seguinte', from: 'patient', at },
    });
    transaction.create(db.doc(`${root}/conversations/waiting/messages/1`), { id: '1', sequence: 1, text: 'Atendimento seguinte', from: 'patient', at });
    transaction.update(db.doc(root), { revision: metadata.revision + 1 });
  });
  return { ...current, categoryId, sessionId };
}

test('agent closure classifies only its newly created lead, routes to topic department, and advances capacity without manual privileges', async () => {
  let current;
  let calls = 0;
  const classifier = { async classify(input) {
    calls++;
    assert.equal((await current.db.doc(`${root}/conversations/case`).get()).data().status, 'closed', 'Classification runs only after closure commit.');
    assert.equal(input.text, 'Quero meu resultado');
    return { topicId: current.topicId, source: 'rules', confidence: 1, matchedKeywords: ['resultado'] };
  } };
  current = await prepareAgentClose({ classifier });
  const originalLead = structuredClone(current.db.rows(`${root}/leads`).find(lead => lead.id === 'lead'));
  const closed = await current.store.act('agent', { type: 'close', id: 'case', categoryId: current.categoryId }, { sessionId: current.sessionId });
  const created = current.db.rows(`${root}/leads`).filter(lead => lead.id !== 'lead');
  assert.equal(calls, 1);
  assert.equal(created.length, 1);
  assert.equal(created[0].classification.status, 'classified');
  assert.equal(created[0].classification.source, 'rules');
  assert.equal(created[0].topicId, current.topicId);
  assert.equal(created[0].departmentId, 'exames', 'Automatic reviewed-disabled classification uses the topic destination, not the closure category fallback.');
  assert.deepEqual(current.db.rows(`${root}/leads`).find(lead => lead.id === 'lead'), originalLead, 'An older lead for the same conversation must stay unchanged.');
  assert.equal(closed.conversations.find(conversation => conversation.id === 'case').status, 'closed');
  assert.equal(closed.conversations.find(conversation => conversation.id === 'waiting').agentId, 'agent');
  assert.equal(current.db.rows(`${root}/conversations/waiting/messages`).filter(message => message.text.startsWith('Atendimento atribuído a ')).length, 1);
  await assert.rejects(current.store.classifyLead('agent', created[0].id, { classifier }), error => error.status === 403);
});

test('a classifier failure after agent closure never rolls back closure, new lead creation or the next queue assignment', async () => {
  const { db, store, categoryId, sessionId } = await prepareAgentClose({ classifier: { async classify() { throw new Error('Simulated provider unavailable.'); } } });
  await store.act('agent', { type: 'close', id: 'case', categoryId }, { sessionId });
  assert.equal((await db.doc(`${root}/conversations/case`).get()).data().status, 'closed');
  const next = (await db.doc(`${root}/conversations/waiting`).get()).data();
  assert.equal(next.status, 'active');
  assert.equal(next.agentId, 'agent');
  const created = db.rows(`${root}/leads`).find(lead => lead.id !== 'lead');
  assert.ok(created);
  assert.equal(created.departmentId, 'recepcao');
  assert.equal(created.classification, undefined);
});

test('classification cannot commit a destination retired while the classifier was running', async () => {
  for (const automatic of [false, true]) {
    let current;
    let destinationId;
    const classifier = { async classify() {
      // Retiring a department now requires disabling its active topic first.
      // An in-flight classification must still reject the earlier destination.
      await current.store.act(admin.id, { type: 'saveTopic', topic: { id: current.topicId, active: false } });
      await current.store.act(admin.id, { type: 'saveDepartment', department: { id: destinationId, active: false } });
      return { topicId: current.topicId, source: 'rules', confidence: 1, matchedKeywords: ['resultado'] };
    } };
    current = automatic ? await prepareAgentClose({ classifier }) : await setup();
    const added = await current.store.act(admin.id, { type: 'saveDepartment', department: { name: 'Destino exclusivo', active: true } });
    destinationId = added.departments.find(department => department.name === 'Destino exclusivo').id;
    await current.store.act(admin.id, { type: 'saveTopic', topic: { id: current.topicId, departmentId: destinationId } });
    await current.store.act(admin.id, { type: 'saveAutomationSettings', settings: { classificationEnabled: true, requireReview: false } });
    if (automatic) {
      await current.store.act('agent', { type: 'close', id: 'case', categoryId: current.categoryId }, { sessionId: current.sessionId });
      const created = current.db.rows(`${root}/leads`).find(lead => lead.id !== 'lead');
      assert.equal(created.departmentId, 'recepcao', 'The committed closure fallback is preserved.');
      assert.equal(created.classification, undefined);
      assert.equal((await current.db.doc(`${root}/conversations/case`).get()).data().status, 'closed');
      assert.equal((await current.db.doc(`${root}/conversations/waiting`).get()).data().agentId, 'agent');
    } else {
      await assert.rejects(current.store.classifyLead(admin.id, 'lead', { classifier }), error => error.status === 409);
      const lead = current.db.rows(`${root}/leads`).find(lead => lead.id === 'lead');
      assert.equal(lead.departmentId, 'exames');
      assert.equal(lead.classification, undefined);
    }
  }
});
