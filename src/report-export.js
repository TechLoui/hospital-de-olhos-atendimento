import { getMetrics } from './operations.js';

const decimal = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 1, useGrouping: false });

export function downloadCsv(filename, rows) {
  const cell = value => {
    const content = String(value ?? '');
    const prefix = /^[\s\uFEFF]*[=+@-]|^[\t\r\n]/.test(content) ? "'" : '';
    return '"' + prefix + content.replaceAll('"', '""') + '"';
  };
  const csv = '\ufeff' + rows.map(row => row.map(cell).join(';')).join('\r\n');
  const href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  const anchor = document.createElement('a');
  anchor.href = href;
  anchor.download = filename;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(href), 1000);
}

export function exportOperations(state, days) {
  const metrics = getMetrics(state, days);
  const observing = state.whatsapp?.mode === 'observe';
  const observationColumn = observing ? ['Em observação agora'] : [];
  downloadCsv(`atendimento-${days}d-${metrics.daily.at(-1).date}.csv`, [
    ['Início', 'Fim', 'Recebidos', 'Encerrados', '1ª resposta média (min)', 'Na meta (%)', 'Em atendimento agora', 'Na fila agora', ...observationColumn],
    [metrics.daily[0].date, metrics.daily.at(-1).date, metrics.received, metrics.closed,
      metrics.avgFirstResponseMinutes === null ? '' : decimal.format(metrics.avgFirstResponseMinutes),
      metrics.slaPercent === null ? '' : decimal.format(metrics.slaPercent), metrics.active, metrics.queued - metrics.observed,
      ...(observing ? [metrics.observed] : [])],
    [],
    ['Dia', 'Recebidos', 'Encerrados'],
    ...metrics.daily.map(({ date, received, closed }) => [date, received, closed]),
    [],
    ['Departamento', 'Recebidos', 'Encerrados', 'Em atendimento agora', 'Na fila agora', ...observationColumn],
    ...metrics.departments.map(({ name, received, closed, active, queued, observed }) =>
      [name, received, closed, active, queued - observed, ...(observing ? [observed] : [])]),
  ]);
}
