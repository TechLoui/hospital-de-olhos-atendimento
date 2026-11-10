import { can, getMetrics, getVisibleLeads } from './operations.js';
import { avatar, badge, esc, fmtDate, icon, pageHead, selectOptions, wizardForm } from './ui.js';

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

function button(label, glyph, attributes, primary = false) {
  return `<button type="button" class="btn ${primary ? 'btn-primary' : 'btn-secondary'}" ${attributes}>${icon(glyph, 16)} ${label}</button>`;
}

function modalButton(label, glyph, name, id = '', primary = false) {
  return button(label, glyph, `data-action="modal" data-modal="${name}"${id ? ` data-id="${esc(id)}"` : ''}`, primary);
}

function panel(title, description, content, action = '') {
  return `<section class="panel admin-section">
    <div class="panel-head"><div><h2>${title}</h2>${description ? `<p>${description}</p>` : ''}</div>${action}</div>
    ${content}
  </section>`;
}

function table(headers, rows, emptyText) {
  if (!rows.length) return `<div class="empty-state">${icon('inbox', 24)} <p>${emptyText}</p></div>`;
  return `<div class="table-wrap"><table class="data-table">
    <thead><tr>${headers.map((label) => `<th scope="col">${label}</th>`).join('')}</tr></thead>
    <tbody>${rows.join('')}</tbody>
  </table></div>`;
}

function person(name, detail, photo) {
  return `<div class="admin-person">${avatar(name, 36, photo)}<div><strong>${esc(name)}</strong><small>${esc(detail)}</small></div></div>`;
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
    <section class="panel admin-stat">
      <span class="admin-tile admin-tile-${tone}">${icon(glyph, 19)}</span>
      <p>${label}</p><strong>${value}</strong><small>${description}</small>
    </section>`).join('')}</div>`;
}

function team(state) {
  const rows = state.users.map((user) => {
    const departments = user.departmentIds.map((id) => departmentName(state, id)).join(', ');
    return `<tr>
      <td>${person(user.name, user.email, user.avatarUrl)}</td>
      <td>${badge(...roles[user.role].slice(0, 2))}</td>
      <td>${esc(departments || (user.role === 'admin' ? 'Todos os departamentos' : '—'))}</td>
      <td>${user.active ? badge(...presence[user.status]) : badge('Acesso suspenso', 'red')}</td>
      <td>${user.role === 'admin' ? '—' : effectiveCapacity(state, user)}</td>
      <td>${modalButton('Editar', 'edit', 'user', user.id)}</td>
    </tr>`;
  });
  return pageHead('GESTÃO DA EQUIPE', 'Usuários e equipe', 'Gerencie os acessos, os departamentos e a capacidade de atendimento de cada pessoa.',
    modalButton('Novo usuário', 'plus', 'user', '', true)) +
    stats([
      ['Pessoas cadastradas', state.users.length, 'Todos os perfis da equipe', 'users'],
      ['Disponíveis', state.users.filter((user) => user.active && user.status === 'available').length, 'Equipe com presença disponível', 'check-circle', 'green'],
      ['Acessos suspensos', state.users.filter((user) => !user.active).length, 'Contas desativadas', 'shield', 'amber'],
    ]) +
    panel('Equipe cadastrada', 'Selecione uma pessoa para editar seu acesso.',
      table(['Nome', 'Perfil', 'Departamentos', 'Presença', 'Capacidade', 'Ações'], rows, 'Nenhum usuário cadastrado.'),
      `<button class="btn btn-secondary" type="button" data-page="roles">${icon('shield', 16)} Perfis e permissões</button>`);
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
  const cards = Object.values(roles).map(([label, tone, glyph, description]) => `<section class="panel admin-stat">
    <span class="admin-tile admin-tile-${tone}">${icon(glyph, 19)}</span><h2>${label}</h2><p>${description}</p>
  </section>`).join('');
  const access = [
    ['Administrar contas, departamentos e permissões', true, false, false],
    ['Editar pré-atendimento, motivos e regras de distribuição', true, false, false],
    ['Configurar a integração e consultar auditoria', true, false, false],
    ['Consultar relatórios e acompanhar leads', true, true, false],
    ['Atender, transferir e encerrar conversas', true, true, true],
  ];
  const rows = access.map(([label, admin, supervisor, agent]) => `<tr><td><strong>${label}</strong></td>
    <td>${permissionCell(admin)}</td><td>${permissionCell(supervisor, 'Por departamento')}</td>
    <td>${permissionCell(agent, 'Próprias conversas e fila do setor')}</td></tr>`);
  return pageHead('GESTÃO DA EQUIPE', 'Perfis e permissões', 'Confira o que cada perfil pode acessar e em que âmbito.',
    `<button class="btn btn-secondary" type="button" data-page="team">${icon('users', 16)} Gerenciar equipe</button>`) +
    `<div class="stat-grid admin-stat-grid">${cards}</div>` +
    panel('Matriz de acesso', 'Atribua um dos três perfis ao editar o cadastro de uma pessoa.',
      table(['Permissão', 'Administrador', 'Supervisor', 'Atendente'], rows, 'Nenhuma permissão disponível.'));
}

