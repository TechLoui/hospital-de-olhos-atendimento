import { can, getMetrics, getVisibleLeads } from './operations.js';
import { avatar, badge, esc, fmtDate, icon, selectOptions, wizardForm } from './ui.js';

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
const adminGlyphs = {
  team: 'users', roles: 'shield', departments: 'building', flow: 'flow', categories: 'tag',
  leads: 'leads', reports: 'chart', whatsapp: 'whatsapp', settings: 'settings', audit: 'audit',
};
const auditDay = new Intl.DateTimeFormat('pt-BR', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'America/Sao_Paulo' });
const auditHour = new Intl.DateTimeFormat('pt-BR', { hour: '2-digit', minute: '2-digit', timeZone: 'America/Sao_Paulo' });

function button(label, glyph, attributes, primary = false) {
  return `<button type="button" class="btn ${primary ? 'btn-primary' : 'btn-secondary'}" ${attributes}>${icon(glyph, 16)} ${label}</button>`;
}

function modalButton(label, glyph, name, id = '', primary = false) {
  return button(label, glyph, `data-action="modal" data-modal="${name}"${id ? ` data-id="${esc(id)}"` : ''}`, primary);
}

function adminHeader(title, description, actions = '') {
  return `<header class="page-head admin-header reveal">
    <div class="admin-header-copy">
      <h1>${esc(title)}</h1>
      <p class="page-description">${esc(description)}</p>
    </div>
    ${actions ? `<div class="page-actions">${actions}</div>` : ''}
  </header>`;
}

function panel(title, description, content, action = '', kind = '') {
  return `<section class="panel admin-section reveal${kind ? ` admin-section-${kind}` : ''}">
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
    <thead role="rowgroup"><tr role="row">${headers.map((label) => `<th scope="col" role="columnheader">${label}</th>`).join('')}</tr></thead>
    <tbody role="rowgroup">${rows.map((cells) => `<tr role="row">${cells.map((cell, index) =>
      `<td role="cell" data-column="${esc(headers[index])}">${cell}</td>`).join('')}</tr>`).join('')}</tbody>
  </table></div>`;
}

function person(name, detail, photo) {
  return `<div class="admin-person">${avatar(name, 34, photo)}<div><strong>${esc(name)}</strong>${detail ? `<small>${esc(detail)}</small>` : ''}</div></div>`;
}

function emptyState(glyph, title, description = '', action = '') {
  return `<div class="admin-empty empty-state">
    <span class="admin-empty-art">${icon(glyph, 23)}</span>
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
    <span>${label}</span>
    <span class="admin-filter-input">${icon('search', 17)}<input type="search" data-admin-filter="query"
      value="${esc(value ?? '')}" placeholder="${esc(placeholder)}" autocomplete="off" maxlength="150"></span>
  </label>`;
}

function filterSelect(key, label, options, value) {
  return `<label class="admin-filter-field"><span>${label}</span><select data-admin-filter="${key}">
    ${selectOptions(options, value ?? '')}</select></label>`;
}

function filterDepartments(state, selected) {
  return filterSelect('department', 'Departamento', [['', 'Todos'], ...state.departments.map(({ id, name }) => [id, name])], selected);
}

