
import { currentUser, getVisibleConversations, can, canClaimQueue, canSupportReception, isObservedEntry } from './operations.js';
import { accountAvatar } from './account-profile.js';
import { icon, icon3d, esc, avatar, selectOptions, fmtDate, fmtTime, wizardForm } from './ui.js';
import { departmentMark, sectionMark, visualMark } from './page-identity.js';
import { renderQuickReplyPicker } from './quick-reply-views.js';
import { messageSignature } from './message-signature.js';

const statuses = { active: 'Em atendimento', queued: 'Na fila', closed: 'Encerrado' };
const tabs = [['all', 'Todos'], ['queued', 'Fila'], ['active', 'Em curso'], ['closed', 'Encerrados']];
const deliveryLabels = {
  pending: ['clock', 'Na fila de envio'],
  sending: ['clock', 'Enviando'],
  accepted: ['check', 'Aceita pelo WhatsApp'],
  sent: ['check', 'Enviada'],
  delivered: ['check-double', 'Entregue'],
  read: ['check-double', 'Lida'],
  failed: ['info', 'Falha no envio'],
  unknown: ['info', 'Envio não confirmado'],
  cancelled: ['info', 'Envio cancelado na transição do canal'],
  owner_blocked: ['lock', 'Envio bloqueado: outro provedor controla a conversa'],
};
const deliveryHelp = {
  failed: 'Esta mensagem não foi entregue. Confira as condições do canal antes de enviar outra mensagem.',
  unknown: 'O envio ainda não foi confirmado. Confira o histórico antes de enviar novamente para evitar duplicidade.',
  owner_blocked: 'O controle da conversa bloqueou o envio. Peça ao administrador para conferir o canal.',
  cancelled: 'O envio foi cancelado após a mudança do canal e não será reenviado automaticamente.',
};
export const deliveryGuidance = status => deliveryHelp[status] ?? '';
const day = 86_400_000;
const dayKey = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Sao_Paulo', dateStyle: 'short' });
const dayLabel = new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', day: 'numeric', month: 'long' });
const compactDate = new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', day: 'numeric', month: 'short' });
const count = new Intl.NumberFormat('pt-BR');
const conversationCount = (total) => `${count.format(total)} ${total === 1 ? 'conversa' : 'conversas'}`;

const latestMessage = (conversation) => conversation.messages?.at(-1);
const latestText = (conversation) => latestMessage(conversation)?.text ?? 'Novo atendimento';
const latestAt = (conversation) => latestMessage(conversation)?.at ?? conversation.createdAt;

function normalized(value = '') {
  return String(value ?? '').normalize('NFD').replace(/\p{Diacritic}/gu, '').toLocaleLowerCase('pt-BR').trim();
}

function matchesSearch(conversation, query) {
  if (!query) return true;
  const queryDigits = query.replace(/\D/g, '');
  if (queryDigits && /^[+\d().\s-]+$/.test(query) && String(conversation.phone ?? '').replace(/\D/g, '').includes(queryDigits)) {
    return true;
  }
  return [conversation.name, conversation.phone, latestText(conversation)].some((value) => normalized(value).includes(query));
}

function entryTime(value, today) {
  const time = new Date(value);
  return Number.isNaN(time.valueOf()) ? '—' : dayKey.format(time) === today ? fmtTime(value) : compactDate.format(time);
}

