import { can, getMetrics, getVisibleLeads } from './operations.js';
import { avatar, badge, esc, fmtDate, icon, icon3d, selectOptions, wizardForm } from './ui.js';
import { departmentMark, visualMark } from './page-identity.js';
import { departmentDependencies } from './processes.js';
import { accountAvatar } from './account-profile.js';

const roles = {
  admin: ['Administrador', 'purple', 'shield', 'Gerencia acessos, fluxos, canais e configurações da operação.'],
  supervisor: ['Supervisor', 'blue', 'users', 'Supervisiona filas, encaminhamentos e resultados de seus departamentos.'],
  agent: ['Atendente', 'gray', 'inbox', 'Atende as conversas atribuídas e acompanha as filas de seus departamentos.'],
};

const presence = {
  available: ['Disponível', 'green'],
  away: ['Em pausa', 'amber'],
  offline: ['Offline', 'gray'],
};

const leadStatus = {
  new: ['Novo', 'blue'],
  in_progress: ['Em andamento', 'amber'],
  converted: ['Convertido', 'green'],
  lost: ['Não convertido', 'gray'],
};

const roleOptions = Object.entries(roles).map(([value, [label]]) => [value, label]);
const presenceOptions = Object.entries(presence).map(([value, [label]]) => [value, label]);
const leadOptions = Object.entries(leadStatus).map(([value, [label]]) => [value, label]);
const yesNo = [['true', 'Ativo'], ['false', 'Inativo']];
const auditDay = new Intl.DateTimeFormat('pt-BR', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'America/Sao_Paulo' });
const auditHour = new Intl.DateTimeFormat('pt-BR', { hour: '2-digit', minute: '2-digit', timeZone: 'America/Sao_Paulo' });

function button(label, glyph, attributes, primary = false) {
  return `<button type="button" class="btn ${primary ? 'btn-primary' : 'btn-secondary'}" ${attributes}>${icon(glyph, 16)} ${label}</button>`;
}

function modalButton(label, glyph, name, id = '', primary = false) {
  return button(label, glyph, `data-action="modal" data-modal="${name}"${id ? ` data-id="${esc(id)}"` : ''}`, primary);
}

function adminHeader(title, description, actions = '') {
  return `<header class="page-head admin-header">
    <h1 class="sr-only">${esc(title)}</h1>
    <p class="page-description">${esc(description)}</p>
    ${actions ? `<div class="page-actions">${actions}</div>` : ''}
  </header>`;
}

function panel(title, description, content, action = '', kind = '') {
  return `<section class="panel admin-section${kind ? ` admin-section-${kind}` : ''}">
    <div class="panel-head">
      <div><h2>${title}</h2>${description ? `<p>${description}</p>` : ''}</div>
      ${action ? `<div class="admin-panel-actions">${action}</div>` : ''}
    </div>
    <div class="admin-section-body">${content}</div>
  </section>`;
}

function table(headers, rows, emptyText) {
  if (!rows.length) return emptyState('inbox', emptyText);
  return `<div class="table-wrap admin-table-wrap"><table class="data-table admin-data-table" role="table">
    <thead role="rowgroup"><tr role="row">${headers.map((label) => `<th scope="col" role="columnheader" data-column="${esc(label)}">${label}</th>`).join('')}</tr></thead>
    <tbody role="rowgroup">${rows.map((cells) => `<tr role="row">${cells.map((cell, index) =>
      `<td role="cell" data-column="${esc(headers[index])}">${cell}</td>`).join('')}</tr>`).join('')}</tbody>
  </table></div>`;
}

function person(name, detail, portrait = avatar(name, 34)) {
  return `<div class="admin-person">${portrait}<div><strong>${esc(name)}</strong>${detail ? `<small>${esc(detail)}</small>` : ''}</div></div>`;
}

function emptyState(glyph, title, description = '', action = '') {
  return `<div class="admin-empty empty-state">
    <span class="admin-empty-art">${icon3d(glyph, 54)}</span>
    <h3>${esc(title)}</h3>
    ${description ? `<p>${esc(description)}</p>` : ''}
    ${action}
  </div>`;
}