function filterToolbar(controls, status) {
  return `<div class="admin-filter-toolbar" role="group" aria-label="Filtros">
    <div class="admin-filter-controls">${controls}</div>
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
  return `<div class="stat-grid admin-stat-grid">${values.map(([label, value, description, glyph, tone = 'blue']) => `
    <section class="panel admin-stat reveal" data-tone="${tone}">
      <div class="admin-stat-copy">
        <p>${label}</p><strong>${value}</strong><small>${description}</small>
      </div>
      <span class="admin-metric-art">${icon(glyph, 21)}</span>
    </section>`).join('')}</div>`;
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
    const departments = user.departmentIds.map((id) => departmentName(state, id)).join(', ');
    return [
      person(user.name, user.email, user.avatarUrl),
      badge(...roles[user.role].slice(0, 2)),
      esc(departments || (user.role === 'admin' ? 'Todos os departamentos' : '—')),
      user.active ? badge(...presence[user.status]) : badge('Acesso suspenso', 'red'),
      user.role === 'admin' ? '—' : effectiveCapacity(state, user),
      modalButton('Editar', 'edit', 'user', user.id),
    ];
  });
  const count = resultCount(filtered.length, state.users.length, 'pessoa', 'pessoas');
  const controls = filterSearch('Buscar pessoa', 'Nome ou e-mail', filters.query)
    + filterSelect('role', 'Perfil', [['', 'Todos os perfis'], ...roleOptions], filters.role)
    + filterDepartments(state, filters.department)
    + filterSelect('status', 'Presença', [['', 'Qualquer presença'], ...presenceOptions, ['suspended', 'Acesso suspenso']], filters.status);
  const contents = rows.length ? table(['Nome', 'Perfil', 'Departamentos', 'Presença', 'Capacidade', 'Ações'], rows)
    : state.users.length ? filteredEmpty('users', 'Nenhuma pessoa encontrada')
      : emptyState('users', 'Nenhuma pessoa cadastrada', 'Cadastre a primeira pessoa para configurar seu acesso.',
        modalButton('Novo usuário', 'plus', 'user', '', true));
  const available = state.users.filter((user) => user.active && user.status === 'available').length;
  return adminHeader('Usuários e equipe', 'Gerencie os acessos, os departamentos e a capacidade de atendimento de cada pessoa.',
    modalButton('Novo usuário', 'plus', 'user', '', true)) +
    panel('Equipe cadastrada', `${available} ${available === 1 ? 'pessoa disponível' : 'pessoas disponíveis'} agora.`,
      filterToolbar(controls, count) + filterResults(count, contents),
      button('Perfis e permissões', 'shield', 'data-page="roles"'), 'records');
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
  const cards = Object.values(roles).map(([label, tone, glyph, description]) => `<section class="panel admin-role reveal" data-tone="${tone}">
    <div class="admin-role-heading"><span class="admin-role-art">${icon(glyph, 20)}</span><h2>${label}</h2></div>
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
    return `<section class="panel admin-department" style="--department-color:${colorValue(department.color)}">
      <div class="admin-department-top">
        <span class="admin-department-symbol">${icon('building', 20)}</span>
        <div class="admin-department-title"><h2>${esc(department.name)}</h2><p>${esc(department.description || 'Departamento de atendimento')}</p></div>
        ${department.active ? badge('Ativo', 'green') : badge('Inativo', 'gray')}
      </div>
      <dl class="admin-department-counts">
        <div><dt>Pessoas</dt><dd>${members}</dd></div>
        <div><dt>Em atendimento</dt><dd>${active}</dd></div>
        <div><dt>Na fila</dt><dd>${queued}</dd></div>
      </dl>
      <div class="admin-department-action">${modalButton('Editar departamento', 'edit', 'department', department.id)}</div>
    </section>`;
  });
  const count = resultCount(filtered.length, state.departments.length, 'departamento', 'departamentos');
  const controls = filterSearch('Buscar departamento', 'Nome ou descrição', filters.query)
    + filterSelect('status', 'Status', [['', 'Todos os status'], ['active', 'Ativos'], ['inactive', 'Inativos']], filters.status);
  const contents = cards.length ? `<div class="admin-departments">${cards.join('')}</div>`
    : `<div class="panel">${state.departments.length ? filteredEmpty('building', 'Nenhum departamento encontrado')
      : emptyState('building', 'Nenhum departamento cadastrado', 'Crie um departamento para organizar sua primeira fila.',
        modalButton('Novo departamento', 'plus', 'department', '', true))}</div>`;
  return adminHeader('Departamentos', 'Organize a equipe por área e acompanhe as filas de cada departamento.',
    modalButton('Novo departamento', 'plus', 'department', '', true)) +
    `<div class="panel admin-standalone-toolbar">${filterToolbar(controls, count)}</div>${filterResults(count, contents)}`;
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
  return adminHeader('Pré-atendimento', 'Monte o menu inicial do WhatsApp e direcione cada contato para a equipe certa.',
    modalButton('Ver fluxo salvo', 'eye', 'flow-preview')) +
    `<div class="admin-settings">${panel('Fluxo de entrada', 'Personalize as mensagens e a distribuição por departamento.', fields)}
      ${panel('Menu salvo', 'Mensagem e destinos em uso.', preview, '', 'preview')}
    </div>`;
}

