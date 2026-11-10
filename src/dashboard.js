import { can, currentUser, getMetrics, getVisibleConversations } from './operations.js';
import { avatar, badge, esc, fmtDate, fmtTime, icon, icon3d } from './ui.js';

const number = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 1 });
const localDay = new Intl.DateTimeFormat('pt-BR', {
  year: 'numeric', month: '2-digit', day: '2-digit', timeZone: 'America/Sao_Paulo',
});
const statuses = {
  active: ['Em atendimento', 'blue'],
  queued: ['Na fila', 'amber'],
  closed: ['Encerrado', 'green'],
};

function dashboardActions(state, days) {
  const options = [7, 14, 30].map((period) =>
    `<option value="${period}"${days === period ? ' selected' : ''}>Últimos ${period} dias</option>`,
  ).join('');
  return `<label class="range-control">
    ${icon('calendar', 16)}
    <select data-action="dashboard-range" aria-label="Período da visão geral">${options}</select>
    ${icon('chevron-down', 14)}
  </label>
  ${state.mode !== 'production' && can(state, 'simulate') ? `<button type="button" class="btn btn-primary" data-action="modal" data-modal="simulate">
    ${icon('plus', 16)} Simular atendimento
  </button>` : ''}`;
}

function renderHero(user) {
  const firstName = user?.name.trim().split(/\s+/)[0];
  return `<section class="lente-hero reveal" aria-labelledby="dashboard-greeting">
    <div class="lente-hero-copy">
      <h2 id="dashboard-greeting">Olá${firstName ? `, ${esc(firstName)}` : ''}.</h2>
      <p>Veja as filas do hospital e acompanhe os atendimentos da sua equipe.</p>
      <button type="button" class="lente-hero-link" data-page="inbox">Abrir caixa de entrada ${icon('arrow', 17)}</button>
    </div>
    <div class="lente-hero-mark" aria-hidden="true">
      <img src="/brand/mark-3d.svg" width="220" height="220" alt="">
    </div>
  </section>`;
}

function renderStats(metrics, days) {
  const period = `Nos últimos ${days} dias`;
  const stats = [
    ['received', 'Recebidos', metrics.received, 'message', 'inbox', period],
    ['active', 'Em atendimento', metrics.active, 'headset', 'activity', 'Com atendente designado'],
    ['queued', 'Na fila', metrics.queued, 'clock', 'clock', 'Aguardando atendimento'],
    ['closed', 'Encerrados', metrics.closed, 'check', 'check-circle', period],
  ];
  return `<section class="lente-metrics" aria-label="Indicadores de atendimento">
    ${stats.map(([key, label, value, glyph, fallback, detail]) => `<article class="lente-metric reveal" data-metric="${key}">
      <h2>${label}</h2>
      <p class="lente-metric-value">${number.format(value)}</p>
      <p class="lente-metric-detail">${detail}</p>
      <span class="lente-metric-icon" aria-hidden="true">${icon3d(glyph, 72, fallback)}</span>
    </article>`).join('')}
  </section>`;
}

function linePath(points) {
  return points.map(({ x, y }, index) => {
    if (index === 0) return `M${x} ${y}`;
    const previous = points[index - 1];
    const midpoint = (previous.x + x) / 2;
    return `C${midpoint} ${previous.y} ${midpoint} ${y} ${x} ${y}`;
  }).join(' ');
}

function dayLabel(iso) {
  const [, month, day] = iso.split('-');
  return `${day}/${month}`;
}

