import assert from 'node:assert/strict';
import test from 'node:test';
import { applyAction, initialState } from '../src/operations.js';
import { departmentDependencies, processFormIssue } from '../src/processes.js';
import { renderAdminModal } from '../src/admin-views.js';
import { renderInbox, renderOperationModal, renderClosureOutcome, renderTransferOutcome } from '../src/inbox.js';

test('transfer carries internal context while releasing capacity in the original department', () => {
  const state = initialState();
  const next = applyAction(state, { type: 'transfer', id: 'ativo-4', departmentId: 'agendamentos', notes: '  Conferir o pedido antes de agendar.  ' });
  const moved = next.conversations.find(item => item.id === 'ativo-4');
  assert.equal(moved.departmentId, 'agendamentos');
  assert.equal(moved.messages.filter(item => item.text === 'Contexto da transferência: Conferir o pedido antes de agendar.').length, 1);
  assert.equal(moved.messages.find(item => item.text.startsWith('Contexto da transferência:')).from, 'system');
  assert.equal(next.conversations.find(item => item.id === 'fila-4').agentId, 'beatriz');
  assert.notEqual(moved.agentId, 'beatriz');
  assert.equal(state.conversations.find(item => item.id === 'ativo-4').departmentId, 'recepcao');
});

test('oversized closure and transfer notes cannot partially change a conversation', () => {
  const state = initialState();
  const before = structuredClone(state);
  assert.throws(() => applyAction(state, { type: 'transfer', id: 'ativo-4', departmentId: 'agendamentos', notes: 'a'.repeat(1001) }), /1000/);
  assert.throws(() => applyAction(state, { type: 'close', id: 'ativo-4', categoryId: 'resolvido', notes: 'a'.repeat(1001) }), /1000/);
  assert.deepEqual(state, before);
});

test('user setup rejects an active agent with only inactive departments at the profile step and at commit', () => {
  const state = initialState();
  state.departments.find(item => item.id === 'agendamentos').active = false;
  const previous = state.users.find(item => item.id === 'gabriel');
  const values = { ...previous, active: 'true' };
  assert.match(processFormIssue('user', values, state).message, /departamento ativo/);
  assert.equal(processFormIssue('user', values, state).field, 'departmentIds');
  assert.throws(() => applyAction(state, { type: 'saveUser', user: { ...previous } }), /departamento ativo/);
  assert.equal(processFormIssue('user', { ...values, active: 'false' }, state), undefined);
  assert.equal(processFormIssue('user', { ...values, role: 'admin', departmentIds: [] }, state), undefined);
});

test('self-edit feedback keeps the administrator access usable before the last form step', () => {
  const state = initialState();
  assert.equal(processFormIssue('user', { id: 'admin', role: 'agent', active: 'true', departmentIds: ['recepcao'] }, state).field, 'role');
  assert.equal(processFormIssue('user', { id: 'admin', role: 'admin', active: 'false' }, state).field, 'active');
});

test('an active automation topic blocks department deactivation after other references have been cleared', () => {
  let state = initialState();
  state = applyAction(state, { type: 'saveDepartment', department: { name: 'Retornos', active: true } });
  const department = state.departments.find(item => item.name === 'Retornos');
  state.automation = { topics: [{ id: 'retorno', name: 'Retorno', departmentId: department.id, active: true }] };
  assert.deepEqual(departmentDependencies(state, department.id).map(item => item.kind), ['topics']);
  assert.equal(processFormIssue('department', { id: department.id, active: 'false' }, state).field, 'active');
  assert.match(renderAdminModal('department', state, department.id), /1<\/strong><span>assunto ativo de automação/);
  assert.throws(() => applyAction(state, { type: 'saveDepartment', department: { id: department.id, active: false } }), /assuntos ativos/);
  state.automation.topics[0].active = false;
  assert.equal(applyAction(state, { type: 'saveDepartment', department: { id: department.id, active: false } }).departments.find(item => item.id === department.id).active, false);
});