function departments(state) {
  const cards = state.departments.map((department) => {
    const members = state.users.filter((user) => user.active && user.departmentIds.includes(department.id)).length;
    const active = state.conversations.filter((item) => item.departmentId === department.id && item.status === 'active').length;
    const queued = state.conversations.filter((item) => item.departmentId === department.id && item.status === 'queued').length;
    return `<section class="panel admin-department">
      <div class="panel-head">
        <span class="admin-tile" style="--department-color:${colorValue(department.color)}">${icon('building', 20)}</span>
        ${department.active ? badge('Ativo', 'green') : badge('Inativo', 'gray')}
      </div>
      <h2>${esc(department.name)}</h2><p>${esc(department.description || 'Departamento de atendimento')}</p>
      <dl class="admin-department-counts">
        <div><dt>Pessoas</dt><dd>${members}</dd></div>
        <div><dt>Em atendimento</dt><dd>${active}</dd></div>
        <div><dt>Na fila</dt><dd>${queued}</dd></div>
      </dl>
      ${modalButton('Editar departamento', 'edit', 'department', department.id)}
    </section>`;
  });
  return pageHead('GESTÃO DA OPERAÇÃO', 'Departamentos', 'Organize a equipe por área e acompanhe as filas de cada departamento.',
    modalButton('Novo departamento', 'plus', 'department', '', true)) +
    (cards.length ? `<div class="settings-grid admin-departments">${cards.join('')}</div>` : `<div class="panel empty-state"><p>Nenhum departamento cadastrado.</p></div>`);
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
  return pageHead('AUTOMAÇÃO', 'Pré-atendimento', 'Monte o menu inicial do WhatsApp e direcione cada contato para a equipe certa.',
    modalButton('Prévia do fluxo salvo', 'eye', 'flow-preview')) +
    `<div class="settings-grid admin-settings">${panel('Fluxo de entrada', 'Personalize as mensagens e a distribuição por departamento.', fields)}
      ${panel('Como funciona', '', `<ol class="admin-steps">
        <li><strong>O contato chega pelo WhatsApp.</strong><span>A conversa começa com a mensagem de boas-vindas.</span></li>
        <li><strong>A pessoa escolhe uma opção.</strong><span>O assunto determina qual departamento recebe a conversa.</span></li>
        <li><strong>A fila distribui o atendimento.</strong><span>O sistema verifica presença e capacidade antes de atribuir o contato.</span></li>
      </ol>`)}
    </div>`;
}