function renderChart(metrics) {
  const { daily, received, closed, avgFirstResponseMinutes, slaPercent } = metrics;
  const plot = { left: 31, top: 11, right: 628, bottom: 158 };
  const peak = Math.max(1, ...daily.flatMap((day) => [day.received, day.closed]));
  const step = Math.ceil(peak / 4);
  const xFor = (index) => plot.left + index * (plot.right - plot.left) / (daily.length - 1);
  const yFor = (value) => plot.bottom - value * (plot.bottom - plot.top) / (4 * step);
  const tickIndices = new Set(Array.from({ length: 7 }, (_, index) => Math.round(index * (daily.length - 1) / 6)));
  const series = [
    ['received', 'recebidos', '#4777A5', ''],
    ['closed', 'encerrados', '#A58664', ' stroke-dasharray="4 4"'],
  ];
  const firstResponse = avgFirstResponseMinutes === null ? '—' : `${number.format(avgFirstResponseMinutes)} min`;
  const withinSla = slaPercent === null ? '—' : `${number.format(slaPercent)}%`;
  return `<section class="panel chart-panel lente-chart reveal">
    <div class="panel-head">
      <div><h2>Volume de atendimentos</h2><p>Entradas e encerramentos por dia</p></div>
      <div class="chart-legend" aria-hidden="true">
        <span><i class="chart-swatch chart-swatch-received"></i> Recebidos</span>
        <span><i class="chart-swatch chart-swatch-closed"></i> Encerrados</span>
      </div>
    </div>
    ${received || closed ? `<div class="chart-wrap">
      <svg viewBox="0 0 650 188" role="img" aria-labelledby="dashboard-chart-title dashboard-chart-description">
        <title id="dashboard-chart-title">Atendimentos recebidos e encerrados por dia</title>
        <desc id="dashboard-chart-description">${received} recebidos e ${closed} encerrados no período.</desc>
        <defs><linearGradient id="dashboard-chart-fill" x1="0%" y1="0%" x2="0%" y2="100%">
          <stop stop-color="#7A9CBD" stop-opacity=".24"/>
          <stop offset="1" stop-color="#BBD0E5" stop-opacity=".04"/>
        </linearGradient></defs>
        ${Array.from({ length: 5 }, (_, index) => {
          const value = step * index;
          const y = yFor(value);
          return `<line class="chart-grid" x1="${plot.left}" x2="${plot.right}" y1="${y}" y2="${y}" stroke="#E6EDF3"/>
            <text class="chart-axis" x="19" y="${y + 4}" text-anchor="end" fill="#64748B" font-size="11">${value}</text>`;
        }).join('')}
        ${series.map(([key, label, stroke, dash]) => {
          const points = daily.map((day, index) => ({ x: xFor(index), y: yFor(day[key]), value: day[key], date: day.date }));
          const line = linePath(points);
          return `${key === 'received' ?
            `<path class="chart-area" d="${line} L${plot.right} ${plot.bottom} H${plot.left} Z" fill="url(#dashboard-chart-fill)"/>` : ''}
          <path class="chart-line-${key}" d="${line}" fill="none" stroke="${stroke}" stroke-width="2.4" stroke-linecap="round"${dash}/>
          ${points.map(({ x, y, value, date }, index) => `<circle class="chart-marker chart-marker-${key}"
            cx="${x}" cy="${y}" r="${tickIndices.has(index) ? 3 : 1.8}" fill="white" stroke="${stroke}" stroke-width="1.5">
            <title>${dayLabel(date)} • ${value} ${label}</title></circle>`).join('')}`;
        }).join('')}
        ${[...tickIndices].map((index) => `<text class="chart-axis" x="${xFor(index)}" y="181"
          text-anchor="middle" fill="#64748B" font-size="11">${dayLabel(daily[index].date)}</text>`).join('')}
      </svg>
    </div>` : `<div class="lente-chart-empty empty-state">
      ${icon3d('chart', 54, 'chart')}<strong>Sem movimentação neste período</strong>
      <p>Entradas e encerramentos aparecem aqui quando houver atendimentos.</p>
    </div>`}
    <dl class="lente-chart-summary">
      <div><dt>${icon('clock', 16)} Tempo médio da 1ª resposta</dt><dd>${firstResponse}</dd></div>
      <div><dt>${icon('check-circle', 16)} Respostas dentro da meta</dt><dd>${withinSla}</dd></div>
    </dl>
  </section>`;
}

