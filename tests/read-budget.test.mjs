import assert from 'node:assert/strict';
import test from 'node:test';
import { createStore } from '../server/store.mjs';

const root = 'hospitalOperations/main';
const admin = { id: 'admin', name: 'Admin', email: 'admin@example.test', role: 'admin', active: true, departmentIds: [], status: 'available' };
const agent = { id: 'agent', name: 'Atendente', email: 'agent@example.test', role: 'agent', active: true, departmentIds: ['recepcao'], status: 'away' };
const sessionA = 'a'.repeat(64);
const sessionB = 'b'.repeat(64);
const sessionC = 'c'.repeat(64);

function countedFirestore(now) {
  const documents = new Map([
    [root, { revision: 1, flow: { options: [] }, settings: {} }],
    [`${root}/users/admin`, admin], [`${root}/users/agent`, agent],
    [`${root}/departments/recepcao`, { id: 'recepcao', name: 'Recepção', active: true }],
    [`${root}/categories/info`, { id: 'info', name: 'Informações', active: true }],
    [`${root}/conversations/case`, { id: 'case', status: 'queued', departmentId: 'recepcao', agentId: null, createdAt: new Date(now).toISOString(), lastMessage: { text: 'Olá', at: new Date(now).toISOString() } }],
    [`${root}/audit/entry`, { id: 'entry', at: new Date(now).toISOString(), description: 'Administração' }],
    ...[[sessionA, admin.id], [sessionB, admin.id], [sessionC, agent.id]].map(([id, userId]) => [
      `${root}/sessions/${id}`, { userId, expiresAt: new Date(now + 60_000).toISOString(), presenceUntil: new Date(now).toISOString() },
    ]),
  ]);
  const reads = [];
  let failQuery;
  function ref(path) {
    return { path, id: path.split('/').at(-1), collection: name => query(`${path}/${name}`) };
  }
  function query(path, filters = [], sort, limit = Infinity) {
    return { path, filters, sort, maximum: limit, doc: id => ref(`${path}/${id}`),
      where: (...filter) => query(path, [...filters, filter], sort, limit),
      orderBy: (field, direction = 'asc') => query(path, filters, [field, direction], limit),
      limit: maximum => query(path, filters, sort, maximum) };
  }
  const snapshot = (data, path) => ({ id: ref(path).id, exists: data.has(path), data: () => structuredClone(data.get(path)) });
  return {
    doc: ref,
    async runTransaction(work, options) {
      assert.equal(options?.readOnly, true, 'The budget fixture permits only read-only transactions.');
      const data = structuredClone(documents);
      return work({ get: async target => {
        reads.push({ path: target.path, query: Boolean(target.filters) });
        if (!target.filters) return snapshot(data, target.path);
        if (failQuery === target.path) { failQuery = undefined; throw Object.assign(new Error('Quota exceeded'), { code: 8 }); }
        let rows = [...data].filter(([path, doc]) => path.startsWith(target.path + '/') && !path.slice(target.path.length + 1).includes('/')
          && target.filters.every(([field, op, value]) => op === 'in' ? value.includes(doc[field]) : op === '==' ? doc[field] === value : op === '>=' ? doc[field] >= value : false));
        if (target.sort) {
          const [field, direction] = target.sort;
          rows.sort(([, a], [, b]) => (direction === 'desc' ? -1 : 1) * String(a[field]).localeCompare(String(b[field])));
        }
        return { docs: rows.slice(0, target.maximum).map(([path]) => snapshot(data, path)) };
      } });
    },
    set(path, value) { documents.set(path, structuredClone(value)); },
    remove(path) { documents.delete(path); },
    failNextQuery(path) { failQuery = path; },
    reads,
    queryReads() { return reads.filter(read => read.query).length; },
  };
}

