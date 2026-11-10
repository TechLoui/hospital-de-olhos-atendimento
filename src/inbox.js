import { currentUser, getVisibleConversations, can } from './operations.js';
import { icon, esc, avatar, badge, selectOptions, pageHead, fmtTime } from './ui.js';

const statuses = { active: ['Em atendimento','blue'], queued: ['Na fila','amber'], closed: ['Encerrado','gray'] };
const statusBadge = status => badge(...(statuses[status] ?? statuses.queued));
const lastMessage = c => c.messages.at(-1)?.text ?? 'Novo atendimento';
const sortConversations = (a,b) => new Date(b.messages.at(-1)?.at ?? b.createdAt) - new Date(a.messages.at(-1)?.at ?? a.createdAt);

export function renderInbox(state, view) {
  const actor = currentUser(state);
  const visible = getVisibleConversations(state).slice().sort(sortConversations);
  const tab = view.tab || 'all';
  const term = (view.query || '').trim().toLocaleLowerCase('pt-BR');
  const matches = visible.filter(c => (tab === 'all' || c.status === tab)
    && (!view.department || c.departmentId === view.department)
    && (!term || [c.name,c.phone,lastMessage(c)].some(value => String(value || '').toLocaleLowerCase('pt-BR').includes(term))));
  const selected = matches.find(c => c.id === view.selected) ?? (!view.selected ? matches[0] : null);
  const deptName = id => state.departments.find(d => d.id === id)?.name ?? 'Sem departamento';
  const canOperate = selected && can(state,'operate') && selected.status === 'active'
    && (actor.role !== 'agent' || selected.agentId === actor.id);
  const mayClaim = selected?.status === 'queued' && actor.role !== 'admin' && actor.status === 'available'
    && actor.departmentIds.includes(selected.departmentId);
  const tabs = [['all','Todos'],['queued','Fila'],['active','Em curso'],['closed','Encerrados']];
  return `${pageHead('OPERAÇÃO','Caixa de entrada','Acompanhe a fila e converse com os contatos do hospital.',can(state,'simulate') ?
    `<button class="btn btn-primary" data-action="modal" data-modal="simulate">${icon('plus',18)} Simular atendimento</button>` : '')}
    <section class="inbox-layout panel ${view.selected && selected ? 'inbox-mobile-open' : ''}" aria-label="Caixa de entrada">
      <aside class="inbox-list">
        <div class="inbox-list-head"><h2>Conversas</h2><span class="count-pill">${visible.length}</span></div>
        <label class="search-box">${icon('search',17)}<input data-action="inbox-search" aria-label="Buscar conversa" type="search" placeholder="Buscar por nome ou telefone" value="${esc(view.query || '')}"></label>
        <div class="inbox-tabs" aria-label="Status da conversa">${tabs.map(([key,label]) => `<button class="${tab === key ? 'is-active' : ''}" data-action="inbox-tab" data-id="${key}" aria-pressed="${tab === key}">${label}</button>`).join('')}</div>
        <label class="inbox-dept-filter">${icon('filter',16)}<select data-action="inbox-department" aria-label="Filtrar por departamento">${selectOptions([['','Todos os departamentos'],...state.departments.filter(d => actor.role === 'admin' || actor.departmentIds.includes(d.id)).map(d => [d.id,d.name])],view.department)}</select></label>
        <div class="conversation-list">${matches.length ? matches.map(c => `<button class="conversation-item ${c.id === selected?.id ? 'selected' : ''}" data-action="conversation" data-id="${esc(c.id)}" aria-pressed="${c.id === selected?.id}">
          ${avatar(c.name,40)}<span class="conversation-line"><span><strong>${esc(c.name)}</strong><time>${fmtTime(c.messages.at(-1)?.at ?? c.createdAt)}</time></span><small>${esc(lastMessage(c))}</small><span class="mini-dept">${esc(deptName(c.departmentId))}</span></span>
        </button>`).join('') : '<p class="small-empty">Nenhuma conversa encontrada.</p>'}</div>
      </aside>
      ${selected ? `<article class="conversation-view" aria-label="Conversa selecionada">
        <header class="conversation-head">
          <button class="icon-button inbox-back" data-action="inbox-back" aria-label="Voltar à lista">${icon('arrow',18)}</button>
          ${avatar(selected.name,42)}<div class="conversation-title"><h2>${esc(selected.name)}</h2><span>${esc(selected.phone)} · ${esc(deptName(selected.departmentId))}</span></div>
          <div class="conversation-actions">
            ${canOperate ? `<button class="btn btn-secondary" data-action="modal" data-modal="transfer" aria-label="Transferir atendimento" data-id="${esc(selected.id)}">${icon('transfer',17)} <span>Transferir</span></button><button class="btn btn-primary" data-action="modal" data-modal="close" aria-label="Encerrar atendimento" data-id="${esc(selected.id)}">${icon('check',17)} <span>Encerrar</span></button>` : ''}
            ${mayClaim ? `<button class="btn btn-primary" data-action="claim" data-id="${esc(selected.id)}">${icon('check',17)} Assumir</button>` : ''}
            ${!canOperate && !mayClaim ? statusBadge(selected.status) : ''}
          </div>
        </header>
        <div class="chat-history" id="chat-history" role="log" aria-label="Histórico da conversa">
          <p class="chat-notice">${icon('whatsapp',16)} Conversa demonstrativa · Nenhuma mensagem é enviada pelo WhatsApp.</p>
          ${selected.messages.map(m => `<div class="chat-row chat-${['system','agent','patient'].includes(m.from) ? m.from : 'system'}"><div class="chat-bubble"><p>${esc(m.text)}</p><time>${fmtTime(m.at)}</time></div></div>`).join('')}
          ${selected.status === 'queued' ? `<p class="chat-notice">${icon('clock',16)} Aguardando capacidade no departamento.</p>` : ''}
          ${selected.status === 'closed' ? `<p class="chat-notice">${icon('check-circle',16)} Encerrado · ${esc(state.categories.find(c => c.id === selected.categoryId)?.name ?? 'Sem categoria')}${selected.notes ? ' · ' + esc(selected.notes) : ''}</p>` : ''}
        </div>
        ${canOperate ? `<form class="chat-composer" data-form="reply"><input type="hidden" name="id" value="${esc(selected.id)}"><label class="sr-only" for="message">Mensagem</label><input id="message" name="text" required maxlength="2000" autocomplete="off" placeholder="Digite sua mensagem…"><button class="btn btn-primary" aria-label="Enviar mensagem">${icon('send',18)} <span>Enviar</span></button></form>` :
          `<div class="chat-readonly">${icon('lock',16)} ${selected.status === 'closed' ? 'Este atendimento foi encerrado.' : selected.status === 'queued' ? 'Aguarde a atribuição para responder.' : 'O atendente responsável pode responder.'}</div>`}
      </article>` : `<article class="inbox-empty empty-state">${icon('inbox',32)}<h2>Selecione uma conversa</h2><p>O histórico e as ações do atendimento aparecem aqui.</p></article>`}
    </section>`;
}