function renderQueues(departments) {
  const pending = [...departments].sort((a, b) => b.queued - a.queued || b.active - a.active);
  const busiest = Math.max(1, ...pending.map((department) => department.active + department.queued));
  const waiting = pending.reduce((total, department) => total + department.queued, 0);
  const subtitle = waiting === 0 ? 'Nenhuma conversa aguardando' :
    waiting === 1 ? '1 conversa aguardando' : `${number.format(waiting)} conversas aguardando`;
  return `<section class="panel queue-panel lente-queues reveal">
    <div class="panel-head">
      <div><h2>Filas por departamento</h2><p>${subtitle}</p></div>
      <button type="button" class="lente-panel-link" data-page="inbox" data-inbox-tab="queued">Abrir fila ${icon('arrow', 15)}</button>
    </div>
    ${pending.length ? `<ul class="queue-list">
      ${pending.map(({ name, queued, active }) => `<li class="queue-row">
          <div class="queue-heading">
            <strong>${esc(name)}</strong>
            <span>${number.format(active)} em atendimento <b>${number.format(queued)} na fila</b></span>
          </div>
          <div class="queue-track" aria-hidden="true">
            <i class="lente-queue-active" style="width:${active / busiest * 100}%"></i>
            <i class="lente-queue-wait" style="width:${queued / busiest * 100}%"></i>
          </div>
        </li>`).join('')}
    </ul>
    <div class="lente-queue-key" aria-hidden="true">
      <span><i class="lente-queue-active"></i> Em atendimento</span>
      <span><i class="lente-queue-wait"></i> Na fila</span>
    </div>` : '<div class="empty-state"><p>Nenhum departamento disponível.</p></div>'}
  </section>`;
}

function renderRecent(state) {
  const conversations = getVisibleConversations(state)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 5);
  const today = localDay.format(new Date());
  return `<section class="panel recent-panel lente-recent reveal">
    <div class="panel-head">
      <div><h2>Atendimentos recentes</h2><p>Últimas conversas recebidas</p></div>
      <button type="button" class="btn btn-secondary" data-page="inbox">Ver todos ${icon('arrow', 15)}</button>
    </div>
    ${conversations.length ? `<div class="table-wrap"><table class="data-table">
      <thead><tr>
        <th scope="col">Contato</th><th scope="col" class="lente-col-dept">Departamento</th><th scope="col" class="lente-col-agent">Atendente</th>
        <th scope="col">Status</th><th scope="col" class="lente-col-time">Entrada</th><th scope="col"><span class="sr-only">Ações</span></th>
      </tr></thead>
      <tbody>${conversations.map((conversation) => {
        const { id, name, departmentId, agentId, status, createdAt } = conversation;
        const department = state.departments.find((item) => item.id === departmentId)?.name;
        const agent = state.users.find((item) => item.id === agentId)?.name;
        const arrival = localDay.format(new Date(createdAt)) === today ? fmtTime(createdAt) : fmtDate(createdAt);
        return `<tr data-action="conversation" data-id="${esc(id)}">
          <td><div class="person-cell">${avatar(name, 32)}<div><strong>${esc(name)}</strong><small class="lente-person-dept">${esc(department ?? '')}</small></div></div></td>
          <td class="lente-col-dept">${esc(department ?? '—')}</td>
          <td class="lente-col-agent">${agent ? esc(agent) : '<span class="lente-unassigned">Aguardando atribuição</span>'}</td>
          <td>${badge(...(statuses[status] ?? ['—', 'gray']))}</td>
          <td class="lente-col-time"><time datetime="${esc(createdAt)}" title="${esc(fmtDate(createdAt))}">${esc(arrival)}</time></td>
          <td><button type="button" class="table-action" data-action="conversation" data-id="${esc(id)}" aria-label="Abrir conversa de ${esc(name)}">${icon('chevron', 17)}</button></td>
        </tr>`;
      }).join('')}</tbody>
    </table></div>` : `<div class="empty-state lente-recent-empty">
      ${icon3d('message', 51, 'message-square')}<strong>Nenhuma conversa recente</strong>
      <p>Os atendimentos visíveis para o seu perfil aparecem aqui.</p>
    </div>`}
  </section>`;
}

export function renderDashboard(state, days = 7) {
  const period = [7, 14, 30].includes(Number(days)) ? Number(days) : 7;
  const metrics = getMetrics(state, period);
  return `<div class="dashboard lente-dashboard">
    <header class="page-head dashboard-head reveal">
      <div><h1>Visão geral</h1><p class="page-description">Acompanhe a operação de atendimento do hospital.</p></div>
      <div class="page-actions">${dashboardActions(state, period)}</div>
    </header>
    ${renderHero(currentUser(state))}
    ${renderStats(metrics, period)}
    <div class="dashboard-grid lente-detail-grid">${renderChart(metrics)}${renderQueues(metrics.departments)}</div>
    ${renderRecent(state)}
  </div>`;
}