function listItem(state, conversation, selected, department, tab, today, personalKind) {
  const at = tab === 'queued' ? conversation.queuedAt ?? conversation.createdAt : latestAt(conversation);
  const status = isObservedEntry(state, conversation) ? 'Em observação' : statuses[conversation.status] ?? '';
  const message = latestMessage(conversation);
  const attention = message?.from === 'agent' && deliveryGuidance(message.deliveryStatus);
  const personalLabel = personalKind === 'assignment' ? 'Para você' : 'Nova mensagem';
  return `<li>
    <button type="button" class="conversation-item${conversation.id === selected?.id ? ' selected' : ''}"
      data-action="conversation" data-id="${esc(conversation.id)}" data-status="${esc(conversation.status)}"
      aria-pressed="${conversation.id === selected?.id}">
      <span class="inbox-contact-avatar">${avatar(conversation.name, 31)}</span>
      <span class="conversation-line">
        <span class="inbox-contact-top">
          <strong>${esc(conversation.name)}</strong>
          ${personalKind ? `<span class="inbox-personal-dot" data-kind="${personalKind}" title="${personalLabel}"><span class="sr-only">${personalLabel}</span></span>` : ''}
          <time datetime="${esc(at)}" title="${esc(fmtDate(at))}">${esc(entryTime(at, today))}</time>
        </span>
        <small>${esc(latestText(conversation))}</small>
        <span class="inbox-contact-meta">
          <span class="mini-dept">${esc(department?.name ?? 'Sem departamento')}</span>
          ${attention ? `<span class="inbox-send-attention">${icon('info', 12)}${esc(deliveryLabels[message.deliveryStatus]?.[1])}</span>` : ''}
          ${tab === 'all' && status ? `<span class="inbox-row-status"><i></i>${esc(status)}</span>` : ''}
        </span>
      </span>
    </button>
  </li>`;
}

