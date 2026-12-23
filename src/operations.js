import { departmentDependencies, lastCategoryError, userDepartmentError } from './processes.js';
import { messageSignature } from './message-signature.js';

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const roles = ['admin', 'supervisor', 'agent'];
const presence = ['available', 'away', 'offline'];
const leadStatuses = ['new', 'in_progress', 'converted', 'lost'];
const permissions = {
  admin: new Set([
    'manageUsers', 'manageDepartments', 'manageCategories', 'manageFlow', 'manageSettings',
    'viewAudit', 'viewReports', 'viewLeads', 'simulate', 'operate', 'takeOver',
  ]),
  supervisor: new Set(['viewReports', 'viewLeads', 'operate']),
  agent: new Set(['operate']),
};
const dayFormatter = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'America/Sao_Paulo',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

function formatDay(value) {
  return dayFormatter.format(new Date(value));
}

function clean(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function uid() {
  return globalThis.crypto.randomUUID();
}

function fail(message) {
  throw new Error(message);
}

function positiveInteger(value, max, message) {
  const number = Number(value);
  if (!Number.isInteger(number) || number < 1 || number > max) fail(message);
  return number;
}

export function currentUser(state) {
  return state.users.find((user) => user.id === state.currentUserId && user.active);
}

export function can(state, permission) {
  return permissions[currentUser(state)?.role]?.has(permission) ?? false;
}

function requirePermission(state, permission) {
  if (!can(state, permission)) fail('Seu perfil não tem permissão para esta ação.');
}

function inDepartment(user, departmentId) {
  return user.role === 'admin' || user.departmentIds.includes(departmentId);
}

export function canSupportReception(user, departmentId) {
  return user.role === 'agent' && user.receptionBackup === true && departmentId === 'recepcao';
}

export function canClaimQueue(state, user, conversation) {
  return inDepartment(user, conversation.departmentId)
    || (canSupportReception(user, conversation.departmentId)
      && Boolean(activeDepartment(state, conversation.departmentId)) && !isObservedEntry(state, conversation));
}

function canSeeConversation(state, user, conversation) {
  if (user.role === 'agent') {
    return conversation.agentId === user.id
      || (conversation.status === 'queued' && canClaimQueue(state, user, conversation));
  }
  return inDepartment(user, conversation.departmentId);
}

export function getVisibleConversations(state) {
  const user = currentUser(state);
  return user ? state.conversations.filter((conversation) => canSeeConversation(state, user, conversation)) : [];
}

export function isObservedEntry(state, conversation) {
  if (conversation.channel !== 'whatsapp' || conversation.status !== 'queued') return false;
  const channel = state.whatsappChannel ?? state.whatsapp;
  return channel?.mode === 'observe' || Boolean(channel?.operationalSince
    && (conversation.lastInboundAt ?? conversation.createdAt) < channel.operationalSince);
}

export function getVisibleLeads(state) {
  const user = currentUser(state);
  return can(state, 'viewLeads') ? state.leads.filter((lead) => inDepartment(user, lead.departmentId)) : [];
}

function activeDepartment(state, id) {
  return state.departments.find((department) => department.id === id && department.active);
}

function record(state, description, at, actorId = state.currentUserId) {
  state.audit.unshift({ id: uid(), at, actorId, description });
}

function systemMessage(conversation, text, at) {
  conversation.messages.push({ text, from: 'system', at });
}

function activeLoad(state, id) {
  return state.conversations.filter((item) => item.status === 'active' && item.agentId === id).length;
}

function mostRecentAssignment(state, id) {
  return state.conversations
    .filter((item) => item.agentId === id && item.assignedAt)
    .reduce((latest, item) => Math.max(latest, Date.parse(item.assignedAt)), 0);
}

function agentCapacity(state, user) {
  if (state.settings.routing === 'fifo') return 1;
  return Math.min(user.capacity ?? state.settings.capacity, state.settings.capacity);
}

function assign(state, conversation, user, at, manual = false) {
  conversation.status = 'active';
  conversation.agentId = user.id;
  conversation.assignedAt = at;
  systemMessage(conversation, `Atendimento atribuído a ${user.name}.`, at);
  record(
    state,
    `${conversation.name}: atendimento atribuído a ${user.name}.`,
    at,
    manual ? state.currentUserId : 'system',
  );
}

function dispatchQueue(state, at) {
  const waiting = state.conversations
    .filter((item) => item.status === 'queued' && !isObservedEntry(state, item))
    .sort((left, right) => (left.queuedAt ?? left.createdAt).localeCompare(right.queuedAt ?? right.createdAt));

  for (const conversation of waiting) {
    if (!activeDepartment(state, conversation.departmentId)) continue;
    const candidates = state.users
      .filter((user) => user.active && !user.mustChangePassword && user.role !== 'admin' && user.status === 'available'
        && (!state.onlineUserIds || state.onlineUserIds.includes(user.id))
        && inDepartment(user, conversation.departmentId))
      .map((user) => ({
        user,
        load: activeLoad(state, user.id),
        lastAssigned: mostRecentAssignment(state, user.id),
      }))
      .filter(({ user, load }) => load < agentCapacity(state, user))
      .sort((left, right) => left.load - right.load || left.lastAssigned - right.lastAssigned
        || left.user.id.localeCompare(right.user.id));
    if (candidates.length) assign(state, conversation, candidates[0].user, at);
  }
}

function requeue(conversation, at) {
  conversation.status = 'queued';
  conversation.agentId = null;
  conversation.assignedAt = null;
  conversation.queuedAt = at;
}

function findConversation(state, id, expectedStatus) {
  requirePermission(state, 'operate');
  const conversation = getVisibleConversations(state).find((item) => item.id === id);
  if (!conversation) fail('Atendimento indisponível para este perfil.');
  if (expectedStatus && conversation.status !== expectedStatus) {
    fail(expectedStatus === 'queued' ? 'Este atendimento já saiu da fila.' : 'Este atendimento precisa estar em andamento.');
  }
  return conversation;
}

function receive(state, action, at, whatsapp) {
  if (!whatsapp) requirePermission(state, 'simulate');
  const name = clean(action.name);
  const phone = clean(action.phone);
  const digits = phone.replace(/\D/g, '');
  const option = state.flow.options.find((item) => item.id === action.optionId);
  const department = activeDepartment(state, option?.departmentId || action.departmentId || state.flow.fallbackDepartmentId);
  if (!name) fail('Informe o nome do contato.');
  if (!whatsapp && phone && (digits.length < 10 || digits.length > 15)) fail('Informe um número de telefone válido.');
  if (!department) fail('Selecione um departamento ativo.');
  const message = { text: clean(action.text) || 'Olá, gostaria de atendimento.', from: 'patient', at: whatsapp?.at ?? at };
  if (whatsapp?.media) message.media = structuredClone(whatsapp.media);
  const firstMessages = whatsapp?.firstMessages ?? (whatsapp?.firstMessage ? [whatsapp.firstMessage] : []);
  const existing = whatsapp
    ? state.conversations.find((item) => item.id === whatsapp.existingConversationId && item.status !== 'closed')
    : digits && state.conversations.find((item) => item.status !== 'closed' && item.phone?.replace(/\D/g, '') === digits);
  if (existing) {
    if (whatsapp?.resumeObserved) {
      existing.departmentId = department.id;
      existing.queuedAt = at;
      existing.messages.push(...firstMessages);
    }
    existing.messages.push(message);
    if (whatsapp) {
      existing.recipient = whatsapp.recipient;
      if (phone) existing.phone = phone;
      if (!existing.lastInboundAt || message.at > existing.lastInboundAt) existing.lastInboundAt = message.at;
    }
  } else {
    state.conversations.unshift({
      id: uid(), name, phone, departmentId: department.id, agentId: null, status: 'queued',
      createdAt: firstMessages[0]?.at ?? message.at, queuedAt: at, assignedAt: null,
      firstResponseAt: null, closedAt: null, categoryId: null, notes: '',
      messages: [...firstMessages, message],
      ...(whatsapp ? { channel: 'whatsapp', recipient: whatsapp.recipient, lastInboundAt: message.at } : {}),
    });
    record(state, `${name}: entrou na fila de ${department.name}.`, at, 'system');
  }
  dispatchQueue(state, at);
}

function claim(state, action, at) {
  const conversation = findConversation(state, action.id, 'queued');
  const user = currentUser(state);
  if (user.role !== 'admin') {
    if (!canClaimQueue(state, user, conversation) || user.status !== 'available') {
      fail('Fique disponível para assumir um atendimento de uma fila que você pode acessar.');
    }
    if (activeLoad(state, user.id) >= agentCapacity(state, user)) fail('Você atingiu o limite de atendimentos simultâneos.');
  }
  assign(state, conversation, user, at, true);
}

function takeOver(state, action, at) {
  requirePermission(state, 'takeOver');
  const conversation = findConversation(state, action.id, 'active');
  const user = currentUser(state);
  if (conversation.agentId === user.id) fail('Você já é responsável por este atendimento.');
  if ((conversation.agentId ?? '') !== action.expectedAgentId || (conversation.assignedAt ?? '') !== action.expectedAssignedAt) {
    fail('O responsável mudou. Atualize a conversa antes de assumir.');
  }
  const previous = state.users.find(item => item.id === conversation.agentId);
  assign(state, conversation, user, at, true);
  if (previous && previous.role !== 'admin' && (state.whatsappChannel?.mode ?? state.whatsapp?.mode) !== 'observe') {
    dispatchQueue(state, at);
  }
}

function reply(state, action, at) {
  const conversation = findConversation(state, action.id, 'active');
  const text = clean(action.text);
  if (!text) fail('Escreva a mensagem antes de enviar.');
  const signature = messageSignature(currentUser(state), state.departments.find(item => item.id === conversation.departmentId));
  conversation.messages.push({ text, from: 'agent', at, signature });
  conversation.firstResponseAt ??= at;
}

function closeConversation(state, action, at) {
  const conversation = findConversation(state, action.id, 'active');
  const category = state.categories.find((item) => item.id === action.categoryId && item.active);
  if (!category) fail('Selecione o motivo do encerramento.');
  if (clean(action.notes).length > 1000) fail('O resumo pode ter até 1000 caracteres.');
  conversation.status = 'closed';
  conversation.closedAt = at;
  conversation.categoryId = category.id;
  conversation.notes = clean(action.notes);
  systemMessage(conversation, `Atendimento encerrado · ${category.name}.`, at);
  record(state, `${conversation.name}: atendimento encerrado como “${category.name}”.`, at);
  const destination = activeDepartment(state, category.leadDepartmentId);
  if (destination) {
    state.leads.unshift({
      id: uid(), conversationId: conversation.id, name: conversation.name,
      departmentId: destination.id, categoryId: category.id, status: 'new', createdAt: at,
    });
    record(state, `${conversation.name}: lead encaminhado para ${destination.name}.`, at, 'system');
  }
  dispatchQueue(state, at);
}

function transfer(state, action, at) {
  const conversation = findConversation(state, action.id);
  if (conversation.status === 'closed') fail('Um atendimento encerrado não pode ser transferido.');
  if (conversation.status === 'queued' && currentUser(state).role === 'agent') {
    fail('Assuma o atendimento antes de transferir.');
  }
  const department = activeDepartment(state, action.departmentId);
  if (!department || department.id === conversation.departmentId) fail('Selecione outro departamento ativo.');
  const notes = clean(action.notes);
  if (notes.length > 1000) fail('O contexto da transferência pode ter até 1000 caracteres.');
  conversation.departmentId = department.id;
  requeue(conversation, at);
  systemMessage(conversation, `Atendimento transferido para ${department.name}.`, at);
  if (notes) systemMessage(conversation, `Contexto da transferência: ${notes}`, at);
  record(state, `${conversation.name}: atendimento transferido para ${department.name}.`, at);
  dispatchQueue(state, at);
}

function saveUser(state, draft, at, allowCreateWithId) {
  requirePermission(state, 'manageUsers');
  const previous = state.users.find((user) => user.id === draft.id);
  if (draft.id && !previous && !allowCreateWithId) fail('Usuário não encontrado.');
  if (previous && allowCreateWithId) fail('Já existe um usuário com este identificador.');
  const name = clean(draft.name ?? previous?.name);
  const email = clean(draft.email ?? previous?.email).toLowerCase();
  const role = draft.role ?? previous?.role ?? 'agent';
  const status = draft.status ?? previous?.status ?? 'offline';
  const active = draft.active ?? previous?.active ?? true;
  const departmentIds = [...new Set(draft.departmentIds ?? previous?.departmentIds ?? [])];
  const receptionBackup = role === 'agent' && active && (draft.receptionBackup ?? previous?.receptionBackup) === true;
  const requestedCapacity = draft.capacity === '' ? undefined : draft.capacity;
  const capacity = positiveInteger(requestedCapacity ?? previous?.capacity ?? state.settings.capacity, 20, 'Informe uma capacidade entre 1 e 20.');
  if (!name || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) fail('Informe nome e e-mail válidos.');
  if (state.users.some((user) => user.id !== previous?.id && user.email.toLowerCase() === email)) fail('Já existe um usuário com este e-mail.');
  if (!roles.includes(role) || !presence.includes(status)) fail('Selecione um perfil e uma disponibilidade válidos.');
  if (previous?.id === state.currentUserId && (!active || role !== 'admin')) fail('Seu próprio acesso administrativo precisa permanecer ativo.');
  const departmentError = userDepartmentError(state, { role, active, departmentIds });
  if (departmentError) fail(departmentError);
  if (departmentIds.some((id) => !activeDepartment(state, id) && !previous?.departmentIds.includes(id))) {
    fail('Selecione apenas departamentos ativos.');
  }
  const preferences = Object.fromEntries(
    ['mustChangePassword', 'avatarVersion', 'notificationsReadAt', 'accountTheme']
      .filter((key) => Object.hasOwn(previous ?? {}, key))
      .map((key) => [key, previous[key]]),
  );
  const user = {
    id: previous?.id ?? (allowCreateWithId ? draft.id : uid()),
    name, email, role, status, active, departmentIds, capacity,
    ...(receptionBackup && { receptionBackup }),
    ...preferences,
    ...(allowCreateWithId ? { mustChangePassword: true } : {}),
  };
  if (previous) state.users[state.users.indexOf(previous)] = user;
  else state.users.push(user);
  record(state, `${name}: usuário ${previous ? 'atualizado' : 'criado'}.`, at);
  for (const conversation of state.conversations) {
    if (conversation.status === 'active' && conversation.agentId === user.id
      && (!user.active || !(inDepartment(user, conversation.departmentId) || canSupportReception(user, conversation.departmentId)))) {
      requeue(conversation, at);
      systemMessage(conversation, 'Atendimento devolvido à fila após atualização da equipe.', at);
      record(state, `${conversation.name}: atendimento devolvido à fila.`, at, 'system');
    }
  }
  dispatchQueue(state, at);
}

function saveDepartment(state, draft, at) {
  requirePermission(state, 'manageDepartments');
  const previous = state.departments.find((item) => item.id === draft.id);
  if (draft.id && !previous) fail('Departamento não encontrado.');
  const name = clean(draft.name ?? previous?.name);
  const description = clean(draft.description ?? previous?.description);
  const active = draft.active ?? previous?.active ?? true;
  const color = draft.color ?? previous?.color ?? '#42678a';
  if (!name) fail('Informe o nome do departamento.');
  if (!/^#[a-f\d]{6}$/i.test(color)) fail('Selecione uma cor válida.');
  if (state.departments.some((item) => item.id !== previous?.id && item.name.toLocaleLowerCase('pt-BR') === name.toLocaleLowerCase('pt-BR'))) {
    fail('Já existe um departamento com este nome.');
  }
  if (previous?.active && !active) {
    if (departmentDependencies(state, previous.id).length) fail('Antes de desativar, redirecione os atendimentos abertos e os leads pendentes, atualize os departamentos da equipe e remova os vínculos do pré-atendimento, dos motivos de encerramento e dos assuntos ativos de automação.');
  }
  const department = { id: previous?.id ?? uid(), name, description, color, active };
  if (previous) state.departments[state.departments.indexOf(previous)] = department;
  else state.departments.push(department);
  record(state, `${name}: departamento ${previous ? 'atualizado' : 'criado'}.`, at);
}

function saveCategory(state, draft, at) {
  requirePermission(state, 'manageCategories');
  const previous = state.categories.find((item) => item.id === draft.id);
  if (draft.id && !previous) fail('Motivo de encerramento não encontrado.');
  const name = clean(draft.name ?? previous?.name);
  const active = draft.active ?? previous?.active ?? true;
  const leadDepartmentId = (Object.hasOwn(draft, 'leadDepartmentId') ? draft.leadDepartmentId : previous?.leadDepartmentId) || null;
  const lastReasonError = lastCategoryError(state, { id: previous?.id, active });
  if (lastReasonError) fail(lastReasonError);
  if (!name) fail('Informe o nome do motivo.');
  if (leadDepartmentId && active && !activeDepartment(state, leadDepartmentId)) {
    fail('Selecione um departamento ativo para encaminhar o lead.');
  }
  if (state.categories.some((item) => item.id !== previous?.id && item.name.toLocaleLowerCase('pt-BR') === name.toLocaleLowerCase('pt-BR'))) {
    fail('Já existe um motivo de encerramento com este nome.');
  }
  const category = { id: previous?.id ?? uid(), name, leadDepartmentId, active };
  if (previous) state.categories[state.categories.indexOf(previous)] = category;
  else state.categories.push(category);
  record(state, `${name}: motivo de encerramento ${previous ? 'atualizado' : 'criado'}.`, at);
}

function saveFlow(state, draft, at) {
  requirePermission(state, 'manageFlow');
  const flow = { ...state.flow, ...draft };
  flow.welcome = clean(flow.welcome);
  flow.afterHours = clean(flow.afterHours);
  if (!flow.welcome) fail('Informe a mensagem de boas-vindas.');
  if (!activeDepartment(state, flow.fallbackDepartmentId)) fail('Selecione um departamento ativo para a rota padrão.');
  if (!Array.isArray(flow.options) || !flow.options.length) fail('Adicione ao menos uma opção ao menu.');
  const labels = new Set();
  const ids = new Set();
  flow.options = flow.options.map((item) => {
    const id = clean(item.id) || uid();
    const label = clean(item.label);
    const normalized = label.toLocaleLowerCase('pt-BR');
    if (!label || !activeDepartment(state, item.departmentId)) {
      fail('Cada opção do menu precisa de um título e um departamento ativo.');
    }
    if (labels.has(normalized) || ids.has(id)) fail('Remova as opções duplicadas do menu.');
    labels.add(normalized);
    ids.add(id);
    return { id, label, departmentId: item.departmentId };
  });
  state.flow = flow;
  record(state, 'Fluxo de pré-atendimento atualizado.', at);
}

function saveSettings(state, draft, at) {
  requirePermission(state, 'manageSettings');
  const settings = { ...state.settings, ...draft };
  if (!['least_load', 'fifo'].includes(settings.routing)) fail('Selecione uma regra de distribuição válida.');
  settings.capacity = positiveInteger(settings.capacity, 20, 'Informe uma capacidade entre 1 e 20.');
  settings.slaMinutes = positiveInteger(settings.slaMinutes, 120, 'Informe uma meta de resposta entre 1 e 120 minutos.');
  state.settings = settings;
  const updatesRouting = Object.hasOwn(draft, 'routing') || Object.hasOwn(draft, 'capacity');
  const updatesSla = Object.hasOwn(draft, 'slaMinutes');
  record(state, updatesRouting && updatesSla ? 'Regras de distribuição e atendimento atualizadas.'
    : updatesRouting ? 'Regras de distribuição atualizadas.' : 'Meta de primeira resposta atualizada.', at);
  if (updatesRouting) dispatchQueue(state, at);
}

function updateLead(state, action, at) {
  requirePermission(state, 'viewLeads');
  const lead = getVisibleLeads(state).find((item) => item.id === action.id);
  if (!lead) fail('Lead indisponível para este perfil.');
  if (!leadStatuses.includes(action.status)) fail('Selecione uma etapa válida para o lead.');
  lead.status = action.status;
  const labels = { new: 'Novo', in_progress: 'Em acompanhamento', converted: 'Convertido', lost: 'Perdido' };
  record(state, `${lead.name}: lead atualizado para “${labels[action.status]}”.`, at);
}

function reassignLead(state, action, at) {
  requirePermission(state, 'viewLeads');
  const lead = getVisibleLeads(state).find(item => item.id === action.id);
  if (!lead) fail('Lead indisponível para este perfil.');
  if (!['new', 'in_progress'].includes(lead.status)) fail('Somente leads pendentes podem ser encaminhados.');
  if (lead.departmentId !== action.expectedDepartmentId) fail('Este lead mudou de departamento. Atualize a lista antes de tentar novamente.');
  const department = activeDepartment(state, action.departmentId);
  if (!department || department.id === lead.departmentId) fail('Selecione outro departamento ativo.');
  if (!inDepartment(currentUser(state), department.id)) fail('Escolha um departamento sob sua supervisão.');
  const notes = clean(action.notes);
  if (notes.length > 500) fail('O contexto do lead pode ter até 500 caracteres.');
  lead.departmentId = department.id;
  lead.reassignedAt = at;
  lead.reassignedBy = state.currentUserId;
  lead.assignmentNote = notes;
  record(state, `${lead.name}: lead encaminhado para ${department.name}.`, at);
}

export function dispatchAvailable(state, { at = new Date().toISOString() } = {}) {
  const next = structuredClone(state);
  dispatchQueue(next, at);
  return next;
}

export function applyAction(state, action, { at = new Date().toISOString(), whatsapp, allowCreateWithId = false } = {}) {
  const next = structuredClone(state);
  switch (action.type) {
    case 'receive': receive(next, action, at, whatsapp); break;
    case 'claim': claim(next, action, at); break;
    case 'takeOver': takeOver(next, action, at); break;
    case 'reply': reply(next, action, at); break;
    case 'close': closeConversation(next, action, at); break;
    case 'transfer': transfer(next, action, at); break;
    case 'saveUser': saveUser(next, action.user, at, allowCreateWithId); break;
    case 'saveDepartment': saveDepartment(next, action.department, at); break;
    case 'saveCategory': saveCategory(next, action.category, at); break;
    case 'saveFlow': saveFlow(next, action.flow, at); break;
    case 'saveSettings': saveSettings(next, action.settings, at); break;
    case 'updateLead': updateLead(next, action, at); break;
    case 'reassignLead': reassignLead(next, action, at); break;
    case 'setPresence': {
      requirePermission(next, 'operate');
      if (!presence.includes(action.status)) fail('Selecione uma disponibilidade válida.');
      const user = currentUser(next);
      user.status = action.status;
      const labels = { available: 'Disponível', away: 'Em pausa', offline: 'Offline' };
      record(next, `${user.name}: disponibilidade alterada para “${labels[action.status]}”.`, at);
      if (user.status === 'available') dispatchQueue(next, at);
      break;
    }
    case 'switchUser': {
      if (!next.users.some((user) => user.active && user.id === action.id)) fail('Selecione um perfil ativo para a demonstração.');
      next.currentUserId = action.id;
      break;
    }
    default: fail('Ação desconhecida.');
  }
  return next;
}

export function getMetrics(state, days = 7) {
  const now = Date.now();
  const period = Math.max(1, Math.min(Math.round(Number(days)) || 7, 90));
  const daily = Array.from({ length: period }, (_, index) => ({
    date: formatDay(now - (period - index - 1) * DAY), received: 0, closed: 0,
  }));
  const dateSlots = new Map(daily.map((item) => [item.date, item]));
  const user = currentUser(state);
  const departments = state.departments
    .filter((department) => user && inDepartment(user, department.id))
    .map(({ id, name, color }) => ({ id, name, color, received: 0, active: 0, queued: 0, observed: 0, closed: 0 }));
  const departmentsById = new Map(departments.map((item) => [item.id, item]));
  let received = 0;
  let active = 0;
  let queued = 0;
  let observed = 0;
  let closed = 0;
  const responseTimes = [];

  for (const item of getVisibleConversations(state)) {
    const receivedDay = dateSlots.get(formatDay(item.createdAt));
    const department = departmentsById.get(item.departmentId);
    if (receivedDay) {
      received++;
      receivedDay.received++;
      if (department) department.received++;
      if (item.firstResponseAt) {
        responseTimes.push((Date.parse(item.firstResponseAt) - Date.parse(item.createdAt)) / MINUTE);
      }
    }
    if (item.status === 'active') {
      active++;
      if (department) department.active++;
    }
    if (item.status === 'queued') {
      queued++;
      if (department) department.queued++;
      if (isObservedEntry(state, item)) {
        observed++;
        if (department) department.observed++;
      }
    }
    if (item.closedAt) {
      const closedDay = dateSlots.get(formatDay(item.closedAt));
      if (closedDay) {
        closed++;
        closedDay.closed++;
        if (department) department.closed++;
      }
    }
  }
  const responded = responseTimes.length;
  return {
    received, active, queued, observed, closed, responded,
    avgFirstResponseMinutes: responded ? responseTimes.reduce((total, duration) => total + duration, 0) / responded : null,
    slaPercent: responded ? 100 * responseTimes.filter((duration) => duration <= state.settings.slaMinutes).length / responded : null,
    leads: getVisibleLeads(state).filter((lead) => dateSlots.has(formatDay(lead.createdAt))).length,
    departments, daily,
  };
}

export function initialState() {
  const now = Date.now();
  const ago = (minutes) => new Date(now - minutes * MINUTE).toISOString();
  const departments = [
    { id: 'agendamentos', name: 'Agendamentos', description: 'Consultas, remarcações e retornos.', color: '#5179a0', active: true },
    { id: 'exames', name: 'Exames', description: 'Agendamento e orientações sobre exames.', color: '#7888a9', active: true },
    { id: 'convenios', name: 'Convênios', description: 'Cobertura, autorizações e informações sobre convênios.', color: '#ab8d69', active: true },
    { id: 'recepcao', name: 'Recepção', description: 'Informações gerais e encaminhamento inicial.', color: '#69a38b', active: true },
  ];
  const users = [
    { id: 'admin', name: 'Marina Costa', email: 'marina.costa@example.com', role: 'admin', departmentIds: [], status: 'available', active: true, capacity: 3 },
    { id: 'beatriz', name: 'Beatriz Lima', email: 'beatriz.lima@example.com', role: 'agent', departmentIds: ['agendamentos', 'recepcao'], status: 'available', active: true, capacity: 3 },
    { id: 'gabriel', name: 'Gabriel Souza', email: 'gabriel.souza@example.com', role: 'agent', departmentIds: ['agendamentos'], status: 'available', active: true, capacity: 3 },
    { id: 'larissa', name: 'Larissa Martins', email: 'larissa.martins@example.com', role: 'agent', departmentIds: ['exames'], status: 'available', active: true, capacity: 3 },
    { id: 'rafael', name: 'Rafael Oliveira', email: 'rafael.oliveira@example.com', role: 'agent', departmentIds: ['convenios'], status: 'away', active: true, capacity: 3 },
    { id: 'juliana', name: 'Juliana Alves', email: 'juliana.alves@example.com', role: 'agent', departmentIds: ['recepcao'], status: 'offline', active: true, capacity: 3 },
    { id: 'ana', name: 'Ana Ribeiro', email: 'ana.ribeiro@example.com', role: 'supervisor', departmentIds: ['agendamentos', 'exames'], status: 'available', active: true, capacity: 2 },
  ];
  const categories = [
    { id: 'resolvido', name: 'Solicitação resolvida', leadDepartmentId: null, active: true },
    { id: 'agendamento', name: 'Interesse em consulta', leadDepartmentId: 'agendamentos', active: true },
    { id: 'interesse-exame', name: 'Interesse em exame', leadDepartmentId: 'exames', active: true },
    { id: 'autorizacao', name: 'Autorização pendente', leadDepartmentId: 'convenios', active: true },
    { id: 'sem-retorno', name: 'Sem retorno do contato', leadDepartmentId: null, active: true },
  ];
  const sampleTexts = {
    agendamentos: 'Olá! Gostaria de agendar uma consulta.',
    exames: 'Bom dia. Vocês poderiam me orientar sobre o agendamento de exames?',
    convenios: 'Olá! Como consulto os convênios atendidos?',
    recepcao: 'Boa tarde. Qual é o horário de atendimento da recepção?',
  };
  const activeSamples = [
    ['Paula Mendes', 'agendamentos', 'beatriz', 6, true],
    ['Felipe Rocha', 'exames', 'larissa', 9, true],
    ['Clara Batista', 'agendamentos', 'gabriel', 12, true],
    ['Marcos Silva', 'recepcao', 'beatriz', 18, false],
    ['Renata Gomes', 'convenios', 'rafael', 23, true],
    ['Isabela Fernandes', 'exames', 'larissa', 26, true],
    ['Ricardo Melo', 'agendamentos', 'ana', 30, true],
    ['Aline Barbosa', 'recepcao', 'beatriz', 36, true],
    ['João Oliveira', 'exames', 'larissa', 42, true],
  ];
  const waitingSamples = [
    ['Camila Duarte', 'convenios', 3],
    ['Pedro Amaral', 'recepcao', 8],
    ['Luiza Martins', 'convenios', 15],
    ['Diego Nunes', 'recepcao', 20],
  ];
  const conversations = activeSamples.map(([name, departmentId, agentId, age, replied], index) => ({
    id: `ativo-${index + 1}`, name, phone: `(64) 90000-00${20 + index}`, departmentId, agentId,
    status: 'active', createdAt: ago(age), queuedAt: ago(age), assignedAt: ago(age - 1),
    firstResponseAt: replied ? ago(age - 2 - index % 3) : null,
    closedAt: null, categoryId: null, notes: '',
    messages: [
      { text: sampleTexts[departmentId], from: 'patient', at: ago(age) },
      ...(replied ? [{ text: 'Olá! Posso ajudar. Vou verificar para você.', from: 'agent', at: ago(age - 2 - index % 3) }] : []),
    ],
  }));
  conversations.push(...waitingSamples.map(([name, departmentId, age], index) => ({
    id: `fila-${index + 1}`, name, phone: `(64) 90000-00${40 + index}`, departmentId,
    agentId: null, status: 'queued', createdAt: ago(age), queuedAt: ago(age), assignedAt: null,
    firstResponseAt: null, closedAt: null, categoryId: null, notes: '',
    messages: [{ text: sampleTexts[departmentId], from: 'patient', at: ago(age) }],
  })));

  const firstNames = ['Sofia', 'Bruno', 'Laura', 'Mateus', 'Elisa', 'Lucas', 'Manuela', 'Daniel', 'Lívia', 'Vinícius', 'Lara'];
  const lastNames = ['Mendes', 'Pereira', 'Oliveira', 'Santos', 'Lopes', 'Teixeira', 'Duarte', 'Silva', 'Fernandes', 'Barbosa', 'Ribeiro', 'Moreira', 'Monteiro'];
  const volumes = [15, 26, 23, 28, 20, 18, 14];
  const historical = volumes.flatMap((count, daysAgo) => {
    const anchor = daysAgo
      ? Date.parse(`${formatDay(now - daysAgo * DAY)}T17:00:00-03:00`)
      : now - 18 * MINUTE;
    return Array.from({ length: count }, (_, index) => {
      const serial = daysAgo * 28 + index;
      const department = departments[[0, 1, 0, 3, 1, 2, 0][(index + daysAgo * 2) % 7]];
      const agent = users.find((user) => user.departmentIds.includes(department.id));
      const name = `${firstNames[serial % firstNames.length]} ${lastNames[Math.floor(serial / firstNames.length) % lastNames.length]}`;
      const start = anchor - index * 7 * MINUTE;
      const responseMinutes = (serial * 5 % 12) + 1;
      const createdAt = new Date(start).toISOString();
      const assignedAt = new Date(start + MINUTE / 2).toISOString();
      const firstResponseAt = new Date(start + responseMinutes * MINUTE).toISOString();
      const nextDay = daysAgo > 1 && (index + daysAgo) % 6 === 0;
      const closedAt = new Date(start + (responseMinutes + 3) * MINUTE + (nextDay ? DAY : 0)).toISOString();
      const categoryByDepartment = {
        agendamentos: 'agendamento', exames: 'interesse-exame', convenios: 'autorizacao', recepcao: 'resolvido',
      };
      const categoryId = (serial + Math.floor(serial / 8)) % 6 === 0 ? categoryByDepartment[department.id] : 'resolvido';
      return {
        id: `historico-${serial + 1}`, name, phone: `(64) 90000-${String(serial + 200).padStart(4, '0')}`,
        departmentId: department.id, agentId: agent.id, status: 'closed', createdAt, queuedAt: createdAt,
        assignedAt, firstResponseAt, closedAt, categoryId, notes: 'Orientações iniciais registradas.',
        messages: [
          { text: sampleTexts[department.id], from: 'patient', at: createdAt },
          { text: 'Olá! Registrei sua solicitação e encaminhei as orientações.', from: 'agent', at: firstResponseAt },
        ],
      };
    });
  });
  conversations.push(...historical);
  conversations.sort((left, right) => right.createdAt.localeCompare(left.createdAt));
  const leads = historical.flatMap((item, index) => {
    const departmentId = categories.find((category) => category.id === item.categoryId)?.leadDepartmentId;
    return departmentId ? [{
      id: `lead-${index + 1}`, conversationId: item.id, name: item.name, departmentId,
      categoryId: item.categoryId, status: leadStatuses[index % leadStatuses.length], createdAt: item.closedAt,
    }] : [];
  }).sort((left, right) => right.createdAt.localeCompare(left.createdAt));

  return {
    currentUserId: 'admin',
    users,
    departments,
    conversations,
    categories,
    leads,
    flow: {
      welcome: 'Olá! Você está falando com o Hospital de Olhos de Rio Verde. Escolha uma opção para encaminharmos seu atendimento.',
      afterHours: 'Recebemos sua mensagem. Nossa equipe continuará seu atendimento no próximo horário de funcionamento.',
      fallbackDepartmentId: 'recepcao',
      options: departments.map(({ id, name }) => ({ id: `menu-${id}`, label: name, departmentId: id })),
    },
    settings: { routing: 'least_load', capacity: 3, slaMinutes: 10 },
    audit: [
      { id: 'evento-1', at: ago(6), actorId: 'system', description: 'Paula Mendes: atendimento atribuído a Beatriz Lima.' },
      { id: 'evento-2', at: ago(25), actorId: 'admin', description: 'Regras de distribuição e atendimento atualizadas.' },
      { id: 'evento-3', at: ago(85), actorId: 'admin', description: 'Fluxo de pré-atendimento atualizado.' },
    ],
  };
}