const normalizeSearch = (value) => String(value ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase('pt-BR');

function matchesSearch(query, fields) {
  const terms = normalizeSearch(query).trim().split(/\s+/).filter(Boolean);
  if (!terms.length) return true;
  const text = normalizeSearch(fields.filter(Boolean).join(' '));
  return terms.every((term) => text.includes(term));
}

function filterSearch(label, placeholder, value) {
  return `<label class="admin-filter-field admin-filter-search">
    <span class="sr-only">${label}</span>
    <span class="admin-filter-input">${icon('search', 17)}<input type="search" data-admin-filter="query"
      value="${esc(value ?? '')}" placeholder="${esc(placeholder)}" autocomplete="off" maxlength="150"></span>
  </label>`;
}

function filterSelect(key, label, options, value) {
  return `<label class="admin-filter-field"><span class="admin-filter-label">${label}</span><select data-admin-filter="${key}">
    ${selectOptions(options, value ?? '')}</select></label>`;
}

function filterDepartments(state, selected) {
  return filterSelect('department', 'Departamento', [['', 'Departamentos'], ...state.departments.map(({ id, name }) => [id, name])], selected);
}

function filterToolbar(controls, status) {
  return `<div class="admin-filter-toolbar" role="group" aria-label="Filtros">
    <div class="admin-filter-controls">${controls[0]}<button type="button" class="admin-filter-toggle" data-action="toggle-admin-filters" aria-expanded="false">${icon('sliders', 17)}<span>Filtros</span><small data-filter-active-count hidden></small></button><div class="admin-advanced-filters" data-advanced-filters style="--filter-count:${controls.length - 1}">${controls.slice(1).join('')}</div></div>
    <div class="admin-filter-meta">
      <p data-admin-filter-status role="status">${esc(status)}</p>
      <button type="button" class="admin-filter-reset" data-action="reset-admin-filters">Limpar filtros</button>
    </div>
  </div>`;
}

function filterResults(status, content) {
  return `<div class="admin-filter-results" data-admin-filter-results data-admin-filter-status="${esc(status)}">${content}</div>`;
}

function resultCount(count, total, singular, plural) {
  const label = total === 1 ? singular : plural;
  return count === total ? `${count} ${label}` : `${count} de ${total} ${label}`;
}

function filteredEmpty(glyph, title) {
  return emptyState(glyph, title, 'Ajuste a busca ou limpe os filtros para ver mais resultados.',
    button('Limpar filtros', 'x', 'data-action="reset-admin-filters"'));
}

function departmentName(state, id, fallback = '—') {
  return state.departments.find((department) => department.id === id)?.name ?? fallback;
}

function colorValue(value) {
  return /^#[0-9a-f]{6}$/i.test(value) ? value : '#456b91';
}

function departmentOptions(state, selected, placeholder) {
  const options = state.departments
    .filter((department) => department.active || department.id === selected)
    .map((department) => [department.id, department.name + (department.active ? '' : ' (inativo)')]);
  if (placeholder) options.unshift(['', placeholder]);
  return selectOptions(options, selected ?? '');
}

function field(label, control, hint = '') {
  return `<label class="field"><span>${label}</span>${control}${hint ? `<small>${hint}</small>` : ''}</label>`;
}

function stats(values) {
  return `<dl class="admin-report-metrics" aria-label="Indicadores do período">${values.map(([label, value, description, glyph, tone]) => `
    <div><dt>${visualMark(glyph, tone, 20)}<span>${label}</span></dt><dd><strong>${value}</strong><small>${description}</small></dd></div>`).join('')}</dl>`;
}

function guide(title, glyph, steps) {
  return panel(title, '', `
    <div class="admin-guide-art">${icon(glyph, 20)}</div>
    <ol class="admin-steps">${steps.map(([label, description]) =>
      `<li><strong>${label}</strong><span>${description}</span></li>`).join('')}</ol>
  `, '', 'guide');
}

function sectionSummary(items) {
  return `<div class="admin-summary" role="group" aria-label="Resumo">${items.map(([label, count]) =>
    `<span><strong>${count}</strong> ${label}</span>`).join('')}</div>`;
}

function team(state, { filters }) {
  const filtered = state.users.filter((user) => {
    const status = user.active ? user.status : 'suspended';
    const units = user.departmentIds.map((id) => departmentName(state, id));
    return (!filters.role || user.role === filters.role)
      && (!filters.status || status === filters.status)
      && (!filters.department || user.departmentIds.includes(filters.department))
      && matchesSearch(filters.query, [user.name, user.email, ...units]);
  });
  const rows = filtered.map((user) => {
    const departments = user.departmentIds.map((id) => `<span>${esc(departmentName(state, id))}</span>`).join('');
    const assigned = state.conversations.filter((item) => item.status === 'active' && item.agentId === user.id).length;
    const capacity = effectiveCapacity(state, user);
    return [
      person(user.name, user.email, accountAvatar(user.name, 34, user.avatarUrl)),
      badge(...roles[user.role].slice(0, 2)),
      `<div class="admin-department-tags">${departments || (user.role === 'admin' ? '<span>Todos os departamentos</span>' : '—')}${user.receptionBackup ? '<span>Apoio à Recepção</span>' : ''}</div>`,
      user.active ? badge(...presence[user.status]) : badge('Acesso suspenso', 'red'),
      user.role === 'admin' ? '<span class="admin-muted">—</span>' : `<div class="admin-workload"><span><strong>${assigned}</strong> / ${capacity} <small>em curso</small></span><span class="admin-workload-track" aria-hidden="true"><i style="--workload:${Math.min(100, assigned / Math.max(1, capacity) * 100)}%"></i></span></div>`,
      modalButton('Editar', 'edit', 'user', user.id),
    ];
  });
  const count = resultCount(filtered.length, state.users.length, 'pessoa', 'pessoas');
  const controls = [filterSearch('Buscar pessoa', 'Nome ou e-mail', filters.query),
    filterSelect('role', 'Perfil', [['', 'Perfis'], ...roleOptions], filters.role),
    filterDepartments(state, filters.department),
    filterSelect('status', 'Presença', [['', 'Presença'], ...presenceOptions, ['suspended', 'Acesso suspenso']], filters.status)];
  const contents = rows.length ? table(['Nome', 'Perfil', 'Departamentos', 'Presença', 'Ocupação', 'Ações'], rows)
    : state.users.length ? filteredEmpty('users', 'Nenhuma pessoa encontrada')
      : emptyState('users', 'Nenhuma pessoa cadastrada', 'Cadastre a primeira pessoa para configurar seu acesso.',
        modalButton('Novo usuário', 'plus', 'user', '', true));
  const available = state.users.filter((user) => user.active && user.status === 'available').length;
  return adminHeader('Usuários e equipe', `${available} ${available === 1 ? 'pessoa disponível' : 'pessoas disponíveis'} agora`,
    `${modalButton('Novo usuário', 'plus', 'user', '', true)}
      <button class="admin-text-action" type="button" data-page="roles">${icon('shield', 15)} Perfis e permissões</button>`) +
    `<dl class="admin-team-overview" aria-label="Resumo da equipe">${[
      ['Acessos ativos', state.users.filter(user => user.active).length, 'users', 'blue'],
      ['Disponíveis agora', available, 'headset', 'jade'],
      ['Em pausa', state.users.filter(user => user.active && user.status === 'away').length, 'clock', 'sand'],
    ].map(([label, value, glyph, tone]) => `<div><dt>${visualMark(glyph, tone, 21)}${label}</dt><dd>${value}</dd></div>`).join('')}</dl>` +
    `<section class="admin-register" aria-label="Usuários cadastrados">
      ${filterToolbar(controls, count)}${filterResults(count, contents)}
    </section>`;
}

function effectiveCapacity(state, user) {
  if (state.settings.routing === 'fifo') return 1;
  return Math.min(user.capacity ?? state.settings.capacity, state.settings.capacity);
}

function permissionCell(allowed, scope) {
  if (!allowed) return '<span class="admin-muted">—</span>';
  return scope ? badge(scope, 'blue') : `<span class="admin-permission">${icon('check', 16)} Permitido</span>`;
}

function permissions() {
  const tones = { admin: 'violet', supervisor: 'blue', agent: 'jade' };
  const cards = Object.entries(roles).map(([role, [label, , glyph, description]]) => `<section class="admin-role">
    <div class="admin-role-heading">${visualMark(glyph === 'inbox' ? 'headset' : glyph, tones[role], 25)}<h2>${label}</h2></div>
    <p>${description}</p>
  </section>`).join('');
  const access = [
    ['Administrar contas, departamentos e permissões', true, false, false],
    ['Editar pré-atendimento, motivos e regras de distribuição', true, false, false],
    ['Configurar a integração e consultar auditoria', true, false, false],
    ['Consultar relatórios e acompanhar leads', true, true, false],
    ['Atender, transferir e encerrar conversas', true, true, true],
  ];
  const rows = access.map(([label, admin, supervisor, agent]) => [
    `<strong>${label}</strong>`,
    permissionCell(admin),
    permissionCell(supervisor, 'Por departamento'),
    permissionCell(agent, 'Próprias conversas e fila do setor'),
  ]);
  return adminHeader('Perfis e permissões', 'Confira o que cada perfil pode acessar e em que âmbito.',
    `<button class="btn btn-secondary" type="button" data-page="team">${icon('users', 16)} Gerenciar equipe</button>`) +
    `<div class="admin-role-grid">${cards}</div>` +
    panel('Matriz de acesso', 'Atribua um dos três perfis ao editar o cadastro de uma pessoa.',
      table(['Permissão', 'Administrador', 'Supervisor', 'Atendente'], rows, 'Nenhuma permissão disponível.'));
}

function departments(state, { filters }) {
  const filtered = state.departments.filter((department) => (
    (!filters.status || department.active === (filters.status === 'active'))
    && matchesSearch(filters.query, [department.name, department.description])
  ));
  const cards = filtered.map((department) => {
    const members = state.users.filter((user) => user.active && user.departmentIds.includes(department.id)).length;
    const active = state.conversations.filter((item) => item.departmentId === department.id && item.status === 'active').length;
    const queued = state.conversations.filter((item) => item.departmentId === department.id && item.status === 'queued').length;
    return `<li class="admin-department-entry" style="--department-color:${colorValue(department.color)}">
      <div class="admin-department-top">${departmentMark(department, 26)}
        <div class="admin-department-title"><h2>${esc(department.name)}</h2>${department.description ? `<p>${esc(department.description)}</p>` : ''}</div>
      </div>
      <div class="admin-department-status">${department.active ? badge('Ativo', 'green') : badge('Inativo', 'gray')}</div>
      <dl class="admin-department-counts">
        <div><dt>${icon('users', 14)} Equipe</dt><dd>${members}</dd></div>
        <div><dt>${icon('headset', 14)} Em curso</dt><dd>${active}</dd></div>
        <div><dt>${icon('clock', 14)} Na fila</dt><dd>${queued}</dd></div>
      </dl>
      <div class="admin-department-action">${button('Ver fila', 'inbox', `data-action="department-queue" data-id="${esc(department.id)}" aria-label="Ver fila de ${esc(department.name)}"`)}${modalButton('Editar', 'edit', 'department', department.id)}</div>
    </li>`;
  });
  const count = resultCount(filtered.length, state.departments.length, 'departamento', 'departamentos');
  const controls = [filterSearch('Buscar departamento', 'Nome ou descrição', filters.query),
    filterSelect('status', 'Status', [['', 'Todos os status'], ['active', 'Ativos'], ['inactive', 'Inativos']], filters.status)];
  const contents = cards.length ? `<ul class="admin-department-list">${cards.join('')}</ul>`
    : `${state.departments.length ? filteredEmpty('building', 'Nenhum departamento encontrado')
      : emptyState('building', 'Nenhum departamento cadastrado', 'Crie um departamento para organizar sua primeira fila.',
        modalButton('Novo departamento', 'plus', 'department', '', true))}`;
  return adminHeader('Departamentos', 'Equipe e fila por setor',
    modalButton('Novo departamento', 'plus', 'department', '', true)) +
    `<section class="admin-register" aria-label="Diretório de departamentos">
      ${filterToolbar(controls, count)}${filterResults(count, contents)}
    </section>`;
}

function flow(state) {
  const flow = state.flow;
  const labelLimit = state.mode === 'production' ? 24 : 50;
  const optionRows = flow.options.map((option) => `<div class="admin-flow-option" data-flow-option>
    <span class="admin-step" aria-hidden="true"></span>
    <input type="hidden" name="optionId" value="${esc(option.id)}">
    ${field('Texto da opção', `<input name="optionLabel" value="${esc(option.label)}" maxlength="${labelLimit}" required>`)}
    ${field('Encaminhar para', `<select name="optionDepartmentId" required>${departmentOptions(state, option.departmentId, 'Escolher departamento')}</select>`)}
    <button type="button" class="btn btn-secondary admin-icon-btn" data-action="remove-flow-option" aria-label="Remover opção ${esc(option.label)}">${icon('x', 16)}</button>
  </div>`).join('');
  const fields = wizardForm('flow', [
    ['Mensagens de entrada', `<div class="admin-form-section">
      ${field('Mensagem de boas-vindas', `<textarea name="welcome" required rows="3" maxlength="600">${esc(flow.welcome)}</textarea>`, 'Aparece quando uma nova conversa começa.')}
      ${field('Mensagem fora do horário', `<textarea name="afterHours" rows="3" maxlength="600">${esc(flow.afterHours)}</textarea>`)}
    </div>`],
    ['Opções e encaminhamento', `<div class="admin-form-section">
      <div class="admin-inline-head"><div><h3>Menu de atendimento</h3><p>Defina o departamento de destino de cada opção.</p></div>
        ${button('Adicionar opção', 'plus', 'data-action="add-flow-option"')}</div>
      <div class="admin-flow-options" data-flow-options>${optionRows}</div>
      <template id="flow-option-template"><div class="admin-flow-option" data-flow-option>
        <span class="admin-step" aria-hidden="true"></span>
        <input type="hidden" name="optionId" value="">
        ${field('Texto da opção', `<input name="optionLabel" maxlength="${labelLimit}" required>`)}
        ${field('Encaminhar para', `<select name="optionDepartmentId" required>${departmentOptions(state, '', 'Escolher departamento')}</select>`)}
        <button type="button" class="btn btn-secondary admin-icon-btn" data-action="remove-flow-option" aria-label="Remover opção">${icon('x', 16)}</button>
      </div></template>
      ${field('Departamento padrão', `<select name="fallbackDepartmentId" required>${departmentOptions(state, flow.fallbackDepartmentId, 'Escolher departamento')}</select>`, 'Recebe os contatos que precisam de ajuda para escolher uma opção.')}
    </div>`],
  ], 'Salvar fluxo', { inline: true });
  const menu = flow.options.slice(0, 4).map((option) => `<li><strong>${esc(option.label)}</strong><small>${esc(departmentName(state, option.departmentId))}</small></li>`).join('');
  const remaining = flow.options.length - 4;
  const preview = `<div class="admin-saved-menu">
    <div class="admin-saved-menu-label">${icon('whatsapp', 15)} Mensagem de boas-vindas</div>
    <p>${esc(flow.welcome || 'A mensagem aparecerá aqui após salvar o fluxo.')}</p>
    ${menu ? `<ul>${menu}</ul>` : ''}
    ${remaining > 0 ? `<small>Mais ${remaining} ${remaining === 1 ? 'opção' : 'opções'} no menu</small>` : ''}
  </div><div class="admin-saved-menu-default"><span>Destino padrão</span><strong>${esc(departmentName(state, flow.fallbackDepartmentId))}</strong></div>`;
  return adminHeader('Pré-atendimento', 'Mensagem inicial e encaminhamento pelo WhatsApp',
    modalButton('Ver fluxo salvo', 'eye', 'flow-preview')) +
    `<div class="admin-settings admin-flow-layout">${panel('Editar fluxo', '', fields)}
      ${panel('Menu em uso', '', preview, '', 'preview')}
    </div>`;
}

function categories(state) {
  const rows = state.categories.map((category) => `<li class="admin-category-row">
    <span class="admin-row-icon">${icon3d('check', 37, 'tag')}</span>
    <div><strong>${esc(category.name)}</strong><small>${category.leadDepartmentId
      ? `Encaminha lead para ${esc(departmentName(state, category.leadDepartmentId))}` : 'Classifica o atendimento'}</small></div>
    ${category.active ? badge('Ativo', 'green') : badge('Inativo', 'gray')}
    ${modalButton('Editar', 'edit', 'category', category.id)}
  </li>`);
  const active = state.categories.filter((category) => category.active);
  return adminHeader('Motivos de encerramento', 'Padronize a classificação dos atendimentos e configure os encaminhamentos para acompanhamento.',
    modalButton('Novo motivo', 'plus', 'category', '', true)) +
    panel('Motivos cadastrados', 'O motivo é informado pelo atendente ao encerrar uma conversa.',
      rows.length ? `<ul class="admin-category-list">${rows.join('')}</ul>`
        : emptyState('tag', 'Nenhum motivo cadastrado', 'Crie motivos para classificar atendimentos e encaminhar contatos.',
          modalButton('Novo motivo', 'plus', 'category', '', true)),
      sectionSummary([['ativos', active.length], ['com encaminhamento', active.filter((category) => category.leadDepartmentId).length]]), 'records');
}

export function getAdminLeadResults(state, filters = {}) {
  return getVisibleLeads(state).filter((lead) => {
    const category = state.categories.find((item) => item.id === lead.categoryId)?.name;
    const topic = state.automation?.topics?.find((item) => item.id === lead.topicId)?.name;
    return (!filters.status || lead.status === filters.status)
      && (!filters.department || lead.departmentId === filters.department)
      && matchesSearch(filters.query, [lead.name, category, topic, departmentName(state, lead.departmentId), lead.conversationId]);
  });
}

function leads(state, { filters }) {
  const visible = getVisibleLeads(state);
  const filtered = getAdminLeadResults(state, filters);
  const scope = getAdminLeadResults(state, { ...filters, status: '' });
  const stages = [
    ['', 'Todos', 'layers', 'indigo'],
    ['new', 'Novos', 'inbox-received', 'blue'],
    ['in_progress', 'Em andamento', 'clock', 'sand'],
    ['converted', 'Convertidos', 'check-circle', 'jade'],
    ['lost', 'Não convertidos', 'x', 'rose'],
  ];
  const stageNavigation = `<div class="lead-stage-nav" role="group" aria-label="Filtrar leads por etapa">${stages.map(([value, label, glyph, tone]) => {
    const count = value ? scope.filter(lead => lead.status === value).length : scope.length;
    return `<button type="button" data-action="lead-stage" data-lead-stage="${value}" aria-pressed="${(filters.status || '') === value}">${visualMark(glyph, tone, 17)}<span>${label}</span><strong>${count}</strong></button>`;
  }).join('')}</div>`;
  const rows = filtered.map((lead) => {
    const name = state.categories.find((category) => category.id === lead.categoryId)?.name ?? '—';
    const topic = state.automation?.topics?.find((item) => item.id === lead.topicId);
    const review = lead.classification?.status === 'pending_review';
    return [
      person(lead.name, name),
      `<div class="admin-lead-topic"><strong>${esc(topic?.name || 'A classificar')}</strong><span>${review ? badge('Revisar assunto', 'amber') : topic ? badge('Classificado', 'blue') : '<small>Aguardando identificação</small>'}</span><button class="admin-text-action" type="button" data-action="review-lead" data-id="${esc(lead.id)}">${icon('tag', 14)} ${topic ? 'Revisar' : 'Classificar'}</button></div>`,
      `<div class="admin-lead-destination"><strong>${esc(departmentName(state, lead.departmentId))}</strong>${['new', 'in_progress'].includes(lead.status) ? `<button class="admin-text-action" type="button" data-action="modal" data-modal="lead-transfer" data-id="${esc(lead.id)}">${icon('transfer', 14)} Encaminhar</button>` : ''}${lead.assignmentNote ? `<small>${esc(lead.assignmentNote)}</small>` : ''}</div>`,
      `<time datetime="${esc(lead.createdAt)}">${fmtDate(lead.createdAt)}</time>`,
      `<form class="admin-inline-form" data-form="lead">
        <input name="id" type="hidden" value="${esc(lead.id)}">
        <select name="status" aria-label="Novo status para ${esc(lead.name)}">${selectOptions(leadOptions, lead.status)}</select>
        <button type="submit" class="btn btn-secondary" aria-label="Salvar etapa de ${esc(lead.name)}">Salvar</button>
      </form>${can(state, 'manageSettings') ? `<button class="admin-text-action admin-consent-action" type="button" data-action="modal" data-modal="lead-consent" data-id="${esc(lead.id)}">${icon(lead.marketingConsent === true && !lead.marketingOptOut ? 'check-circle' : 'shield', 14)} ${lead.marketingConsent === true && !lead.marketingOptOut ? 'Autorização registrada' : 'Registrar autorização'}</button>` : ''}`,
    ];
  });
  const count = resultCount(filtered.length, visible.length, 'lead', 'leads');
  const controls = [filterSearch('Buscar lead', 'Contato, assunto ou destino', filters.query),
    filterSelect('status', 'Etapa', [['', 'Todas as etapas'], ...leadOptions], filters.status),
    filterDepartments(state, filters.department)];
  const contents = rows.length ? table(['Contato e motivo', 'Assunto', 'Destino', 'Recebido em', 'Etapa'], rows)
    : visible.length ? filteredEmpty('leads', 'Nenhum lead encontrado')
      : emptyState('leads', 'Nenhum lead encaminhado', 'Os contatos aparecerão aqui quando um atendimento for encerrado com um motivo que gera lead.');
  const pending = visible.filter((lead) => lead.status === 'new').length;
  return adminHeader('Leads', `${pending} ${pending === 1 ? 'contato aguardando' : 'contatos aguardando'} acompanhamento`,
    visible.length ? button('Exportar CSV', 'download', 'data-action="export-leads"') : '') +
    `<section class="admin-register" aria-label="Contatos encaminhados">
      ${stageNavigation}${filterToolbar(controls, count)}${filterResults(count, contents)}
    </section>`;
}

function dateLabel(date) {
  const [, month, day] = date.split('-');
  return `${day}/${month}`;
}

function reports(state, { reportDays }) {
  const report = getMetrics(state, reportDays);
  const observing = state.whatsapp?.mode === 'observe' || report.observed > 0;
  const showQueue = !observing || report.queued > report.observed;
  const maxValue = Math.max(1, ...report.daily.flatMap((day) => [day.received, day.closed]));
  const scale = Math.max(1, Math.ceil(maxValue / 4));
  const maxTick = scale * 4;
  const ticks = [4, 3, 2, 1, 0].map((step) => `<span>${step * scale}</span>`).join('');
  const bars = report.daily.map((day) => `<div class="admin-chart-day" title="${dateLabel(day.date)} · ${day.received} recebidos · ${day.closed} encerrados">
    <div class="admin-chart-bars" role="img" aria-label="${dateLabel(day.date)}: ${day.received} recebidos, ${day.closed} encerrados">
      <span style="--bar-height:${(day.received / maxTick) * 100}%" class="admin-chart-received"></span>
      <span style="--bar-height:${(day.closed / maxTick) * 100}%" class="admin-chart-closed"></span>
    </div><small>${dateLabel(day.date)}</small>
  </div>`).join('');
  const units = report.departments.map((department) => `<li>
    <span class="admin-department-name">${departmentMark(department, 18)}<strong>${esc(department.name)}</strong></span>
    <dl><div><dt>Recebidos</dt><dd>${department.received}</dd></div><div><dt>Encerrados</dt><dd>${department.closed}</dd></div>
      <div><dt>Em curso</dt><dd>${department.active}</dd></div>
      ${showQueue ? `<div><dt>Na fila</dt><dd>${department.queued - department.observed}</dd></div>` : ''}
      ${observing ? `<div><dt>Em observação</dt><dd>${department.observed}</dd></div>` : ''}</dl>
  </li>`).join('');
  const avg = report.avgFirstResponseMinutes;
  const number = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 1 });
  const legend = `<div class="admin-chart-legend">
    <span><i class="admin-dot admin-chart-received"></i> Recebidos</span>
    <span><i class="admin-dot admin-chart-closed"></i> Encerrados</span>
  </div>`;
  const daily = report.daily.map((day) => [dateLabel(day.date), day.received, day.closed]);
  return adminHeader('Relatórios', 'Volume de atendimento e tempo de resposta',
    `<select class="btn btn-secondary" data-action="report-range" aria-label="Período do relatório">${selectOptions([['7', 'Últimos 7 dias'], ['14', 'Últimos 14 dias'], ['30', 'Últimos 30 dias']], String(reportDays))}</select>${button('Exportar CSV', 'download', 'data-action="export-operations"', true)}`) +
    stats([
      ['Recebidos', report.received, 'Conversas abertas no período', 'inbox-received', 'blue'],
      ['Encerrados', report.closed, 'Conversas concluídas no período', 'check-circle', 'jade'],
      ['Primeira resposta', avg == null ? '—' : `${number.format(avg)} min`, 'Tempo médio até o retorno', 'timer', 'violet'],
      ['Dentro da meta', report.slaPercent == null ? '—' : `${number.format(report.slaPercent)}%`, `Meta de ${state.settings.slaMinutes} min`, 'activity', 'sand'],
    ]) +
    `<div class="admin-report-layout">${panel('Conversas por dia', '',
      `<div class="admin-chart-frame">
        <div class="admin-chart-axis" aria-hidden="true">${ticks}</div>
        <div class="admin-report-chart${reportDays > 14 ? ' admin-report-chart-dense' : ''}">${bars}</div>
      </div><details class="admin-report-details"><summary>Ver dados por dia</summary>
        ${table(['Dia', 'Recebidos', 'Encerrados'], daily, 'Nenhum dado para o período.')}
      </details>`, legend)}
    ${panel('Por departamento', observing ? 'Volume no período e entradas em observação.' : 'Volume no período e fila atual.',
      units ? `<ul class="admin-report-units">${units}</ul>`
        : emptyState('building', 'Nenhum departamento disponível'), '', 'units')}</div>`;
}

