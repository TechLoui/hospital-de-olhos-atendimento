import { currentUser } from './operations.js';

const fail = (message, status = 400) => { throw Object.assign(new Error(message), { status, code: status === 403 ? 'forbidden' : 'invalid_action' }); };
const fold = value => String(value ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase('pt-BR');
export const quickReplyItems = state => Array.isArray(state.quickReplies) ? state.quickReplies : [];

export function visibleQuickReplies(state) {
  const actor = currentUser(state);
  if (!actor || actor.mustChangePassword) return [];
  const activeDepartments = new Set(state.departments.filter(item => item.active).map(item => item.id));
  return quickReplyItems(state).filter(item => actor.role === 'admin' || (item.active
    && (!item.departmentIds.length || item.departmentIds.some(id => actor.departmentIds.includes(id) && activeDepartments.has(id)))));
}

export function conversationQuickReplies(state, departmentId, query = '') {
  const actor = currentUser(state);
  if (!actor || actor.mustChangePassword || !state.departments.some(item => item.id === departmentId && item.active)
    || (actor.role !== 'admin' && !actor.departmentIds.includes(departmentId))) return [];
  const terms = fold(query).replace(/^\//, '').trim().split(/\s+/).filter(Boolean);
  return visibleQuickReplies(state).filter(item => item.active && (!item.departmentIds.length || item.departmentIds.includes(departmentId))
    && terms.every(term => fold(`${item.title} ${item.shortcut} ${item.body}`).includes(term)))
    .sort((a,b) => a.title.localeCompare(b.title, 'pt-BR'));
}

export function applyQuickReplyAction(state, action, { at = new Date().toISOString() } = {}) {
  const actor = currentUser(state);
  if (!actor || actor.mustChangePassword || actor.role !== 'admin') fail('Somente a administração pode gerenciar mensagens rápidas.', 403);
  if (action.type !== 'saveQuickReply') fail('Ação de mensagem rápida inválida.');
  const draft = action.quickReply;
  if (!draft || typeof draft !== 'object') fail('Confira a mensagem rápida.');
  const items = quickReplyItems(state);
  const previous = items.find(item => item.id === draft.id);
  if (draft.id && !previous) fail('Mensagem rápida não encontrada.', 404);
  const text = (value, max, label) => { if (typeof value !== 'string' || !value.trim() || value.length > max) fail(`Confira ${label}.`); return value.trim(); };
  const title = text(draft.title, 80, 'o título');
  const body = text(draft.body, 2000, 'o texto (até 2.000 caracteres)');
  const shortcut = text(draft.shortcut, 33, 'o atalho').replace(/^\//, '').toLowerCase();
  if (!/^[a-z][a-z0-9_-]{0,31}$/.test(shortcut)) fail('Use até 32 letras sem acentos, números, hífen ou sublinhado no atalho, começando por uma letra.');
  if (items.some(item => item.id !== previous?.id && item.shortcut === shortcut)) fail('Este atalho já está em uso.');
  if (!Array.isArray(draft.departmentIds) || draft.departmentIds.length > 50 || draft.departmentIds.some(id => typeof id !== 'string'
    || !state.departments.some(item => item.id === id && (item.active || previous?.departmentIds.includes(id))))) fail('Selecione departamentos válidos.');
  if (typeof draft.active !== 'boolean') fail('Confira a disponibilidade da mensagem.');
  if (!previous && items.length >= 100) fail('O limite é de 100 mensagens rápidas. Edite uma existente.');
  const item = { id: previous?.id ?? globalThis.crypto.randomUUID(), title, shortcut, body, departmentIds: [...new Set(draft.departmentIds)],
    active: draft.active, createdAt: previous?.createdAt ?? at, updatedAt: at };
  const next = structuredClone(state);
  next.quickReplies = structuredClone(items);
  if (previous) next.quickReplies[next.quickReplies.findIndex(row => row.id === previous.id)] = item;
  else next.quickReplies.push(item);
  (next.audit ??= []).unshift({ id: globalThis.crypto.randomUUID(), at, actorId: actor.id, description: `Mensagem rápida ${previous ? 'atualizada' : 'criada'}: ${title}.` });
  return next;
}
