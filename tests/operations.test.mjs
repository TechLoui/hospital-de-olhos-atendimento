import assert from 'node:assert/strict';
import test from 'node:test';
import { renderDashboard } from '../src/dashboard.js';
import { renderInbox, renderOperationModal } from '../src/inbox.js';
import {
  applyAction, can, getMetrics, getVisibleConversations, getVisibleLeads, initialState,
} from '../src/operations.js';

function receive(state, name, departmentId = 'agendamentos') {
  return applyAction(state, { type: 'receive', name, departmentId });
}

test('selects the free agent first and the least loaded after all are busy', () => {
  let state = initialState();
  state.conversations = state.conversations.filter((item) => !['ativo-7', 'ativo-8'].includes(item.id)
    && !(item.status === 'queued' && item.departmentId === 'recepcao'));
  state = receive(state, 'Contato livre');
  assert.equal(state.conversations[0].agentId, 'ana');
  state = receive(state, 'Contato de menor carga');
  assert.equal(state.conversations[0].agentId, 'gabriel');
  assert.equal(state.conversations[0].status, 'active');
});

test('closing an active item classifies it, creates a lead, and advances the oldest waiting contact', () => {
  const state = initialState();
  const next = applyAction(state, {
    type: 'close', id: 'ativo-4', categoryId: 'interesse-exame', notes: 'Solicitou retorno.',
  });
  assert.equal(state.conversations.find((item) => item.id === 'ativo-4').status, 'active');
  const closed = next.conversations.find((item) => item.id === 'ativo-4');
  assert.equal(closed.status, 'closed');
  assert.equal(closed.notes, 'Solicitou retorno.');
  assert.equal(next.leads[0].conversationId, closed.id);
  assert.equal(next.leads[0].departmentId, 'exames');
  assert.equal(next.conversations.find((item) => item.id === 'fila-4').agentId, 'beatriz');
  assert.equal(next.conversations.find((item) => item.id === 'fila-2').status, 'queued');
  assert.throws(() => applyAction(next, { type: 'close', id: closed.id, categoryId: 'interesse-exame' }));
});

test('changing availability processes a department queue in arrival order up to its capacity', () => {
  let state = initialState();
  state = receive(state, 'Novo contato', 'convenios');
  const newest = state.conversations[0].id;
  assert.equal(state.conversations[0].status, 'queued');
  state = applyAction(state, { type: 'switchUser', id: 'rafael' });
  state = applyAction(state, { type: 'setPresence', status: 'available' });
  assert.equal(state.conversations.find((item) => item.id === 'fila-1').agentId, 'rafael');
  assert.equal(state.conversations.find((item) => item.id === 'fila-3').agentId, 'rafael');
  assert.equal(state.conversations.find((item) => item.id === newest).status, 'queued');
});

test('agent access is scoped to assigned conversations and the queues in their departments', () => {
  let state = initialState();
  state = applyAction(state, { type: 'switchUser', id: 'gabriel' });
  assert.equal(can(state, 'manageUsers'), false);
  assert.equal(can(state, 'operate'), true);
  assert.deepEqual(getVisibleLeads(state), []);
  assert.equal(getVisibleConversations(state).some((item) => item.id === 'ativo-1'), false);
  assert.throws(() => applyAction(state, { type: 'reply', id: 'ativo-1', text: 'Olá!' }), /indisponível/);
  assert.throws(() => applyAction(state, { type: 'saveSettings', settings: { capacity: 1 } }), /permissão/);
  const next = applyAction(state, { type: 'reply', id: 'ativo-3', text: 'Olá!' });
  assert.equal(next.conversations.find((item) => item.id === 'ativo-3').messages.at(-1).text, 'Olá!');
});

