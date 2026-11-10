import { can, currentUser, getMetrics, getVisibleConversations } from './operations.js';
import { avatar, badge, esc, fmtDate, fmtTime, icon } from './ui.js';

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
  return `<section class="hero reveal">
    <div class="hero-copy">
      <h2>Olá${firstName ? `, ${esc(firstName)}` : ''}.</h2>
      <p>Veja o movimento das filas e acompanhe os atendimentos da sua equipe.</p>
      <button type="button" class="hero-link" data-page="inbox">Abrir central de atendimento ${icon('arrow', 16)}</button>
    </div>
    <svg class="hero-art hero-art-fallback" viewBox="0 0 480 224" fill="none" aria-hidden="true">
      <defs>
        <pattern id="hero-dots" width="16" height="16" patternUnits="userSpaceOnUse">
          <circle cx="2" cy="2" r="1" fill="#B2C7DC" opacity=".32"/>
        </pattern>
        <linearGradient id="hero-art-light" x1="0" y1="0" x2="480" y2="150" gradientUnits="userSpaceOnUse">
          <stop stop-color="#A6BCD4" stop-opacity="0"/>
          <stop offset=".46" stop-color="#A6BCD4" stop-opacity=".3"/>
          <stop offset="1" stop-color="#D9E8F6" stop-opacity=".69"/>
        </linearGradient>
      </defs>
      <path d="M223 0h257v224H137Z" fill="url(#hero-dots)"/>
      <g stroke="url(#hero-art-light)">
        <circle cx="319" cy="112" r="85"/>
        <circle cx="319" cy="112" r="110"/>
        <circle cx="319" cy="112" r="135" stroke-dasharray="3 6"/>
        <circle cx="319" cy="112" r="158" opacity=".55"/>
        <ellipse cx="319" cy="112" rx="172" ry="62" transform="rotate(-23 319 112)"/>
        <ellipse cx="319" cy="112" rx="172" ry="62" transform="rotate(23 319 112)" opacity=".65"/>
        <path d="M319 0v224M102 112h378" opacity=".55"/>
      </g>
      <g transform="translate(261 54) scale(1.82)" stroke-width="1.1" stroke-linecap="round" stroke-linejoin="round">
        <path d="M45 15V9a7 7 0 0 0-7-7H26a7 7 0 0 0-7 7v10H9a7 7 0 0 0-7 7v12a7 7 0 0 0 7 7h8c15 0 28-5 33.8-17.8" stroke="#A3BFD9" opacity=".85"/>
        <path d="M19 50v5a7 7 0 0 0 7 7h12a7 7 0 0 0 7-7V45h10a7 7 0 0 0 7-7V26a7 7 0 0 0-7-7h-8c-15 0-28 5-33.8 17.8" stroke="#D1BBA1" opacity=".8"/>
        <path d="M34.83 25.71a1.9 1.9 0 1 0 2.53 2.61 6 6 0 1 1-2.53-2.61Z" fill="#A3BFD9" opacity=".72"/>
      </g>
      <circle cx="213" cy="86" r="3.4" fill="#D1BBA1"/>
      <circle cx="421" cy="152" r="3" fill="#8DAFCD"/>
      <circle cx="381" cy="39" r="3" fill="#D1BBA1"/>
      <circle cx="277" cy="207" r="2.5" fill="#8DAFCD"/>
      <path d="M442 72v12m-6-6h12m-248 82v10m-5-5h10" stroke="#B2C7DC" stroke-linecap="round" opacity=".64"/>
    </svg>
    <div class="hero-image" aria-hidden="true"></div>
  </section>`;
}

function renderStats(metrics, days) {
  const period = `Nos últimos ${days} dias`;
  const stats = [
    ['Recebidos', metrics.received, 'inbox', 'blue', period],
    ['Em atendimento', metrics.active, 'activity', 'green', 'Com atendente designado'],
    ['Na fila', metrics.queued, 'clock', 'amber', 'Aguardando disponibilidade'],
    ['Encerrados', metrics.closed, 'check-circle', 'violet', period],
  ];
  return `<section class="stat-grid dashboard-stats" aria-label="Indicadores de atendimento">
    ${stats.map(([label, value, glyph, tone, detail]) => `<article class="stat-card reveal">
      <div class="stat-copy">
        <p class="stat-label">${label}</p>
        <strong class="stat-value">${number.format(value)}</strong>
        <small class="stat-detail">${detail}</small>
      </div>
      <span class="stat-icon stat-${tone}" aria-hidden="true">${icon(glyph, 19)}<span class="stat-art"></span></span>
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
  const replySummary = avgFirstResponseMinutes === null ? 'Sem respostas no período' :
    `1ª resposta em ${number.format(avgFirstResponseMinutes)} min, em média`;
  return `<section class="panel chart-panel reveal">
    <div class="panel-head">
      <div><h2>Volume de atendimentos</h2><p>Entradas e encerramentos por dia</p></div>
      <div class="chart-legend" aria-hidden="true">
        <span><i class="chart-swatch chart-swatch-received"></i> Recebidos</span>
        <span><i class="chart-swatch chart-swatch-closed"></i> Encerrados</span>
      </div>
    </div>
    <div class="chart-wrap">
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
    </div>
    <div class="chart-footer">
      <span>${icon('clock', 14)} ${replySummary}</span>
      ${slaPercent === null ? '' : `<span>${icon('check-circle', 14)} ${number.format(slaPercent)}% de respostas dentro da meta</span>`}
    </div>
  </section>`;
}