function inboxList({ actor, state, view, matches, scoped, tab, selected, departmentById, today, unread, personal }) {
  const counts = { all: scoped.length, queued: 0, active: 0, closed: 0 };
  for (const item of scoped) if (Object.hasOwn(statuses, item.status)) counts[item.status]++;
  const observing = state.whatsapp?.mode === 'observe';
  const departments = state.departments.filter((department) =>
    actor.role === 'admin' || actor.departmentIds.includes(department.id)
    || (department.active && canSupportReception(actor, department.id)));
  const allDepartments = { id: '', name: 'Todos os departamentos' };
  const options = [allDepartments, ...departments];
  const activeDepartment = departments.find(department => department.id === view.department) ?? allDepartments;
  const departmentIcon = (department) => department.id ? departmentMark(department, 17) : visualMark('building', 'blue', 17);
  const departmentLabel = `Filtrar por departamento · ${activeDepartment.name}`;
  const departmentControl = `data-action="inbox-filters" aria-haspopup="listbox" aria-controls="inbox-department-options" aria-expanded="${Boolean(view.inboxFilters)}" aria-label="${esc(departmentLabel)}"`;
  const filtersActive = Boolean(view.query?.trim() || view.department);
  const emptyMessage = filtersActive ? 'Altere a busca ou o departamento para ver mais conversas.' :
    tab === 'queued' && !observing ? 'As conversas que aguardam atribuição aparecem aqui.' : 'As conversas disponíveis para o seu perfil aparecem aqui.';
  return `<aside class="inbox-list" aria-labelledby="inbox-conversations-title">
    <div class="inbox-list-head">
      <button type="button" class="icon-button inbox-menu-trigger" data-action="menu" aria-controls="sidebar" aria-expanded="false" aria-label="Abrir menu">${icon('menu', 22)}</button>
      <div class="inbox-list-title">${sectionMark('inbox',19)}<h2 id="inbox-conversations-title" tabindex="-1">Conversas</h2></div>
      <span class="inbox-results-count" role="status">
        <span aria-hidden="true">${count.format(matches.length)}</span><span class="sr-only">${conversationCount(matches.length)}</span>
      </span>
      <div class="inbox-mobile-tools"><button type="button" class="icon-button notification" data-action="modal" data-modal="notifications" aria-label="${unread ? `Ver notificações, ${unread} não lidas` : 'Ver notificações'}">${icon('bell', 21)}${unread ? `<small class="header-unread" aria-hidden="true">${unread > 9 ? '9+' : unread}</small>` : ''}</button><button type="button" class="inbox-account" data-action="modal" data-modal="profile" aria-label="Minha conta: ${esc(actor.name)}">${accountAvatar(actor.name, 34, actor.avatarUrl)}</button></div>
    </div>
    <div class="inbox-filters">
      <div class="inbox-search-row">
      <label class="search-box">${icon('search', 17)}<input data-action="inbox-search" aria-label="Buscar conversa" type="search"
        autocomplete="off" placeholder="Nome, telefone ou mensagem" value="${esc(view.query ?? '')}"></label>
      <button type="button" class="inbox-filter-toggle icon-button${activeDepartment.id ? ' has-filter' : ''}" ${departmentControl}>${activeDepartment.id ? departmentIcon(activeDepartment) + '<i aria-hidden="true"></i>' : icon('sliders', 20)}</button>
      </div>
      <div class="inbox-tabs" role="group" aria-label="Status da conversa">
        ${tabs.map(([key, label]) => {
          const title = key === 'queued' && observing ? 'Entradas' : label;
          return `<button type="button" class="${tab === key ? 'is-active' : ''}" data-action="inbox-tab"
            data-id="${key}" aria-pressed="${tab === key}" aria-label="${title}, ${conversationCount(counts[key])}">
            ${title}${key === 'queued' && counts[key] ? `<span class="inbox-tab-count" aria-hidden="true">${count.format(counts[key])}</span>` : ''}
          </button>`;
        }).join('')}
      </div>
      <button type="button" class="inbox-dept-filter" ${departmentControl} title="${esc(activeDepartment.name)}">
        ${departmentIcon(activeDepartment)}<span class="inbox-department-name">${esc(activeDepartment.name)}</span>${icon('chevron-down', 16)}
      </button>
      <div class="inbox-department-panel" id="inbox-department-panel"${view.inboxFilters ? '' : ' hidden'}>
        <p id="inbox-department-label">Departamento</p>
        <div class="inbox-department-options" id="inbox-department-options" role="listbox" aria-labelledby="inbox-department-label">
          ${options.map(department => `<button type="button" class="inbox-department-option" tabindex="-1" role="option"
            data-action="inbox-department" data-id="${esc(department.id)}" aria-selected="${department.id === activeDepartment.id}">
            ${departmentIcon(department)}<span class="inbox-department-name">${esc(department.name)}</span>
            ${department.id === activeDepartment.id ? `<span class="inbox-department-check">${icon('check', 14)}</span>` : ''}
          </button>`).join('')}
        </div>
      </div>
    </div>
    ${personal.size ? `<button type="button" class="inbox-personal" data-action="modal" data-modal="inbox-notices">
      ${visualMark('bell', 'jade', 17)}<span><strong>Para você</strong><small>${personal.size === 1 ? '1 conversa com novidades' : `${count.format(personal.size)} conversas com novidades`}</small></span>
      ${icon('chevron', 16)}
    </button>` : ''}
    ${matches.length ? `<ul class="conversation-list" aria-label="${tab === 'queued' ? 'Conversas em ordem de chegada' : 'Conversas neste filtro'}">
      ${matches.map((conversation) => listItem(state, conversation, selected, departmentById.get(conversation.departmentId), tab, today, personal.get(conversation.id)?.kind)).join('')}
    </ul>` : `<div class="conversation-list inbox-no-results" role="status">
      <span>${icon(filtersActive ? 'search-off' : 'inbox', 22)}</span>
      <strong>${filtersActive ? 'Nenhum resultado' : 'Nenhuma conversa neste filtro'}</strong><p>${emptyMessage}</p>
    </div>`}
  </aside>`;
}

const inlineImageTypes = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif']);
const inlineAudioTypes = new Set(['audio/mpeg', 'audio/mp4', 'audio/ogg', 'audio/aac', 'audio/wav', 'audio/webm', 'audio/flac']);
const mediaLabels = {
  image: ['Imagem recebida', 'imagem'], audio: ['Áudio recebido', 'áudio'],
  document: ['Documento recebido', 'documento'], video: ['Vídeo recebido', 'vídeo'],
  sticker: ['Figurinha recebida', 'figurinha'],
};

