import assert from 'node:assert/strict';
import test from 'node:test';
import { initialState } from '../src/operations.js';
import { collectNotifications, newInboundConversations, newPersonalInboxNotices, personalInboxNotices } from '../src/notifications.js';
import { deliveryGuidance } from '../src/inbox.js';

const old = '2026-12-07T08:00:00.000Z';
const recent = '2026-12-07T09:00:00.000Z';
function base(actor = 'admin') {
  return { ...initialState(), currentUserId: actor, conversations: [], leads: [], notificationsReadAt: '2026-12-07T08:30:00.000Z' };
}

test('a rerouted lead in progress becomes unread using its reassignment time rather than its creation time', () => {
  const state = base('ana');
  state.leads = [{ id: 'lead', name: 'Contato fictício', departmentId: 'exames', status: 'in_progress', createdAt: old, reassignedAt: recent }];
  let notices = collectNotifications(state);
  assert.equal(notices.length, 1);
  assert.equal(notices[0].unread, true);
  assert.equal(notices[0].at, recent);
  assert.match(notices[0].description, /sua equipe/);
  state.notificationsReadAt = recent;
  assert.equal(collectNotifications(state)[0].unread, false);
  state.leads[0].status = 'converted';
  assert.deepEqual(collectNotifications(state), []);
});

test('delivery attention uses the failure event time and disappears when the receipt becomes delivered', () => {
  const state = base('gabriel');
  state.conversations = [{ id: 'case', name: 'Contato fictício', status: 'active', agentId: 'gabriel', departmentId: 'agendamentos', messages: [{ from: 'agent', at: old, deliveryStatusAt: recent, deliveryStatus: 'unknown' }] }];
  const notice = collectNotifications(state).find(item => item.attention);
  assert.equal(notice.unread, true);
  assert.equal(notice.at, recent);
  assert.match(notice.description, /sem confirmação/);
  state.conversations[0].messages[0].deliveryStatus = 'delivered';
  assert.equal(collectNotifications(state).some(item => item.attention), false);
});

test('attention and lead notices retain department and attendant access restrictions', () => {
  const state = base('ana');
  state.leads = [{ id: 'private', departmentId: 'convenios', status: 'new', createdAt: recent }];
  state.conversations = [{ id: 'private-case', status: 'active', agentId: 'rafael', departmentId: 'convenios', messages: [{ from: 'agent', at: recent, deliveryStatus: 'failed' }] }];
  assert.deepEqual(collectNotifications(state), []);
  state.currentUserId = 'gabriel';
  assert.deepEqual(collectNotifications(state), []);
});

test('uncertain sends have a specific duplicate-avoidance instruction without an automatic resend action', () => {
  assert.match(deliveryGuidance('unknown'), /evitar duplicidade/);
  assert.match(deliveryGuidance('failed'), /não foi entregue/);
  assert.equal(deliveryGuidance('delivered'), '');
  assert.equal(deliveryGuidance('arbitrary'), '');
});

test('message pops require new inbound activity in an authorized conversation', () => {
  const previous = base('ana');
  previous.conversations = [{ id: 'case', agentId: 'ana', status: 'active', departmentId: 'exames',
    messageCount: 1, messages: [{ from: 'patient', at: old }] }];
  const changed = structuredClone(previous);
  changed.conversations[0].messageCount = 2;
  changed.conversations[0].messages = [{ from: 'patient', at: recent }];
  changed.conversations.push({ id: 'other', agentId: 'gabriel', status: 'active', departmentId: 'convenios',
    messages: [{ from: 'patient', at: new Date().toISOString() }] });
  assert.deepEqual(newInboundConversations(previous, changed).map(item => item.id), ['case']);
  assert.deepEqual(newInboundConversations(changed, changed), []);
  changed.conversations[0].messages[0].from = 'agent';
  assert.deepEqual(newInboundConversations(previous, changed), []);
});

test('assignment and message cards follow the responsible attendant across snapshots', () => {
  const before = base('ana');
  before.conversations = [{ id: 'case', status: 'queued', departmentId: 'exames', messages: [{ from: 'patient', id: '1', at: old }] },
    { id: 'teammate', status: 'active', assignedAt: old, agentId: 'larissa', departmentId: 'exames', messages: [{ from: 'patient', id: '1', at: old }] }];
  const assigned = structuredClone(before);
  assigned.conversations[0] = { ...assigned.conversations[0], status: 'active', agentId: 'ana', assignedAt: recent,
    messages: [{ id: '2', from: 'system', at: recent }] };
  assert.deepEqual(newPersonalInboxNotices(before, assigned).map(({ kind, item }) => [kind, item.id]), [['assignment', 'case']]);
  assert.deepEqual(newPersonalInboxNotices(assigned, assigned), []);

  const next = structuredClone(assigned);
  for (const item of next.conversations) item.messages = [{ id: '3', from: 'patient', at: recent }];
  assert.deepEqual(newPersonalInboxNotices(assigned, next).map(({ kind, item }) => [kind, item.id]), [['message', 'case']]);
  assert.deepEqual([...personalInboxNotices(collectNotifications(next), 'ana').keys()], ['case']);
  assert.deepEqual(newPersonalInboxNotices(assigned, { ...next, currentUserId: 'larissa' }), []);
  next.conversations[0].agentId = 'larissa';
  assert.deepEqual(newPersonalInboxNotices(assigned, next), []);
});

test('an unchanged inbound preview does not generate a second card when another message increases the count', () => {
  const before = base('ana');
  before.conversations = [{ id: 'case', status: 'active', assignedAt: recent, agentId: 'ana', departmentId: 'exames',
    messageCount: 2, messages: [{ from: 'patient', id: '2', at: recent }] }];
  const next = structuredClone(before);
  next.conversations[0].messageCount = 3;
  assert.deepEqual(newPersonalInboxNotices(before, next), []);
  next.conversations[0].messages[0].id = '3';
  assert.equal(newPersonalInboxNotices(before, next)[0].kind, 'message');
});