function categories(state) {
  const rows = state.categories.map((category) => `<tr>
    <td><strong>${esc(category.name)}</strong></td>
    <td>${category.leadDepartmentId ? esc(departmentName(state, category.leadDepartmentId)) : '—'}</td>
    <td>${category.leadDepartmentId ? badge('Gera lead', 'blue') : badge('Só classificação', 'gray')}</td>
    <td>${category.active ? badge('Ativo', 'green') : badge('Inativo', 'gray')}</td>
    <td>${modalButton('Editar', 'edit', 'category', category.id)}</td>
  </tr>`);
  return pageHead('AUTOMAÇÃO', 'Motivos de encerramento', 'Padronize a classificação dos atendimentos e configure os encaminhamentos para acompanhamento.',
    modalButton('Novo motivo', 'plus', 'category', '', true)) +
    panel('Motivos cadastrados', 'O motivo é informado pelo atendente ao encerrar uma conversa.',
      table(['Motivo', 'Departamento de destino', 'Encaminhamento', 'Status', 'Ações'], rows, 'Nenhum motivo de encerramento cadastrado.'));
}

function leads(state) {
  const visible = getVisibleLeads(state);
  const rows = visible.map((lead) => {
    const name = state.categories.find((category) => category.id === lead.categoryId)?.name ?? '—';
    return `<tr>
      <td>${person(lead.name, lead.conversationId)}</td>
      <td>${esc(name)}</td>
      <td>${esc(departmentName(state, lead.departmentId))}</td>
      <td>${badge(...leadStatus[lead.status])}</td>
      <td>${fmtDate(lead.createdAt)}</td>
      <td><form class="admin-inline-form" data-form="lead">
        <input name="id" type="hidden" value="${esc(lead.id)}">
        <select name="status" aria-label="Novo status para ${esc(lead.name)}">${selectOptions(leadOptions, lead.status)}</select>
        <button type="submit" class="btn btn-secondary" aria-label="Atualizar lead de ${esc(lead.name)}">Salvar</button>
      </form></td>
    </tr>`;
  });
  return pageHead('ACOMPANHAMENTO', 'Leads', 'Acompanhe os contatos encaminhados a partir dos motivos de encerramento.',
    visible.length ? button('Exportar CSV', 'download', 'data-action="export-leads"') : '') +
    stats([
      ['Novos leads', visible.filter((lead) => lead.status === 'new').length, 'Aguardando acompanhamento', 'leads'],
      ['Em andamento', visible.filter((lead) => lead.status === 'in_progress').length, 'Em acompanhamento pela equipe', 'clock', 'amber'],
      ['Convertidos', visible.filter((lead) => lead.status === 'converted').length, 'Acompanhamentos convertidos', 'check-circle', 'green'],
    ]) +
    panel('Encaminhamentos', 'A equipe de destino pode atualizar o status do acompanhamento.',
      table(['Contato', 'Motivo', 'Destino', 'Status', 'Recebido em', 'Atualizar status'], rows, 'Nenhum lead encaminhado para a sua equipe.'));
}

function dateLabel(date) {
  const [, month, day] = date.split('-');
  return `${day}/${month}`;
}

