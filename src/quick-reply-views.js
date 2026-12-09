import { can } from './operations.js';
import { quickReplyItems, conversationQuickReplies } from './quick-replies.js';
import { esc, icon, badge, selectOptions, wizardForm } from './ui.js';
import { renderSectionArt } from './page-identity.js';

export function renderQuickReplyAdmin(state) {
  if (!can(state, 'manageSettings')) return '';
  const items = [...quickReplyItems(state)].sort((a,b) => a.title.localeCompare(b.title,'pt-BR'));
  return `<div class="lente-admin lente-admin-quick-replies"><header class="page-head admin-header"><div class="section-heading">${renderSectionArt('quick-replies')}<div><h1>Mensagens rápidas</h1><p class="page-description">Textos prontos para a equipe revisar e usar durante o atendimento.</p></div></div><div class="page-actions"><button type="button" class="btn btn-primary" data-action="modal" data-modal="quick-reply">${icon('plus',17)} Nova mensagem</button></div></header>
    <div class="quick-reply-directory-head"><span>${items.length} de 100 mensagens</span><p>Sem departamento selecionado, a mensagem fica disponível para toda a equipe.</p></div>
    ${items.length ? `<div class="quick-reply-directory">${items.map(item => `<article class="panel quick-reply-card"><header><span class="quick-reply-card-glyph">${icon('message-square',21)}</span><div><h2>${esc(item.title)}</h2><code>/${esc(item.shortcut)}</code></div>${badge(item.active?'Ativa':'Pausada',item.active?'green':'gray')}</header><p class="quick-reply-card-body">${esc(item.body)}</p><div class="quick-reply-scopes">${item.departmentIds.length?item.departmentIds.map(id=>`<span>${esc(state.departments.find(department=>department.id===id)?.name??'Departamento indisponível')}</span>`).join(''):'<span>Todos os departamentos</span>'}</div><footer><button type="button" class="btn btn-secondary" data-action="modal" data-modal="quick-reply" data-id="${esc(item.id)}">${icon('edit',16)} Editar</button><button type="button" class="admin-text-action" data-action="toggle-quick-reply" data-id="${esc(item.id)}">${icon(item.active?'clock':'check-circle',16)}${item.active?'Pausar':'Ativar'}</button></footer></article>`).join('')}</div>`
      : `<section class="admin-register"><div class="admin-empty empty-state"><span class="admin-empty-art">${icon('message-square',26)}</span><h3>Crie a primeira mensagem rápida</h3><p>Cadastre um título, um atalho e o texto aprovado pelo hospital. A equipe escolhe quando usar.</p><button type="button" class="btn btn-primary" data-action="modal" data-modal="quick-reply">${icon('plus',16)} Nova mensagem</button></div></section>`}</div>`;
}

export function renderQuickReplyModal(state, id) {
  if (!can(state, 'manageSettings')) return '';
  const item = quickReplyItems(state).find(row=>row.id===id);
  if (id && !item) return '';
  const fields = [
    ['Texto e atalho', `<label class="field"><span>Título</span><input name="title" required maxlength="80" value="${esc(item?.title??'')}" placeholder="Ex.: Boas-vindas"></label><label class="field"><span>Atalho</span><input name="shortcut" required maxlength="32" pattern="[a-zA-Z][a-zA-Z0-9_-]{0,31}" value="${esc(item?.shortcut??'')}" placeholder="boasvindas" autocapitalize="none" spellcheck="false"><small>Sem barra e sem espaços. Na conversa, digite /boasvindas.</small></label><label class="field"><span>Mensagem</span><textarea name="body" rows="6" required maxlength="2000" placeholder="Digite o texto que a equipe poderá inserir.">${esc(item?.body??'')}</textarea><small>Até 2.000 caracteres. O texto será inserido para revisão antes do envio.</small></label>`],
    ['Departamentos e disponibilidade', `<fieldset class="admin-checklist"><legend>Disponível para</legend>${state.departments.filter(department=>department.active||item?.departmentIds.includes(department.id)).map(department=>`<label class="admin-check"><input type="checkbox" name="departmentIds" value="${esc(department.id)}"${item?.departmentIds.includes(department.id)?' checked':''}><span>${esc(department.name)}${department.active?'':' (inativo)'}</span></label>`).join('')}</fieldset><p class="process-field-hint">Deixe todos desmarcados para uma mensagem geral.</p><label class="field"><span>Situação</span><select name="active">${selectOptions([['true','Ativa'],['false','Pausada']],String(item?.active??true))}</select></label>`],
  ];
  return `<div class="dialog-head admin-dialog-head"><div><h2 id="dialog-title">${item?'Editar':'Nova'} mensagem rápida</h2><p>Organize os textos por departamento e mantenha os atalhos fáceis de lembrar.</p></div><button type="button" class="icon-button" data-action="close-modal" aria-label="Fechar">${icon('x',20)}</button></div>${wizardForm('quickReply',fields,item?'Salvar alterações':'Criar mensagem',{id:item?.id})}`;
}

export function quickReplyResults(state, departmentId, query = '') {
  const items = conversationQuickReplies(state,departmentId,query);
  return items.length ? items.map(item=>`<button type="button" class="quick-reply-choice" data-action="insert-quick-reply" data-id="${esc(item.id)}"><span><strong>${esc(item.title)}</strong><code>/${esc(item.shortcut)}</code></span><small>${esc(item.body)}</small></button>`).join('')
    : `<p class="quick-reply-no-results">${query?'Nenhuma mensagem corresponde à busca.':'Ainda não há mensagens ativas para este departamento.'}</p>`;
}

export function renderQuickReplyPicker(state, departmentId) {
  return `<div class="quick-reply-anchor"><button type="button" class="icon-button quick-reply-trigger" data-action="quick-replies" aria-label="Mensagens rápidas" title="Mensagens rápidas" aria-expanded="false" aria-controls="quick-reply-picker">${icon('message-square',21)}</button><section class="quick-reply-picker" id="quick-reply-picker" aria-label="Mensagens rápidas" hidden><header><strong>Mensagens rápidas</strong><button type="button" class="icon-button" data-action="close-quick-replies" aria-label="Fechar mensagens rápidas">${icon('x',18)}</button></header><label class="quick-reply-search">${icon('search',16)}<input type="search" data-quick-reply-search placeholder="Buscar texto ou atalho" aria-label="Buscar mensagem rápida" autocomplete="off"></label><div class="quick-reply-results">${quickReplyResults(state,departmentId)}</div><p class="quick-reply-hint">Selecione para inserir. Revise e envie quando estiver pronto.</p></section></div>`;
}
