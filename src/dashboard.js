import { can, currentUser, getMetrics, getVisibleConversations, isObservedEntry } from './operations.js';
import { esc, fmtDate, fmtTime, icon, icon3d } from './ui.js';
import { departmentMark, visualMark } from './page-identity.js';

const number = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 1 });
const localDay = new Intl.DateTimeFormat('sv-SE', { dateStyle: 'short', timeZone: 'America/Sao_Paulo' });
const headingDate = new Intl.DateTimeFormat('pt-BR', {
  weekday: 'long', day: 'numeric', month: 'long', timeZone: 'America/Sao_Paulo',
});
const statuses = { active: 'Em atendimento', queued: 'Na fila', closed: 'Encerrado' };
const periods = [7, 14, 30];

function periodControl(days) {
  return `<label class="range-control dashboard-range">
    ${icon('calendar', 15)}
    <select data-action="dashboard-range" aria-label="Período da visão geral">
      ${periods.map((period) => `<option value="${period}"${days === period ? ' selected' : ''}>Últimos ${period} dias</option>`).join('')}
    </select>
    ${icon('chevron-down', 13)}
  </label>`;
}

function waitingTime(conversations, now) {
  const arrivals = conversations
    .filter((conversation) => conversation.status === 'queued')
    .map((conversation) => Date.parse(conversation.queuedAt ?? conversation.createdAt))
    .filter(Number.isFinite);
  if (!arrivals.length) return '—';
  const minutes = Math.max(0, Math.floor((now - Math.min(...arrivals)) / 60_000));
  if (minutes < 1) return '< 1 min';
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  const remaining = minutes % 60;
  return remaining ? `${hours} h ${remaining} min` : `${hours} h`;
}

function renderShift(state, metrics, conversations, now) {
  const observing = state.whatsapp?.mode === 'observe';
  const showWait = !observing || metrics.queued > metrics.observed;
  const wait = showWait ? waitingTime(conversations.filter(item => !isObservedEntry(state, item)), now) : 'Pausadas';
  return `<section class="shift-brief" aria-labelledby="shift-title">
    <div class="shift-title">
      ${icon('activity', 17)}
      <h2 id="shift-title">${observing ? 'WhatsApp em observação' : 'Atendimento agora'}</h2>
    </div>
    <dl class="shift-counts">
      <div data-metric="active"><dt>${visualMark('headset', 'blue', 17)} Em atendimento</dt><dd>${number.format(metrics.active)}</dd></div>
      <div data-metric="${observing ? 'observed' : 'queued'}"><dt>${visualMark('inbox-tray', 'sand', 17)} ${observing ? 'Em observação' : 'Na fila'}</dt><dd>${number.format(observing ? metrics.observed : metrics.queued)}</dd></div>
      <div><dt>${visualMark('clock', 'violet', 17)} ${showWait ? 'Maior espera na fila' : 'Respostas pela central'}</dt><dd>${esc(wait)}</dd></div>
    </dl>
    <button type="button" class="dashboard-link" data-page="inbox" data-inbox-tab="queued">${observing ? 'Ver entradas' : 'Abrir fila'} ${icon('arrow', 15)}</button>
  </section>`;
}

function dayLabel(iso) {
  const [, month, date] = iso.split('-');
  return `${date}/${month}`;
}