test('the last closure reason cannot be disabled but a replacement can be created first', () => {
  let state = initialState();
  state.categories = state.categories.map(item => ({ ...item, active: item.id === 'resolvido' }));
  assert.match(processFormIssue('category', { id: 'resolvido', active: 'false' }, state).message, /pelo menos um motivo/);
  assert.throws(() => applyAction(state, { type: 'saveCategory', category: { id: 'resolvido', active: false } }), /pelo menos um motivo/);
  state = applyAction(state, { type: 'saveCategory', category: { name: 'Atendimento concluído', active: true } });
  const next = applyAction(state, { type: 'saveCategory', category: { id: 'resolvido', active: false } });
  assert.equal(next.categories.filter(item => item.active).length, 1);
});

test('confirmation panels distinguish no lead from an initial lead destination and disclose automatic rerouting', () => {
  const state = initialState();
  assert.match(renderClosureOutcome(state, 'resolvido'), /Encerramento sem gerar lead/);
  assert.match(renderClosureOutcome(state, 'interesse-exame'), /Destino inicial do lead: Exames/);
  state.automation = { settings: { classificationEnabled: true, requireReview: false } };
  assert.match(renderClosureOutcome(state, 'interesse-exame'), /pode ajustar o destino/);
  state.departments.find(item => item.id === 'exames').name = '<script>destino</script>';
  assert.ok(!renderClosureOutcome(state, 'interesse-exame').includes('<script>'));
  assert.ok(!renderTransferOutcome(state, 'exames').includes('<script>'));
  const transfer = renderOperationModal('transfer', state, 'ativo-4');
  assert.equal((transfer.match(/class="wizard-step"/g) ?? []).length, 2);
  assert.match(transfer, /não é enviado ao contato/);
  assert.match(transfer, /name="notes"[^>]+maxlength="1000"/);
  assert.match(renderOperationModal('close', state, 'ativo-4'), /data-closure-outcome/);
});

test('a closed attendance offers the oldest case assigned to the same agent as the next action', () => {
  let state = initialState();
  state.currentUserId = 'beatriz';
  state = applyAction(state, { type: 'close', id: 'ativo-4', categoryId: 'resolvido' });
  const next = state.conversations.filter(item => item.status === 'active' && item.agentId === 'beatriz')
    .sort((left, right) => Date.parse(left.assignedAt ?? left.createdAt) - Date.parse(right.assignedAt ?? right.createdAt))[0];
  const html = renderInbox({ ...state, mode: 'production' }, { selected: 'ativo-4', tab: 'all' });
  assert.ok(html.includes(`data-id="${next.id}">Próximo atendimento</button>`));
  state.conversations = state.conversations.filter(item => item.status === 'closed');
  assert.match(renderInbox({ ...state, mode: 'production' }, { selected: 'ativo-4', tab: 'all' }), /data-inbox-tab="queued">Ver fila/);
});

test('manual lead routing preserves the stage, records internal context and rejects an outdated destination', () => {
  const state = initialState();
  const lead = state.leads.find(item => item.status === 'new');
  const destination = state.departments.find(item => item.active && item.id !== lead.departmentId);
  const action = { type: 'reassignLead', id: lead.id, expectedDepartmentId: lead.departmentId, departmentId: destination.id, notes: '  Confirmar o retorno solicitado.  ' };
  const next = applyAction(state, action);
  const moved = next.leads.find(item => item.id === lead.id);
  assert.equal(moved.departmentId, destination.id);
  assert.equal(moved.status, lead.status);
  assert.equal(moved.assignmentNote, 'Confirmar o retorno solicitado.');
  assert.equal(moved.reassignedBy, 'admin');
  assert.deepEqual(next.conversations, state.conversations);
  assert.throws(() => applyAction(next, action), /mudou de departamento/);
});

test('supervisors can route leads only between their own active departments and completed leads stay final', () => {
  const state = initialState();
  const lead = state.leads.find(item => item.status === 'new');
  lead.departmentId = 'exames';
  state.currentUserId = 'ana';
  const action = { type: 'reassignLead', id: lead.id, expectedDepartmentId: 'exames', departmentId: 'agendamentos' };
  assert.equal(applyAction(state, action).leads.find(item => item.id === lead.id).departmentId, 'agendamentos');
  assert.throws(() => applyAction(state, { ...action, departmentId: 'recepcao' }), /sob sua supervisão/);
  lead.status = 'converted';
  assert.throws(() => applyAction(state, action), /Somente leads pendentes/);
  state.currentUserId = 'gabriel';
  assert.throws(() => applyAction(state, action), /permissão/);
});