function reports(state, reportDays = 7) {
  const report = getMetrics(state, reportDays);
  const maxValue = Math.max(1, ...report.daily.flatMap((day) => [day.received, day.closed]));
  const bars = report.daily.map((day) => `<div class="admin-chart-day" title="${dateLabel(day.date)} · ${day.received} recebidos · ${day.closed} encerrados">
    <div class="admin-chart-bars" role="img" aria-label="${dateLabel(day.date)}: ${day.received} recebidos, ${day.closed} encerrados">
      <span style="--bar-height:${(day.received / maxValue) * 100}%" class="admin-chart-received"></span>
      <span style="--bar-height:${(day.closed / maxValue) * 100}%" class="admin-chart-closed"></span>
    </div><small>${dateLabel(day.date)}</small>
  </div>`).join('');
  const rows = report.departments.map((department) => `<tr>
    <td><span class="admin-dot" style="background:${colorValue(department.color)}"></span> <strong>${esc(department.name)}</strong></td>
    <td>${department.received}</td><td>${department.active}</td><td>${department.queued}</td><td>${department.closed}</td>
  </tr>`);
  const avg = report.avgFirstResponseMinutes;
  const number = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 1 });
  const legend = `<div class="admin-chart-legend">
    <span><i class="admin-dot admin-chart-received"></i> Recebidos</span>
    <span><i class="admin-dot admin-chart-closed"></i> Encerrados</span>
  </div>`;
  return pageHead('ACOMPANHAMENTO', 'Relatórios', 'Acompanhe o volume de conversas, o tempo de resposta e a distribuição por departamento.',
    `<select class="btn btn-secondary" data-action="report-range" aria-label="Período do relatório">${selectOptions([['7', 'Últimos 7 dias'], ['14', 'Últimos 14 dias'], ['30', 'Últimos 30 dias']], String(reportDays))}</select>`) +
    stats([
      ['Recebidos', report.received, 'Conversas recebidas no período', 'inbox'],
      ['Encerrados', report.closed, 'Conversas concluídas no período', 'check-circle', 'green'],
      ['Primeira resposta', avg == null ? '—' : `${number.format(avg)} min`, 'Tempo médio até o primeiro retorno', 'clock', 'amber'],
      ['Dentro do SLA', report.slaPercent == null ? '—' : `${number.format(report.slaPercent)}%`, `Meta de ${state.settings.slaMinutes} min para responder`, 'activity', 'purple'],
    ]) +
    panel('Volume de atendimento', 'Conversas recebidas e encerradas por dia.',
      `<div class="admin-report-chart${reportDays > 14 ? ' admin-report-chart-dense' : ''}">${bars}</div>`, legend) +
    panel('Por departamento', 'Volumes do período e situação atual das filas.',
      table(['Departamento', 'Recebidos', 'Em atendimento', 'Na fila', 'Encerrados'], rows, 'Nenhum departamento disponível neste período.'));
}

function whatsapp(state) {
  const { configured, connected } = state.whatsapp ?? {};
  const status = connected ? 'Recebimento validado' : configured ? 'Aguardando primeiro evento' : 'Aguardando configuração';
  return pageHead('CANAIS DE ATENDIMENTO', 'WhatsApp Business', 'Centralize as conversas do hospital em um número oficial do WhatsApp.',
    modalButton('Opções de conexão', 'link', 'whatsapp-setup', '', true)) +
    `<div class="settings-grid admin-settings">
      ${panel('Canal principal', 'WhatsApp Business Platform · Meta', `<div class="admin-form">
        <div class="admin-connection"><span class="admin-tile admin-tile-green">${icon('whatsapp', 22)}</span>
          <div><h3>WhatsApp do hospital</h3><p>${status}</p></div>
          ${badge(connected ? 'Ativo' : 'Pendente', connected ? 'green' : 'amber')}
        </div>
        <dl class="admin-info-list">
          <div><dt>Conta WhatsApp Business</dt><dd>${configured ? 'Configurada' : 'Aguardando configuração'}</dd></div>
          <div><dt>Número de atendimento</dt><dd>${configured ? 'Definido no servidor' : 'Aguardando cadastro'}</dd></div>
          <div><dt>Eventos de mensagens</dt><dd>${status}</dd></div>
        </dl>
      </div>`)}
      ${panel('Antes de conectar', '', `<ol class="admin-steps">
        <li><strong>Separe o número oficial.</strong><span>Use o número que receberá os contatos de todos os departamentos.</span></li>
        <li><strong>Autorize o canal na Meta.</strong><span>Entre com a conta empresarial e siga o fluxo oficial de cadastro.</span></li>
        <li><strong>Valide com uma mensagem de teste.</strong><span>Confirme o recebimento e o encaminhamento antes de abrir o atendimento.</span></li>
      </ol>`)}
    </div>`;
}

