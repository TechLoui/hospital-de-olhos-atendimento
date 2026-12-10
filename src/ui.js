const paths = {
  'reception-bell': '<path d="M4 18h16M5 15h14a7 7 0 0 0-14 0Zm7-7V5m-2 0h4M3 21h18"/>',
  'main-entrance': '<path d="M3 21h18M5 21V7l7-4 7 4v14M9 21v-9h6v9M11 16h2"/>',
  'medical-record': '<rect x="5" y="5" width="14" height="16" rx="2"/><path d="M9 3h6v4H9zM8 15h2m4 0h2m-4-4v6m-3-3h6"/>',
  'exam-scan': '<path d="M3 8V4h4m10 0h4v4M3 16v4h4m10 0h4v-4M5 12s3-4 7-4 7 4 7 4-3 4-7 4-7-4-7-4Z"/><circle cx="12" cy="12" r="1.5"/>',
  'surgery-care': '<path d="M12 21 4.7 14a4.7 4.7 0 0 1 6.6-6.6L12 8l.7-.6a4.7 4.7 0 0 1 6.6 6.6Z"/><path d="M12 11v5m-2.5-2.5h5"/>',
  'optical-lenses': '<circle cx="7" cy="13" r="4"/><circle cx="17" cy="13" r="4"/><path d="M11 12a2 2 0 0 1 2 0M3 12 2 6m19 6 1-6"/>',
  'cash-register': '<path d="M6 14 8 5h8l2 9M6 14h12a2 2 0 0 1 2 2v4H4v-4a2 2 0 0 1 2-2Zm4-5h4m-5 8h6"/>',
  'health-card': '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M7 10h4m-2-2v4m5 0h3m-10 4h10"/>',
  'inbox-received': '<path d="M4 10v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8M7 10l5 5 5-5m-5 5V3"/>',
  'sidebar-panel': '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M9 5v14m7-10-3 3 3 3"/>',
  home:'<path d="m3 10 9-7 9 7v9a1 1 0 0 1-1 1h-5v-5H9v5H4a1 1 0 0 1-1-1Z"/>',
  flag:'<path d="M5 21V4m0 1c4-4 10 4 15 0v10c-5 4-11-4-15 0"/>',
  dashboard:'<rect x="3" y="3" width="7" height="7" rx="1.4"/><rect x="14" y="3" width="7" height="7" rx="1.4"/><rect x="3" y="14" width="7" height="7" rx="1.4"/><rect x="14" y="14" width="7" height="7" rx="1.4"/>',
  inbox:'<path d="M21 11.5a8.4 8.4 0 0 1-9 8.5 9 9 0 0 1-3.5-.7L4 20l.9-4A8.5 8.5 0 1 1 21 11.5Z"/><path d="M8 12h8m-8 3h5"/>',
  users:'<path d="M16 21v-2a4 4 0 0 0-4-4H7a4 4 0 0 0-4 4v2m19 0v-2a4 4 0 0 0-3-3.9M16 3.2a4 4 0 0 1 0 7.6"/><circle cx="9.5" cy="7" r="4"/>',
  building:'<rect x="4" y="5" width="16" height="16" rx="2"/><path d="M8 9h.01M12 9h.01M16 9h.01M8 13h.01M12 13h.01M16 13h.01m-6 8v-4h4v4M9 2h6"/>',
  flow:'<rect x="8" y="2" width="8" height="5" rx="1"/><rect x="2" y="17" width="7" height="5" rx="1"/><rect x="15" y="17" width="7" height="5" rx="1"/><path d="M12 7v5m-6.5 5v-5h13v5"/>',
  tag:'<path d="M20 13.5 13.5 20a2 2 0 0 1-2.8 0L4 13.3V4h9.3l6.7 6.7a2 2 0 0 1 0 2.8Z"/><circle cx="8.5" cy="8.5" r="1"/>',
  leads:'<path d="M21 12a9 9 0 1 1-9-9m5 0v6h6m-6 0 4-4"/><path d="M8 15l3-3 2 2 3-3"/>',
  chart:'<path d="M4 3v17h17M9 16v-4m5 4V7m5 9V5"/>',
  whatsapp:'<path d="M20.5 11.6a8.6 8.6 0 0 1-8.7 8.6 8.7 8.7 0 0 1-3.9-.9L4 20.5l1-4a8.6 8.6 0 1 1 15.5-4.9Z"/><path d="M9 8c-.8.4-.8 1.4-.3 2.5.7 1.5 2.1 3 3.7 3.7 1.2.5 2.2.5 2.6-.3l.3-.7-2.3-1-1 .9c-1.1-.5-1.8-1.2-2.2-2.1l.8-.9-.9-2.2Z" stroke-width="1.35"/>',
  settings:'<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1-2 2-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5v.2h-2.8V20a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1-2-2 .1-.1a1.7 1.7 0 0 0 .3-1.8A1.7 1.7 0 0 0 6 14h-.2v-2.8H6A1.7 1.7 0 0 0 7.5 10a1.7 1.7 0 0 0-.3-1.8l-.1-.1 2-2 .1.1a1.7 1.7 0 0 0 1.8.3A1.7 1.7 0 0 0 12 5v-.2h2.8V5A1.7 1.7 0 0 0 16 6.5a1.7 1.7 0 0 0 1.8-.3l.1-.1 2 2-.1.1a1.7 1.7 0 0 0-.3 1.8 1.7 1.7 0 0 0 1.5 1h.2v2.8H21a1.7 1.7 0 0 0-1.6 1.2Z" transform="translate(-1 -.5)"/>',
  audit:'<rect x="5" y="4" width="14" height="17" rx="2"/><path d="M9 4V3h6v1m-6 6h6m-6 4h6m-6 4h4"/>',
  shield:'<path d="M12 22s7-3 7-9V5l-7-3-7 3v8c0 6 7 9 7 9Z"/><path d="m9 12 2 2 4-4"/>',
  arrow:'<path d="M4 12h15m-6-6 6 6-6 6"/>', chevron:'<path d="m9 18 6-6-6-6"/>', 'chevron-down':'<path d="m6 9 6 6 6-6"/>', 'arrow-up-right':'<path d="M6 18 18 6M8 6h10v10"/>',
  clock:'<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>', calendar:'<rect x="4" y="5" width="16" height="16" rx="2"/><path d="M8 3v4m8-4v4M4 10h16"/>',
  check:'<path d="m5 12 4 4L19 6"/>', 'check-circle':'<circle cx="12" cy="12" r="9"/><path d="m8 12 3 3 5-6"/>',
  search:'<circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 4 4"/>', plus:'<path d="M12 5v14M5 12h14"/>', x:'<path d="m6 6 12 12M18 6 6 18"/>', menu:'<path d="M4 6h16M4 12h16M4 18h16"/>',
  bell:'<path d="M18 8a6 6 0 1 0-12 0c0 7-3 8-3 8h18s-3-1-3-8m-8 11a2 2 0 0 0 4 0"/>',
  send:'<path d="m3 4 19 8-19 8 4-8-4-8Zm4 8h15"/>', transfer:'<path d="M4 8h15m-4-4 4 4-4 4m5 4H5m4-4-4 4 4 4"/>',
  play:'<path d="m8 5 11 7-11 7Z"/>', activity:'<path d="M2 12h5l3-7 4 14 3-7h5"/>', sparkles:'<path d="M10 2 8 8l-6 2 6 2 2 6 2-6 6-2-6-2-2-6Zm8 13 1 3 3 1-3 1-1 3-1-3-3-1 3-1 1-3Z"/>',
  link:'<path d="M10 13a4 4 0 0 0 6 0l4-4a4 4 0 0 0-6-6l-2 2m2 6a4 4 0 0 0-6 0l-4 4a4 4 0 0 0 6 6l2-2"/>',
  edit:'<path d="M4 20h4l12-12-4-4L4 16v4Zm10-14 4 4"/>', more:'<circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/>',
  filter:'<path d="M4 6h16M7 12h10m-7 6h4"/>', download:'<path d="M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4"/>',
  info:'<circle cx="12" cy="12" r="9"/><path d="M12 11v5m0-8h.01"/>', lock:'<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
  phone:'<path d="M7 3H4a1 1 0 0 0-1 1 17 17 0 0 0 17 17 1 1 0 0 0 1-1v-3l-5-2-2 2a14 14 0 0 1-7-7l2-2-2-5Z"/>',
  user:'<circle cx="12" cy="8" r="4"/><path d="M4 21v-2a5 5 0 0 1 5-5h6a5 5 0 0 1 5 5v2"/>',
  circle:'<circle cx="12" cy="12" r="8"/>', eye:'<path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6-10-6-10-6Z"/><circle cx="12" cy="12" r="2.5"/>',
  logout:'<path d="M10 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h5m-1-9h12m-4-4 4 4-4 4"/>',
  layers:'<path d="m12 3 9 5-9 5-9-5 9-5Zm-9 9 9 5 9-5m-18 4 9 5 9-5"/>',
  'external-link':'<path d="M13 4h7v7m0-7-9 9m7 0v7H4V6h7"/>', qr:'<path d="M3 3h6v6H3zm12 0h6v6h-6zM3 15h6v6H3zm12 0h3v3h-3zm3 3h3v3m-9-9v3"/>',
  save:'<path d="M5 3h12l4 4v14H3V3h2Zm2 0v6h10V3M7 21v-8h10v8"/>',
  sun:'<circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.4 1.4m11.2 11.2L19 19M19 5l-1.4 1.4M6.4 17.6 5 19"/>',
  moon:'<path d="M20.6 15.4a9 9 0 0 1-12-12 9 9 0 1 0 12 12Z"/>',
  monitor:'<rect x="3" y="4" width="18" height="13" rx="2"/><path d="M8 21h8m-4-4v4"/>',
  camera:'<path d="M8 5l1.5-2h5L16 5h4a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1Z"/><circle cx="12" cy="12" r="4"/>',
  'arrow-left':'<path d="M20 12H4m6-6-6 6 6 6"/>',
  headset:'<path d="M3 14v-2a9 9 0 0 1 18 0v4a3 3 0 0 1-3 3h-3"/><rect x="3" y="11" width="4" height="6" rx="1.5"/><rect x="17" y="11" width="4" height="6" rx="1.5"/><rect x="10" y="18" width="5" height="3" rx="1.5"/>',
  'check-double':'<path d="m2 13 4 4L17 6m-5 11L23 6"/>',
  'search-off':'<path d="M20 20l-4.2-4.2M3 3l18 18M8 4.4a7 7 0 0 1 9.6 9.6M4.4 8a7 7 0 0 0 9.6 9.6"/>',
  'message-square':'<path d="M20 4H4a2 2 0 0 0-2 2v15l4-4h14a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2ZM7 9h10m-10 4h6"/>',
  'user-round-check':'<circle cx="9" cy="8" r="4"/><path d="M2 21v-2a4 4 0 0 1 4-4h6m4 2 2 2 4-4"/>',
  timer:'<circle cx="12" cy="14" r="7.5"/><path d="M10 2h4m-2 0v4m5.4 2.6L19 7m-7 4v3l2 1.5"/>',
  sliders:'<path d="M4 7h5m4 0h7M4 17h9m4 0h3"/><circle cx="11" cy="7" r="2"/><circle cx="15" cy="17" r="2"/>',
  funnel:'<path d="M3 5h18l-7 8v5l-4 2v-7L3 5Z"/>',
  'list-checks':'<path d="m3 7 2 2 3-4m3 3h10M3 14l2 2 3-4m3 3h10"/>',
  timeline:'<path d="M6 3v18m6-14h8m-8 10h8"/><circle cx="6" cy="7" r="2" fill="var(--surface,white)"/><circle cx="6" cy="17" r="2" fill="var(--surface,white)"/>',
  'pie-chart':'<path d="M11 3a9 9 0 1 0 10 10H11V3Z"/><path d="M15 3.5A8.5 8.5 0 0 1 20.5 9H15V3.5Z"/>',
  'phone-check':'<path d="M7 3H4a1 1 0 0 0-1 1 17 17 0 0 0 17 17 1 1 0 0 0 1-1v-3l-5-2-2 2a14 14 0 0 1-7-7l2-2-2-5Z"/><path d="m14 7 2 2 4-4"/>',
  'inbox-tray':'<path d="M4 5h16l2 9v5H2v-5l2-9ZM2 14h6l2 2h4l2-2h6"/>',
  'message-circle':'<path d="M21 11.5a8.4 8.4 0 0 1-9 8.5 9 9 0 0 1-3.5-.7L4 20l.9-4A8.5 8.5 0 1 1 21 11.5Z"/>'
};
export function icon(name, size = 20) {
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths[name] ?? paths.circle}</svg>`;
}
const artIcons = new Set(['message', 'headset', 'clock', 'check', 'users', 'building', 'flow', 'chart', 'shield']);
const artAliases = {
  dashboard: 'chart', inbox: 'message', 'inbox-tray': 'message', 'message-circle': 'message',
  funnel: 'flow', leads: 'flow', 'pie-chart': 'chart', user: 'users',
  'list-checks': 'check', 'check-circle': 'check', tag: 'check',
  sparkles: 'flow', whatsapp: 'message', sliders: 'shield', timeline: 'clock',
  'message-square': 'message',
};
export function icon3d(name, size = 42, fallback = name) {
  const side = Number.isFinite(size) && size > 0 ? size : 42;
  const art = artAliases[name] ?? name;
  if (!artIcons.has(art)) return icon(fallback, Math.round(side * .54));
  return `<i class="icon-3d icon-3d-${art}" style="--icon-3d-size:${side}px" aria-hidden="true">${icon(fallback, Math.round(side * .54))}</i>`;
}
export const esc = (val = '') => String(val ?? '').replace(/[&<>"']/g, (c) => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export const initials = (name = '') => String(name).trim().split(/\s+/).slice(0,2).map(x => x[0] || '').join('').toUpperCase();
export function avatar(name, size = 36, photo) {
  const c = Array.from(String(name ?? '')).reduce((a, x) => a + x.charCodeAt(0), 0) % 5;
  const safePhoto = typeof photo === 'string' && (/^\/api\/avatars\/[a-zA-Z0-9_-]+\?v=[a-zA-Z0-9_-]+$/.test(photo)
    || /^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(photo));
  const content = safePhoto ? `<img src="${esc(photo)}" alt="" width="${Number(size) || 36}" height="${Number(size) || 36}">` : esc(initials(name));
  return `<span class="avatar avatar-${c}" style="--avatar-size:${Number(size) || 36}px" aria-hidden="true">${content}</span>`;
}
export function badge(label, tone = 'blue') { return `<span class="badge badge-${esc(tone)}"><i></i>${esc(label)}</span>`; }
export function selectOptions(items, selected) {
  return items.map(([id,label]) => `<option value="${esc(id)}"${String(id) === String(selected ?? '') ? ' selected' : ''}>${esc(label)}</option>`).join('');
}
export function pageHead(_eyebrow, title, description, actions = '') {
  return `<header class="page-head"><div><h1>${esc(title)}</h1><p class="page-description">${esc(description)}</p></div>${actions ? `<div class="page-actions">${actions}</div>` : ''}</header>`;
}

export function wizardForm(name, steps, submitLabel, { id = '', inline = false } = {}) {
  return `<form class="${inline ? 'admin-form wizard-form' : 'dialog-body admin-form wizard-form'}" data-form="${esc(name)}" novalidate>
    <input name="id" type="hidden" value="${esc(id)}">
    <div class="wizard-progress-row">
      <p class="wizard-progress" aria-live="polite">Etapa <strong data-step-current>1</strong> de <span data-step-total>${steps.length}</span></p>
      <span class="wizard-progress-track" aria-hidden="true"><span></span></span>
    </div>
    ${steps.map(([title, fields], index) => `<section class="wizard-step" data-step${index ? ' hidden' : ''}>
      <h3 tabindex="-1" class="wizard-step-title">${esc(title)}</h3>
      <p class="process-feedback" data-process-feedback role="alert" hidden></p>
      <div class="wizard-fields">${fields}</div>
      <div class="wizard-actions">
        ${index ? '<button type="button" class="btn btn-secondary" data-step-prev>Voltar</button>' : inline ? '' : '<button type="button" class="btn btn-secondary" data-action="close-modal">Cancelar</button>'}
        ${index === steps.length - 1 ? `<button type="submit" class="btn btn-primary">${esc(submitLabel)}</button>` :
          `<button type="button" class="btn btn-primary" data-step-next>Continuar</button>`}
      </div>
    </section>`).join('')}
  </form>`;
}
const date = new Intl.DateTimeFormat('pt-BR',{day:'2-digit',month:'short',hour:'2-digit',minute:'2-digit',timeZone:'America/Sao_Paulo'});
export const fmtDate = val => val && !Number.isNaN(new Date(val).valueOf()) ? date.format(new Date(val)) : '—';
const time = new Intl.DateTimeFormat('pt-BR',{hour:'2-digit',minute:'2-digit',timeZone:'America/Sao_Paulo'});
export const fmtTime = val => val && !Number.isNaN(new Date(val).valueOf()) ? time.format(new Date(val)) : '—';
