import { icon } from './ui.js';

const sectionMarks = {
  dashboard: ['activity', 'blue'],
  inbox: ['message-circle', 'blue'],
  leads: ['funnel', 'sand'],
  reports: ['chart', 'blue'],
  team: ['users', 'jade'],
  roles: ['shield', 'jade'],
  departments: ['building', 'jade'],
  flow: ['flow', 'sand'],
  categories: ['list-checks', 'sand'],
  'quick-replies': ['message-square', 'violet'],
  automation: ['sparkles', 'violet'],
  whatsapp: ['whatsapp', 'jade'],
  settings: ['sliders', 'blue'],
  audit: ['timeline', 'violet'],
};

export function visualMark(glyph, tone, size = 24) {
  return `<span class="visual-mark" data-tone="${tone}" aria-hidden="true">${icon(glyph, size)}</span>`;
}

export function sectionMark(page, size) {
  return visualMark(...(sectionMarks[page] ?? sectionMarks.dashboard), size);
}

const departmentMarks = [
  [/recepcao principal|entrada principal/, 'main-entrance', 'indigo'],
  [/recepcao|acolhimento/, 'reception-bell', 'blue'],
  [/secretaria/, 'medical-record', 'plum'],
  [/exame|diagnostico/, 'exam-scan', 'jade'],
  [/cirurgia|cirurgico/, 'surgery-care', 'rose'],
  [/lente|otica/, 'optical-lenses', 'violet'],
  [/caixa|financeir|faturamento/, 'cash-register', 'sand'],
  [/agendament|consulta/, 'calendar', 'cyan'],
  [/convenio|plano de saude/, 'health-card', 'olive'],
];

export function departmentMark(department, size = 23) {
  const key = String(department?.name ?? '').normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();
  const match = departmentMarks.find(([pattern]) => pattern.test(key));
  return match ? visualMark(match[1], match[2], size) : visualMark('building', 'blue', size);
}

/** Live state refreshes must not replay page entrances while somebody works. */
export function createPageMotion() {
  let previous;
  return {
    shouldEnter(page, reducedMotion = false) {
      const changed = page !== previous;
      previous = page;
      return changed && !reducedMotion;
    },
    reset() { previous = undefined; },
  };
}