function attachmentContent(conversation, message) {
  const media = message.from === 'patient' ? message.media : null;
  if (!media || typeof conversation.id !== 'string' || typeof message.id !== 'string' || !message.id) return null;
  const [label, kind] = mediaLabels[media.type] ?? ['Arquivo recebido', 'arquivo'];
  const filename = typeof media.filename === 'string'
    ? media.filename.replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, '').trim().slice(0, 240) : '';
  const mime = typeof media.mimeType === 'string' ? media.mimeType.split(';')[0].trim().toLowerCase() : '';
  const url = `/api/conversations/${encodeURIComponent(conversation.id)}/messages/${encodeURIComponent(message.id)}/media`;
  const download = `${url}?download=1`;
  const downloadLabel = `Baixar ${kind}${filename ? `: ${filename}` : ''}`;
  const downloadLink = `<a class="chat-media-download" href="${esc(download)}" download aria-label="${esc(downloadLabel)}">${icon('download', 15)}<span>Baixar ${kind}</span></a>`;
  let content;
  if (media.type === 'image' && inlineImageTypes.has(mime)) {
    content = `<a class="chat-media-image" href="${esc(url)}" target="_blank" rel="noopener noreferrer" aria-label="Abrir imagem recebida em nova aba">
      <img src="${esc(url)}" loading="lazy" decoding="async" alt="${esc(filename || label)}"></a>${downloadLink}`;
  } else if (media.type === 'audio' && inlineAudioTypes.has(mime)) {
    content = `<span class="chat-media-title">${label}</span><audio controls preload="none" src="${esc(url)}" aria-label="${esc(filename ? `${label}: ${filename}` : label)}">
      <a href="${esc(download)}" download>Baixar áudio</a></audio>${downloadLink}`;
  } else {
    content = `<a class="chat-media-file" href="${esc(download)}" download aria-label="${esc(downloadLabel)}">${icon('download', 19)}
      <span><strong>${esc(filename || label)}</strong><small>Baixar ${kind}</small></span></a>`;
  }
  const caption = typeof media.caption === 'string' && media.caption.trim()
    ? media.caption : message.text && message.text !== label ? message.text : '';
  return `<div class="chat-media">${content}${caption ? `<p class="chat-media-caption">${esc(caption)}</p>` : ''}</div>`;
}

function chatMessages(conversation, today, yesterday) {
  let previousDay = '';
  return conversation.messages.map((message) => {
    const timestamp = new Date(message.at);
    const key = Number.isNaN(timestamp.valueOf()) ? '' : dayKey.format(timestamp);
    const dateSeparator = key && key !== previousDay
      ? `<p class="chat-date">${key === today ? 'Hoje' : key === yesterday ? 'Ontem' : dayLabel.format(timestamp)}</p>` : '';
    previousDay = key;
    if (message.from === 'system') return `${dateSeparator}<p class="chat-notice chat-event">
      ${icon('info', 14)} <span>${esc(message.text)}</span>
    </p>`;
    const outgoing = message.from === 'agent';
    const delivery = deliveryLabels[message.deliveryStatus];
    const attachment = attachmentContent(conversation, message);
    return `${dateSeparator}<div class="chat-row chat-${outgoing ? 'agent' : 'patient'}">
      <div class="chat-bubble">${attachment ? `<span class="sr-only">Contato: </span>${attachment}`
        : `${outgoing && message.signature?.label ? `<strong class="chat-message-signature">${esc(message.signature.label)}</strong>` : ''}<p><span class="sr-only">${outgoing ? 'Equipe: ' : 'Contato: '}</span>${esc(message.text)}</p>`}
        <div class="chat-meta">
          <time datetime="${esc(message.at)}">${fmtTime(message.at)}</time>
          ${delivery ? `<span class="chat-delivery" data-delivery="${esc(message.deliveryStatus)}" title="${esc(delivery[1])}">
            ${icon(delivery[0], 13)}<span>${esc(delivery[1])}</span></span>` : ''}
        </div>
        ${outgoing && deliveryGuidance(message.deliveryStatus) ? `<p class="chat-delivery-help">${esc(deliveryGuidance(message.deliveryStatus))}</p>` : ''}
      </div>
    </div>`;
  }).join('');
}

