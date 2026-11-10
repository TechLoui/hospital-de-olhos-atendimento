import assert from 'node:assert/strict';
import test from 'node:test';
import { createStore } from '../server/store.mjs';

const root = 'hospitalOperations/main';
const bootstrap = { id: 'root-admin', name: 'Admin inicial', email: 'admin@example.com' };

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
    return { id: ref(path).id, exists: data.has(path), data: () => structuredClone(data.get(path)) };
  }

  function query(path, filters = [], sort, maximum = Infinity) {
    return {
      path, filters, sort, maximum,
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
        if (operator === '>=') return doc[field] >= value;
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
    assert.equal(job.body, 'Vamos agendar.');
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

test('stores avatar bytes separately, syncs read notifications, and preserves both on a user edit', async () => {
  const db = firestoreFixture();
  const store = createStore(db);
  await store.init(bootstrap);
  const data = Buffer.from([0xff, 0xd8, 0xff, 0xd9]);
  const photo = await store.setProfilePhoto(bootstrap.id, { data: data.toString('base64'), mime: 'image/jpeg' });
  const read = await store.markNotificationsRead(bootstrap.id);
  await store.act(bootstrap.id, {
    type: 'saveUser',
    user: { id: bootstrap.id, name: 'Novo nome', avatarVersion: 'ignorado', notificationsReadAt: 'ignorado' },
  });
  const state = await store.read(bootstrap.id);
  const [user] = state.users;
  assert.equal(state.revision, 4);
  assert.equal(user.name, 'Novo nome');
  assert.equal(user.avatarVersion, photo.avatarVersion);
  assert.equal(user.notificationsReadAt, read.notificationsReadAt);
  assert.equal(user.mustChangePassword, false);
  assert.equal(Object.hasOwn(user, 'data'), false);
  assert.deepEqual(await store.getProfilePhoto(bootstrap.id), { data, mime: 'image/jpeg', version: photo.avatarVersion });

  await assert.rejects(store.setProfilePhoto(bootstrap.id, { data: 'invalid', mime: 'image/jpeg' }), { code: 'invalid_action' });
  await store.setProfilePhoto(bootstrap.id, null);
  assert.equal(await store.getProfilePhoto(bootstrap.id), undefined);
  assert.equal((await store.getUser(bootstrap.id)).avatarVersion, undefined);
});