function settings(state) {
  const options = [['least_load', 'Distribuir por menor carga'], ['fifo', 'Uma conversa por atendente']];
  const fields = wizardForm('settings', [
    ['Distribuição', `<div class="form-grid">
      ${field('Modo de distribuição', `<select name="routing">${selectOptions(options, state.settings.routing)}</select>`)}
      ${field('Limite de conversas por atendente', `<input type="number" name="capacity" min="1" max="20" required value="${state.settings.capacity}">`, 'A capacidade individual fica limitada a este valor.')}
    </div>`],
    ['Tempo de resposta', field('Meta de primeira resposta (min)', `<input type="number" name="slaMinutes" min="1" max="120" required value="${state.settings.slaMinutes}">`)],
  ], 'Salvar preferências', { inline: true });
  return pageHead('PREFERÊNCIAS DO HOSPITAL', 'Configurações', 'Defina o limite de conversas por atendente e a meta de tempo de primeira resposta.',
    `<button class="btn btn-secondary" type="button" data-page="audit">${icon('audit', 16)} Ver auditoria</button>`) +
    `<div class="settings-grid admin-settings">
      ${panel('Regras de atendimento', 'Aplicadas ao distribuir novas conversas da fila.', fields)}
      ${panel('Critérios de distribuição', '', `<ol class="admin-steps">
        <li><strong>Departamento e presença</strong><span>Só recebe conversa quem está disponível no departamento.</span></li>
        <li><strong>Atendente livre ou com menor carga</strong><span>Se a regra permitir atendimentos simultâneos, o sistema considera a menor carga e a capacidade restante.</span></li>
        <li><strong>Fila por ordem de chegada</strong><span>Quando a equipe fica sem capacidade, a próxima vaga recebe a conversa mais antiga do departamento.</span></li>
      </ol>`)}
    </div>`;
}