function renderTrend({ daily, received, closed }, selectedDay) {
  if (!received && !closed) {
    return `<p class="dashboard-empty">Sem entradas ou encerramentos neste período.</p>`;
  }
  const plot = { left: 34, top: 14, right: 624, bottom: 174 };
  const peak = Math.max(1, ...daily.flatMap((item) => [item.received, item.closed]));
  const step = Math.ceil(peak / 4);
  const x = (index) => plot.left + index * (plot.right - plot.left) / Math.max(1, daily.length - 1);
  const y = (value) => plot.bottom - value * (plot.bottom - plot.top) / (4 * step);
  const ticks = new Set(Array.from({ length: 7 }, (_, index) => Math.round(index * (daily.length - 1) / 6)));
  const series = [['received', 'recebidos'], ['closed', 'encerrados']];
  const area = daily.map((item, index) => `L ${x(index)} ${y(item.received)}`).join(' ');
  const today = daily.find(item => item.date === selectedDay) ?? daily.at(-1);
  return `<figure class="dashboard-trend">
    <figcaption class="dashboard-trend-key">
      <span><i></i>Recebidos</span><span><i></i>Encerrados</span>
    </figcaption>
    <svg viewBox="0 0 650 201" role="img" aria-labelledby="volume-title volume-description">
      <title id="volume-title">Atendimentos recebidos e encerrados por dia</title>
      <desc id="volume-description">${number.format(received)} recebidos e ${number.format(closed)} encerrados no período.</desc>
      <defs><linearGradient id="received-fill" x2="0" y2="1">
        <stop stop-color="var(--dashboard-blue)" stop-opacity=".24"/><stop offset="1" stop-color="var(--dashboard-blue)" stop-opacity=".02"/>
      </linearGradient></defs>
      ${Array.from({ length: 5 }, (_, index) => {
        const value = step * index;
        const row = y(value);
        return `<line class="dashboard-grid-line" x1="${plot.left}" x2="${plot.right}" y1="${row}" y2="${row}"/>
          <text class="dashboard-axis" x="24" y="${row + 4}" text-anchor="end">${number.format(value)}</text>`;
      }).join('')}
      <path d="M ${plot.left} ${plot.bottom} ${area} L ${plot.right} ${plot.bottom} Z" fill="url(#received-fill)"/>
      ${series.map(([key, label]) => `<g class="dashboard-series dashboard-series-${key}">
        <polyline points="${daily.map((item, index) => `${x(index)},${y(item[key])}`).join(' ')}"/>
        ${daily.map((item, index) => `<circle cx="${x(index)}" cy="${y(item[key])}" r="${ticks.has(index) ? 2.8 : 1.6}">
          <title>${dayLabel(item.date)} · ${number.format(item[key])} ${label}</title>
        </circle>`).join('')}
      </g>`).join('')}
      ${[...ticks].map((index) => `<text class="dashboard-axis" x="${x(index)}" y="195" text-anchor="middle">${dayLabel(daily[index].date)}</text>`).join('')}
    </svg>
    <div class="dashboard-day-details"><label>Dia <select data-action="dashboard-day" aria-label="Dia do gráfico">
      ${daily.map(item => `<option value="${item.date}" data-received="${item.received}" data-closed="${item.closed}"${item === today ? ' selected' : ''}>${dayLabel(item.date)}</option>`).join('')}
    </select></label><output aria-live="polite" data-dashboard-day-output>${today.received} recebidos · ${today.closed} encerrados</output></div>
  </figure>`;
}

function renderLedger(metrics, days, selectedDay) {
  const firstResponse = metrics.avgFirstResponseMinutes === null ? '—' : `${number.format(metrics.avgFirstResponseMinutes)} min`;
  const withinTarget = metrics.slaPercent === null ? '—' : `${number.format(metrics.slaPercent)}%`;
  return `<section class="dashboard-section dashboard-ledger" aria-labelledby="ledger-title">
    <header class="dashboard-section-head">
      <h2 id="ledger-title">Indicadores do período</h2>
      ${periodControl(days)}
    </header>
    <dl class="ledger-values">
      <div data-metric="received"><dt>${visualMark('inbox-received', 'blue', 17)} Recebidos</dt><dd>${number.format(metrics.received)}</dd></div>
      <div data-metric="closed"><dt>${visualMark('check-circle', 'jade', 17)} Encerrados</dt><dd>${number.format(metrics.closed)}</dd></div>
      <div><dt>${visualMark('timer', 'violet', 17)} 1ª resposta média</dt><dd>${firstResponse}</dd></div>
      <div><dt>${visualMark('activity', 'sand', 17)} Dentro da meta</dt><dd>${withinTarget}</dd></div>
    </dl>
    ${renderTrend(metrics, selectedDay)}
  </section>`;
}

function renderQueues({ departments, queued, observed }, observing) {
  const showQueue = !observing || queued > observed;
  const queues = [...departments].sort((left, right) => right.queued - left.queued || right.active - left.active);
  return `<section class="dashboard-section dashboard-queues" aria-labelledby="queues-title">
    <header class="dashboard-section-head">
      <h2 id="queues-title">${observing ? 'Entradas por departamento' : 'Filas por departamento'}</h2>
    </header>
    ${queues.length ? `<table class="data-table dashboard-queue-table">
      <thead><tr><th scope="col">Departamento</th><th scope="col">Em atendimento</th>${showQueue ? '<th scope="col">Na fila</th>' : ''}${observing ? '<th scope="col">Em observação</th>' : ''}</tr></thead>
      <tbody>
        ${queues.map(({ name, active, queued, observed }) => `<tr>
          <th scope="row"><span class="queue-department">${departmentMark({ name }, 16)}<span>${esc(name)}${active || queued ? `<span class="queue-meter" aria-hidden="true"><i style="width:${100 * queued / (active + queued)}%"></i></span>` : ''}</span></span></th>
          <td>${number.format(active)}</td>${showQueue ? `<td class="${queued > observed ? 'queue-waiting' : ''}">${number.format(queued - observed)}</td>` : ''}${observing ? `<td>${number.format(observed)}</td>` : ''}
        </tr>`).join('')}
      </tbody>
    </table>` : '<p class="dashboard-empty">Nenhum departamento disponível.</p>'}
  </section>`;
}