const deviceSteps = [
  ['Abra o WhatsApp Business', 'Use o celular do número de atendimento.'],
  ['Toque em Aparelhos conectados', 'No menu do WhatsApp, escolha Conectar um aparelho.'],
  ['Escaneie o QR Code', 'Aponte a câmera do WhatsApp para o código exibido nesta tela.'],
];

function whatsapp(state) {
  const channel = state.whatsapp ?? {};
  if (channel.transport !== 'device') return cloudWhatsApp(state, channel);
  const device = state.integrations?.device ?? {};
  const connected = device.status === 'connected';
  const observe = channel.mode === 'observe';
  const status = connected ? 'Aparelho vinculado' : 'Aguardando pareamento';
  return `<header class="page-head admin-whatsapp-connect whatsapp-link-card">
      <h1 class="sr-only">WhatsApp Business</h1>
      <div class="admin-whatsapp-identity">${visualMark('qr', 'jade', 30)}<div><h2 id="whatsapp-link-title">Conectar por QR Code</h2><p>Vincule a central em Aparelhos conectados no WhatsApp Business do hospital.</p></div></div>
      <div class="admin-whatsapp-connect-action"><div class="whatsapp-link-buttons">${connected ? badge('Conectado', 'green') : `<button class="btn btn-primary" type="button" data-action="device-connect"${device.configured ? '' : ' disabled'}>${icon('qr', 17)} Gerar QR Code</button>`}</div>${device.configured ? '' : '<p>Aguardando ativação do pareamento no servidor.</p>'}</div>
    </header>` +
    `<div class="admin-settings">
      ${panel('Canal principal', '', `<div class="admin-form">
        <div class="admin-connection"><span class="admin-connection-symbol">${icon('whatsapp', 24)}</span>
          <div><h3>WhatsApp do hospital</h3><p>${status}</p></div>
          ${badge(connected && observe ? 'Em observação' : connected ? 'Disponível' : 'Desconectado', connected && observe ? 'amber' : connected ? 'green' : 'gray')}
        </div>
        <dl class="admin-info-list">
          <div><dt>Número conectado</dt><dd>${esc(device.phone || 'Aguardando conexão')}</dd></div>
          <div><dt>Respostas pela central</dt><dd>${!connected ? 'Aguardando conexão' : observe ? 'Pausadas durante a validação' : 'Disponíveis'}</dd></div>
        </dl>
      </div>`)}
      ${guide('No celular do hospital', 'phone-check', deviceSteps)}
    </div>`;
}

