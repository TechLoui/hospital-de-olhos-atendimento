import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { createOutbox } from '../server/outbox.mjs';
import { WhatsAppSendError } from '../server/whatsapp.mjs';

const root = 'hospitalOperations/main';
const jobsPath = root + '/whatsappOutbox';
const ownersPath = root + '/whatsappThreadOwners';
const at = '2026-11-24T12:00:00.000Z';
const phone = '5564900000001';
const hash = value => createHash('sha256').update(value).digest('hex');
const pending = (extra = {}) => ({
  kind: 'text', to: phone, body: 'Mensagem de teste', conversationId: 'case-1',
  status: 'pending', nextAttemptAt: at, createdAt: at, attempts: 0, ...extra,
});

// Serialized commits enforce read-before-write and preserve document paths, so
// the ownership key and metadata read order are exercised without cloud access.
function fixture({ channel, jobs = {}, owners = {} } = {}) {
  let docs = new Map([[root, { revision: 1, ...(channel && { whatsappChannel: channel }) }]]);
  for (const [id, job] of Object.entries(jobs)) docs.set(`${jobsPath}/${id}`, structuredClone(job));
  for (const [id, owner] of Object.entries(owners)) docs.set(`${ownersPath}/${id}`, structuredClone(owner));
  const reads = [];
  const queries = [];
  function snapshot(data, path) {
    return { exists: data.has(path), ref: ref(path), data: () => structuredClone(data.get(path)) };
  }
  function ref(path) {
    return { path, id: path.split('/').at(-1), collection: name => query(`${path}/${name}`) };
  }
  function query(path, filters = [], sort, maximum = Infinity) {
    return {
      doc: id => ref(`${path}/${id}`),
      where: (...filter) => query(path, [...filters, filter], sort, maximum),
      orderBy: field => query(path, filters, field, maximum),
      limit: count => query(path, filters, sort, count),
      async get() {
        queries.push({ path, filters });
        const matches = [...docs].filter(([key, value]) => key.startsWith(path + '/')
          && !key.slice(path.length + 1).includes('/')
          && filters.every(([field, operator, expected]) => operator === '==' ? value[field] === expected
            : typeof value[field] === 'string' && value[field] <= expected));
        if (sort) matches.sort((left, right) => left[1][sort].localeCompare(right[1][sort]));
        return { docs: matches.slice(0, maximum).map(([path]) => snapshot(docs, path)) };
      },
    };
  }
  let tail = Promise.resolve();
  const db = {
    doc: ref,
    runTransaction(work, options) {
      const committed = tail.then(async () => {
        const next = structuredClone(docs);
        let wrote = false;
        const result = await work({
          async get(target) {
            assert.equal(wrote, false, 'Transaction reads must precede writes.');
            reads.push(target.path);
            return snapshot(next, target.path);
          },
          set(target, value) { assert.ok(!options?.readOnly); wrote = true; next.set(target.path, structuredClone(value)); },
          update(target, value) { assert.ok(!options?.readOnly); wrote = true; next.set(target.path, { ...next.get(target.path), ...structuredClone(value) }); },
        });
        docs = next;
        return result;
      });
      tail = committed.catch(() => {});
      return committed;
    },
  };
  return {
    db, reads, queries,
    get: path => structuredClone(docs.get(path)),
    set: (path, value) => docs.set(path, structuredClone(value)),
  };
}

test('observe mode sends neither menus nor replies and avoids repeatedly scanning paused jobs', async () => {
  const data = fixture({ channel: { mode: 'observe', generation: 'generation-1', changedAt: at }, jobs: {
    reply: pending({ channelGeneration: 'generation-1' }),
    menu: pending({ kind: 'menu', options: [], channelGeneration: 'generation-1' }),
  } });
  let sends = 0;
  const outbox = createOutbox(data.db, {
    async sendText() { sends++; }, async sendMenu() { sends++; },
  }, { now: () => Date.parse(at) });
  await outbox.runOnce();
  const pendingScans = () => data.queries.filter(({ filters }) => filters.some(([field]) => field === 'nextAttemptAt')).length;
  assert.equal(pendingScans(), 1);
  await outbox.runOnce();
  assert.equal(pendingScans(), 1, 'An observed pause should check metadata instead of scanning the same due jobs.');
  assert.equal(sends, 0);
  assert.equal(data.get(jobsPath + '/reply').status, 'pending');
  assert.equal(data.get(jobsPath + '/reply').attempts, 0);
  assert.equal(data.get(root).revision, 1);
});