test('same-revision viewers share collection reads while every profile and session is rechecked', async () => {
  const now = Date.now();
  const db = countedFirestore(now);
  const store = createStore(db, { now: () => now });
  const states = await Promise.all([
    store.read(admin.id, { sessionId: sessionA }),
    store.read(admin.id, { sessionId: sessionB }),
    store.read(agent.id, { sessionId: sessionC }),
  ]);
  assert.equal(db.queryReads(), 8, 'Seven shared collections queries and one admin audit query, regardless of viewer count.');
  assert.equal(db.reads.filter(read => read.path === root && !read.query).length, 3);
  assert.equal(db.reads.filter(read => read.path === `${root}/users/admin` && !read.query).length, 2);
  for (const session of [sessionA, sessionB, sessionC]) assert.equal(db.reads.filter(read => read.path === `${root}/sessions/${session}`).length, 1);
  assert.equal(states[2].currentUserId, agent.id);
  assert.deepEqual(states[2].audit, [], 'An agent cannot receive the cached administrator audit.');
  states[0].conversations[0].messages[0].text = 'MUTATED BY CALLER';
  states[0].audit[0].description = 'MUTATED AUDIT';
  const next = await store.read(admin.id, { sessionId: sessionA });
  assert.equal(next.conversations[0].messages[0].text, 'Olá');
  assert.equal(next.audit[0].description, 'Administração');
  assert.equal(db.queryReads(), 8);
});

test('cached collections never bypass revoked sessions, disabled profiles, password gates, or fresh actor permissions', async () => {
  const now = Date.now();
  const db = countedFirestore(now);
  const store = createStore(db, { now: () => now });
  await store.read(admin.id, { sessionId: sessionA });
  db.remove(`${root}/sessions/${sessionA}`);
  await assert.rejects(store.read(admin.id, { sessionId: sessionA }), error => error.status === 401);
  db.set(`${root}/users/admin`, { ...admin, active: false });
  await assert.rejects(store.read(admin.id, { sessionId: sessionB }), error => error.status === 403);
  db.set(`${root}/users/admin`, { ...admin, mustChangePassword: true });
  const gated = await store.read(admin.id, { sessionId: sessionB });
  assert.equal(gated.users[0].mustChangePassword, true);
  assert.deepEqual(gated.conversations, []);
  db.set(`${root}/users/admin`, { ...admin, role: 'agent', departmentIds: ['recepcao'] });
  const downgraded = await store.read(admin.id, { sessionId: sessionB });
  assert.equal(downgraded.users.find(user => user.id === admin.id).role, 'agent');
  assert.deepEqual(downgraded.audit, []);
  assert.equal(db.queryReads(), 8, 'Fresh authority checks do not require loading all collections again.');
});

test('new revisions, time expiry and expired sessions are not hidden by snapshot reuse', async () => {
  let now = Date.now();
  const db = countedFirestore(now);
  const store = createStore(db, { now: () => now, readCacheMs: 1000 });
  await store.read(admin.id, { sessionId: sessionA });
  db.set(root, { revision: 2, flow: { options: [] }, settings: {} });
  const changed = await store.read(admin.id, { sessionId: sessionA });
  assert.equal(changed.revision, 2);
  assert.equal(db.queryReads(), 16);
  now += 1001;
  await store.read(admin.id, { sessionId: sessionA });
  assert.equal(db.queryReads(), 24, 'Same revision expires to refresh time-based reporting windows.');
  now += 60_000;
  await assert.rejects(store.read(admin.id, { sessionId: sessionA }), error => error.status === 401);
  assert.equal(db.queryReads(), 24);
});

test('failed collection loads are not cached and a later read can recover', async () => {
  const now = Date.now();
  const db = countedFirestore(now);
  const store = createStore(db, { now: () => now });
  db.failNextQuery(`${root}/conversations`);
  await assert.rejects(store.read(admin.id, { sessionId: sessionA }), error => error.code === 8);
  const recovered = await store.read(admin.id, { sessionId: sessionA });
  assert.equal(recovered.conversations.length, 1);
  assert.equal(recovered.currentUserId, admin.id);
});