function renderQueues(departments) {
  const pending = [...departments].sort((a, b) => b.queued - a.queued || b.active - a.active);
  const largestQueue = Math.max(1, ...pending.map((department) => department.queued));
  return `<section class="panel queue-panel reveal">
    <div class="panel-head"><div><h2>Filas por departamento</h2><p>Conversas aguardando atendimento</p></div></div>
    ${pending.length ? `<div class="queue-list">
      ${pending.map(({ name, color, queued, active }) => {
        const safeColor = /^#[\da-f]{6}$/i.test(color) ? color : '#5179a0';
        return `<div class="queue-row">
          <div class="queue-heading">
            <strong><i style="background:${safeColor}"></i>${esc(name)}</strong>
            <span><strong>${number.format(queued)}</strong> na fila</span>
          </div>
          <div class="queue-track" aria-hidden="true"><div class="queue-fill" style="width:${queued / largestQueue * 100}%;background:${safeColor}"></div></div>
          <div class="queue-meta">${number.format(active)} em atendimento</div>
        </div>`;
      }).join('')}
    </div>` : '<div class="empty-state"><p>Nenhum departamento disponível.</p></div>'}
  </section>`;
}

function renderRecent(state) {
  const conversations = getVisibleConversations(state)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 5);
  const today = localDay.format(new Date());
  return `<section class="panel recent-panel reveal">
    <div class="panel-head">
      <div><h2>Atendimentos recentes</h2><p>Últimas conversas recebidas</p></div>
      <button type="button" class="btn btn-secondary" data-page="inbox">Ver todos ${icon('arrow', 15)}</button>
    </div>
    ${conversations.length ? `<div class="table-wrap"><table class="data-table">
      <thead><tr>
        <th scope="col">Contato</th><th scope="col">Departamento</th><th scope="col">Atendente</th>
        <th scope="col">Status</th><th scope="col">Entrada</th><th scope="col"><span class="sr-only">Ações</span></th>
      </tr></thead>
      <tbody>${conversations.map((conversation) => {
        const { id, name, departmentId, agentId, status, createdAt } = conversation;
        const department = state.departments.find((item) => item.id === departmentId)?.name;
        const agent = state.users.find((item) => item.id === agentId)?.name;
        const arrival = localDay.format(new Date(createdAt)) === today ? fmtTime(createdAt) : fmtDate(createdAt);
        return `<tr>
          <td><div class="person-cell">${avatar(name, 32)}<strong>${esc(name)}</strong></div></td>
          <td>${esc(department ?? '—')}</td><td>${esc(agent ?? 'Aguardando atribuição')}</td>
          <td>${badge(...(statuses[status] ?? ['—', 'gray']))}</td>
          <td><time datetime="${esc(createdAt)}" title="${esc(fmtDate(createdAt))}">${esc(arrival)}</time></td>
          <td><button type="button" class="table-action" data-action="conversation" data-id="${esc(id)}" aria-label="Abrir conversa de ${esc(name)}">${icon('chevron', 17)}</button></td>
        </tr>`;
      }).join('')}</tbody>
    </table></div>` : '<div class="empty-state"><p>Nenhuma conversa disponível.</p></div>'}
  </section>`;
}

export function renderDashboard(state, days = 7) {
  const period = [7, 14, 30].includes(Number(days)) ? Number(days) : 7;
  const metrics = getMetrics(state, period);
  return `<div class="dashboard">
    <header class="page-head dashboard-head reveal">
      <div><h1>Visão geral</h1><p class="page-description">Acompanhe a operação de atendimento do hospital.</p></div>
      <div class="page-actions">${dashboardActions(state, period)}</div>
    </header>
    ${renderHero(currentUser(state))}
    ${renderStats(metrics, period)}
    <div class="dashboard-grid">${renderChart(metrics)}${renderQueues(metrics.departments)}</div>
    ${renderRecent(state)}
  </div>`;
}