function cloudWhatsApp(state, channel) {
  const observed = channel.mode === 'observe';
  const sending = channel.configured && !observed;
  const automatic = sending && channel.automaticIntakeReplies !== false;
  const method = state.automationCapabilities?.intakeRouting;
  const smart = method === 'deepseek' || method === 'rules';
  const destination = state.departments.find(item => item.id === state.flow?.fallbackDepartmentId)?.name ?? 'fila padrão';
  const metrics = [
    ['inbox', 'Recebimento', channel.connected ? 'Confirmado' : channel.configured ? 'Aguardando mensagem' : 'Sem conexão',
      channel.connected ? 'green' : 'gray',
      channel.lastInboundAt ? `Última entrada em ${fmtDate(channel.lastInboundAt)}` : 'As mensagens entram pela API oficial.'],
    ['send', 'Respostas da equipe', sending ? 'Habilitadas' : 'Pausadas', sending ? 'green' : 'amber',
      sending ? 'Responda pela Caixa de entrada dentro da janela de atendimento.' : 'O painel pode receber mensagens em modo de observação.'],
    ['sparkles', 'Triagem inicial', method === 'deepseek' ? 'DeepSeek' : method === 'rules' ? 'Palavras-chave' : 'Menu e fila padrão',
      sending && smart ? 'green' : 'gray',
      sending && smart ? 'Identifica o assunto e encaminha novas conversas.' : 'O administrador pode testar frases e conferir o setor.'],
  ];
  return `<section class="wa-overview" aria-label="WhatsApp Business">
    <header class="wa-channel-header">
      ${visualMark('whatsapp', 'jade', 25)}
      <div class="wa-channel-heading"><p>Meta · Cloud API</p><h1>WhatsApp do hospital</h1>
        <div class="wa-channel-number">${esc(channel.displayPhone || state.integrations?.meta?.displayPhoneNumber || 'Número de atendimento')}</div></div>
      ${channel.connected ? badge(observed ? 'Em observação' : 'Conectado', observed ? 'amber' : 'green')
        : badge(channel.configured ? 'Configurado' : 'Não configurado', 'gray')}
    </header>
    <div class="wa-channel-metrics">${metrics.map(([glyph, title, value, tone, detail]) => `
      <article class="wa-channel-metric"><div class="wa-metric-heading">${visualMark(glyph, tone === 'amber' ? 'sand' : 'jade', 19)}<h2>${esc(title)}</h2></div>
        ${badge(value, tone)}<p>${esc(detail)}</p></article>`).join('')}</div>
    <section class="wa-channel-workflow">
      <div><h2>Pré-atendimento pelo WhatsApp</h2>
        <p>${automatic ? 'As mensagens iniciais e o menu são enviados pela Meta.'
          : `Envios automáticos pausados. Mensagens sem destino claro entram em ${esc(destination)}.`}</p></div>
      <div class="wa-channel-actions">
        <button type="button" class="btn btn-secondary" data-page="automation">${icon('sparkles', 16)} Testar encaminhamento</button>
        <button type="button" class="btn btn-primary" data-page="inbox">${icon('inbox', 16)} Abrir caixa de entrada</button>
      </div>
    </section>
  </section>`;
}