const title = (label, copy) => `<div class="dialog-head"><div><h2 id="dialog-title">${label}</h2><p>${copy}</p></div><button type="button" class="icon-button" data-action="close-modal" aria-label="Fechar">${icon('x',20)}</button></div>`;
const footer = (label, symbol) => `<div class="dialog-foot"><button type="button" class="btn btn-secondary" data-action="close-modal">Cancelar</button><button class="btn btn-primary">${icon(symbol,17)} ${label}</button></div>`;
export function renderOperationModal(name,state,id) {
  const c = state.conversations.find(item => item.id === id);
  if (name === 'simulate') {
    const deps = new Map(state.departments.filter(d => d.active).map(d => [d.id,d.name]));
    const options = state.flow.options.filter(o => deps.has(o.departmentId)).map(o => [o.id,`${o.label} → ${deps.get(o.departmentId)}`]);
    return `${title('Simular atendimento','Veja como um novo contato passa pelo pré-atendimento e entra na fila.')}
      <form data-form="simulate"><div class="dialog-body form-grid">
        <div class="notice span-2">${icon('whatsapp',20)}<div><strong>Mensagem de boas-vindas</strong><p>${esc(state.flow.welcome)}</p></div></div>
        <label class="field"><span>Nome fictício</span><input name="name" maxlength="100" value="Paciente de teste" required></label>
        <label class="field"><span>Telefone de teste</span><input name="phone" type="tel" maxlength="30" value="+55 64 90000-0000" required></label>
        <label class="field span-2"><span>Opção escolhida no WhatsApp</span><select name="optionId" required>${selectOptions([...options,['fallback','Nenhuma opção · encaminhamento padrão']], options[0]?.[0])}</select></label>
        <label class="field span-2"><span>Mensagem do contato</span><textarea name="text" rows="2" maxlength="2000" required>Olá, gostaria de informações sobre o atendimento.</textarea></label>
      </div>${footer('Criar atendimento','play')}</form>`;
  }
  if (name === 'profile') {
    const actor = currentUser(state);
    return `${title('Sessão de demonstração','Alterne entre os perfis para testar a visão de cada pessoa.')}
      <form data-form="profile"><div class="dialog-body form-grid">
        <label class="field span-2"><span>Perfil</span><select name="id">${selectOptions(state.users.filter(u => u.active).map(u => [u.id,`${u.name} · ${({admin:'Administração',supervisor:'Supervisão',agent:'Atendimento'})[u.role]}`]),actor.id)}</select></label>
      </div>${footer('Trocar perfil','users')}</form>
      ${actor.role !== 'admin' ? `<form data-form="presence" class="presence-form"><div class="form-grid"><label class="field span-2"><span>Disponibilidade atual</span><select name="status">${selectOptions([['available','Disponível'],['away','Em pausa'],['offline','Offline']],actor.status)}</select></label></div><button class="btn btn-secondary">${icon('activity',16)} Atualizar disponibilidade</button></form>` : ''}`;
  }
  if (!c) return '';
  if (name === 'close') {
    const categories = state.categories.filter(k => k.active);
    return `${title('Encerrar atendimento',`Registre o resultado da conversa com ${esc(c.name)}.`)}
      <form data-form="close"><input type="hidden" name="id" value="${esc(c.id)}"><div class="dialog-body form-grid">
        <label class="field span-2"><span>Motivo do encerramento</span><select name="categoryId" required>${selectOptions([['','Selecione um motivo'],...categories.map(k => [k.id,k.name])],'')}</select><small>Motivos com destino configurado encaminham um lead automaticamente.</small></label>
        <label class="field span-2"><span>Resumo do atendimento (opcional)</span><textarea name="notes" rows="3" maxlength="1000" placeholder="Ex.: Orientações enviadas e retorno solicitado."></textarea></label>
      </div>${footer('Encerrar atendimento','check')}</form>`;
  }
  if (name === 'transfer') return `${title('Transferir atendimento',`Escolha o departamento que vai assumir a conversa com ${esc(c.name)}.`)}
    <form data-form="transfer"><input type="hidden" name="id" value="${esc(c.id)}"><div class="dialog-body form-grid">
      <label class="field span-2"><span>Departamento de destino</span><select name="departmentId" required>${selectOptions([['','Selecione um departamento'],...state.departments.filter(d => d.active && d.id !== c.departmentId).map(d => [d.id,d.name])],'')}</select></label>
    </div>${footer('Transferir','transfer')}</form>`;
  return '';
}