function replyNotice({ conversation, canOperate, whatsapp, atCapacity, mayClaim }) {
  if (conversation.status === 'closed') return ['lock', 'Este atendimento foi encerrado.'];
  if (conversation.status === 'queued') {
    if (atCapacity) return ['clock', 'Seu limite de atendimentos simultâneos foi atingido.'];
    if (mayClaim) return ['clock', 'Assuma o atendimento para começar a responder.'];
    return ['clock', 'A equipe do departamento pode assumir esta conversa.'];
  }
  if (canOperate && whatsapp) return ['timer', 'A janela de 24 horas fechou. Você poderá responder quando o contato enviar outra mensagem.'];
  return ['lock', 'O atendente responsável pode responder.'];
}

function inboxConversation({ state, actor, selected, visible, departmentById, today, yesterday }) {
  const canOperate = can(state, 'operate') && selected.status === 'active' && (actor.role !== 'agent' || selected.agentId === actor.id);
  const mayTakeOver = can(state, 'takeOver') && selected.status === 'active' && selected.agentId !== actor.id;
  const eligible = selected.status === 'queued' && actor.role !== 'admin' && actor.status === 'available'
    && canClaimQueue(state, actor, selected);
  const capacity = state.settings.routing === 'fifo' ? 1 : Math.min(actor.capacity ?? state.settings.capacity, state.settings.capacity);
  const atCapacity = eligible && visible.filter((item) => item.status === 'active' && item.agentId === actor.id).length >= capacity;
  const mayClaim = (eligible && !atCapacity) || (selected.status === 'queued' && actor.role === 'admin');
  const whatsapp = selected.channel === 'whatsapp';
  const observe = whatsapp && state.whatsapp?.mode === 'observe';
  const ownerBlocked = whatsapp && selected.threadOwned === false;
  const canReply = canOperate && !observe && !ownerBlocked && (!whatsapp || Date.now() - new Date(selected.lastInboundAt).valueOf() < day);
  const owner = state.users.find((user) => user.id === selected.agentId);
  const department = departmentById.get(selected.departmentId);
  const reason = state.categories.find((category) => category.id === selected.categoryId);
  const next = visible.filter(item => item.id !== selected.id && item.status === 'active' && item.agentId === actor.id)
    .sort((left, right) => Date.parse(left.assignedAt ?? left.createdAt) - Date.parse(right.assignedAt ?? right.createdAt))[0];
  const [noticeIcon, notice] = replyNotice({ conversation: selected, canOperate, whatsapp, atCapacity, mayClaim });
  return `<article class="conversation-view" data-conversation-id="${esc(selected.id)}" aria-labelledby="inbox-contact-title">
    <header class="conversation-head">
      <button type="button" class="icon-button inbox-back" data-action="inbox-back" aria-label="Voltar à lista de conversas">${icon('arrow-left', 19)}</button>
      ${avatar(selected.name, 36)}
      <div class="conversation-title">
        <h2 id="inbox-contact-title" tabindex="-1">${esc(selected.name)}</h2>
        ${selected.phone || whatsapp ? `<span class="inbox-contact-channel">
          ${icon(whatsapp ? 'whatsapp' : 'phone', 14)} ${esc(selected.phone || 'WhatsApp Business')}
        </span>` : ''}
      </div>
      <div class="conversation-actions">
        ${canOperate ? `<button type="button" class="btn btn-secondary" data-action="modal" data-modal="transfer"
          aria-label="Transferir atendimento" title="Transferir atendimento" data-id="${esc(selected.id)}">${icon('transfer', 17)}<span>Transferir</span></button>
        <button type="button" class="btn btn-secondary" data-action="modal" data-modal="close"
          aria-label="Encerrar atendimento" title="Encerrar atendimento" data-id="${esc(selected.id)}">${icon('check', 17)}<span>Encerrar</span></button>` : ''}
        ${mayClaim ? `<button type="button" class="btn btn-primary" data-action="claim" data-id="${esc(selected.id)}">${icon('user-round-check', 17)} Assumir</button>` : ''}
        ${mayTakeOver ? `<button type="button" class="btn btn-secondary" data-action="modal" data-modal="take-over" data-id="${esc(selected.id)}" aria-label="Assumir atendimento" title="Assumir atendimento">${icon('user-round-check', 17)}<span>Assumir</span></button>` : ''}
      </div>
      <details class="conversation-overflow"><summary class="icon-button" aria-label="Ações e detalhes do atendimento">${icon('more', 22)}</summary><div class="conversation-overflow-panel">
        <button type="button" data-action="modal" data-modal="conversation-details" data-id="${esc(selected.id)}">${icon('info', 18)} Dados do atendimento</button>
        ${mayTakeOver ? `<button type="button" data-action="modal" data-modal="take-over" data-id="${esc(selected.id)}">${icon('user-round-check', 17)} Assumir atendimento</button>` : ''}
        ${canOperate ? `<button type="button" data-action="modal" data-modal="transfer" data-id="${esc(selected.id)}">${icon('transfer', 18)} Transferir</button><button type="button" data-action="modal" data-modal="close" data-id="${esc(selected.id)}">${icon('check-circle', 18)} Encerrar atendimento</button>` : ''}
      </div></details>
    </header>
    <div class="conversation-context">
      <span class="inbox-context-status" data-status="${esc(selected.status)}"><i></i>${isObservedEntry(state, selected) ? 'Em observação' : esc(statuses[selected.status] ?? '—')}</span>
      <span class="inbox-context-department">${departmentMark(department, 14)}${esc(department?.name ?? 'Sem departamento')}</span>
      ${owner ? `<span>${icon('headset', 14)}${esc(owner.name)}</span>` : ''}
    </div>
    <div class="chat-history" id="chat-history" role="log" aria-label="Histórico da conversa" tabindex="0">
      ${selected.messages?.some(message => message.from === 'patient' && message.media) ? '<p class="chat-media-availability">Anexos de até 20 MB. Disponibilidade temporária da Meta.</p>' : ''}
      ${selected.messages?.length ? chatMessages(selected, today, yesterday) : '<p class="chat-history-empty">Ainda não há mensagens nesta conversa.</p>'}
      ${selected.status === 'closed' ? `<p class="chat-notice chat-event">${icon('check-circle', 15)}
        <span>${esc(reason?.name ?? 'Encerrado')}${selected.notes ? ' · ' + esc(selected.notes) : ''}</span></p>` : ''}
    </div>
    ${canReply ? `<form class="chat-composer" data-form="reply">
      <input type="hidden" name="id" value="${esc(selected.id)}"><label class="sr-only" for="message">Mensagem</label>
      ${renderQuickReplyPicker(state, selected.departmentId)}
      <div class="composer-message-stack"><span class="reply-signature-preview" title="Identificação adicionada automaticamente ao enviar">${esc(messageSignature(actor, state.departments.find(item => item.id === selected.departmentId)).label)}</span><textarea id="message" name="text" rows="1" required maxlength="2000" autocomplete="off" placeholder="Mensagem" aria-label="Mensagem"></textarea></div>
      <button type="submit" class="btn btn-primary" aria-label="Enviar mensagem">${icon('send', 18)}<span>Enviar</span></button>
    </form>` : `<div class="chat-readonly${selected.status === 'closed' ? ' chat-readonly-closed' : ''}">${icon(observe || ownerBlocked ? 'lock' : noticeIcon, 17)}<span>${selected.status === 'closed' ? 'Atendimento encerrado. O histórico permanece disponível.' : observe ? 'Canal em observação. As mensagens recebidas ficam visíveis; o envio está desabilitado.' : ownerBlocked ? 'Esta conversa está sob controle de outro provedor. O envio está bloqueado.' : notice}</span>${mayClaim ? `<button type="button" class="btn btn-primary mobile-claim" data-action="claim" data-id="${esc(selected.id)}">Assumir atendimento</button>` : ''}${selected.status === 'closed' ? next
      ? `<button type="button" class="btn btn-primary" data-action="next-conversation" data-id="${esc(next.id)}">Próximo atendimento</button>`
      : '<button type="button" class="btn btn-secondary" data-page="inbox" data-inbox-tab="queued">Ver fila</button>' : ''}</div>`}
  </article>`;
}