test('delivery changes version the exact conversation even when the receipt belongs to an older message', async () => {
  const data = fixture({ jobs: { reply: pending({ messageId: '1' }) } });
  const path = root + '/conversations/case-1';
  const lastMessage = { id: '2', from: 'patient', text: 'Outra mensagem', at };
  data.set(path, { id: 'case-1', messageCount: 2, lastMessage });
  data.set(root + '/conversations/unrelated', { deliveryRevision: 99 });
  const outbox = createOutbox(data.db, { async sendText() { return { id: 'wamid.versioned', status: 'accepted' }; } }, { now: () => Date.parse(at) });
  await outbox.runOnce();
  assert.equal(data.get(path).deliveryRevision, 1);
  assert.deepEqual(data.get(path).lastMessage, lastMessage);
  assert.equal(await outbox.handleStatus({ id: 'wamid.versioned', callbackData: 'reply', to: phone, at, status: 'delivered' }), true);
  assert.equal(data.get(path).deliveryRevision, 2);
  assert.equal(await outbox.handleStatus({ id: 'wamid.versioned', callbackData: 'reply', to: phone, at, status: 'delivered' }), false);
  assert.equal(data.get(path).deliveryRevision, 2);
  assert.equal(data.get(path).messageCount, 2);
  assert.deepEqual(data.get(path).lastMessage, lastMessage);
  assert.equal(data.get(root + '/conversations/unrelated').deliveryRevision, 99);
});

test('latest-message failures expose the current status and time without replacing the text or creating ghost conversations', async () => {
  const data = fixture({ jobs: { reply: pending({ messageId: '1' }) } });
  const path = root + '/conversations/case-1';
  data.set(path, { lastMessage: { id: '1', outboxId: 'reply', from: 'agent', text: 'Resposta de teste', at } });
  const outbox = createOutbox(data.db, { async sendText() { throw new WhatsAppSendError('Recusado', { outcome: 'rejected', retryable: false }); } }, { now: () => Date.parse(at) });
  await outbox.runOnce();
  const summary = data.get(path);
  assert.equal(summary.deliveryRevision, 1);
  assert.equal(summary.lastMessage.deliveryStatus, 'failed');
  assert.equal(summary.lastMessage.deliveryStatusAt, at);
  assert.equal(summary.lastMessage.text, 'Resposta de teste');
  const missing = fixture({ jobs: { reply: pending() } });
  await createOutbox(missing.db, { async sendText() { return { id: 'wamid.no-case' }; } }, { now: () => Date.parse(at) }).runOnce();
  assert.equal(missing.get(path), undefined);
});

test('a changed channel generation permanently cancels pending old jobs before any provider call', async () => {
  const data = fixture({ channel: { mode: 'active', generation: 'generation-2', changedAt: at }, jobs: {
    stale: pending({ channelGeneration: 'generation-1' }), legacy: pending(),
  } });
  const sent = [];
  const outbox = createOutbox(data.db, { async sendText(_to, _body, { callbackData }) {
    sent.push(callbackData); return { id: 'wamid.' + callbackData };
  } }, { now: () => Date.parse(at) });
  await outbox.runOnce();
  assert.deepEqual(sent, []);
  for (const id of ['stale', 'legacy']) {
    const job = data.get(jobsPath + '/' + id);
    assert.equal(job.status, 'cancelled');
    assert.equal(job.lastError.reason, 'channel_changed');
    assert.equal(job.attempts, 0);
    assert.equal(job.nextAttemptAt, undefined);
  }
  data.set(root, { ...data.get(root), whatsappChannel: { mode: 'active', generation: 'generation-1', changedAt: at } });
  await outbox.runOnce();
  assert.deepEqual(sent, [], 'Changing a channel back cannot revive a terminal old job.');
  data.set(jobsPath + '/fresh', pending({ channelGeneration: 'generation-1' }));
  await outbox.runOnce();
  assert.deepEqual(sent, ['fresh']);
});