test('an administrator can respond across departments and explicitly become the responsible person', () => {
  const state = initialState();
  const conversation = state.conversations.find(item => item.id === 'ativo-3');
  const originalOwner = conversation.agentId;
  const action = { type: 'takeOver', id: conversation.id, expectedAgentId: originalOwner, expectedAssignedAt: conversation.assignedAt };
  const withReply = applyAction(state, { type: 'reply', id: conversation.id, text: 'Mensagem administrativa' });
  const replied = withReply.conversations.find(item => item.id === conversation.id);
  assert.equal(replied.agentId, originalOwner);
  assert.equal(replied.messages.at(-1).signature.userId, state.currentUserId);
  assert.match(renderOperationModal('take-over', state, conversation.id), /Confirmar e assumir/);
  assert.match(renderInbox(state, { tab: 'all', selected: conversation.id }), /data-modal="take-over"/);

  const taken = applyAction(withReply, action);
  const owned = taken.conversations.find(item => item.id === conversation.id);
  assert.equal(owned.agentId, state.currentUserId);
  assert.equal(owned.departmentId, conversation.departmentId);
  assert.equal(owned.messages.at(-2).text, 'Mensagem administrativa');
  assert.throws(() => applyAction(withReply, { ...action, expectedAssignedAt: '' }), /responsável mudou/);
  assert.throws(() => applyAction({ ...state, currentUserId: originalOwner }, action), /permissão/);

  state.users.find(item => item.id === state.currentUserId).status = 'away';
  state.settings.routing = 'fifo';
  const queued = state.conversations.find(item => item.status === 'queued');
  assert.match(renderInbox(state, { tab: 'queued', selected: queued.id }), /data-action="claim"/);
  const claimed = applyAction(state, { type: 'claim', id: queued.id });
  assert.equal(claimed.conversations.find(item => item.id === queued.id).agentId, state.currentUserId);
});

test('transfers to the target department and continues the original waiting queue', () => {
  const state = initialState();
  const next = applyAction(state, { type: 'transfer', id: 'ativo-4', departmentId: 'agendamentos' });
  const transferred = next.conversations.find((item) => item.id === 'ativo-4');
  assert.equal(transferred.departmentId, 'agendamentos');
  assert.equal(transferred.status, 'active');
  assert.notEqual(transferred.agentId, 'beatriz');
  assert.equal(next.conversations.find((item) => item.id === 'fila-4').agentId, 'beatriz');
});

test('rolling metrics and departmental totals are consistent with simulated activity', () => {
  const state = initialState();
  const metrics = getMetrics(state, 7);
  assert.equal(metrics.daily.length, 7);
  assert.equal(metrics.daily.reduce((sum, day) => sum + day.received, 0), metrics.received);
  assert.equal(metrics.daily.reduce((sum, day) => sum + day.closed, 0), metrics.closed);
  assert.equal(metrics.departments.reduce((sum, item) => sum + item.queued, 0), metrics.queued);
  const updated = getMetrics(receive(state, 'Contato novo', 'convenios'), 7);
  assert.equal(updated.received, metrics.received + 1);
  assert.equal(updated.queued, metrics.queued + 1);
});

test('WhatsApp observation keeps real entries visible without counting them as operational wait', () => {
  const state = initialState();
  state.whatsapp = { mode: 'observe' };
  const [pending] = state.conversations.filter(item => item.status === 'queued');
  const recent = new Date().toISOString();
  state.conversations = [{ ...pending, channel: 'whatsapp', createdAt: recent, queuedAt: recent }];

  const metrics = getMetrics(state);
  assert.equal(metrics.received, 1);
  assert.equal(metrics.queued, 1);
  assert.equal(metrics.observed, 1);
  assert.equal(metrics.departments.find(item => item.id === pending.departmentId).observed, 1);
  assert.match(renderDashboard(state), /WhatsApp em observação/);
  assert.doesNotMatch(renderDashboard(state), /Maior espera na fila/);
  assert.match(renderInbox(state, { tab: 'queued', selected: pending.id }), /Em observação/);

  state.whatsapp.mode = 'active';
  const active = getMetrics(state);
  assert.equal(active.received, 1);
  assert.equal(active.queued, 1);
  assert.equal(active.observed, 0);
  assert.match(renderDashboard(state), /Maior espera na fila/);
});