export function renderInbox(state, view, { unread = 0, personal = new Map() } = {}) {
  const actor = currentUser(state);
  const visible = getVisibleConversations(state).sort((left, right) => Date.parse(latestAt(right)) - Date.parse(latestAt(left)));
  const tab = tabs.some(([key]) => key === view.tab) ? view.tab : 'all';
  const query = normalized(view.query);
  const scoped = visible.filter((conversation) =>
    (!view.department || conversation.departmentId === view.department) && matchesSearch(conversation, query));
  const matches = scoped.filter((conversation) => tab === 'all' || conversation.status === tab);
  if (tab === 'queued') {
    matches.sort((left, right) => Date.parse(left.queuedAt ?? left.createdAt) - Date.parse(right.queuedAt ?? right.createdAt));
  }
  const selected = matches.find((conversation) => conversation.id === view.selected)
    ?? (state.mode !== 'production' && !view.selected ? matches[0] : undefined);
  const departmentById = new Map(state.departments.map(department => [department.id, department]));
  const now = Date.now();
  const today = dayKey.format(now);
  const yesterday = dayKey.format(now - day);
  return `<div class="lente-inbox-page">
    <h1 class="sr-only inbox-desktop-title">Caixa de entrada</h1>
    <section class="inbox-layout panel${view.selected && selected ? ' inbox-mobile-open' : ''}" aria-label="Conversas e atendimento">
      ${inboxList({ actor, state, view, matches, scoped, tab, selected, departmentById, today, unread, personal })}
      ${selected ? inboxConversation({ state, actor, selected, visible, departmentById, today, yesterday })
        : `<article class="inbox-empty empty-state">
          <span class="inbox-empty-mark">${icon3d('message', 82, 'inbox-tray')}</span>
          <h2>${matches.length ? 'Selecione uma conversa' : 'Sem conversas para exibir'}</h2>
          <p>${matches.length ? 'Abra um contato na lista para consultar o histórico e continuar o atendimento.' : view.query || view.department ? 'Altere a busca ou o departamento para encontrar outros contatos.' : tab === 'queued' ? 'Os próximos contatos aguardando atribuição aparecerão na fila.' : 'As conversas recebidas aparecerão aqui, organizadas por departamento.'}</p>
        </article>`}
    </section>
  </div>`;
}

