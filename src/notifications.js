import { can, currentUser, getVisibleConversations, getVisibleLeads } from './operations.js';

export function collectNotifications(state) {
  const actor = currentUser(state);
  if (!actor) return [];
  const lastRead = state.notificationsReadAt ?? state.notificationReads?.[actor.id];
  const notices = [];
  for (const item of getVisibleConversations(state)) {
    if (actor.role !== 'agent' && item.status === 'queued') notices.push({ item, at: item.queuedAt ?? item.createdAt, description: 'Novo contato na fila' });
    if (item.status === 'active' && item.agentId === actor.id && item.assignedAt) notices.push({ item, at: item.assignedAt, description: 'Atendimento atribuído a você' });
    const latest = item.messages?.at(-1);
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