function categories(state) {
  const rows = state.categories.map((category) => `<li class="admin-category-row">
    <span class="admin-row-icon">${icon('tag', 17)}</span>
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
    return (!filters.status || lead.status === filters.status)
      && (!filters.department || lead.departmentId === filters.department)
      && matchesSearch(filters.query, [lead.name, category, departmentName(state, lead.departmentId), lead.conversationId]);
  });
}

function leads(state, { filters }) {
  const visible = getVisibleLeads(state);
  const filtered = getAdminLeadResults(state, filters);
  const rows = filtered.map((lead) => {
    const name = state.categories.find((category) => category.id === lead.categoryId)?.name ?? '—';
    return [
      person(lead.name),
      esc(name),
      esc(departmentName(state, lead.departmentId)),
      badge(...leadStatus[lead.status]),
      `<time datetime="${esc(lead.createdAt)}">${fmtDate(lead.createdAt)}</time>`,
      `<form class="admin-inline-form" data-form="lead">
        <input name="id" type="hidden" value="${esc(lead.id)}">
        <select name="status" aria-label="Novo status para ${esc(lead.name)}">${selectOptions(leadOptions, lead.status)}</select>
        <button type="submit" class="btn btn-secondary" aria-label="Atualizar lead de ${esc(lead.name)}">Salvar</button>
      </form>`,
    ];
  });
  const count = resultCount(filtered.length, visible.length, 'lead', 'leads');
  const controls = filterSearch('Buscar lead', 'Contato, motivo ou destino', filters.query)
    + filterSelect('status', 'Etapa', [['', 'Todas as etapas'], ...leadOptions], filters.status)
    + filterDepartments(state, filters.department);
  const contents = rows.length ? table(['Contato', 'Motivo', 'Destino', 'Status', 'Recebido em', 'Atualizar status'], rows)
    : visible.length ? filteredEmpty('leads', 'Nenhum lead encontrado')
      : emptyState('leads', 'Nenhum lead encaminhado', 'Os contatos aparecerão aqui quando um atendimento for encerrado com um motivo que gera lead.');
  return adminHeader('Leads', 'Acompanhe os contatos encaminhados a partir dos motivos de encerramento.',
    visible.length ? button('Exportar CSV', 'download', 'data-action="export-leads"') : '') +
    panel('Encaminhamentos', 'Atualize o status à medida que cada contato avança.',
      filterToolbar(controls, count) + filterResults(count, contents),
      sectionSummary([['novos', visible.filter((lead) => lead.status === 'new').length],
        ['em andamento', visible.filter((lead) => lead.status === 'in_progress').length],
        ['convertidos', visible.filter((lead) => lead.status === 'converted').length]]), 'records');
}

function dateLabel(date) {
  const [, month, day] = date.split('-');
  return `${day}/${month}`;
}

function reports(state, { reportDays }) {
  const report = getMetrics(state, reportDays);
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
  const rows = report.departments.map((department) => [
    `<span class="admin-department-name"><i class="admin-dot" style="background:${colorValue(department.color)}"></i><strong>${esc(department.name)}</strong></span>`,
    department.received, department.active, department.queued, department.closed,
  ]);
  const avg = report.avgFirstResponseMinutes;
  const number = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 1 });
  const legend = `<div class="admin-chart-legend">
    <span><i class="admin-dot admin-chart-received"></i> Recebidos</span>
    <span><i class="admin-dot admin-chart-closed"></i> Encerrados</span>
  </div>`;
  const daily = report.daily.map((day) => [dateLabel(day.date), day.received, day.closed]);
  return adminHeader('Relatórios', 'Acompanhe o volume de conversas, o tempo de resposta e a distribuição por departamento.',
    `<select class="btn btn-secondary" data-action="report-range" aria-label="Período do relatório">${selectOptions([['7', 'Últimos 7 dias'], ['14', 'Últimos 14 dias'], ['30', 'Últimos 30 dias']], String(reportDays))}</select>`) +
    stats([
      ['Recebidos', report.received, 'Conversas recebidas no período', 'inbox'],
      ['Encerrados', report.closed, 'Conversas concluídas no período', 'check-circle', 'green'],
      ['Primeira resposta', avg == null ? '—' : `${number.format(avg)} min`, 'Tempo médio até o primeiro retorno', 'clock', 'amber'],
      ['Dentro do SLA', report.slaPercent == null ? '—' : `${number.format(report.slaPercent)}%`, `Meta de ${state.settings.slaMinutes} min para responder`, 'activity', 'purple'],
    ]) +
    panel('Volume de atendimento', 'Conversas recebidas e encerradas por dia.',
      `<div class="admin-chart-frame">
        <div class="admin-chart-axis" aria-hidden="true">${ticks}</div>
        <div class="admin-report-chart${reportDays > 14 ? ' admin-report-chart-dense' : ''}">${bars}</div>
      </div><details class="admin-report-details"><summary>Ver dados por dia</summary>
        ${table(['Dia', 'Recebidos', 'Encerrados'], daily, 'Nenhum dado para o período.')}
      </details>`, legend) +
    panel('Por departamento', 'Volumes do período e situação atual das filas.',
      table(['Departamento', 'Recebidos', 'Em atendimento', 'Na fila', 'Encerrados'], rows, 'Nenhum departamento disponível neste período.'));
}

function whatsapp(state) {
  const { configured, connected } = state.whatsapp ?? {};
  const status = connected ? 'Recebimento validado' : configured ? 'Aguardando primeiro evento' : 'Aguardando configuração';
  return adminHeader('WhatsApp Business', 'Centralize as conversas do hospital em um número oficial do WhatsApp.',
    modalButton('Opções de conexão', 'link', 'whatsapp-setup', '', true)) +
    `<div class="admin-settings">
      ${panel('Canal principal', 'WhatsApp Business Platform · Meta', `<div class="admin-form">
        <div class="admin-connection"><span class="admin-connection-symbol">${icon('whatsapp', 24)}</span>
          <div><h3>WhatsApp do hospital</h3><p>${status}</p></div>
          ${badge(connected ? 'Ativo' : 'Pendente', connected ? 'green' : 'amber')}
        </div>
        <dl class="admin-info-list">
          <div><dt>Conta WhatsApp Business</dt><dd>${configured ? 'Configurada' : 'Aguardando configuração'}</dd></div>
          <div><dt>Número de atendimento</dt><dd>${configured ? 'Definido no servidor' : 'Aguardando cadastro'}</dd></div>
          <div><dt>Eventos de mensagens</dt><dd>${status}</dd></div>
        </dl>
      </div>`)}
      ${guide('Antes de conectar', 'phone-check', [
        ['Separe o número oficial', 'Use o número que receberá os contatos de todos os departamentos.'],
        ['Autorize o canal na Meta', 'Entre com a conta empresarial e siga o fluxo oficial de cadastro.'],
        ['Valide com uma mensagem de teste', 'Confirme o recebimento e o encaminhamento antes de abrir o atendimento.'],
      ])}
    </div>`;
}

function settings(state) {
  const options = [['least_load', 'Distribuir por menor carga'], ['fifo', 'Uma conversa por atendente']];
  const fields = `<form class="admin-form admin-settings-form" data-form="settings">
    <section class="admin-rule-section">
      <div class="admin-rule-heading">${icon('sliders', 18)}<div><h3>Distribuição</h3><p>Define quem recebe as novas conversas.</p></div></div>
      <div class="form-grid">
        ${field('Modo de distribuição', `<select name="routing">${selectOptions(options, state.settings.routing)}</select>`)}
        ${field('Limite por atendente', `<input type="number" name="capacity" min="1" max="20" required value="${state.settings.capacity}">`, 'Número máximo de conversas simultâneas.')}
      </div>
    </section>
    <section class="admin-rule-section">
      <div class="admin-rule-heading">${icon('timer', 18)}<div><h3>Tempo de resposta</h3><p>Define a referência de SLA para os relatórios.</p></div></div>
      ${field('Meta de primeira resposta (min)', `<input type="number" name="slaMinutes" min="1" max="120" required value="${state.settings.slaMinutes}">`)}
    </section>
    <div class="admin-rule-actions"><button type="submit" class="btn btn-primary">${icon('check', 16)} Salvar preferências</button></div>
  </form>`;
  return adminHeader('Configurações', 'Defina o limite de conversas por atendente e a meta de tempo de primeira resposta.',
    `<button class="btn btn-secondary" type="button" data-page="audit">${icon('audit', 16)} Ver auditoria</button>`) +
    `<div class="admin-settings">
      ${panel('Regras de atendimento', 'Aplicadas ao distribuir novas conversas da fila.', fields)}
      ${guide('Critérios de distribuição', 'headset', [
        ['Departamento e presença', 'Só recebe conversa quem está disponível no departamento.'],
        ['Atendente livre ou com menor carga', 'Se a regra permitir atendimentos simultâneos, o sistema considera a menor carga e a capacidade restante.'],
        ['Fila por ordem de chegada', 'Quando a equipe fica sem capacidade, a próxima vaga recebe a conversa mais antiga do departamento.'],
      ])}
    </div>`;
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
  const controls = filterSearch('Buscar evento', 'Ação ou responsável', filters.query)
    + filterSelect('period', 'Período', [['', 'Todo o histórico'], ['7', 'Últimos 7 dias'], ['30', 'Últimos 30 dias'], ['90', 'Últimos 90 dias']], filters.period);
  const contents = groups ? `<div class="admin-audit-timeline">${groups}</div>`
    : state.audit.length ? filteredEmpty('audit', 'Nenhum evento encontrado')
      : emptyState('audit', 'Nenhum evento registrado', 'O histórico será preenchido conforme a equipe usa a central.');
  return adminHeader('Auditoria', 'Consulte o histórico de alterações administrativas e ações da equipe.') +
    panel('Histórico da central', 'Eventos de acesso, distribuição e encerramento.',
      filterToolbar(controls, count) + filterResults(count, contents), '', 'records');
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

export function renderAdmin(page, state, { reportDays = 7, filters = {} } = {}) {
  const route = adminPages[page];
  if (!route) return '';
  const [permission, render] = route;
  const content = can(state, permission) ? render(state, { reportDays, filters })
    : adminHeader('Acesso restrito', 'Este perfil não tem acesso a esta área.');
  return `<div class="lente-admin lente-admin-${esc(page)}">
    <span class="admin-route-icon">${icon(adminGlyphs[page], 20)}</span>${content}
  </div>`;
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
    <fieldset class="admin-checklist"><legend>Departamentos</legend>${checkboxes || '<p>Nenhum departamento disponível.</p>'}</fieldset>`],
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
  const fields = [
    ['Identificação', `${field('Nome do departamento', `<input name="name" required maxlength="80" value="${esc(department?.name ?? '')}">`)}
      ${field('Descrição', `<textarea name="description" rows="3" maxlength="300">${esc(department?.description ?? '')}</textarea>`)}`],
    ['Cor e status', `<div class="form-grid">
      ${field('Cor de identificação', `<input name="color" type="color" value="${colorValue(department?.color)}">`)}
      ${field('Status', `<select name="active">${selectOptions(yesNo, String(department?.active ?? true))}</select>`)}
    </div>`],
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

function whatsappSetup() {
  return modal('Conectar o WhatsApp Business', 'Use o cadastro oficial da Meta para configurar o número do hospital.', `<div class="dialog-body admin-form">
    <ol class="admin-steps">
      <li><strong>Selecione a empresa e o número.</strong><span>Um número de atendimento recebe as conversas para toda a equipe.</span></li>
      <li><strong>Confirme a titularidade.</strong><span>O QR code pode aparecer na coexistência elegível com o aplicativo WhatsApp Business. Siga o método apresentado pela Meta.</span></li>
      <li><strong>Ative a integração.</strong><span>A conexão será concluída quando o servidor estiver configurado para enviar e receber eventos da Meta.</span></li>
    </ol>
    <div class="dialog-foot admin-form-footer">
      <button type="button" class="btn btn-secondary" data-action="close-modal">Fechar</button>
      <a class="btn btn-primary" href="https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/onboarding-business-app-users/" target="_blank" rel="noopener noreferrer">Documentação da Meta ${icon('external-link', 16)}</a>
    </div>
  </div>`);
}

const dialogs = {
  user: ['manageUsers', userModal],
  department: ['manageDepartments', departmentModal],
  category: ['manageCategories', categoryModal],
  'flow-preview': ['manageFlow', flowPreview],
  'whatsapp-setup': ['manageSettings', whatsappSetup],
};

export function renderAdminModal(name, state, id) {
  const route = dialogs[name];
  if (!route || !can(state, route[0])) return '';
  return route[1](state, id);
}