test('known lost ownership uses the canonical phone alias and blocks pending jobs without replay', async () => {
  const data = fixture({ jobs: {
    blocked: pending({ to: 'BR.Customer_1', phone }),
  }, owners: {
    [hash(phone)]: { owned: false, at },
    [hash('BR.Customer_1')]: { owned: true, at },
  } });
  const sent = [];
  const outbox = createOutbox(data.db, { async sendText(_to, _body, { callbackData }) {
    sent.push(callbackData); return { id: 'wamid.' + callbackData };
  } }, { now: () => Date.parse(at) });
  await outbox.runOnce();
  assert.deepEqual(sent, []);
  const job = data.get(jobsPath + '/blocked');
  assert.equal(job.status, 'owner_blocked');
  assert.equal(job.lastError.code, 131070);
  assert.equal(job.nextAttemptAt, undefined);
  assert.equal(job.attempts, 0);
  const jobRead = data.reads.indexOf(jobsPath + '/blocked');
  assert.equal(data.reads[jobRead - 1], root, 'Channel metadata must be read before the job.');
  assert.ok(data.reads.includes(ownersPath + '/' + hash(phone)));
  data.set(ownersPath + '/' + hash(phone), { owned: true, at });
  await outbox.runOnce();
  assert.deepEqual(sent, [], 'Ownership returning does not silently replay a blocked reply.');
  data.set(jobsPath + '/fresh', pending({ to: 'BR.Customer_1', phone }));
  await outbox.runOnce();
  assert.deepEqual(sent, ['fresh'], 'New jobs may send after explicit ownership returns.');
});

test('Graph error131070 is terminal even if classified retryable and does not overwrite newer ownership', async () => {
  const data = fixture({ jobs: { rejected: pending() }, owners: { [hash(phone)]: { owned: true, at } } });
  let sends = 0;
  let now = Date.parse(at);
  const outbox = createOutbox(data.db, { async sendText() {
    sends++;
    throw new WhatsAppSendError('Thread control required', { outcome: 'rejected', code: 131070, retryable: true, httpStatus: 400 });
  } }, { now: () => now });
  await outbox.runOnce();
  const job = data.get(jobsPath + '/rejected');
  assert.equal(job.status, 'owner_blocked');
  assert.equal(job.lastError.code, 131070);
  assert.equal(job.lastError.reason, 'not_thread_owner');
  assert.equal(job.attempts, 1);
  assert.equal(job.nextAttemptAt, undefined);
  assert.equal(job.leaseToken, undefined);
  assert.deepEqual(data.get(ownersPath + '/' + hash(phone)), { owned: true, at });
  now += 3_600_000;
  await outbox.runOnce();
  assert.equal(sends, 1);
});

test('a131070 failed receipt records ownership blocking while preserving delivery receipt ranking', async () => {
  const data = fixture({ jobs: { reply: pending() } });
  const outbox = createOutbox(data.db, { sendText: async () => ({ id: 'wamid.reply' }) }, { now: () => Date.parse(at) });
  await outbox.runOnce();
  const receipt = { id: 'wamid.reply', to: phone, at, callbackData: 'reply', status: 'failed', errors: [{ code: 131070 }] };
  assert.equal(await outbox.handleStatus(receipt), true);
  assert.equal(data.get(jobsPath + '/reply').status, 'owner_blocked');
  assert.equal(data.get(jobsPath + '/reply').deliveryStatus, 'failed');
  assert.equal(await outbox.handleStatus(receipt), false);
  assert.equal(await outbox.handleStatus({ ...receipt, status: 'delivered', errors: [] }), true);
  assert.equal(data.get(jobsPath + '/reply').deliveryStatus, 'delivered');
  assert.equal(await outbox.handleStatus({ ...receipt, status: 'sent', errors: [] }), false);
});