const title = (label, copy) => `<div class="dialog-head"><div><h2 id="dialog-title">${label}</h2><p>${copy}</p></div><button type="button" class="icon-button" data-action="close-modal" aria-label="Fechar">${icon('x',20)}</button></div>`;
export function renderClosureOutcome(state, categoryId) {
  const category = state.categories.find(item => item.id === categoryId && item.active);
  if (!category) return '<p class="process-outcome-hint">Selecione o motivo na etapa anterior para conferir o resultado.</p>';
  const department = state.departments.find(item => item.id === category.leadDepartmentId && item.active);
  const automaticRouting = state.automation?.settings?.classificationEnabled && state.automation.settings.requireReview === false;
  return `<div class="process-outcome"><span class="process-outcome-icon">${icon(department ? 'funnel' : 'check-circle', 21)}</span><div><strong>${department ? `Destino inicial do lead: ${esc(department.name)}` : 'Encerramento sem gerar lead'}</strong><p>${department ? 'Um novo lead será registrado para acompanhamento pela equipe deste departamento.' : 'O motivo ficará no histórico e nos relatórios deste atendimento.'}</p>${department && automaticRouting ? '<p>A automação de assuntos está ativa e pode ajustar o destino do lead.</p>' : ''}<small>A vaga liberada volta à distribuição automática da fila.</small></div></div>`;
}

function transferDestinations(state) {
  return state.transferDepartments ?? state.departments.filter(item => item.active);
}

export function renderTransferOutcome(state, departmentId) {
  const department = transferDestinations(state).find(item => item.id === departmentId);
  if (!department) return '<p class="process-outcome-hint">Escolha o departamento na etapa anterior.</p>';
  return `<div class="process-outcome"><span class="process-outcome-icon">${icon('transfer', 21)}</span><div><strong>Encaminhar para ${esc(department.name)}</strong><p>A distribuição automática tentará atribuir a conversa à equipe disponível. Se não houver capacidade, o atendimento aguardará na fila do destino.</p><small>O histórico e o contexto da transferência acompanham a conversa.</small></div></div>`;
}