function renderRecent(state, conversations, today) {
  const recent = [...conversations].sort((left, right) => right.createdAt.localeCompare(left.createdAt)).slice(0, 5);
  return `<section class="dashboard-section dashboard-recent" aria-labelledby="recent-title">
    <header class="dashboard-section-head">
      <h2 id="recent-title">Atendimentos recentes</h2>
      <button type="button" class="dashboard-link" data-page="inbox">Ver todos ${icon('arrow', 15)}</button>
    </header>
    ${recent.length ? `<div class="table-wrap"><table class="data-table dashboard-recent-table">
      <thead><tr>
        <th scope="col">Contato</th><th scope="col" class="recent-department">Departamento</th>
        <th scope="col" class="recent-agent">Atendente</th><th scope="col">Status</th>
        <th scope="col" class="recent-time">Entrada</th><th scope="col"><span class="sr-only">Ações</span></th>
      </tr></thead>
      <tbody>${recent.map(item => {
        const { id, name, departmentId, agentId, status, createdAt } = item;
        const observing = isObservedEntry(state, item);
        const department = state.departments.find((item) => item.id === departmentId)?.name ?? '—';
        const agent = state.users.find((item) => item.id === agentId)?.name;
        const arrival = localDay.format(new Date(createdAt)) === today ? fmtTime(createdAt) : fmtDate(createdAt);
        return `<tr data-action="conversation" data-id="${esc(id)}">
          <td><strong>${esc(name)}</strong><small class="recent-department-inline">${esc(department)}</small></td>
          <td class="recent-department">${esc(department)}</td>
          <td class="recent-agent">${agent ? esc(agent) : `<span class="recent-unassigned">${observing ? 'Sem atribuição' : 'Aguardando atribuição'}</span>`}</td>
          <td><span class="recent-status" data-status="${esc(status)}">${observing ? 'Em observação' : esc(statuses[status] ?? '—')}</span></td>
          <td class="recent-time"><time datetime="${esc(createdAt)}" title="${esc(fmtDate(createdAt))}">${esc(arrival)}</time></td>
          <td><button type="button" class="table-action" data-action="conversation" data-id="${esc(id)}" aria-label="Abrir conversa de ${esc(name)}">${icon('chevron', 17)}</button></td>
        </tr>`;
      }).join('')}</tbody>
    </table></div>` : '<p class="dashboard-empty">Nenhum atendimento recente.</p>'}
  </section>`;
}

export function renderDashboard(state, days = 7, selectedDay = '') {
  const period = periods.includes(Number(days)) ? Number(days) : 7;
  const metrics = getMetrics(state, period);
  const conversations = getVisibleConversations(state);
  const now = Date.now();
  const today = localDay.format(now);
  return `<div class="dashboard lente-dashboard">
    <header class="page-head dashboard-head optics-banner">
      <h1 class="sr-only">Visão geral</h1>
      <div class="section-heading"><div><time datetime="${today}">${headingDate.format(now)}</time><p class="dashboard-hello">Olá, ${esc(currentUser(state)?.name?.split(' ')[0] ?? 'equipe')}.</p></div></div>
      <div class="page-actions">
        ${can(state, 'viewReports') ? `<button type="button" class="btn btn-secondary" data-action="export-operations">${icon('download',16)} Exportar CSV</button>` : ''}
        <button type="button" class="btn btn-primary" data-page="inbox">${icon('inbox', 16)} Abrir caixa de entrada</button>
      </div>
    </header>
    ${renderShift(state, metrics, conversations, now)}
    <div class="dashboard-workload">${renderLedger(metrics, period, selectedDay)}${renderQueues(metrics, state.whatsapp?.mode === 'observe')}</div>
    ${renderRecent(state, conversations, today)}
    ${can(state, 'manageSettings') ? `<nav class="dashboard-quicklinks" aria-label="Acessos rápidos"><button type="button" data-page="team">${icon3d('users', 34)} Gerenciar equipe</button><button type="button" data-page="flow">${icon3d('flow', 34)} Ajustar pré-atendimento</button><button type="button" data-page="automation">${icon3d('flow', 34, 'sparkles')} Assuntos e automação</button></nav>` : ''}
  </div>`;
}