const preferenceTabs = [
  { id: 'routing', label: 'Distribuição', icon: 'flow', tone: 'indigo', title: 'Distribuição de conversas', description: 'Escolha como a fila encaminha novas conversas à equipe.' },
  { id: 'response', label: 'Tempo de resposta', icon: 'timer', tone: 'sand', title: 'Meta de primeira resposta', description: 'Defina o prazo que os relatórios usam para medir a primeira resposta da equipe.' },
  { id: 'criteria', label: 'Critérios da fila', icon: 'list-checks', tone: 'jade', title: 'Como a fila distribui conversas', description: 'A ordem que a central segue a cada nova atribuição.' },
];

function preferenceEditor(kind, fields, saveLabel) {
  return `<form class="preferences-editor" data-form="${kind}">${fields}
    <div class="preferences-actions"><button type="submit" class="btn btn-primary">${icon('check', 16)} ${saveLabel}</button></div>
  </form>`;
}

function settings({ settings }, { settingsTab }) {
  const oneAtATime = settings.routing === 'fifo';
  const routingOptions = [
    ['least_load', 'Menor carga', 'Prioriza quem tem menos conversas e ainda tem vaga.', 'activity'],
    ['fifo', 'Uma por vez', 'Só encaminha outra conversa quando o atendente fica livre.', 'inbox'],
  ];
  const routing = preferenceEditor('settings', `<fieldset class="preferences-modes"><legend>Modo de distribuição</legend>
    <div class="preferences-mode-grid">${routingOptions.map(([value, label, description, glyph]) => `<label class="preferences-choice">
      <input type="radio" name="routing" value="${value}"${settings.routing === value ? ' checked' : ''} required>
      ${visualMark(glyph, 'indigo', 18)}<span><strong>${label}</strong><small>${description}</small></span>
    </label>`).join('')}</div></fieldset>
    <label class="preferences-field" data-routing-capacity${oneAtATime ? ' hidden' : ''}>
      <span><strong>Limite por atendente</strong><small>Teto de conversas simultâneas. Limites individuais menores têm prioridade.</small></span>
      <input type="number" name="capacity" min="1" max="20" required value="${esc(settings.capacity)}"${oneAtATime ? ' disabled' : ''}>
    </label>`, 'Salvar distribuição');
  const response = preferenceEditor('settings-sla', `<label class="preferences-field">
      <span><strong>Prazo para responder</strong><small>Defina entre 1 e 120 minutos.</small></span>
      <span class="preferences-field-unit"><input type="number" name="slaMinutes" min="1" max="120" required value="${esc(settings.slaMinutes)}"><span>min</span></span>
    </label>`, 'Salvar meta');
  const criteria = `<ol class="preferences-criteria">${[
    ['users', 'Departamento e disponibilidade', 'A conversa só pode ser atribuída a quem está online e disponível no departamento.'],
    ['activity', 'Carga de atendimento', 'Entre os atendentes com vaga, a central escolhe quem tem menos conversas abertas.'],
    ['clock', 'Ordem de chegada', 'Quando surge uma vaga, a conversa mais antiga da fila do departamento tem prioridade.'],
  ].map(([glyph, title, description]) => `<li>${visualMark(glyph, 'jade', 20)}<div><h3>${title}</h3><p>${description}</p></div></li>`).join('')}</ol>`;
  const selected = preferenceTabs.some(tab => tab.id === settingsTab) ? settingsTab : 'routing';
  return `<h1 class="sr-only">Preferências</h1>
    <div class="preferences-toolbar">
      <div class="preferences-tabs" role="tablist" aria-label="Áreas de preferências">${preferenceTabs.map(({ id, label, icon: glyph }) => `
        <button type="button" id="preference-tab-${id}" role="tab" aria-controls="preference-panel-${id}" aria-selected="${selected === id}" tabindex="${selected === id ? 0 : -1}" data-action="settings-tab" data-id="${id}">${icon(glyph, 17)}<span>${label}</span></button>`).join('')}</div>
      <button class="btn btn-secondary preferences-audit" type="button" data-page="audit">${icon('audit', 16)} Auditoria</button>
    </div>
    ${preferenceTabs.map(({ id, title, description, icon: glyph, tone }, index) => `<section id="preference-panel-${id}" class="panel preferences-panel" role="tabpanel" aria-labelledby="preference-tab-${id}"${id === 'criteria' ? ' tabindex="0"' : ''}${selected !== id ? ' hidden' : ''}>
      <header class="preferences-card-head" data-tone="${tone}">${visualMark(glyph, tone, 26)}<div><h2>${title}</h2><p>${description}</p></div></header>
      ${[routing, response, criteria][index]}
    </section>`).join('')}`;
}

