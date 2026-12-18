import { can, currentUser, getVisibleConversations, getVisibleLeads, isObservedEntry } from './operations.js';

export function newInboundConversations(previous, next) {
  const before = new Map(getVisibleConversations(previous).map(item => [item.id, item]));
  return getVisibleConversations(next).filter(item => {
    const latest = item.messages?.at(-1);
    if (item.status === 'closed' || latest?.from !== 'patient') return false;
    const old = before.get(item.id);
    if (!old) return Date.parse(latest.at) >= Date.now() - 120_000;
    const former = old.messages?.at(-1);
    const latestId = latest.id ?? latest.externalMessageId;
    const formerId = former?.id ?? former?.externalMessageId;
    if (latestId && formerId && latestId === formerId) return false;
    if (Number.isInteger(item.messageCount) && Number.isInteger(old.messageCount)) {
      return item.messageCount > old.messageCount;
    }
    return Date.parse(latest.at) > Date.parse(former?.at ?? old.createdAt)
      || Boolean(latestId && latestId !== formerId);
  }).sort((left, right) => Date.parse(right.messages.at(-1).at) - Date.parse(left.messages.at(-1).at));
}

const isAssignedTo = (item, actorId) => item?.status === 'active' && item.agentId === actorId;
export const isPersonalInboxNotice = (notice, actorId) => Boolean(notice.kind) && isAssignedTo(notice.item, actorId);

export function personalInboxNotices(notices, actorId) {
  const personal = new Map();
  for (const notice of notices) {
    if (notice.unread && isPersonalInboxNotice(notice, actorId) && !personal.has(notice.item.id)) {
      personal.set(notice.item.id, notice);
    }
  }
  return personal;
}

function assignmentNotice(item) {
  return { item, at: item.assignedAt, kind: 'assignment', key: `assignment:${item.assignedAt}`, description: 'Atendimento atribuído a você' };
}

function messageNotice(item, message) {
  const id = message.id ?? message.externalMessageId ?? item.messageCount ?? item.messages.length;
  return { item, at: message.at, kind: 'message', key: `message:${message.at}:${id}`, description: 'Nova mensagem' };
}

export function newPersonalInboxNotices(previous, next) {
  const actor = currentUser(next);
  if (!actor || previous.currentUserId !== actor.id) return [];
  const before = new Map(getVisibleConversations(previous).map(item => [item.id, item]));
  const inbound = new Set(newInboundConversations(previous, next).map(item => item.id));
  const notices = [];
  for (const item of getVisibleConversations(next)) {
    if (!isAssignedTo(item, actor.id)) continue;
    const old = before.get(item.id);
    if (item.assignedAt && (!isAssignedTo(old, actor.id) || item.assignedAt !== old.assignedAt)) {
      notices.push(assignmentNotice(item));
    } else if (inbound.has(item.id)) notices.push(messageNotice(item, item.messages.at(-1)));
  }
  return notices.sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
}

export function collectNotifications(state) {
  const actor = currentUser(state);
  if (!actor) return [];
  const lastRead = state.notificationsReadAt ?? state.notificationReads?.[actor.id];
  const notices = [];
  for (const item of getVisibleConversations(state)) {
    if (actor.role !== 'agent' && item.status === 'queued') {
      const description = isObservedEntry(state, item) ? 'Entrada em observação' : 'Novo contato na fila';
      notices.push({ item, at: item.queuedAt ?? item.createdAt, description });
    }
    if (isAssignedTo(item, actor.id) && item.assignedAt) notices.push(assignmentNotice(item));
    const latest = item.messages?.at(-1);
    if (item.status === 'active' && latest?.from === 'patient') {
      notices.push(messageNotice(item, latest));
    }
    if (item.status === 'active' && latest?.from === 'agent' && ['failed', 'unknown', 'owner_blocked'].includes(latest.deliveryStatus)) {
      notices.push({ item, at: latest.deliveryStatusAt ?? latest.at, description: latest.deliveryStatus === 'unknown' ? 'Envio sem confirmação' : 'Envio precisa de atenção', attention: true });
    }
  }
  if (can(state, 'viewLeads')) {
    for (const item of getVisibleLeads(state)) {
      if (!['new', 'in_progress'].includes(item.status)) continue;
      if (item.reassignedAt) notices.push({ item, at: item.reassignedAt, description: 'Lead encaminhado para sua equipe', lead: true });
      else if (item.status === 'new') notices.push({ item, at: item.createdAt, description: 'Novo lead encaminhado', lead: true });
    }
  }
  return notices.sort((a, b) => Date.parse(b.at) - Date.parse(a.at))
    .map(notice => ({ ...notice, unread: !lastRead || Date.parse(notice.at) > Date.parse(lastRead) }));
}
