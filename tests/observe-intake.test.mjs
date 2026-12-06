import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { createStore } from '../server/store.mjs';

const root = 'hospitalOperations/main';
const at = '2026-12-06T12:00:00.000Z';
const admin = { id: 'admin', name: 'Admin fictício', email: 'admin@example.test' };
const digest = value => createHash('sha256').update(value).digest('hex');

function countedFixture(seed) {
  let documents = new Map(Object.entries(seed));
  let tail = Promise.resolve();
  const reads = [];
  const snapshot = (data, path) => ({ id: path.split('/').at(-1), exists: data.has(path), data: () => structuredClone(data.get(path)) });
  const ref = path => ({ path, id: path.split('/').at(-1), collection: name => query(`${path}/${name}`), get: async () => snapshot(documents, path) });
  const query = (path, filters = [], sort, maximum = Infinity) => ({
    path, filters, sort, maximum, doc: id => ref(`${path}/${id}`),
    where: (...condition) => query(path, [...filters, condition], sort, maximum),
    orderBy: (field, direction = 'asc') => query(path, filters, [field, direction], maximum),
    limit: limit => query(path, filters, sort, limit),
  });
  function read(data, target) {
    if (!target.filters) return snapshot(data, target.path);
    let found = [...data].filter(([path, value]) => path.startsWith(target.path + '/') && !path.slice(target.path.length + 1).includes('/') && target.filters.every(([field, operator, expected]) => {
      if (operator === 'in') return expected.includes(value[field]);
      if (operator === '==') return value[field] === expected;
      if (operator === '>') return value[field] > expected;
      if (operator === '>=') return value[field] >= expected;
      if (operator === '<=') return value[field] <= expected;
      throw new Error('Unexpected fixture query.');
    }));
    if (target.sort) {
      const [field, direction] = target.sort;
      found.sort((left, right) => (direction === 'desc' ? -1 : 1) * String(left[1][field]).localeCompare(String(right[1][field])));
    }
    return { docs: found.slice(0, target.maximum).map(([path]) => snapshot(data, path)) };
  }
  return {
    doc: ref, reads,
    rows: path => read(documents, query(path)).docs.map(item => item.data()),
    runTransaction(work, options) {
      const operation = tail.then(async () => {
        const draft = structuredClone(documents);
        let dirty = false;
        const write = (target, value) => { assert.ok(!options?.readOnly); dirty = true; if (value === undefined) draft.delete(target.path); else draft.set(target.path, structuredClone(value)); };
        const result = await work({
          get: async target => {
            assert.equal(dirty, false, 'Firestore reads precede writes.');
            const result = read(draft, target);
            reads.push({ path: target.path, filters: target.filters, returned: result.docs?.length ?? Number(result.exists) });
            return result;
          },
          set: write,
          create(target, value) { assert.equal(draft.has(target.path), false); write(target, value); },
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

const incoming = (id, phone, extra = {}) => ({ type: 'receive', externalMessageId: id, recipient: phone, phone, name: 'Contato fictício', text: 'Quero atendimento', externalAt: at, optionId: 'menu-exames', ...extra });

test('observe intake reads only the customer despite 200 unrelated open cases, deduplicates concurrent contact messages, and active mode still distributes the queue', async () => {
  const unrelated = Array.from({ length: 200 }, (_, index) => ({ id: `other-${index}`, name: 'Outro contato fictício', phone: `1202555${String(100 + index).padStart(4, '0')}`,
    recipient: `1202555${String(100 + index).padStart(4, '0')}`, channel: 'whatsapp', status: 'queued', departmentId: 'recepcao', agentId: null,
    createdAt: at, queuedAt: at, messageCount: 1, lastMessage: { id: '1', sequence: 1, text: 'Outra mensagem', from: 'patient', at },
  }));
  const agent = { id: 'agent', name: 'Agente fictício', email: 'agent@example.test', role: 'agent', active: true, status: 'available', departmentIds: ['exames'], capacity: 3 };
  const db = countedFixture(Object.fromEntries([...unrelated.map(item => [`${root}/conversations/${item.id}`, item]), [`${root}/users/agent`, agent]]));
  const store = createStore(db, { now: () => Date.parse(at) });
  await store.init(admin);
  await store.registerSession('agent', 'a'.repeat(64), '2026-12-06T20:00:00.000Z');
  await store.renewPresence('agent', 'a'.repeat(64));
  await store.configureChannelMode('observe');
  db.reads.length = 0;
  const phone = '15550783881';
  await Promise.all([store.act('system', incoming('wamid.first', phone)), store.act('system', incoming('wamid.second', phone))]);
  const duplicate = await store.act('system', incoming('wamid.second', phone));
  assert.equal(duplicate.duplicate, true);
  await store.act('system', incoming('wamid.other', '15550783882'));
  const receivedReads = [...db.reads];
  const cases = db.rows(`${root}/conversations`).filter(item => !item.id.startsWith('other-'));
  assert.equal(cases.length, 2);
  const first = cases.find(item => item.phone === phone);
  assert.equal(first.messageCount, 2);
  assert.equal(first.status, 'queued', 'A live attendant cannot trigger automatic routing during observe intake.');
  assert.equal(first.agentId, null);
  assert.equal(db.rows(`${root}/whatsappOutbox`).length, 0);
  const caseQueries = receivedReads.filter(read => read.path === `${root}/conversations`);
  assert.ok(caseQueries.length > 0);
  assert.ok(caseQueries.every(read => read.filters?.length === 1 && ['recipient', 'phone'].includes(read.filters[0][0]) && read.filters[0][1] === '=='));
  assert.ok(caseQueries.every(read => read.returned <= 1), 'No query can return unrelated hospital cases.');
  assert.ok(!receivedReads.some(read => [`${root}/users`, `${root}/sessions`, `${root}/categories`, `${root}/audit`, `${root}/leads`].includes(read.path)), 'Observe intake must not scan team, presence, dispositions, audit or leads.');
  assert.deepEqual(db.rows(`${root}/conversations`).filter(item => item.id.startsWith('other-')), unrelated);
  await store.configureChannelMode('active');
  await store.act('agent', { type: 'setPresence', status: 'available' });
  const assigned = db.rows(`${root}/conversations`).filter(item => !item.id.startsWith('other-'));
  assert.ok(assigned.every(item => item.status === 'active' && item.agentId === 'agent'));
  assert.deepEqual(db.rows(`${root}/conversations`).filter(item => item.id.startsWith('other-')), unrelated);
});

test('customer-scoped observation preserves pending media, phone aliases, ownership and app echoes without sending', async () => {
  const phone = '15550783883';
  const recipient = 'US.CustomerAlias';
  const media = { id: '990003', type: 'document', mimeType: 'application/pdf', filename: 'pedido.pdf' };
  const db = countedFixture({ [`${root}/pendingIntake/${digest(phone)}`]: {
    storedAt: '2026-12-05T10:00:00.000Z', at: '2026-12-05T10:00:00.000Z', text: 'Documento recebido', media,
  } });
  const store = createStore(db, { now: () => Date.parse(at) });
  await store.init(admin);
  await store.configureChannelMode('observe');
  await store.act('system', { type: 'handover', phone, owned: false, externalAt: '2026-12-06T11:00:00.000Z' });
  await store.act('system', { type: 'echo', recipient, phone, text: 'Mensagem no aplicativo', externalAt: '2026-12-06T11:30:00.000Z', externalMessageId: 'wamid.echo-pending' });
  await store.act('system', incoming('wamid.alias', phone, { recipient, text: 'Exames' }));
  const item = db.rows(`${root}/conversations`)[0];
  assert.equal(item.recipient, recipient);
  assert.equal(item.phone, phone);
  assert.equal(item.threadOwned, false);
  assert.equal(item.lastInboundAt, at);
  const messages = db.rows(`${root}/conversations/${item.id}/messages`);
  assert.equal(messages.filter(message => message.media).length, 1);
  assert.deepEqual(messages.find(message => message.media).media, media);
  assert.equal(messages.filter(message => message.source === 'business_app').length, 1);
  assert.equal(db.rows(`${root}/pendingIntake`).length, 0);
  assert.equal(db.rows(`${root}/pendingEchoes`).length, 0);
  assert.equal(db.rows(`${root}/whatsappOutbox`).length, 0);
  await store.act('system', incoming('wamid.alias-by-phone', phone));
  assert.equal(db.rows(`${root}/conversations`).length, 1, 'Phone alias must append to the existing customer episode.');
});