function audit(state, { filters }) {
  const users = new Map(state.users.map((user) => [user.id, user]));
  const days = Number(filters.period);
  const since = [7, 30, 90].includes(days) ? Date.now() - days * 86_400_000 : 0;
  const events = state.audit.map((entry) => ({
    ...entry, user: users.get(entry.actorId), timestamp: Date.parse(entry.at),
  })).filter((entry) => (!since || entry.timestamp >= since)
    && matchesSearch(filters.query, [entry.description, entry.user?.name ?? 'Sistema', entry.user?.email]))
    .sort((a, b) => b.timestamp - a.timestamp);
  const dayGroups = new Map();
  for (const event of events) {
    const day = Number.isFinite(event.timestamp) ? auditDay.format(event.timestamp) : 'Data indisponível';
    if (!dayGroups.has(day)) dayGroups.set(day, []);
    dayGroups.get(day).push(event);
  }
  const groups = [...dayGroups].map(([day, entries]) => `<section class="admin-audit-day">
    <h3>${esc(day)}</h3>
    <ol>${entries.map((entry) => `<li class="admin-audit-event">
      <time datetime="${esc(entry.at)}">${Number.isFinite(entry.timestamp) ? auditHour.format(entry.timestamp) : '—'}</time>
      <span class="admin-audit-marker">${icon(entry.user ? 'user' : 'settings', 14)}</span>
      <div><p>${esc(entry.description)}</p><small>${esc(entry.user?.name ?? 'Sistema')}</small></div>
    </li>`).join('')}</ol>
  </section>`).join('');
  const count = resultCount(events.length, state.audit.length, 'evento', 'eventos');
  const controls = [filterSearch('Buscar evento', 'Ação ou responsável', filters.query),
    filterSelect('period', 'Período', [['', 'Todo o histórico'], ['7', 'Últimos 7 dias'], ['30', 'Últimos 30 dias'], ['90', 'Últimos 90 dias']], filters.period)];
  const contents = groups ? `<div class="admin-audit-timeline">${groups}</div>`
    : state.audit.length ? filteredEmpty('audit', 'Nenhum evento encontrado')
      : emptyState('audit', 'Nenhum evento registrado', 'O histórico será preenchido conforme a equipe usa a central.');
  return adminHeader('Auditoria', 'Histórico de acessos e ações da equipe') +
    `<div class="admin-audit-layout">
      <aside class="admin-audit-controls">${filterToolbar(controls, count)}</aside>
      <section class="admin-register" aria-label="Eventos registrados">${filterResults(count, contents)}</section>
    </div>`;
}