function audit(state) {
  const rows = state.audit.map((entry) => {
    const user = state.users.find((candidate) => candidate.id === entry.actorId);
    return `<tr>
      <td>${fmtDate(entry.at)}</td>
      <td>${user ? person(user.name, roles[user.role][0], user.avatarUrl) : 'Sistema'}</td>
      <td>${esc(entry.description)}</td>
    </tr>`;
  });
  return pageHead('PREFERÊNCIAS DO HOSPITAL', 'Auditoria', 'Consulte o histórico de alterações administrativas e ações da equipe.') +
    panel('Histórico da central', 'Alterações de acesso, distribuição e encerramentos registrados pela equipe.',
      table(['Data e hora', 'Responsável', 'Ação'], rows, 'Nenhuma ação registrada.'));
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

export function renderAdmin(page, state, { reportDays = 7 } = {}) {
  const route = adminPages[page];
  if (!route) return '';
  const [permission, render] = route;
  if (!can(state, permission)) return pageHead('CONTROLE DE ACESSO', 'Acesso restrito', 'Este perfil não tem acesso a esta área.');
  return render(state, reportDays);
}

function modal(title, description, content) {
  return `<div class="dialog-head"><div><h2>${title}</h2><p>${description}</p></div>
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

export const adminStyles = `
.admin-section {
  min-width: 0;
}
.admin-section + .admin-section,
.admin-stat-grid + .admin-section {
  margin-top: 20px;
}
.admin-stat-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(162px, 1fr));
  gap: 16px;
}
.admin-stat {
  display: grid;
  align-content: start;
  justify-items: start;
  gap: 7px;
  padding: 19px;
}
.admin-stat p, .admin-stat h2, .admin-stat small,
.admin-department h2, .admin-department p {
  margin: 0;
}
.admin-stat h2, .admin-department h2 {
  font-size: 1.05rem;
}
.admin-stat p {
  color: #465d76;
  font-size: .86rem;
}
.admin-stat > strong {
  font-size: 1.65rem;
  line-height: 1.12;
  font-weight: 700;
}
.admin-stat > small, .admin-person small, .admin-muted,
.admin-department p, .admin-department-counts dt, .admin-inline-head p,
.admin-connection p, .admin-info-list dd, .admin-steps span {
  color: #596e84;
}
.admin-tile {
  width: 37px;
  height: 37px;
  flex: none;
  display: inline-grid;
  place-items: center;
  border-radius: 10px;
  color: var(--department-color, #335b83);
  background: #edf4fb;
  margin-bottom: 3px;
}
.admin-tile-green { color: #18735d; background: #e6f5ee; }
.admin-tile-amber { color: #865412; background: #fff4e0; }
.admin-tile-purple { color: #634b92; background: #f1ebfb; }
.admin-tile-gray { color: #5d6a7b; background: #eef2f6; }
.admin-person {
  display: flex;
  align-items: center;
  gap: 10px;
}
.admin-person strong, .admin-person small {
  display: block;
}
.admin-person small {
  margin-top: 2px;
  font-size: .75rem;
  overflow-wrap: anywhere;
}
.admin-permission {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  color: #17634f;
}
.admin-departments {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(245px, 1fr));
  gap: 16px;
}
.admin-department {
  display: grid;
  align-content: start;
  justify-items: start;
  padding: 18px;
  gap: 10px;
}
.admin-department > .panel-head {
  width: 100%;
  padding: 0;
  border: 0;
}
.admin-department p {
  min-height: 2.55em;
  font-size: .875rem;
}
.admin-department-counts {
  display: grid;
  width: 100%;
  grid-template-columns: 1fr 1.5fr 1fr;
  border-block: 1px solid #e5ebf2;
  padding-block: 12px;
  gap: 8px;
  margin: 5px 0 7px;
}
.admin-department-counts dt {
  font-size: .73rem;
}
.admin-department-counts dd {
  margin: 3px 0 0;
  font-weight: 700;
  font-size: 1.05rem;
}
.admin-settings {
  display: grid;
  align-items: start;
  grid-template-columns: minmax(0, 1.8fr) minmax(228px, 1fr);
  gap: 20px;
}
.admin-settings .admin-section + .admin-section {
  margin-top: 0;
}
.admin-form {
  display: grid;
  gap: 16px;
}
.admin-section .admin-form {
  padding: 0 20px 20px;
}
.admin-form-section, .admin-flow-options {
  display: grid;
  gap: 14px;
}
.admin-flow-options {
  counter-reset: flow-option;
}
.admin-form-section + .admin-form-section {
  border-top: 1px solid #e5ebf2;
  padding-top: 18px;
}
.admin-form-footer {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
}
.admin-inline-head, .admin-connection {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}
.admin-inline-head h3, .admin-inline-head p,
.admin-connection h3, .admin-connection p {
  margin: 0;
}
.admin-inline-head h3, .admin-connection h3 {
  font-size: .95rem;
}
.admin-inline-head p, .admin-connection p {
  margin-top: 3px;
  font-size: .8rem;
}
.admin-flow-option {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr) minmax(0, 1fr) auto;
  align-items: end;
  gap: 10px;
  counter-increment: flow-option;
}
.admin-step {
  width: 26px;
  height: 26px;
  display: inline-grid;
  place-items: center;
  flex: 0 0 auto;
  border-radius: 50%;
  background: #edf4fb;
  color: #345e89;
  font-size: .75rem;
  font-weight: 700;
}
.admin-flow-option .admin-step {
  margin-bottom: 7px;
}
.admin-flow-option .admin-step::before {
  content: counter(flow-option);
}
.admin-icon-btn {
  display: inline-grid;
  place-items: center;
  width: 36px;
  min-width: 36px;
  padding-inline: 0;
}
.admin-steps {
  counter-reset: admin-step;
  display: grid;
  gap: 16px;
  list-style: none;
  padding: 0 20px 20px;
  margin: 0;
}
.dialog-body .admin-steps {
  padding: 0;
}
.admin-steps li {
  position: relative;
  padding-left: 38px;
  min-height: 28px;
  counter-increment: admin-step;
}
.admin-steps li::before {
  content: counter(admin-step);
  position: absolute;
  top: 0;
  left: 0;
  display: grid;
  place-items: center;
  width: 26px;
  height: 26px;
  border-radius: 50%;
  background: #edf4fb;
  color: #345e89;
  font-size: .74rem;
  font-weight: 700;
}
.admin-steps strong, .admin-steps span {
  display: block;
  font-size: .83rem;
  line-height: 1.45;
}
.admin-steps span {
  margin-top: 3px;
}
.admin-checklist {
  display: flex;
  flex-wrap: wrap;
  border: 1px solid #e0e7f0;
  border-radius: 10px;
  gap: 10px 16px;
  min-width: 0;
  padding: 12px;
  margin: 0;
}
.admin-checklist legend {
  font-size: .84rem;
  font-weight: 600;
  padding: 0 5px;
}
.admin-check {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  font-size: .8rem;
}
.admin-check input[type=checkbox] {
  width: 16px;
  height: 16px;
  accent-color: #335b83;
}
.admin-inline-form {
  display: flex;
  align-items: center;
  gap: 7px;
  white-space: nowrap;
}
.admin-inline-form select {
  padding: 7px;
  border: 1px solid #dbe4ed;
  border-radius: 7px;
  background: #fff;
  font: inherit;
  color: inherit;
}
.admin-dot {
  display: inline-block;
  width: 8px;
  height: 8px;
  border-radius: 50%;
  vertical-align: middle;
}
.admin-chart-legend {
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
  font-size: .76rem;
  color: #596e84;
}
.admin-report-chart {
  display: flex;
  min-width: 0;
  padding: 8px 20px 20px;
  overflow-x: auto;
}
.admin-chart-day {
  flex: 1;
  text-align: center;
  min-width: 36px;
}
.admin-chart-day small {
  display: inline-block;
  padding-top: 8px;
  font-size: .66rem;
  color: #596e84;
}
.admin-report-chart-dense .admin-chart-day {
  min-width: 25px;
}
.admin-report-chart-dense .admin-chart-day:not(:nth-child(5n+1)):not(:last-child) small {
  visibility: hidden;
}
.admin-chart-bars {
  display: flex;
  height: 148px;
  justify-content: center;
  align-items: end;
  gap: 3px;
  border-bottom: 1px solid #dce5ef;
  background: repeating-linear-gradient(to top, #edf2f7 0 1px, transparent 1px 25%);
}
.admin-chart-bars span {
  display: block;
  width: 25%;
  max-width: 19px;
  height: var(--bar-height);
  border-radius: 4px 4px 0 0;
}
.admin-chart-received { background: #5279a3; }
.admin-chart-closed { background: #70ac9d; }
.admin-connection {
  justify-content: start;
  flex-wrap: wrap;
}
.admin-connection .badge {
  margin-left: auto;
}
.admin-info-list {
  display: grid;
  margin: 0;
}
.admin-info-list > div {
  display: flex;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 8px;
  border-top: 1px solid #e5ebf2;
  padding: 10px 0;
  font-size: .82rem;
}
.admin-info-list dd {
  margin: 0;
}
.admin-chat-preview {
  padding: 15px;
  border: 1px solid #e2eee9;
  border-radius: 10px;
  background: #f2f8f5;
}
.admin-chat-preview p {
  margin: 0 0 12px;
  white-space: pre-line;
}
.admin-chat-preview ul {
  display: grid;
  gap: 7px;
  list-style: none;
  margin: 0;
  padding: 0;
}
.admin-chat-preview li {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 9px;
  border-radius: 8px;
  background: #fff;
}
.admin-chat-preview li strong, .admin-chat-preview li div > span {
  display: block;
  font-size: .82rem;
}
.admin-chat-preview li div > span {
  color: #596e84;
}
@media (max-width: 970px) {
  .admin-settings {
    grid-template-columns: minmax(0, 1fr);
  }
}
@media (max-width: 560px) {
  .admin-stat-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 10px;
  }
  .admin-stat {
    padding: 13px;
  }
  .admin-flow-option {
    position: relative;
    grid-template-columns: auto minmax(0, 1fr);
    padding: 9px 42px 9px 0;
    align-items: center;
    border-bottom: 1px solid #e5ebf2;
  }
  .admin-flow-option .field {
    grid-column: 2;
  }
  .admin-flow-option .admin-step {
    grid-row: 1 / span 2;
    margin: 0;
  }
  .admin-flow-option .admin-icon-btn {
    position: absolute;
    right: 0;
    top: 50%;
    transform: translateY(-50%);
  }
  .admin-inline-head {
    align-items: start;
    flex-direction: column;
  }
}
`;