export function renderOperationModal(name,state,id) {
  const c = state.conversations.find(item => item.id === id);
  if (!c) return '';
  if (name === 'take-over') {
    if (!can(state, 'takeOver') || c.status !== 'active' || c.agentId === state.currentUserId) return '';
    const owner = state.users.find(item => item.id === c.agentId);
    return title('Assumir atendimento', `Você passará a acompanhar a conversa com ${esc(c.name)}.`) +
      `<form class="dialog-body" data-form="takeOver">
        <input type="hidden" name="id" value="${esc(c.id)}">
        <input type="hidden" name="expectedAgentId" value="${esc(c.agentId ?? '')}">
        <input type="hidden" name="expectedAssignedAt" value="${esc(c.assignedAt ?? '')}">
        <dl class="conversation-detail-list"><div><dt>Responsável atual</dt><dd>${esc(owner?.name ?? 'Sem responsável')}</dd></div></dl>
        <div class="dialog-foot"><button type="button" class="btn btn-secondary" data-action="close-modal">Cancelar</button><button type="submit" class="btn btn-primary">Confirmar e assumir</button></div>
      </form>`;
  }
  if (name === 'conversation-details') {
    if (!getVisibleConversations(state).some(item => item.id === c.id)) return '';
    const department = state.departments.find(item => item.id === c.departmentId)?.name ?? 'Sem departamento';
    const owner = state.users.find(item => item.id === c.agentId)?.name ?? 'Aguardando atribuição';
    return title('Dados do atendimento', esc(c.name)) + `<div class="dialog-body"><dl class="conversation-detail-list"><div><dt>Contato</dt><dd>${esc(c.phone || 'Não informado')}</dd></div><div><dt>Departamento</dt><dd>${esc(department)}</dd></div><div><dt>Responsável</dt><dd>${esc(owner)}</dd></div><div><dt>Situação</dt><dd>${esc(statuses[c.status] ?? '—')}</dd></div><div><dt>Recebido em</dt><dd>${fmtDate(c.createdAt)}</dd></div></dl></div><div class="dialog-foot"><button type="button" class="btn btn-secondary" data-action="close-modal">Fechar</button></div>`;
  }
  if (name === 'close') {
    const categories = state.categories.filter(k => k.active);
    return title('Encerrar atendimento',`Registre o resultado da conversa com ${esc(c.name)}.`) +
      wizardForm('close', [
        ['Classificação', `<label class="field"><span>Motivo do encerramento</span><select name="categoryId" required>${selectOptions([['','Selecione um motivo'],...categories.map(k => [k.id,k.name])],'')}</select><small>Motivos com destino configurado encaminham um lead automaticamente.</small></label>`],
        ['Conferir e encerrar', `<div data-closure-outcome>${renderClosureOutcome(state)}</div><label class="field"><span>Resumo do atendimento (opcional)</span><textarea name="notes" rows="3" maxlength="1000" placeholder="Orientações enviadas e retorno solicitado."></textarea></label>`],
      ], 'Encerrar atendimento', { id: c.id });
  }
  if (name === 'transfer') return title('Transferir atendimento', `Encaminhe a conversa com ${esc(c.name)} e deixe o contexto para a próxima equipe.`) +
    wizardForm('transfer', [
      ['Departamento de destino', `<label class="field"><span>Encaminhar para</span><select name="departmentId" required>${selectOptions([['','Selecione um departamento'],...transferDestinations(state).filter(d => d.id !== c.departmentId).map(d => [d.id,d.name])],'')}</select></label>`],
      ['Contexto e confirmação', `<div data-transfer-outcome>${renderTransferOutcome(state)}</div><label class="field"><span>Contexto para a próxima equipe (opcional)</span><textarea name="notes" rows="3" maxlength="1000" placeholder="O que foi tratado e qual é a próxima ação esperada."></textarea><small>Este registro fica no histórico interno; não é enviado ao contato.</small></label>`],
    ], 'Confirmar transferência', { id: c.id });
  return '';
}