const adminPages = {
  team: ['manageUsers', team],
  roles: ['manageUsers', permissions],
  departments: ['manageDepartments', departments],
  flow: ['manageFlow', flow],
  categories: ['manageCategories', categories],
  leads: ['viewLeads', leads],
  reports: ['viewReports', reports],
  whatsapp: ['manageSettings', whatsapp],
  settings: ['manageSettings', settings],
  audit: ['viewAudit', audit],
};

export function renderAdmin(page, state, { reportDays = 7, filters = {}, settingsTab } = {}) {
  const route = adminPages[page];
  if (!route) return '';
  const [permission, render] = route;
  const content = can(state, permission) ? render(state, { reportDays, filters, settingsTab })
    : adminHeader('Acesso restrito', 'Este perfil não tem acesso a esta área.');
  return `<div class="lente-admin lente-admin-${esc(page)}">${content}</div>`;
}

function modal(title, description, content) {
  return `<div class="dialog-head admin-dialog-head"><div><h2>${title}</h2><p>${description}</p></div>
    <button type="button" class="btn btn-secondary admin-icon-btn" data-action="close-modal" aria-label="Fechar janela">${icon('x', 18)}</button>
  </div>${content}`;
}

function userModal(state, id) {
  const user = state.users.find((candidate) => candidate.id === id);
  const edit = Boolean(user);
  const checkboxes = state.departments.map((department) => `<label class="admin-check">
    <input name="departmentIds" type="checkbox" value="${esc(department.id)}"${user?.departmentIds.includes(department.id) ? ' checked' : (department.active ? '' : ' disabled')}>
    <span>${esc(department.name)}${department.active ? '' : ' (inativo)'}</span>
  </label>`).join('');
  const production = state.mode === 'production';
  const lockedEmail = production && edit;
  const fields = [
    ['Identificação', `<div class="form-grid">
      ${field('Nome completo', `<input name="name" autocomplete="name" required maxlength="100" value="${esc(user?.name ?? '')}">`)}
      ${field('E-mail de acesso', `<input name="email" type="email" autocomplete="email" required maxlength="254" value="${esc(user?.email ?? '')}"${lockedEmail ? ' readonly' : ''}>`, lockedEmail ? 'O e-mail identifica o login.' : '')}
      ${production && !edit ? field('Senha inicial', '<input name="initialPassword" type="password" autocomplete="new-password" minlength="12" maxlength="128" required>', 'A pessoa deverá trocar a senha no primeiro acesso.') : ''}
    </div>`],
    ['Perfil e departamentos', `<div class="form-grid">
      ${field('Perfil', `<select name="role" required>${selectOptions(roleOptions, user?.role ?? 'agent')}</select>`)}
      ${field('Acesso à plataforma', `<select name="active">${selectOptions(yesNo, String(user?.active ?? true))}</select>`)}
    </div>
    <fieldset class="admin-checklist"><legend>Departamentos</legend>${checkboxes || '<p>Nenhum departamento disponível.</p>'}</fieldset>
    <label class="admin-check"><input name="receptionBackup" type="checkbox"${user?.receptionBackup ? ' checked' : ''}>
      <span>Apoio à Recepção</span></label>
    <p class="process-field-hint">Atendentes com apoio podem assumir a fila da Recepção manualmente.</p>`],
    ['Disponibilidade e capacidade', `<div class="form-grid">
      ${field('Presença', `<select name="status" required>${selectOptions(presenceOptions, user?.status ?? 'offline')}</select>`)}
      ${field('Capacidade simultânea', `<input name="capacity" type="number" min="1" max="20" placeholder="${state.settings.capacity}" value="${user?.capacity ?? ''}">`, 'Novos usuários recebem o limite do hospital como valor inicial.')}
    </div>`],
  ];
  return modal(edit ? 'Editar usuário' : 'Novo usuário', 'Configure o perfil, a presença e a área de atuação.',
    wizardForm('user', fields, edit ? 'Salvar alterações' : 'Criar usuário', { id: user?.id }));
}

function departmentModal(state, id) {
  const department = state.departments.find((candidate) => candidate.id === id);
  const dependencies = department ? departmentDependencies(state, department.id) : [];
  const dependencyCard = dependencies.length ? `<div class="process-dependencies"><h4>${icon('building', 18)} Vínculos do departamento</h4><p>Antes de desativar, resolva estes vínculos:</p><ul>${dependencies.map(item => `<li><strong>${item.count}</strong><span>${esc(item.label)}</span></li>`).join('')}</ul></div>` : '';
  const fields = [
    ['Identificação', `${field('Nome do departamento', `<input name="name" required maxlength="80" value="${esc(department?.name ?? '')}">`)}
      ${field('Descrição', `<textarea name="description" rows="3" maxlength="300">${esc(department?.description ?? '')}</textarea>`)}`],
    ['Cor e status', `<div class="form-grid">
      ${field('Cor de identificação', `<input name="color" type="color" value="${colorValue(department?.color)}">`)}
      ${field('Status', `<select name="active">${selectOptions(yesNo, String(department?.active ?? true))}</select>`)}
    </div>${dependencyCard}`],
  ];
  return modal(department ? 'Editar departamento' : 'Novo departamento', 'Configure a identificação da fila de atendimento.',
    wizardForm('department', fields, department ? 'Salvar alterações' : 'Criar departamento', { id: department?.id }));
}

function categoryModal(state, id) {
  const category = state.categories.find((candidate) => candidate.id === id);
  const fields = [
    ['Identificação', field('Nome do motivo', `<input name="name" required maxlength="80" value="${esc(category?.name ?? '')}">`)],
    ['Destino e status', `${field('Departamento para acompanhamento', `<select name="leadDepartmentId">${departmentOptions(state, category?.leadDepartmentId, 'Apenas classificar o atendimento')}</select>`, 'Com um destino selecionado, o encerramento gera um lead para a equipe.')}
      ${field('Status', `<select name="active">${selectOptions(yesNo, String(category?.active ?? true))}</select>`)}`],
  ];
  return modal(category ? 'Editar motivo' : 'Novo motivo', 'Classifique conversas e encaminhe contatos conforme o contexto.',
    wizardForm('category', fields, category ? 'Salvar alterações' : 'Criar motivo', { id: category?.id }));
}

export function renderLeadTransferOutcome(state, departmentId) {
  const department = state.departments.find(item => item.id === departmentId && item.active);
  if (!department) return '<p class="process-outcome-hint">Escolha o destino na etapa anterior.</p>';
  return `<div class="process-outcome"><span class="process-outcome-icon">${icon('funnel', 21)}</span><div><strong>Acompanhamento por ${esc(department.name)}</strong><p>A etapa do lead será mantida. Este encaminhamento não transfere a conversa nem envia mensagens ao contato.</p></div></div>`;
}

function leadTransferModal(state, id) {
  const lead = getVisibleLeads(state).find(item => item.id === id && ['new', 'in_progress'].includes(item.status));
  if (!lead) return '';
  const actor = state.users.find(item => item.id === state.currentUserId);
  const destinations = state.departments.filter(item => item.active && item.id !== lead.departmentId && (actor.role === 'admin' || actor.departmentIds.includes(item.id)));
  return modal('Encaminhar lead', 'Defina a equipe que continuará o acompanhamento.', wizardForm('reassignLead', [
    ['Equipe de destino', `<input type="hidden" name="expectedDepartmentId" value="${esc(lead.departmentId)}"><p class="automation-review-person">${icon('user', 18)}<strong>${esc(lead.name)}</strong></p>${field('Departamento', `<select name="departmentId" required>${selectOptions([['', 'Escolha um departamento'], ...destinations.map(item => [item.id, item.name])], '')}</select>`)}${destinations.length ? '' : '<p class="process-field-hint">Não há outro departamento ativo disponível para o seu perfil.</p>'}`],
    ['Contexto e confirmação', `<div data-lead-transfer-outcome>${renderLeadTransferOutcome(state)}</div>${field('Contexto para acompanhamento (opcional)', '<textarea name="notes" rows="3" maxlength="500" placeholder="Informe a próxima ação esperada da equipe."></textarea>', 'Registro interno. Não inclua informações clínicas desnecessárias.')}`],
  ], 'Confirmar encaminhamento', { id: lead.id }));
}

function flowPreview(state) {
  const items = state.flow.options.map((option, index) => `<li>
    <span class="admin-step">${index + 1}</span>
    <div><strong>${esc(option.label)}</strong><span>${esc(departmentName(state, option.departmentId))}</span></div>
  </li>`).join('');
  return modal('Prévia do pré-atendimento', 'Veja a mensagem inicial e os destinos do menu salvo.', `<div class="dialog-body admin-form">
    <div class="admin-chat-preview"><p>${esc(state.flow.welcome)}</p><ul>${items}</ul></div>
    <p class="admin-muted">Destino padrão: <strong>${esc(departmentName(state, state.flow.fallbackDepartmentId))}</strong></p>
    <div class="dialog-foot admin-form-footer"><button type="button" class="btn btn-primary" data-action="close-modal">Concluir</button></div>
  </div>`);
}

function whatsappSetup(state) {
  return modal('Conectar o WhatsApp Business', 'Escaneie com o WhatsApp Business do número de atendimento.', `<div class="dialog-body admin-form">
    <div class="device-pairing">
      <div class="device-qr-frame"><span data-device-placeholder>${icon('qr', 36)}</span><img data-device-qr alt="QR Code para conectar o WhatsApp Business" width="232" height="232" hidden></div>
      <ol class="admin-steps">${deviceSteps.map(([title, body]) => `<li><strong>${esc(title)}</strong><span>${esc(body)}</span></li>`).join('')}</ol>
    </div>
    <p class="admin-connection-pending" role="status" data-device-progress>Preparando o QR Code…</p>
    <div class="dialog-foot admin-form-footer">
      <button type="button" class="btn btn-secondary" data-action="close-modal">Fechar</button>
      <button type="button" class="btn btn-primary" data-action="device-connect" hidden>${icon('qr', 17)} Gerar novo QR Code</button>
    </div>
  </div>`);
}

const dialogs = {
  user: ['manageUsers', userModal],
  department: ['manageDepartments', departmentModal],
  category: ['manageCategories', categoryModal],
  'lead-transfer': ['viewLeads', leadTransferModal],
  'flow-preview': ['manageFlow', flowPreview],
  'whatsapp-setup': ['manageSettings', whatsappSetup],
};

export function renderAdminModal(name, state, id) {
  const route = dialogs[name];
  if (!route || !can(state, route[0])) return '';
  return route[1](state, id);
}
