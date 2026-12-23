import { initialState, applyAction, can, currentUser, getVisibleConversations, getVisibleLeads, isObservedEntry } from './operations.js';
import { icon, icon3d, esc, avatar, fmtDate, fmtTime } from './ui.js';
import { renderInbox, renderOperationModal, renderClosureOutcome, renderTransferOutcome } from './inbox.js';
import { getAdminLeadResults, renderAdmin, renderAdminModal, renderLeadTransferOutcome } from './admin-views.js';
import { renderDashboard } from './dashboard.js';
import { discoverProduction, productionClient, watchProductionState } from './production-client.js';
import { renderAccountProfile, renderLogin, renderPasswordDialog, renderPasswordGate, renderPasswordReset, renderStartup } from './login.js';
import { accountAvatar, accountThemes } from './account-profile.js';
import { applyAutomationAction, classifyText, normalizeAutomation } from './automation.js';
import { renderAutomation, renderAutomationModal } from './automation-views.js';
import { createPageMotion, sectionMark, visualMark } from './page-identity.js';
import { createReplyDrafts } from './reply-drafts.js';
import { processFormIssue } from './processes.js';
import { createFormEdits, tracksEdits } from './form-edits.js';
import { collectNotifications, isPersonalInboxNotice, newPersonalInboxNotices, personalInboxNotices } from './notifications.js';
import { downloadCsv, exportOperations } from './report-export.js';
import { renderSupportReport, SUPPORT_WHATSAPP, supportMessage } from './support-report.js';
import { createSectionNavigation } from './section-navigation.js';
import { applyQuickReplyAction, conversationQuickReplies, quickReplyItems } from './quick-replies.js';
import { renderQuickReplyAdmin, renderQuickReplyModal, quickReplyResults } from './quick-reply-views.js';
import { createAuthExperience, toggleAuthPassword } from './auth-experience.js';

const root = document.querySelector('#app');
const modal = document.querySelector('#modal');
const discardDialog = document.querySelector('#discard-dialog');
const formEdits = createFormEdits();
const profilePhotoDrafts = new WeakMap();
let editGeneration = 0;
let leaveRequest;
let lastEditorFocus;
let reconnectBusy = false;
const pageMotion = createPageMotion();
const replyDrafts = createReplyDrafts();
const iconSheet = new Image();
iconSheet.onload = () => document.documentElement.classList.add('icon-sheet-ready');
iconSheet.src = '/brand/icons-3d-v2.png';
const key = 'ho-atendimento-demo-v1';
const sessionKey = key + '-profile';
let state, profileId, stream, sessionProbe, selectedHistory, historyRequest;
let runtime = 'checking';
let connection = 'connecting';
let sessionEpoch = 0;
let pendingMutations = 0;
let signingOut = false;
let changingPassword = false;
let devicePoll;
const isProduction = () => runtime === 'production';
const themeKey = 'ho-atendimento-theme';
const systemTheme = matchMedia('(prefers-color-scheme: dark)');
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const drawerQuery = matchMedia('(max-width: 960px)');
const compactFilters = matchMedia('(max-width: 700px)');
const compactNavigation = matchMedia('(max-width: 760px), (max-width: 960px) and (pointer: coarse) and (max-height: 600px)');
const sectionNavigation = createSectionNavigation({ reducedMotion: () => reducedMotion.matches });
const sidebarKey = 'ho-sidebar-collapsed';
let sidebarCollapsed = false;
try { sidebarCollapsed = localStorage.getItem(sidebarKey) === 'true'; } catch {}
const themeLabel = { system: 'Automático', light: 'Claro', dark: 'Escuro' };
const themeGlyph = {
  system: '<rect x="3" y="4" width="18" height="13" rx="2"/><path d="M8 21h8m-4-4v4"/>',
  light: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M4.9 4.9l1.4 1.4m11.4 11.4 1.4 1.4m0-14.2-1.4 1.4M6.3 17.7l-1.4 1.4"/>',
  dark: '<path d="M20.7 14.4A8.9 8.9 0 1 1 9.6 3.3a7.1 7.1 0 0 0 11.1 11.1Z"/>',
};
let deviceTheme = 'system';
let savingTheme = false;
try {
  const saved = localStorage.getItem(themeKey);
  if (accountThemes.includes(saved)) deviceTheme = saved;
} catch {}

function selectedTheme() {
  const accountTheme = state && !state.mustChangePassword && currentUser(state)?.accountTheme;
  return accountThemes.includes(accountTheme) ? accountTheme : deviceTheme;
}

function themeButtonContent() {
  return `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${themeGlyph[selectedTheme()]}</svg>`;
}

function applyTheme() {
  const themePreference = selectedTheme();
  const dark = themePreference === 'dark' || (themePreference === 'system' && systemTheme.matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  document.documentElement.dataset.themePreference = themePreference;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', dark ? '#172129' : '#f4f4f0');
  for (const trigger of root.querySelectorAll('.theme-toggle')) {
    const label = `Tema atual: ${themeLabel[themePreference]}. Alterar tema`;
    trigger.innerHTML = themeButtonContent() + (trigger.classList.contains('sidebar-theme') ? `<span>Tema ${themeLabel[themePreference].toLocaleLowerCase('pt-BR')}</span>` : '');
    trigger.title = label;
    trigger.setAttribute('aria-label', label);
  }
}

async function changeTheme(theme) {
  if (!accountThemes.includes(theme)) throw new Error('Selecione um tema válido.');
  if (state && !state.mustChangePassword && currentUser(state)) {
    if (isProduction()) await syncProduction(() => productionClient.saveAccountTheme(theme));
    else {
      currentUser(state).accountTheme = theme;
      saveDemoState();
    }
  } else {
    deviceTheme = theme;
    try { localStorage.setItem(themeKey, theme); } catch {}
  }
  applyTheme();
}

async function cycleTheme() {
  if (savingTheme) return;
  savingTheme = true;
  try {
    const theme = accountThemes[(accountThemes.indexOf(selectedTheme()) + 1) % accountThemes.length];
    await changeTheme(theme);
  } catch (error) {
    if (!handleAuthError(error)) notify(error.message, true);
  } finally { savingTheme = false; }
}

systemTheme.addEventListener('change', applyTheme);
applyTheme();
createAuthExperience(root, { onMount: applyTheme });

const revealObserver = typeof IntersectionObserver === 'function' ? new IntersectionObserver((entries, observer) => {
  for (const entry of entries) {
    if (!entry.isIntersecting) continue;
    entry.target.classList.add('is-visible');
    observer.unobserve(entry.target);
  }
}, { threshold: 0.06 }) : null;
document.documentElement.classList.toggle('reveal-ready', Boolean(revealObserver && !reducedMotion.matches));
let lastRevealPage;
reducedMotion.addEventListener('change', () => {
  document.documentElement.classList.toggle('reveal-ready', Boolean(revealObserver && !reducedMotion.matches));
  if (reducedMotion.matches) {
    root.classList.remove('is-page-entering');
    revealObserver?.disconnect();
    root.querySelectorAll('.reveal').forEach(node => node.classList.add('is-visible'));
  }
});

function revealContent() {
  revealObserver?.disconnect();
  const observe = revealObserver && !reducedMotion.matches && lastRevealPage !== view.page;
  lastRevealPage = view.page;
  for (const node of root.querySelectorAll('.reveal')) {
    if (observe) revealObserver.observe(node);
    else node.classList.add('is-visible');
  }
}

function loadState(value) {
  try {
    const data = JSON.parse(value || 'null');
    if (data?.users?.length && data?.flow && data?.settings && data?.audit && data?.conversations && data?.categories && data?.departments && data?.leads) {
      data.currentUserId = data.users.find(u => u.id === profileId && u.active)?.id ?? data.users.find(u => u.role === 'admin' && u.active)?.id;
      if (currentUser(data)) return data;
    }
  } catch {}
  const seed = initialState();
  if (seed.users.some(u => u.id === profileId && u.active)) seed.currentUserId = profileId;
  return seed;
}
function savedState() { try { return localStorage.getItem(key); } catch { return null; } }
const view = { page:'dashboard', selected:null, tab:'all', query:'', department:'', reportDays:7, dashboardDays:7, dashboardDay:'', menu:false, inboxFilters:false };
let menuOpener;
let inboxListScroll = 0;
const adminFilters = new Map();
const filterDisclosure = new Map();
const leadDrafts = new Map();
const seenInboxNotices = new Map();
const adminFilterNames = {
  team: ['query', 'role', 'status', 'department'],
  departments: ['query', 'status'],
  leads: ['query', 'status', 'department'],
  audit: ['query', 'period'],
};
const filtersFor = (page) => adminFilters.get(page) ?? {};

function clearAdminSession() {
  view.menu = false;
  menuOpener = undefined;
  view.inboxFilters = false;
  inboxListScroll = 0;
  sectionNavigation.reset();
  document.documentElement.classList.remove('drawer-open');
  reconnectBusy = false;
  ++editGeneration;
  leaveRequest = undefined;
  lastEditorFocus = undefined;
  if (discardDialog.open) discardDialog.close();
  adminFilters.clear();
  filterDisclosure.clear();
  leadDrafts.clear();
  seenInboxNotices.clear();
  clearTimeout(devicePoll);
  pageMotion.reset();
  replyDrafts.clear();
  delete view.campaignPreview;
  delete view.settingsTab;
  view.dashboardDay = '';
  document.querySelector('#incoming-pop')?.replaceChildren();
}
const groups = [
  ['Atendimento', [['dashboard','Visão geral','dashboard'],['inbox','Caixa de entrada','inbox-tray'],['leads','Leads','funnel','viewLeads'],['reports','Relatórios','pie-chart','viewReports']]],
  ['Equipe', [['team','Equipe e usuários','users','manageUsers'],['roles','Permissões','shield','manageUsers'],['departments','Departamentos','building','manageDepartments']]],
  ['Jornada do contato', [['flow','Pré-atendimento','flow','manageFlow'],['categories','Encerramentos','list-checks','manageCategories'],['quick-replies','Mensagens rápidas','message-square','manageSettings']]],
  ['Sistema', [['automation','Automação e IA','sparkles','manageSettings'],['whatsapp','WhatsApp Business','whatsapp','manageSettings'],['settings','Preferências','sliders','manageSettings'],['audit','Auditoria','timeline','viewAudit']]]
];
const roleText = {admin:'Administração',supervisor:'Supervisão',agent:'Atendimento'};
const presenceText = {available:'Disponível',away:'Em pausa',offline:'Offline'};
const activePage = () => groups.flatMap(([,items]) => items).find(([key]) => key === view.page);
const activeGroup = () => groups.find(([,items]) => items.some(([key]) => key === view.page))?.[0] ?? 'Atendimento';
function allowed(page) {
  const item = groups.flatMap(([,items]) => items).find(([key]) => key === page);
  return !!item && (!item[3] || can(state,item[3]));
}
function locationToView() {
  if (!state || state.mustChangePassword) return;
  const [page,id] = location.hash.slice(1).split('/');
  view.page = allowed(page) ? page : currentUser(state).role === 'agent' ? 'inbox' : 'dashboard';
  view.selected = view.page === 'inbox' && id && getVisibleConversations(state).some(c => c.id === id) ? id : null;
  view.menu = false;
  view.inboxFilters = false;
}
window.addEventListener('hashchange', () => {
  if (!state || state.mustChangePassword) return;
  const requested = location.hash;
  const requestedState = history.state;
  const previous = '#' + view.page + (view.selected ? '/' + view.selected : '');
  history.replaceState(null, '', previous);
  requestLeave(() => {
    if (modal.open) modal.close();
    history.replaceState(requestedState, '', requested);
    locationToView(); render();
    if (view.page === 'inbox') {
      if (view.selected) focusConversation();
      else if (compactNavigation.matches) focusInboxList();
    }
  }, { modalOnly: requested.slice(1).split('/')[0] === view.page });
});
window.addEventListener('storage', e => {
  if (e.key === sidebarKey) { sidebarCollapsed = e.newValue === 'true'; syncNavigation(); }
  if (e.key === themeKey) {
    deviceTheme = accountThemes.includes(e.newValue) ? e.newValue : 'system';
    applyTheme();
  }
  if (runtime === 'demo' && e.key === key) {
    const previous = state;
    state = loadState(e.newValue);
    if (previous?.currentUserId !== state.currentUserId) {
      clearAdminSession();
      if (modal.open) modal.close();
      locationToView();
      render();
    } else {
      showIncomingPop(previous);
      renderRealtime();
    }
  }
});

function focusConversation() {
  root.querySelector('.conversation-head h2[tabindex="-1"]')?.focus({ preventScroll: true });
}
function focusInboxList() {
  root.querySelector('#inbox-conversations-title')?.focus({ preventScroll: true });
}

function go(page,id,inboxTab,approved = false,inboxDepartment = '') {
  if (!allowed(page)) return;
  if (!approved) return requestLeave(() => go(page,id,inboxTab,true,inboxDepartment), { modalOnly: page === view.page });
  if (modal.open) modal.close();
  const changingPage = page !== view.page;
  if (changingPage || id) { view.tab = 'all'; view.query = ''; view.department = ''; }
  view.page = page;
  view.selected = id || null;
  if (page === 'inbox' && inboxTab === 'queued') view.tab = 'queued';
  if (page === 'inbox' && inboxDepartment) view.department = inboxDepartment;
  view.menu = false;
  view.inboxFilters = false;
  history.replaceState(null,'','#' + page + (id ? '/' + id : ''));
  render();
  if (!drawerQuery.matches) root.querySelector('#sidebar [aria-current="page"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  if (page === 'inbox' && id) focusConversation();
  else root.querySelector('#main')?.focus({ preventScroll: true });
  if (changingPage || page !== 'inbox') window.scrollTo({top:0});
}

function watchForms(container) {
  for (const form of container.querySelectorAll('form[data-form]')) if (tracksEdits(form)) formEdits.watch(form);
}

function syncFormEdit(form) {
  if (!tracksEdits(form)) return;
  if (formEdits.changed(form)) form.dataset.edited = '';
  else delete form.dataset.edited;
}

function workingForms(modalOnly = false) {
  return [...(modalOnly ? [] : root.querySelectorAll('form[data-form]')),
    ...(modal.open ? modal.querySelectorAll('form[data-form]') : [])].filter(tracksEdits);
}

document.addEventListener('focusin', event => {
  if (tracksEdits(event.target.form)) lastEditorFocus = event.target;
});

function requestLeave(action, { modalOnly = false } = {}) {
  if (leaveRequest) return;
  const forms = workingForms(modalOnly);
  if (forms.some(form => form.dataset.busy)) { notify('Aguarde a conclusão do salvamento.', true); return; }
  const dirty = forms.filter(form => form.hasAttribute('data-edited'));
  if (!dirty.length) { action(); return; }
  const focus = lastEditorFocus?.isConnected && dirty.some(form => form.contains(lastEditorFocus))
    ? lastEditorFocus : document.activeElement;
  leaveRequest = { action, forms: dirty, epoch: sessionEpoch, focus };
  discardDialog.innerHTML = `<div class="dialog-head"><div><h2 id="discard-title">Descartar alterações?</h2><p>Há alterações que ainda não foram salvas. Você pode voltar ao formulário e continuar de onde parou.</p></div></div><div class="dialog-foot"><button type="button" class="btn btn-secondary" data-action="keep-editing" autofocus>Continuar editando</button><button type="button" class="btn btn-danger" data-action="discard-edits">Descartar alterações</button></div>`;
  discardDialog.showModal();
}

function resolveLeave(discard) {
  const request = leaveRequest;
  leaveRequest = undefined;
  if (discardDialog.open) discardDialog.close();
  if (!request || request.epoch !== sessionEpoch) return;
  if (discard) {
    for (const form of request.forms) {
      if (form.dataset.form === 'lead') leadDrafts.delete(form.elements.id.value);
      delete form.dataset.edited;
      formEdits.saved(form);
    }
    request.action();
  } else if (request.focus?.isConnected) {
    const hiddenPreference = request.focus.closest('.preferences-panel[hidden]');
    const tab = hiddenPreference && document.getElementById(hiddenPreference.getAttribute('aria-labelledby'));
    if (tab) selectSettingsTab(tab);
    request.focus.focus({ preventScroll: true });
  }
}

discardDialog.addEventListener('cancel', event => { event.preventDefault(); resolveLeave(false); });
discardDialog.addEventListener('click', event => { if (event.target === discardDialog) resolveLeave(false); });
modal.addEventListener('cancel', event => {
  event.preventDefault();
  requestLeave(() => modal.close(), { modalOnly: true });
});
window.addEventListener('beforeunload', event => {
  if (state && (workingForms().some(form => form.hasAttribute('data-edited')) || leadDrafts.size || replyDrafts.hasAny())) {
    event.preventDefault(); event.returnValue = '';
  }
});

function setMobileMenu(open, opener) {
  if (open) menuOpener = opener || document.activeElement;
  view.menu = open;
  syncNavigation();
  const selector = open ? '#sidebar [aria-current="page"], #sidebar .nav-item' : '.mobile-menu';
  const active = open && root.querySelector('#sidebar [aria-current="page"]');
  if (open) {
    active?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    (active || root.querySelector(selector))?.focus({ preventScroll: true });
  }
  else {
    const dockOpener = menuOpener?.closest('.mobile-dock') && compactNavigation.matches
      ? root.querySelector('.mobile-dock [data-action="menu"]') : null;
    (menuOpener?.isConnected ? menuOpener : dockOpener || primaryMenuTrigger())?.focus({ preventScroll: true });
    menuOpener = undefined;
  }
}

function primaryMenuTrigger() {
  return view.page === 'inbox' && compactNavigation.matches
    ? root.querySelector('.inbox-menu-trigger') : root.querySelector('.mobile-menu');
}

function syncInboxFilters() {
  const panel = root.querySelector('#inbox-department-panel');
  if (!panel) return;
  panel.hidden = !view.inboxFilters;
  for (const trigger of root.querySelectorAll('[data-action="inbox-filters"]')) {
    trigger.setAttribute('aria-expanded', String(view.inboxFilters));
  }
  root.querySelector('#inbox-conversations-title')?.setAttribute('aria-level', compactNavigation.matches ? '1' : '2');
}

function inboxFilterTrigger() {
  return root.querySelector(compactNavigation.matches ? '.inbox-filter-toggle' : '.inbox-dept-filter');
}

function focusInboxDepartment(option) {
  if (!option) return;
  option.focus({ preventScroll: true });
  const panel = option.closest('#inbox-department-panel');
  if (option.offsetTop < panel.scrollTop) panel.scrollTop = option.offsetTop;
  const bottom = option.offsetTop + option.offsetHeight;
  if (bottom > panel.scrollTop + panel.clientHeight) panel.scrollTop = bottom - panel.clientHeight;
}

function setInboxFilters(open, restoreFocus = false) {
  view.inboxFilters = open;
  syncInboxFilters();
  if (open) focusInboxDepartment(root.querySelector('#inbox-department-panel [aria-selected="true"]'));
  else if (restoreFocus) inboxFilterTrigger()?.focus({ preventScroll: true });
}

function fitComposer(field = root.querySelector('#message')) {
  if (field?.tagName !== 'TEXTAREA') return;
  const viewport = window.visualViewport;
  const available = viewport && (!viewport.scale || viewport.scale === 1) ? viewport.height : window.innerHeight;
  const limit = compactNavigation.matches && Number.isFinite(available) ? Math.min(132, Math.max(72, Math.floor(available * .24))) : 132;
  field.style.height = 'auto';
  field.style.height = `${Math.min(limit, Math.max(44, field.scrollHeight))}px`;
  field.style.overflowY = field.scrollHeight > limit ? 'auto' : 'hidden';
}

function quickReplyConversation() {
  const composer = root.querySelector('#message');
  return composer && getVisibleConversations(state).find(item => item.id === composer.form.elements.id.value && item.status === 'active');
}

function fillQuickReplies(query = '') {
  const conversation = quickReplyConversation();
  const list = root.querySelector('.quick-reply-results');
  if (conversation && list) list.innerHTML = quickReplyResults(state, conversation.departmentId, query);
}

function showQuickReplies(open, { query = '', focusSearch = false, restoreFocus = false } = {}) {
  const panel = root.querySelector('#quick-reply-picker');
  if (!panel) return;
  panel.hidden = !open;
  root.querySelector('[data-action="quick-replies"]')?.setAttribute('aria-expanded', String(open));
  if (open) {
    const search = panel.querySelector('[data-quick-reply-search]');
    search.value = query; fillQuickReplies(query);
    if (focusSearch) search.focus({ preventScroll: true });
  } else if (restoreFocus) root.querySelector('#message')?.focus({ preventScroll: true });
}

function insertQuickReply(id) {
  const conversation = quickReplyConversation();
  if (!conversation) return;
  const item = conversationQuickReplies(state, conversation.departmentId).find(row => row.id === id);
  const field = root.querySelector('#message');
  if (!item || !field || field.form.dataset.busy) { notify('Esta mensagem não está disponível para este atendimento.', true); return; }
  const command = /^\/[a-z0-9_-]*$/i.test(field.value);
  const start = command ? 0 : field.selectionStart;
  const end = command ? field.value.length : field.selectionEnd;
  if (field.value.length - (end - start) + item.body.length > 2000) { notify('O texto completo ultrapassa 2.000 caracteres. Ajuste o rascunho antes de inserir.', true); return; }
  field.setRangeText(item.body, start, end, 'end');
  replyDrafts.set(conversation.id, field.value); fitComposer(field);
  showQuickReplies(false); field.focus({ preventScroll: true });
}

function syncNavigation() {
  const shell = root.querySelector('.lente-shell');
  if (!shell) return;
  const overlay = drawerQuery.matches && view.menu;
  shell.classList.toggle('menu-open', overlay);
  shell.classList.toggle('sidebar-collapsed', sidebarCollapsed);
  shell.classList.toggle('is-conversation-open', Boolean(root.querySelector('.inbox-mobile-open')));
  document.documentElement.classList.toggle('drawer-open', overlay);
  root.querySelector('#sidebar').inert = drawerQuery.matches && !overlay;
  root.querySelector('.main-shell').inert = overlay;
  root.querySelector('.mobile-dock').inert = overlay;
  for (const button of root.querySelectorAll('[data-action="menu"]')) {
    button.setAttribute('aria-expanded', String(overlay));
    if (button.matches('.mobile-menu,.inbox-menu-trigger')) button.setAttribute('aria-label', overlay ? 'Fechar menu' : 'Abrir menu');
  }
  const toggle = root.querySelector('[data-action="toggle-sidebar"]');
  toggle.setAttribute('aria-expanded', String(!sidebarCollapsed));
  toggle.setAttribute('aria-label', sidebarCollapsed ? 'Expandir menu lateral' : 'Recolher menu lateral');
}

function updateViewportHeight() {
  const viewport = window.visualViewport;
  const height = viewport && (!viewport.scale || viewport.scale === 1) ? viewport.height : window.innerHeight;
  if (Number.isFinite(height) && height > 0) document.documentElement.style.setProperty('--app-viewport-height', `${Math.round(height)}px`);
  root.classList.toggle('has-short-viewport', Number.isFinite(height) && height < 420);
  const top = viewport && (!viewport.scale || viewport.scale === 1) ? viewport.offsetTop : 0;
  document.documentElement.style.setProperty('--app-viewport-top', `${Math.max(0, Math.round(top || 0))}px`);
  fitComposer();
}
window.addEventListener('resize', updateViewportHeight);
window.visualViewport?.addEventListener('resize', updateViewportHeight);
window.visualViewport?.addEventListener('scroll', updateViewportHeight);
updateViewportHeight();
drawerQuery.addEventListener('change', () => {
  const sidebarFocused = root.querySelector('#sidebar')?.contains(document.activeElement);
  view.menu = false; syncNavigation();
  if (drawerQuery.matches && sidebarFocused) {
    const target = compactNavigation.matches && root.querySelector('.is-conversation-open') ? root.querySelector('.inbox-back') : primaryMenuTrigger();
    target?.focus({ preventScroll: true });
  }
});
compactFilters.addEventListener('change', syncAdminFilterReset);
compactNavigation.addEventListener('change', syncInboxFilters);
document.addEventListener('keydown', event => {
  if (event.key !== 'Tab' || !drawerQuery.matches || !view.menu || modal.open || discardDialog.open) return;
  const sidebar = root.querySelector('#sidebar');
  const controls = Array.from(sidebar.querySelectorAll('button:not([disabled]),a[href]'));
  const first = controls[0], last = controls.at(-1);
  if (!first) return;
  if (!sidebar.contains(document.activeElement) || (event.shiftKey && document.activeElement === first)) { event.preventDefault(); (event.shiftKey ? last : first).focus(); }
  else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
});

function mobileDock(queued) {
  const shortcuts = [
    ['dashboard', 'Início', 'home'],
    ['inbox', 'Conversas', 'message-circle'],
    ['leads', 'Leads', 'funnel'],
    ['reports', 'Relatórios', 'chart'],
  ].filter(([page]) => allowed(page));
  const inMenu = !shortcuts.some(([page]) => page === view.page);
  const glyph = (name, badge = '') => `<i class="dock-glyph" aria-hidden="true">${icon(name, 22)}${badge}</i>`;
  return `<nav class="mobile-dock" data-slots="${Math.max(4, shortcuts.length + 1)}" aria-label="Atalhos principais">
    ${shortcuts.map(([page, label, symbol]) => {
      const count = page === 'inbox' ? queued : 0;
      return `<button type="button" data-page="${page}" aria-label="${label}${count ? `, ${count} na fila` : ''}"${view.page === page ? ' aria-current="page"' : ''}>
        ${glyph(symbol, count ? `<small>${count > 99 ? '99+' : count}</small>` : '')}<span>${label}</span>
      </button>`;
    }).join('')}
    ${shortcuts.length === 2 ? `<button type="button" data-action="modal" data-modal="profile">${glyph('user')}<span>Conta</span></button>` : ''}
    <button type="button" class="${inMenu ? 'is-active' : ''}" data-action="menu" aria-label="${inMenu ? `Menu, página atual: ${esc(activePage()?.[1])}` : 'Menu completo'}" aria-controls="sidebar" aria-expanded="${view.menu}">
      ${glyph('more')}<span>Menu</span>
    </button>
  </nav>`;
}

document.addEventListener('keydown', event => {
  if (event.key !== 'Escape' || event.isComposing || modal.open || discardDialog.open) return;
  if (view.menu) {
    event.preventDefault();
    setMobileMenu(false);
  } else if (root.querySelector('#quick-reply-picker:not([hidden])')) {
    event.preventDefault(); showQuickReplies(false, { restoreFocus: true });
  } else if (root.querySelector('.conversation-overflow[open]')) {
    event.preventDefault();
    const menu = root.querySelector('.conversation-overflow[open]');
    menu.open = false; menu.querySelector('summary')?.focus();
  } else if (view.inboxFilters) {
    event.preventDefault(); setInboxFilters(false, true);
  } else if (event.target.dataset?.adminFilter === 'query' && event.target.value) {
    event.preventDefault();
    event.target.value = '';
    updateAdminFilter(event.target);
  }
});

function sidebar(actor,queued) {
  const channelStatus = state.whatsapp?.connected === true ? (state.whatsapp.mode === 'observe' ? 'Em observação' : 'Conectado')
    : state.whatsapp?.configured === true ? 'Configurado' : 'Não conectado';
  const profileLabel = actor.role === 'agent'
    ? `<small data-presence="${esc(actor.status)}"><i aria-hidden="true"></i>${esc(presenceText[actor.status] ?? 'Offline')}</small>`
    : `<small>${roleText[actor.role]}</small>`;
  return `<aside class="sidebar" id="sidebar" aria-label="Menu principal">
    <div class="mobile-menu-handle" aria-hidden="true"></div>
    <button type="button" class="sidebar-close icon-button" data-action="menu" aria-label="Fechar menu" aria-controls="sidebar" aria-expanded="${view.menu}">${icon('x', 21)}</button>
    <button class="brand" data-page="dashboard" aria-label="Hospital de Olhos de Rio Verde: visão geral">
      <span class="brand-icon"><img src="/brand/mark-3d.svg" width="37" height="37" alt=""></span>
      <span><strong>Hospital de Olhos</strong><small>Rio Verde</small></span>
    </button>
    <nav class="side-nav" aria-label="Seções do painel">${groups.map(([label,items]) => {
      const menu = items.filter(item => !item[3] || can(state,item[3]));
      return menu.length ? `<div class="nav-group"><p>${label}</p><div class="nav-group-items">${menu.map(([id,name,symbol]) => `<button class="nav-item ${view.page === id ? 'is-active' : ''}" data-page="${id}" aria-label="${name}" title="${name}" ${view.page === id ? 'aria-current="page"' : ''}>${icon3d(symbol,28)}<span>${name}</span>${id === 'inbox' && queued ? `<small>${queued}</small>` : ''}</button>`).join('')}</div></div>` : '';
    }).join('')}</nav>
    <div class="sidebar-foot">
      <button class="theme-toggle sidebar-theme" type="button" data-action="theme-toggle"></button>
      ${can(state,'manageSettings') ? `<button class="channel-card" data-page="whatsapp" aria-label="WhatsApp Business: ${channelStatus}" title="WhatsApp Business: ${channelStatus}"><span class="channel-icon">${icon('whatsapp',19)}</span><span><strong>WhatsApp Business</strong><small class="${state.whatsapp?.connected ? 'channel-connected' : ''}"><i></i> ${channelStatus}</small></span>${icon('chevron',14)}</button>` : ''}
      ${actor.role === 'admin' ? `<button class="side-support" type="button" data-action="modal" data-modal="support-report" aria-label="Reportar problema" title="Reportar problema">${icon('flag',17)}<span>Reportar problema</span></button>` : ''}
      <button class="side-profile" data-action="modal" data-modal="profile" aria-label="Minha conta: ${esc(actor.name)}" title="Minha conta">${accountAvatar(actor.name,35,actor.avatarUrl)}<span><strong>${esc(actor.name)}</strong>${profileLabel}</span>${icon('chevron-down',15)}</button>
    </div>
  </aside>`;
}

const connectionText = { connecting: 'Conectando', live: 'Ao vivo', reconnecting: 'Reconectando' };

function setConnection(value) {
  if (connection === value) return;
  connection = value;
  const badge = root.querySelector('[data-connection]');
  if (badge) {
    badge.dataset.connection = value;
    badge.lastElementChild.textContent = connectionText[value];
  }
  const notice = root.querySelector('[data-connection-notice]');
  if (notice) {
    notice.hidden = value === 'live';
    notice.querySelector('strong').textContent = value === 'connecting' ? 'Sincronizando a central' : 'Reconectando à central';
  }
}

function renderAdminPage() {
  if (view.page === 'quick-replies') return renderQuickReplyAdmin(state);
  if (view.page === 'automation') return renderAutomation({ state, view });
  return renderAdmin(view.page, state, { reportDays: view.reportDays, filters: filtersFor(view.page), settingsTab: view.settingsTab });
}

function selectSettingsTab(tab) {
  view.settingsTab = tab.dataset.id;
  for (const button of tab.parentElement.querySelectorAll('[role="tab"]')) {
    const selected = button === tab;
    button.setAttribute('aria-selected', String(selected));
    button.tabIndex = selected ? 0 : -1;
    document.getElementById(button.getAttribute('aria-controls')).hidden = !selected;
  }
  tab.focus({ preventScroll: true });
}

function syncAdminFilterReset() {
  for (const button of root.querySelectorAll('[data-lead-stage]')) {
    button.setAttribute('aria-pressed', String(button.dataset.leadStage === (filtersFor('leads').status || '')));
  }
  const reset = root.querySelector('.admin-filter-toolbar [data-action="reset-admin-filters"]');
  if (reset) reset.disabled = !Object.values(filtersFor(view.page)).some(Boolean);
  const toolbar = root.querySelector('.admin-filter-toolbar');
  if (!toolbar) return;
  const count = Object.entries(filtersFor(view.page)).filter(([name,value]) => name !== 'query' && value).length;
  const open = !compactFilters.matches || (filterDisclosure.get(view.page) ?? count > 0);
  toolbar.dataset.filtersOpen = String(open);
  const advanced = toolbar.querySelector('[data-advanced-filters]');
  advanced.id = `advanced-filters-${view.page}`;
  const toggle = toolbar.querySelector('[data-action="toggle-admin-filters"]');
  toggle.setAttribute('aria-controls', advanced.id);
  toggle.setAttribute('aria-expanded', String(open));
  if (!open && advanced.contains(document.activeElement)) toggle.focus({ preventScroll: true });
  const badge = toggle.querySelector('[data-filter-active-count]');
  badge.textContent = String(count); badge.hidden = !count;
}

function adminFilterFocus() {
  const field = document.activeElement;
  const name = field?.dataset.adminFilter;
  if (!name || !adminFilterNames[view.page]?.includes(name)
    || !field.closest(`.lente-admin-${view.page}`)) return null;
  return { name, start: field.selectionStart, end: field.selectionEnd, direction: field.selectionDirection };
}

function restoreAdminFilterFocus(focus) {
  if (!focus) return;
  const field = root.querySelector(`[data-admin-filter="${focus.name}"]`);
  field?.focus({ preventScroll: true });
  if (field && Number.isInteger(focus.start)) {
    field.setSelectionRange(focus.start, focus.end, focus.direction ?? 'none');
  }
}

function restoreLeadDrafts(container) {
  if (view.page !== 'leads' || !leadDrafts.size) return;
  const leads = new Map(state.leads.map(lead => [lead.id, lead]));
  for (const [id, value] of leadDrafts) {
    if (!leads.has(id) || leads.get(id).status === value) leadDrafts.delete(id);
  }
  for (const form of container.querySelectorAll('form[data-form="lead"]')) {
    const status = leadDrafts.get(form.elements.id.value);
    if (status !== undefined) {
      form.elements.status.value = status;
      form.dataset.edited = '';
    } else { formEdits.saved(form); delete form.dataset.edited; }
  }
}

function renderAdminFilterResults() {
  const current = root.querySelector('[data-admin-filter-results]');
  if (!current) return;
  const template = document.createElement('template');
  template.innerHTML = renderAdminPage();
  const next = template.content.querySelector('[data-admin-filter-results]');
  if (!next) return;
  for (const button of root.querySelectorAll('[data-lead-stage]')) {
    const replacement = [...template.content.querySelectorAll('[data-lead-stage]')].find(item => item.dataset.leadStage === button.dataset.leadStage);
    if (replacement) button.querySelector('strong').textContent = replacement.querySelector('strong').textContent;
  }
  restoreLeadDrafts(next);
  for (const node of next.querySelectorAll('.reveal')) node.classList.add('is-visible');
  current.replaceChildren(...next.childNodes);
  const message = next.dataset.adminFilterStatus;
  const status = root.querySelector('[role="status"][data-admin-filter-status]');
  if (message !== undefined) {
    current.dataset.adminFilterStatus = message;
    if (status && status.textContent !== message) status.textContent = message;
  }
  syncAdminFilterReset();
}

function updateAdminFilter(field) {
  const name = field.dataset.adminFilter;
  if (!adminFilterNames[view.page]?.includes(name)) return;
  const current = filtersFor(view.page);
  if ((current[name] ?? '') === field.value) return;
  adminFilters.set(view.page, { ...current, [name]: field.value });
  renderAdminFilterResults();
}

function resetAdminFilters() {
  adminFilters.delete(view.page);
  for (const field of root.querySelectorAll('[data-admin-filter]')) field.value = '';
  renderAdminFilterResults();
  root.querySelector('[data-admin-filter="query"]')?.focus({ preventScroll: true });
}

function setReplyBusy(form, busy) {
  if (busy) { form.dataset.busy = 'true'; form.setAttribute('aria-busy', 'true'); }
  else { delete form.dataset.busy; form.removeAttribute('aria-busy'); }
  const button = form.querySelector('button[type="submit"]');
  button.disabled = busy;
  button.setAttribute('aria-label', busy ? 'Enviando mensagem' : 'Enviar mensagem');
  button.innerHTML = icon(busy ? 'clock' : 'send', 18) + `<span>${busy ? 'Enviando…' : 'Enviar'}</span>`;
}

function render(preserveSearch = false) {
  if (!state) return;
  if (state.mustChangePassword) {
    root.innerHTML = renderPasswordGate();
    return;
  }
  const actor = currentUser(state);
  const sidebarScroll = root.querySelector('.side-nav')?.scrollTop ?? 0;
  const listScope = JSON.stringify([actor.id, view.tab, view.query, view.department]);
  if (view.page === 'inbox') {
    if (root.dataset.inboxListScope !== listScope) inboxListScroll = 0;
    else if (!(compactNavigation.matches && root.querySelector('.is-conversation-open'))) inboxListScroll = root.querySelector('.conversation-list')?.scrollTop ?? inboxListScroll;
  }
  const editScope = `${editGeneration}:${actor.id}:${actor.role}:${JSON.stringify(actor.departmentIds)}`;
  const preservedForms = root.dataset.editScope === editScope && root.dataset.section === view.page
    ? Array.from(root.querySelectorAll('form[data-edited]')) : [];
  const sameDraftActor = replyDrafts.scope(actor.id);
  const previousComposer = root.querySelector('#message');
  const previousPicker = root.querySelector('#quick-reply-picker');
  const pickerState = previousPicker && !previousPicker.hidden ? { conversationId: previousComposer?.form.elements.id.value,
    query: previousPicker.querySelector('[data-quick-reply-search]').value,
    focused: document.activeElement?.matches('[data-quick-reply-search]'), scroll: previousPicker.querySelector('.quick-reply-results').scrollTop } : null;
  if (sameDraftActor && previousComposer) replyDrafts.set(previousComposer.form.elements.id.value, previousComposer.value);
  replyDrafts.retain(getVisibleConversations(state).filter(conversation => conversation.status === 'active'
    && (actor.role !== 'agent' || conversation.agentId === actor.id)).map(conversation => conversation.id));
  if (!allowed(view.page)) locationToView();
  const filterFocus = adminFilterFocus();
  const focused = document.activeElement;
  const controlAction = focused?.dataset.action;
  const retainControl = ['dashboard-range', 'dashboard-day', 'report-range'].includes(controlAction);
  const queued = getVisibleConversations(state).filter(c => c.status === 'queued' && !isObservedEntry(state, c)).length;
  const notices = notifications({ readOpen: true }).filter(notice => notice.unread);
  const unread = notices.length;
  const cursor = preserveSearch ? document.activeElement?.selectionStart : null;
  const page = view.page === 'dashboard' ? renderDashboard(state, view.dashboardDays, view.dashboardDay)
    : view.page === 'inbox' ? renderInbox(inboxState(), view, { unread, personal: personalInboxNotices(notices, actor.id) }) : renderAdminPage();
  root.classList.toggle('is-page-entering', pageMotion.shouldEnter(view.page, reducedMotion.matches));
  root.dataset.section = view.page;
  root.dataset.role = actor.role;
  root.innerHTML = `<div class="app-shell lente-shell ${view.menu ? 'menu-open' : ''} ${sidebarCollapsed ? 'sidebar-collapsed' : ''}">
    ${sidebar(actor,queued)}
    <button class="nav-scrim" data-action="menu" aria-hidden="true" tabindex="-1"></button>
    <div class="main-shell">
      <header class="topbar workspace-topbar">
        <div class="breadcrumb">
          <button class="icon-button desktop-menu-toggle" type="button" data-action="toggle-sidebar" aria-controls="sidebar" aria-expanded="${!sidebarCollapsed}" aria-label="Recolher menu lateral">${icon('sidebar-panel',21)}</button>
          <button class="icon-button mobile-menu" type="button" aria-label="${view.menu ? 'Fechar menu' : 'Abrir menu'}" aria-controls="sidebar" aria-expanded="${view.menu}" data-action="menu">${icon('menu',20)}</button>
          <div class="topbar-location">${sectionMark(view.page, 21)}<div class="topbar-location-copy">
            <span>${esc(activeGroup())}</span><strong>${esc(activePage()?.[1] ?? 'Visão geral')}</strong>
          </div></div>
        </div>
        <div class="top-actions">
          ${isProduction() ? `<span class="live-pill" data-connection="${connection}" role="status" aria-live="polite"><i></i><span>${connectionText[connection]}</span></span>`
            : ''}
          <div class="topbar-tools">
            <button class="icon-button theme-toggle" type="button" data-action="theme-toggle"></button>
            <button class="icon-button notification" type="button" aria-label="${unread ? `Ver notificações, ${unread} não lidas` : 'Ver notificações'}" data-action="modal" data-modal="notifications">${icon('bell',20)}${unread ? `<small class="header-unread" aria-hidden="true">${unread > 9 ? '9+' : unread}</small>` : ''}</button>
          </div>
          <button class="top-profile" type="button" aria-label="Abrir minha conta: ${esc(actor.name)}, ${esc(roleText[actor.role])}" data-action="modal" data-modal="profile">${accountAvatar(actor.name,34,actor.avatarUrl)}<span class="top-account-label"><strong>${esc(actor.name.split(' ')[0])}</strong><small>${esc(roleText[actor.role])}</small></span>${icon('chevron-down',14)}</button>
        </div>
      </header>
      ${isProduction() ? `<div class="connection-notice" data-connection-notice role="status"${connection === 'live' ? ' hidden' : ''}>${icon('info', 18)}<div><strong>${connection === 'connecting' ? 'Sincronizando a central' : 'Reconectando à central'}</strong><p>Os dados podem estar desatualizados. Seus rascunhos continuam nesta aba.</p></div><button type="button" class="btn btn-secondary" data-action="refresh-connection"${reconnectBusy ? ' disabled' : ''}>Atualizar agora</button></div>` : ''}
      <main id="main" tabindex="-1" class="main-content">${page}</main>
      <footer class="workspace-footer"><span class="workspace-signature">Hospital de Olhos de Rio Verde</span><span class="workspace-timezone">${icon('clock', 14)} Horário de Brasília</span></footer>
    </div>
    ${mobileDock(queued)}
  </div>`;
  root.querySelector('.side-nav').scrollTop = sidebarScroll;
  if (view.page === 'inbox') {
    root.dataset.inboxListScope = listScope;
    const list = root.querySelector('.conversation-list');
    if (list) list.scrollTop = inboxListScroll;
  }
  for (const form of preservedForms) {
    const next = Array.from(root.querySelectorAll('form[data-form]')).find(candidate => candidate.dataset.form === form.dataset.form
      && (candidate.elements.id?.value ?? '') === (form.elements.id?.value ?? ''));
    if (next) next.replaceWith(form);
  }
  root.dataset.editScope = editScope;
  watchForms(root);
  sectionNavigation.mount(root, view.page);
  syncNavigation();
  syncInboxFilters();
  const chat = document.querySelector('#chat-history');
  if (chat) chat.scrollTop = chat.scrollHeight;
  const composer = root.querySelector('#message');
  if (composer) {
    const id = composer.form.elements.id.value;
    composer.value = replyDrafts.get(id);
    fitComposer(composer);
    if (replyDrafts.isSending(id)) setReplyBusy(composer.form, true);
    if (sameDraftActor && pickerState?.conversationId === id) {
      showQuickReplies(true, { query: pickerState.query, focusSearch: pickerState.focused });
      root.querySelector('.quick-reply-results').scrollTop = pickerState.scroll;
    }
  }
  if (preserveSearch) {
    const input = root.querySelector('[data-action="inbox-search"]');
    input?.focus();
    if (typeof cursor === 'number') input?.setSelectionRange(cursor,cursor);
  }
  restoreLeadDrafts(root);
  restoreAdminFilterFocus(filterFocus);
  if (retainControl) root.querySelector(`[data-action="${controlAction}"]`)?.focus({ preventScroll: true });
  if (controlAction === 'settings-tab') root.querySelector('.preferences-tabs [aria-selected="true"]')?.focus({ preventScroll: true });
  if (controlAction === 'inbox-filters') inboxFilterTrigger()?.focus({ preventScroll: true });
  if (controlAction === 'inbox-department' && view.inboxFilters) {
    const options = [...root.querySelectorAll('#inbox-department-panel [role="option"]')];
    focusInboxDepartment(options.find(option => option.dataset.id === focused.dataset.id) ?? options.find(option => option.getAttribute('aria-selected') === 'true'));
  }
  syncAdminFilterReset();
  for (const form of root.querySelectorAll('form:has([data-step])')) if (!preservedForms.includes(form)) showWizardStep(form, 0);
  applyTheme();
  revealContent();
  if (isProduction()) loadSelectedHistory();
}

function messageKey(message) {
  return message.id ?? message.externalMessageId ?? message.metaMessageId
    ?? JSON.stringify([message.from, message.at, message.text]);
}

function inboxState() {
  if (!selectedHistory || selectedHistory.conversation.id !== view.selected) return state;
  const summary = state.conversations.find(c => c.id === view.selected);
  if (!summary) return state;
  const messages = new Map(selectedHistory.conversation.messages.map(message => [messageKey(message), message]));
  for (const message of summary.messages) {
    const key = messageKey(message);
    messages.set(key, { ...messages.get(key), ...message });
  }
  const conversation = { ...summary, messages: [...messages.values()] };
  return { ...state, conversations: state.conversations.map(c => c === summary ? conversation : c) };
}

function loadSelectedHistory() {
  const summary = view.page === 'inbox' && state.conversations.find(c => c.id === view.selected);
  if (!summary) {
    historyRequest = selectedHistory = undefined;
    return;
  }
  if (selectedHistory && selectedHistory.conversation.id !== summary.id) selectedHistory = undefined;
  const signature = JSON.stringify([summary.messageCount, summary.deliveryRevision, summary.messages]);
  if (selectedHistory?.signature === signature && selectedHistory.conversation.id === summary.id) return;
  if (historyRequest?.id === summary.id && historyRequest.signature === signature) return;
  const request = { id: summary.id, signature };
  historyRequest = request;
  productionClient.getConversation(summary.id).then(({ conversation }) => {
    if (historyRequest !== request || view.selected !== request.id || conversation?.id !== request.id) return;
    selectedHistory = { conversation, signature };
    historyRequest = undefined;
    renderRealtime();
  }).catch(error => {
    if (historyRequest !== request) return;
    historyRequest = undefined;
    if (!handleAuthError(error) && !selectedHistory) notify('Não foi possível carregar o histórico desta conversa.', true);
  });
}

function renderRealtime() {
  if (!state || pendingMutations || root.querySelector('form[data-edited]')) return;
  const active = document.activeElement;
  const drawerFocus = view.menu ? [...root.querySelectorAll('#sidebar button')].indexOf(active) : -1;
  const searchFocused = active?.dataset.action === 'inbox-search';
  const history = root.querySelector('#chat-history');
  const historyPosition = history && history.scrollHeight - history.scrollTop - history.clientHeight > 24
    ? history.scrollTop : null;
  const composer = root.querySelector('#message');
  const wasTyping = composer && active === composer;
  const start = wasTyping ? composer.selectionStart : null;
  const end = wasTyping ? composer.selectionEnd : null;
  render(searchFocused);
  if (drawerFocus >= 0 && view.menu) root.querySelectorAll('#sidebar button')[drawerFocus]?.focus({ preventScroll: true });
  const nextHistory = root.querySelector('#chat-history');
  if (nextHistory && historyPosition !== null) nextHistory.scrollTop = historyPosition;
  const nextComposer = root.querySelector('#message');
  if (nextComposer && nextComposer.form.elements.id?.value === composer?.form.elements.id?.value) {
    if (wasTyping) {
      nextComposer.focus();
      if (start !== null) nextComposer.setSelectionRange(start, end);
    }
  }
}

function acceptProductionState(next) {
  if (!Array.isArray(next?.users) || !currentUser(next)) throw new Error('Não foi possível verificar a sessão.');
  const previous = state;
  const sameActor = previous?.currentUserId === next.currentUserId;
  if (sameActor && Number.isInteger(previous.revision) && Number.isInteger(next.revision)) {
    if (next.revision < previous.revision) return false;
    if (next.revision === previous.revision && previous.mustChangePassword === next.mustChangePassword) return false;
  }
  state = { ...next, mode: 'production' };
  applyTheme();
  const oldActor = previous && currentUser(previous);
  const newActor = currentUser(state);
  const accessChanged = oldActor && (!sameActor || oldActor.role !== newActor.role || next.mustChangePassword
    || Boolean(oldActor.receptionBackup) !== Boolean(newActor.receptionBackup)
    || JSON.stringify(oldActor.departmentIds) !== JSON.stringify(newActor.departmentIds));
  if (accessChanged) {
    clearAdminSession();
    historyRequest = selectedHistory = undefined;
    if (modal.open) modal.close();
    locationToView();
    render();
  } else if (previous && sameActor && !next.mustChangePassword) {
    showIncomingPop(previous);
  }
  return true;
}

function stopRealtime() {
  stream?.close();
  stream = undefined;
  clearTimeout(sessionProbe);
  sessionProbe = undefined;
}

function endSession(message = '') {
  ++sessionEpoch;
  stopRealtime();
  setConnection('connecting');
  state = historyRequest = selectedHistory = undefined;
  clearAdminSession();
  pendingMutations = 0;
  if (modal.open) modal.close();
  modal.replaceChildren();
  document.querySelector('#toasts').replaceChildren();
  root.innerHTML = renderLogin({ message });
}

function handleAuthError(error) {
  if (isProduction() && error.status === 401) {
    endSession('Sua sessão foi encerrada. Entre novamente para continuar.');
    return true;
  }
  return false;
}

function scheduleSessionProbe(delay = 2000) {
  if (sessionProbe || !state || state.mustChangePassword) return;
  const epoch = sessionEpoch;
  sessionProbe = setTimeout(async () => {
    sessionProbe = undefined;
    try {
      const { state: next } = await productionClient.getState();
      if (epoch !== sessionEpoch) return;
      if (acceptProductionState(next)) renderRealtime();
    } catch (error) {
      if (epoch !== sessionEpoch || handleAuthError(error)) return;
    }
    if (connection !== 'live') {
      if (stream?.readyState === 2) connectRealtime();
      scheduleSessionProbe(8000);
    }
  }, delay);
}

function connectRealtime() {
  if (!state || state.mustChangePassword) return;
  stream?.close();
  const epoch = sessionEpoch;
  const connected = () => {
    clearTimeout(sessionProbe);
    sessionProbe = undefined;
    setConnection('live');
  };
  const source = watchProductionState({
    onState(next) {
      if (stream !== source || sessionEpoch !== epoch) return;
      try {
        if (acceptProductionState(next)) renderRealtime();
        connected();
      } catch {
        setConnection('reconnecting');
        scheduleSessionProbe();
      }
    },
    onOpen() {
      if (stream === source && sessionEpoch === epoch) connected();
    },
    onError() {
      if (stream !== source || sessionEpoch !== epoch) return;
      setConnection('reconnecting');
      scheduleSessionProbe();
    },
    onSessionEnded() {
      if (stream === source && sessionEpoch === epoch) endSession('Sua sessão foi encerrada. Entre novamente para continuar.');
    },
  });
  stream = source;
  if (!source) {
    setConnection('reconnecting');
    scheduleSessionProbe();
  }
}

function enterProductionSession(next) {
  if (!Array.isArray(next?.users) || !currentUser(next)) throw new Error('Não foi possível verificar a sessão.');
  ++sessionEpoch;
  stopRealtime();
  setConnection('connecting');
  acceptProductionState(next);
  locationToView();
  render();
  connectRealtime();
}

async function boot() {
  const epoch = ++sessionEpoch;
  runtime = 'checking';
  root.innerHTML = renderStartup();
  try {
    const config = await discoverProduction();
    if (epoch !== sessionEpoch) return;
    if (!config) {
      runtime = 'demo';
      try { profileId = sessionStorage.getItem(sessionKey); } catch {}
      state = loadState(savedState());
      locationToView();
      render();
      return;
    }
    runtime = 'production';
    const { state: next } = await productionClient.getState();
    if (epoch === sessionEpoch) enterProductionSession(next);
  } catch (error) {
    if (epoch !== sessionEpoch) return;
    if (isProduction() && error.status === 401) endSession();
    else root.innerHTML = renderStartup(error.message);
  }
}

function notify(text,error = false) {
  const item = document.createElement('div');
  item.className = 'toast' + (error ? ' toast-error' : '');
  item.innerHTML = icon(error ? 'info' : 'check-circle',20) + '<span>' + esc(text) + '</span>';
  const list = document.querySelector('#toasts');
  list.replaceChildren(item);
  setTimeout(() => item.remove(),4500);
}

function noticeMark(kind, size = 21) {
  return kind === 'assignment' ? visualMark('headset', 'jade', size) : visualMark('message-circle', 'blue', size);
}

function showIncomingPop(previous) {
  const host = document.querySelector('#incoming-pop');
  const active = new Set(getVisibleConversations(state).filter(item => item.status === 'active' && item.agentId === state.currentUserId).map(item => item.id));
  const readThrough = state.notificationsReadAt ?? state.notificationReads?.[state.currentUserId];
  const previousRead = previous.notificationsReadAt ?? previous.notificationReads?.[state.currentUserId];
  for (const card of [...host.children]) {
    if (!active.has(card.dataset.conversationId) || (readThrough !== previousRead && Date.parse(card.dataset.at) <= Date.parse(readThrough))) card.remove();
  }
  for (const id of seenInboxNotices.keys()) if (!active.has(id)) seenInboxNotices.delete(id);
  const notices = newPersonalInboxNotices(previous, state).filter(notice =>
    document.hidden || modal.open || view.selected !== notice.item.id || root.querySelector('.conversation-view')?.dataset.conversationId !== notice.item.id);
  for (const { item, at, kind, description } of notices.slice(0, 2).reverse()) {
    const existing = [...host.children].find(card => card.dataset.conversationId === item.id);
    if (existing?.contains(document.activeElement)) continue;
    existing?.remove();
    const department = state.departments.find(department => department.id === item.departmentId);
    const pop = document.createElement('article');
    pop.className = 'incoming-pop';
    pop.dataset.conversationId = item.id;
    pop.dataset.kind = kind;
    pop.dataset.at = at;
    pop.innerHTML = `<button type="button" class="incoming-open" data-action="open-incoming" data-id="${esc(item.id)}">
      ${noticeMark(kind)}<span class="incoming-copy">
        <span class="incoming-title">${description}<time datetime="${esc(at)}">${esc(fmtTime(at))}</time></span>
        <strong>${esc(item.name)}</strong>
        <span class="incoming-meta">${department ? `<span>${esc(department.name)}</span>` : ''}<span class="incoming-link">Abrir conversa ${icon('chevron', 13)}</span></span>
      </span></button>
      <button class="incoming-dismiss" type="button" data-action="dismiss-incoming" aria-label="Dispensar aviso de ${esc(item.name)}">${icon('x',17)}</button>`;
    host.prepend(pop);
    function expire() {
      if (!pop.isConnected) return;
      if (pop.contains(document.activeElement) || pop.matches(':hover')) setTimeout(expire, 2_000);
      else pop.remove();
    }
    setTimeout(expire, 12_000);
  }
  for (const card of [...host.children].slice(2)) if (!card.contains(document.activeElement)) card.remove();
}
async function syncProduction(request) {
  const epoch = sessionEpoch;
  ++pendingMutations;
  try {
    const { state: next } = await request();
    if (epoch !== sessionEpoch) throw new Error('Sua sessão foi encerrada.');
    acceptProductionState(next);
  } finally {
    if (epoch === sessionEpoch) --pendingMutations;
  }
}

function saveDemoState() {
  try {
    const { currentUserId, ...shared } = state;
    localStorage.setItem(key, JSON.stringify(shared));
  } catch {}
}

async function update(action) {
  if (isProduction()) return syncProduction(() => productionClient.applyAction(action));
  const previous = state;
  if (action.type === 'saveQuickReply') state = applyQuickReplyAction(state, action);
  else state = ['saveTopic', 'saveAutomationSettings', 'classifyLead', 'saveCampaign', 'reviewLeadClassification', 'saveLeadConsent'].includes(action.type)
    ? applyAutomationAction(state, action) : applyAction(state, action);
  if (action.type === 'switchUser') {
    profileId = state.currentUserId;
    try { sessionStorage.setItem(sessionKey, profileId); } catch {}
  } else {
    saveDemoState();
    showIncomingPop(previous);
  }
}

function notifications({ readOpen = false } = {}) {
  const notices = collectNotifications(state);
  const openId = readOpen && view.page === 'inbox' && !document.hidden && !modal.open ? view.selected : null;
  for (const notice of notices) {
    if (!isPersonalInboxNotice(notice, state.currentUserId)) continue;
    const id = notice.item.id;
    const seen = seenInboxNotices.get(id) ?? {};
    if (id === openId) {
      seen[notice.kind] = notice.key;
      seenInboxNotices.set(id, seen);
    }
    if (seen[notice.kind] === notice.key) notice.unread = false;
  }
  if (openId) {
    const card = [...document.querySelectorAll('.incoming-pop')].find(item => item.dataset.conversationId === openId);
    card?.remove();
  }
  return notices;
}

function renderNotifications(personal = false) {
  const all = notifications();
  const notices = personal ? [...personalInboxNotices(all, state.currentUserId).values()] : all;
  const rows = (personal ? notices : notices.slice(0, 14)).map(({ item, at, kind, description, lead, unread }) => `
    <button class="notification-row${unread ? ' notice-unread' : ''}" type="button"
      data-action="${personal ? 'open-incoming' : lead ? 'open-lead' : 'conversation'}" data-id="${esc(item.id)}">
      ${personal ? noticeMark(kind, 18) : avatar(item.name, 33)}<span><strong>${esc(item.name)}</strong><small>${description} · ${fmtDate(at)}</small></span>
      ${unread ? '<i aria-hidden="true"></i><span class="sr-only">Não lida</span>' : ''}
    </button>`).join('');
  return `<div class="dialog-head">
    <div><h2 id="dialog-title">${personal ? 'Para você' : 'Notificações'}</h2>${personal ? '' : '<p>Conversas, encaminhamentos e envios que precisam de atenção.</p>'}</div>
    <button class="icon-button" type="button" data-action="close-modal" aria-label="Fechar">${icon('x')}</button>
  </div><div class="dialog-body">${rows || '<p class="small-empty">Nenhuma notificação recente.</p>'}</div>
  ${!personal && notices.some(notice => notice.unread) ? '<div class="dialog-foot"><button type="button" class="btn btn-secondary" data-action="mark-notifications-read">Marcar todas como lidas</button></div>' : ''}`;
}

async function markNotificationsRead() {
  if (isProduction()) await syncProduction(productionClient.readNotifications);
  else {
    state.notificationReads = { ...state.notificationReads, [state.currentUserId]: new Date().toISOString() };
    saveDemoState();
  }
  document.querySelector('#incoming-pop').replaceChildren();
  render();
  if (modal.open && modal.dataset.view === 'notifications') openModal('notifications');
}

async function encodeProfilePhoto(file) {
  if (!file || !['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || file.size > 12 * 1024 * 1024) {
    throw new Error('Escolha uma imagem JPEG, PNG ou WebP de até 12 MB.');
  }
  let image;
  try { image = await createImageBitmap(file); }
  catch { throw new Error('Não foi possível abrir esta imagem.'); }
  try {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 256;
    const context = canvas.getContext('2d');
    const size = Math.min(image.width, image.height);
    context.fillStyle = '#fff';
    context.fillRect(0, 0, 256, 256);
    context.drawImage(image, (image.width - size) / 2, (image.height - size) / 2, size, size, 0, 0, 256, 256);
    for (const quality of [.9, .8, .65, .5]) {
      const jpeg = canvas.toDataURL('image/jpeg', quality).split(',')[1];
      const padding = jpeg.endsWith('==') ? 2 : jpeg.endsWith('=') ? 1 : 0;
      if (jpeg.length * .75 - padding <= 120 * 1024) return jpeg;
    }
    throw new Error('Não foi possível compactar esta imagem.');
  } finally {
    image.close();
  }
}

function resetProfilePhotoSelection(form) {
  form.elements.photo.value = '';
  profilePhotoDrafts.delete(form);
  const preview = form.querySelector('[data-profile-photo-preview]');
  preview.removeAttribute('src');
  preview.hidden = true;
  form.querySelector('[data-profile-avatar]').hidden = false;
  form.querySelector('[data-profile-photo-edit]').hidden = true;
  form.querySelector('[data-action="remove-profile-photo"]').hidden = !currentUser(state)?.avatarUrl;
  form.querySelector('[data-auth-feedback]').hidden = true;
  syncFormEdit(form);
}

async function previewProfilePhoto(input) {
  const form = input.form;
  const file = input.files[0];
  if (!file) { resetProfilePhotoSelection(form); return; }
  const draft = { file };
  profilePhotoDrafts.set(form, draft);
  const preview = form.querySelector('[data-profile-photo-preview]');
  const avatar = form.querySelector('[data-profile-avatar]');
  const label = form.querySelector('[data-profile-photo-name]');
  const save = form.querySelector('[type="submit"]');
  const isCurrent = () => modal.open && form.isConnected && profilePhotoDrafts.get(form) === draft;
  preview.hidden = true;
  avatar.hidden = false;
  label.textContent = 'Preparando a prévia…';
  form.querySelector('[data-auth-feedback]').hidden = true;
  form.querySelector('[data-action="remove-profile-photo"]').hidden = true;
  form.querySelector('[data-profile-photo-edit]').hidden = false;
  save.disabled = true;
  try {
    draft.data = await encodeProfilePhoto(file);
    if (!isCurrent()) return;
    preview.src = `data:image/jpeg;base64,${draft.data}`;
    preview.hidden = false;
    avatar.hidden = true;
    label.textContent = file.name;
    save.disabled = false;
  } catch (error) {
    if (!isCurrent()) return;
    resetProfilePhotoSelection(form);
    showFormError(form, error.message);
  }
}

function syncProfilePresence(form) {
  form.querySelector('.account-presence-save').disabled = Boolean(form.dataset.busy) || form.elements.status.value === form.dataset.currentPresence;
}

async function setProfilePhoto(data) {
  if (isProduction()) await syncProduction(() => productionClient.savePhoto(data));
  else {
    currentUser(state).avatarUrl = data ? `data:image/jpeg;base64,${data}` : undefined;
    saveDemoState();
  }
  render();
  if (modal.open && modal.dataset.view === 'profile') {
    const actor = currentUser(state);
    const form = modal.querySelector('[data-form="profile-photo"]');
    form.querySelector('[data-profile-avatar]').innerHTML = accountAvatar(actor.name, 72, actor.avatarUrl);
    resetProfilePhotoSelection(form);
  }
  notify(data ? 'Foto do perfil atualizada.' : 'Foto padrão do hospital restaurada.');
}

function wizardSteps(form) {
  return Array.from(form.querySelectorAll('[data-step]'));
}

function showWizardStep(form, index) {
  const steps = wizardSteps(form);
  if (!steps.length) return;
  form.noValidate = true;
  steps.forEach((step, i) => { step.hidden = i !== index; });
  for (const node of form.querySelectorAll('[data-step-prev]')) node.hidden = index === 0;
  for (const node of form.querySelectorAll('[data-step-next]')) node.hidden = index === steps.length - 1;
  for (const node of form.querySelectorAll('[data-step-submit],button[type="submit"]')) node.hidden = index !== steps.length - 1;
  for (const node of form.querySelectorAll('[data-step-current]')) node.textContent = String(index + 1);
  for (const node of form.querySelectorAll('[data-step-total]')) node.textContent = String(steps.length);
  form.style.setProperty('--wizard-progress', `${((index + 1) / steps.length) * 100}%`);
}

function firstInvalid(container) {
  return Array.from(container.querySelectorAll('input,select,textarea')).find(control => !control.validity.valid);
}

function processFeedback(form, currentStep) {
  const data = new FormData(form);
  const issue = processFormIssue(form.dataset.form, { ...Object.fromEntries(data), departmentIds: data.getAll('departmentIds') }, state);
  if (!issue) return true;
  const field = form.querySelector(`[name="${issue.field}"]:not(:disabled)`) ?? form.querySelector('[name="role"]');
  const step = field?.closest('[data-step]');
  if (!step || (currentStep && currentStep !== step)) return true;
  showWizardStep(form, wizardSteps(form).indexOf(step));
  const feedback = step.querySelector('[data-process-feedback]');
  if (feedback) { feedback.textContent = issue.message; feedback.hidden = false; }
  field.focus();
  return false;
}

function updateOperationOutcome(form) {
  const closure = form.querySelector('[data-closure-outcome]');
  if (closure) closure.innerHTML = renderClosureOutcome(state, form.elements.categoryId.value);
  const transfer = form.querySelector('[data-transfer-outcome]');
  if (transfer) transfer.innerHTML = renderTransferOutcome(state, form.elements.departmentId.value);
  const leadTransfer = form.querySelector('[data-lead-transfer-outcome]');
  if (leadTransfer) leadTransfer.innerHTML = renderLeadTransferOutcome(state, form.elements.departmentId.value);
}

for (const type of ['input', 'change']) document.addEventListener(type, event => {
  if (modal.contains(event.target)) {
    markFormEdited(event.target);
    const form = event.target.form;
    if (type === 'change' && form?.dataset.form === 'profile-photo') void previewProfilePhoto(event.target);
    if (form?.matches('[data-current-presence]')) syncProfilePresence(form);
  }
  for (const feedback of event.target.form?.querySelectorAll('[data-process-feedback]') ?? []) feedback.hidden = true;
  if (type === 'change' && event.target.form?.matches('[data-form="close"],[data-form="transfer"],[data-form="reassignLead"]')) updateOperationOutcome(event.target.form);
});

function validateWizard(form) {
  const steps = wizardSteps(form);
  if (!steps.length) return true;
  if (steps.findIndex(step => !step.hidden) < steps.length - 1) {
    moveWizard(form, 1);
    return false;
  }
  const invalid = firstInvalid(form);
  if (!invalid) return processFeedback(form);
  const index = steps.findIndex(step => step.contains(invalid));
  if (index >= 0) showWizardStep(form, index);
  invalid.reportValidity();
  return false;
}

function moveWizard(form, direction) {
  const steps = wizardSteps(form);
  const index = steps.findIndex(step => !step.hidden);
  const next = index + direction;
  if (index < 0 || next < 0 || next >= steps.length) return;
  const invalid = direction > 0 && firstInvalid(steps[index]);
  if (invalid) { invalid.reportValidity(); return; }
  if (direction > 0 && !processFeedback(form, steps[index])) return;
  updateOperationOutcome(form);
  showWizardStep(form, next);
  steps[next].querySelector('.wizard-step-title')?.focus();
}
function openModal(name,id,approved = false) {
  if (state.mustChangePassword) return;
  if (modal.open && !approved) return requestLeave(() => openModal(name,id,true), { modalOnly: true });
  let html;
  if (name === 'profile') {
    const actor = currentUser(state);
    html = renderAccountProfile(actor, roleText[actor.role], isProduction() ? undefined : state.users, {
      theme: selectedTheme(),
      departments: state.departments.filter(department => actor.departmentIds?.includes(department.id)).map(department => department.name),
    });
  }
  else if (isProduction() && name === 'password-change') html = renderPasswordDialog();
  else if (name === 'notifications' || name === 'inbox-notices') html = renderNotifications(name === 'inbox-notices');
  else if (name === 'support-report' && currentUser(state)?.role === 'admin') html = renderSupportReport({
    page: activePage()?.[1] ?? 'Visão geral',
    connected: state.whatsapp?.connected === true,
    automatic: state.supportReport?.automatic === true,
  });
  else html = (name === 'quick-reply' ? renderQuickReplyModal(state,id) : '') || renderOperationModal(name,state,id) || renderAdminModal(name,state,id) || renderAutomationModal({ name, id, state, view });
  if (!html) return;
  modal.innerHTML = html;
  modal.dataset.view = name;
  watchForms(modal);
  const wizard = modal.querySelector('form:has([data-step])');
  if (wizard) showWizardStep(wizard, 0);
  const heading = modal.querySelector('h2,h3');
  if (heading && !heading.id) heading.id = 'dialog-title';
  if (heading) modal.setAttribute('aria-labelledby', heading.id);
  if (!modal.open) modal.showModal();
}

function showDeviceStatus(status, error) {
  const image = modal.querySelector('[data-device-qr]');
  const hasCode = status.status === 'qr' && status.expiresAt > Date.now()
    && /^data:image\/png;base64,[\w+/]+=*$/.test(status.qr ?? '');
  if (hasCode) {
    if (image.getAttribute('src') !== status.qr) image.src = status.qr;
  } else image.removeAttribute('src');
  image.hidden = !hasCode;
  modal.querySelector('[data-device-placeholder]').hidden = hasCode;
  const progress = modal.querySelector('[data-device-progress]');
  const message = error || (hasCode ? 'Pronto para escanear. O QR Code se renova automaticamente.' : ({
    idle: 'O QR Code expirou. Gere outro para continuar.',
    connected: 'Aparelho vinculado com sucesso.',
    wrong_number: 'O número escaneado é diferente do número de atendimento configurado.',
    error: 'A conexão foi interrompida. Tente gerar um novo QR Code.',
  })[status.status] || 'Aguardando o QR Code…');
  if (progress.textContent !== message) progress.textContent = message;
  modal.querySelector('[data-action="device-connect"]').hidden = !error && !['idle', 'wrong_number', 'error'].includes(status.status);
}

async function pairDevice(epoch) {
  clearTimeout(devicePoll);
  const progress = modal.querySelector('[data-device-progress]');
  const isCurrent = () => epoch === sessionEpoch && modal.open && progress?.isConnected;
  showDeviceStatus({ status: 'connecting' });
  async function poll(begin = false) {
    if (!isCurrent()) return;
    try {
      const next = await (begin ? productionClient.beginDeviceConnection() : productionClient.deviceConnectionStatus());
      if (!isCurrent()) return;
      showDeviceStatus(next);
      if (['connecting', 'qr'].includes(next.status)) {
        devicePoll = setTimeout(() => void poll(), 1600);
      } else if (next.status === 'connected') {
        const { state: updated } = await productionClient.getState();
        if (isCurrent()) {
          acceptProductionState(updated);
          render();
        }
      }
    } catch (error) {
      if (isCurrent() && !handleAuthError(error)) showDeviceStatus({}, error.message);
    }
  }
  await poll(true);
}
function exportLeads() {
  if (!can(state,'viewLeads')) return;
  const leads = getAdminLeadResults(state, filtersFor('leads'));
  if (!leads.length) return notify('Nenhum lead corresponde aos filtros.');
  const headers = ['Contato','Departamento','Motivo','Status','Criado em'];
  const labels = {new:'Novo',in_progress:'Em acompanhamento',converted:'Convertido',lost:'Perdido'};
  const rows = leads.map(l => [l.name,state.departments.find(d => d.id === l.departmentId)?.name,state.categories.find(c => c.id === l.categoryId)?.name,labels[l.status] ?? l.status,fmtDate(l.createdAt)]);
  downloadCsv('leads-hospital-de-olhos.csv', [headers, ...rows]);
  notify('Lista de leads exportada.');
}

function showFormError(form, message) {
  if (!form.isConnected) { notify(message, true); return; }
  const feedback = form.querySelector('[data-auth-feedback]');
  if (feedback) {
    feedback.className = 'auth-feedback auth-feedback-error';
    feedback.setAttribute('role', 'alert');
    feedback.textContent = message;
    feedback.hidden = false;
  } else if (modal.open && modal.contains(form)) {
    const alert = modal.querySelector('.dialog-error') ?? document.createElement('p');
    alert.className = 'dialog-error';
    alert.setAttribute('role', 'alert');
    alert.textContent = message;
    if (!alert.isConnected) modal.firstElementChild?.after(alert);
  } else notify(message, true);
}

async function signOut() {
  if (!isProduction() || !state || signingOut) return;
  if (changingPassword) {
    notify('Aguarde a atualização da senha.', true);
    return;
  }
  const epoch = sessionEpoch;
  signingOut = true;
  try {
    await productionClient.logout();
    if (epoch === sessionEpoch) endSession();
  } catch (error) {
    if (epoch === sessionEpoch && !handleAuthError(error)) notify(error.message, true);
  } finally {
    signingOut = false;
  }
}

async function submitAuthForm(form, values) {
  const kind = form.dataset.form;
  if (kind === 'password-change' && changingPassword) return;
  let epoch = sessionEpoch;
  try {
    if (kind === 'login' && !state) {
      const login = await productionClient.login(values.email, values.password);
      const next = login?.state ?? (await productionClient.getState()).state;
      if (epoch === sessionEpoch) enterProductionSession(next);
    } else if (kind === 'password-reset' && !state) {
      await productionClient.resetPassword(values.email);
      if (epoch === sessionEpoch) {
        root.innerHTML = renderLogin({
          email: values.email,
          message: 'Se o e-mail estiver cadastrado, você receberá instruções para redefinir a senha.',
          tone: 'success',
        });
        root.querySelector('[name="email"]').focus();
      }
    } else if (kind === 'password-change' && state) {
      if (values.newPassword !== values.confirmPassword) throw new Error('As duas novas senhas precisam ser iguais.');
      if (pendingMutations) throw new Error('Aguarde o salvamento em andamento.');
      changingPassword = true;
      const firstAccess = state.mustChangePassword;
      epoch = ++sessionEpoch;
      historyRequest = undefined;
      stopRealtime();
      setConnection('connecting');
      const { state: next } = await productionClient.changePassword(values.currentPassword, values.newPassword);
      if (epoch !== sessionEpoch) return;
      if (modal.open) modal.close();
      enterProductionSession(next);
      if (!firstAccess) notify('Senha atualizada.');
    }
  } catch (error) {
    if (epoch !== sessionEpoch) return;
    if (kind === 'password-change') {
      if (error.status === 401) {
        try {
          await productionClient.getState();
        } catch (sessionError) {
          if (epoch === sessionEpoch && handleAuthError(sessionError)) return;
        }
        if (epoch !== sessionEpoch) return;
      }
      if (!stream) connectRealtime();
    }
    if (kind === 'login' && error.status === 401) {
      showFormError(form, 'E-mail ou senha inválidos.');
    } else showFormError(form, error.message);
  } finally {
    if (kind === 'password-change') changingPassword = false;
  }
}

document.addEventListener('click', async e => {
  const target = e.target.closest('[data-page],[data-action],[data-step-next],[data-step-prev]');
  if (!target || target.matches('input,select,textarea')) return;
  const {page,action,id,modal: modalName} = target.dataset;
  if (action === 'keep-editing' || action === 'discard-edits') { resolveLeave(action === 'discard-edits'); return; }
  if (action === 'retry-startup') { await boot(); return; }
  if (action === 'logout') { await signOut(); return; }
  if (action === 'theme-toggle') { await cycleTheme(); return; }
  if (action === 'auth-password-toggle') { toggleAuthPassword(target); return; }
  if (action === 'password-reset-screen' || action === 'login-screen') {
    if (!isProduction() || state || target.form?.dataset.busy) return;
    const email = target.form?.elements.email?.value;
    root.innerHTML = action === 'password-reset-screen' ? renderPasswordReset(email) : renderLogin({ email });
    root.querySelector('[name="email"]').focus();
    return;
  }
  if (!state || state.mustChangePassword) return;
  if (target.matches('[data-step-next],[data-step-prev]') && target.form) {
    moveWizard(target.form, target.matches('[data-step-next]') ? 1 : -1);
    return;
  }
  const epoch = sessionEpoch;
  try {
    if (page) { go(page, undefined, target.dataset.inboxTab); return; }
    switch (action) {
      case 'quick-replies': showQuickReplies(root.querySelector('#quick-reply-picker').hidden, { focusSearch: !compactNavigation.matches }); break;
      case 'close-quick-replies': showQuickReplies(false, { restoreFocus: true }); break;
      case 'insert-quick-reply': insertQuickReply(id); break;
      case 'toggle-quick-reply': {
        if (!can(state, 'manageSettings')) break;
        const item = quickReplyItems(state).find(row => row.id === id);
        if (!item) break;
        target.disabled = true;
        try { await update({ type: 'saveQuickReply', quickReply: { ...item, active: !item.active } }); render(); notify(item.active ? 'Mensagem pausada.' : 'Mensagem ativada.'); }
        finally { target.disabled = false; }
        break;
      }
      case 'page-section': sectionNavigation.navigate(target.dataset.sectionTarget); break;
      case 'settings-tab': selectSettingsTab(target); break;
      case 'department-queue':
        if (can(state, 'manageDepartments') && state.departments.some(department => department.id === id)) {
          go('inbox', undefined, 'queued', false, id);
        }
        break;
      case 'lead-stage': {
        const status = target.dataset.leadStage;
        if (view.page !== 'leads' || !can(state, 'viewLeads') || !['', 'new', 'in_progress', 'converted', 'lost'].includes(status)) break;
        const field = root.querySelector('[data-admin-filter="status"]');
        if (field) { field.value = status; updateAdminFilter(field); }
        break;
      }
      case 'toggle-sidebar':
        sidebarCollapsed = !sidebarCollapsed;
        try { localStorage.setItem(sidebarKey, String(sidebarCollapsed)); } catch {}
        syncNavigation();
        break;
      case 'toggle-admin-filters':
        filterDisclosure.set(view.page, target.getAttribute('aria-expanded') !== 'true');
        syncAdminFilterReset();
        break;
      case 'refresh-connection': {
        if (!isProduction() || reconnectBusy) break;
        reconnectBusy = true; target.disabled = true;
        try {
          const { state: next } = await productionClient.getState();
          if (epoch !== sessionEpoch) break;
          acceptProductionState(next); renderRealtime(); connectRealtime();
        } finally {
          if (epoch === sessionEpoch) {
            reconnectBusy = false;
            const button = root.querySelector('[data-action="refresh-connection"]');
            if (button) button.disabled = false;
          }
        }
        break;
      }
      case 'open-lead': {
        if (!can(state, 'viewLeads')) break;
        if (!getVisibleLeads(state).some(lead => lead.id === id)) { notify('Este lead não está mais disponível para o seu perfil.', true); break; }
        requestLeave(() => {
          adminFilters.delete('leads');
          go('leads', undefined, undefined, true);
          const form = Array.from(root.querySelectorAll('form[data-form="lead"]')).find(candidate => candidate.elements.id.value === id);
          const row = form?.closest('tr');
          if (row) { row.tabIndex = -1; row.classList.add('lead-focus-target'); row.focus({ preventScroll: true }); row.scrollIntoView({ block: 'center' }); }
        }, { modalOnly: view.page === 'leads' });
        break;
      }
      case 'menu': setMobileMenu(!view.menu, target); break;
      case 'modal':
        if (target.closest('.conversation-overflow')) target.closest('.conversation-overflow').open = false;
        openModal(modalName,id); break;
      case 'inbox-filters':
        setInboxFilters(!view.inboxFilters, true);
        break;
      case 'inbox-department': {
        setInboxFilters(false);
        if (view.department !== id) {
          view.department = id;
          view.selected = null;
          history.replaceState(null, '', '#inbox');
          render();
        }
        inboxFilterTrigger()?.focus({ preventScroll: true });
        break;
      }
      case 'close-modal': requestLeave(() => modal.close(), { modalOnly: true }); break;
      case 'next-conversation': go('inbox', id); break;
      case 'conversation':
        requestLeave(() => {
          if (modal.open) modal.close();
          if (view.page !== 'inbox') go('inbox',id,undefined,true);
          else {
            const push = compactNavigation.matches && view.selected !== id;
            view.selected = id;
            if (push) history.pushState({ inboxMobileChat: true }, '', '#inbox/' + id);
            else history.replaceState(null, '', '#inbox/' + id);
            render(); focusConversation();
          }
        }, { modalOnly: view.page === 'inbox' });
        break;
      case 'inbox-back':
        if (compactNavigation.matches && history.state?.inboxMobileChat) { history.back(); break; }
        view.selected = null;
        history.replaceState(null,'','#inbox');
        render();
        if (compactNavigation.matches) {
          focusInboxList();
        } else root.querySelector('[data-action="inbox-search"]')?.focus({ preventScroll: true });
        break;
      case 'inbox-tab': view.tab = id; view.selected = null; history.replaceState(null,'','#inbox'); render(); break;
      case 'claim':
        target.disabled = true;
        try {
          await update({type:'claim',id});
          view.tab = 'all';
          render();
          focusConversation();
          notify('Atendimento atribuído a você.');
        } finally {
          target.disabled = false;
        }
        break;
      case 'export-leads': exportLeads(); break;
      case 'export-operations':
        if (can(state, 'viewReports') && ['reports', 'dashboard'].includes(view.page)) {
          exportOperations(state, view.page === 'reports' ? view.reportDays : view.dashboardDays);
          notify('Relatório exportado.');
        }
        break;
      case 'dismiss-incoming': target.closest('.incoming-pop')?.remove(); break;
      case 'open-incoming':
        if (!getVisibleConversations(state).some(item => item.id === id && item.status === 'active' && item.agentId === state.currentUserId)) {
          target.closest('.incoming-pop')?.remove();
          notify('Essa conversa já saiu da sua fila.');
          break;
        }
        requestLeave(() => {
          target.closest('.incoming-pop')?.remove();
          go('inbox', id, undefined, true);
        });
        break;
      case 'classify-lead':
        target.disabled = true;
        try { await update({ type: 'classifyLead', id }); render(); notify('Assunto atualizado. Confira a classificação do lead.'); }
        finally { target.disabled = false; }
        break;
      case 'review-lead': openModal('lead-classification', id); break;
      case 'preview-campaign': {
        if (!isProduction()) throw new Error('A conferência do modelo e dos envios fica disponível no servidor publicado.');
        if (!can(state, 'manageSettings')) return;
        target.disabled = true;
        try {
          const { preview } = await productionClient.previewCampaign(id);
          if (epoch !== sessionEpoch) return;
          view.campaignPreview = preview;
          openModal('campaign-launch', id);
        } finally { target.disabled = false; }
        break;
      }
      case 'device-connect': {
        if (!isProduction() || !can(state, 'manageSettings') || !state.integrations?.device?.configured) return;
        if (!modal.open || modal.dataset.view !== 'whatsapp-setup') openModal('whatsapp-setup');
        await pairDevice(epoch);
        break;
      }
      case 'reset-admin-filters': resetAdminFilters(); break;
      case 'mark-notifications-read':
        target.disabled = true;
        try { await markNotificationsRead(); }
        finally { target.disabled = false; }
        break;
      case 'remove-profile-photo': {
        const form = target.form;
        form.dataset.busy = 'true';
        form.inert = true;
        form.setAttribute('aria-busy', 'true');
        try { await setProfilePhoto(null); }
        finally {
          delete form.dataset.busy;
          form.inert = false;
          form.removeAttribute('aria-busy');
          if (form.isConnected && modal.open && target.hidden) form.elements.photo.focus({ preventScroll: true });
        }
        break;
      }
      case 'cancel-profile-photo':
        resetProfilePhotoSelection(target.form);
        target.form.elements.photo.focus({ preventScroll: true });
        break;
      case 'add-flow-option': {
        const template = document.querySelector('#flow-option-template');
        const list = document.querySelector('[data-flow-options]');
        if (template && list) {
          if (isProduction() && list.children.length >= 10) throw new Error('O menu do WhatsApp aceita até 10 opções.');
          list.append(template.content.cloneNode(true));
          syncFormEdit(target.form);
          list.lastElementChild?.querySelector('input:not([type=hidden])')?.focus();
        }
        break;
      }
      case 'remove-flow-option': {
        const form = target.form;
        const option = target.closest('[data-flow-option]');
        if (option?.parentElement.children.length <= 1) throw new Error('Mantenha ao menos uma opção no menu.');
        option?.remove();
        if (form) syncFormEdit(form);
        break;
      }
    }
  } catch (error) {
    if (epoch === sessionEpoch && !handleAuthError(error)) notify(error.message,true);
  }
});
document.querySelector('.skip').addEventListener('click', e => {
  e.preventDefault();
  root.querySelector('#main')?.focus();
});
root.addEventListener('change', e => {
  if (e.target.dataset.adminFilter) { updateAdminFilter(e.target); return; }
  const {action} = e.target.dataset;
  if (e.target.name === 'routing' && e.target.form?.dataset.form === 'settings') {
    const oneAtATime = e.target.value === 'fifo';
    e.target.form.elements.capacity.disabled = oneAtATime;
    e.target.form.querySelector('[data-routing-capacity]').hidden = oneAtATime;
  }
  markFormEdited(e.target);
  if (action === 'dashboard-range') { view.dashboardDays = Number(e.target.value); view.dashboardDay = ''; render(); }
  if (action === 'dashboard-day') {
    view.dashboardDay = e.target.value;
    const day = e.target.selectedOptions[0];
    const output = root.querySelector('[data-dashboard-day-output]');
    if (day && output) output.textContent = `${day.dataset.received} recebidos · ${day.dataset.closed} encerrados`;
  }
  if (action === 'report-range') { view.reportDays = Number(e.target.value); render(); }
});
function markFormEdited(target) {
  const form = target.form;
  syncFormEdit(form);
  if (['testClassification', 'testIntake', 'draftMessage'].includes(form?.dataset.form)) form.dataset.edited = '';
  if (form?.dataset.form !== 'lead' || target.name !== 'status') return;
  const id = form.elements.id.value;
  if (state.leads.find(lead => lead.id === id)?.status === target.value) {
    leadDrafts.delete(id);
    delete form.dataset.edited;
  } else {
    leadDrafts.set(id, target.value);
    form.dataset.edited = '';
  }
}
root.addEventListener('input', e => {
  if (e.target.matches('[data-quick-reply-search]')) { if (!e.isComposing) fillQuickReplies(e.target.value); return; }
  if (e.target.dataset.adminFilter) {
    if (!e.isComposing) updateAdminFilter(e.target);
    return;
  }
  markFormEdited(e.target);
  if (e.target.id === 'message') {
    replyDrafts.set(e.target.form.elements.id.value, e.target.value); fitComposer(e.target);
    if (!e.isComposing && /^\/[a-z0-9_-]*$/i.test(e.target.value)) showQuickReplies(true, { query: e.target.value.slice(1) });
    else showQuickReplies(false);
  }
  if (e.target.dataset.action === 'inbox-search' && !e.isComposing) { view.query = e.target.value; view.selected = null; render(true); }
});
root.addEventListener('keydown', event => {
  if (event.target.matches('[data-action="settings-tab"]') && ['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) {
    event.preventDefault();
    const tabs = [...event.target.parentElement.querySelectorAll('[role="tab"]')];
    const index = tabs.indexOf(event.target);
    const next = { ArrowLeft: (index + tabs.length - 1) % tabs.length, ArrowRight: (index + 1) % tabs.length, Home: 0, End: tabs.length - 1 };
    selectSettingsTab(tabs[next[event.key]]);
    return;
  }
  if (!event.isComposing && event.target.matches('[data-action="inbox-filters"]') && ['ArrowDown', 'ArrowUp'].includes(event.key)) {
    event.preventDefault();
    setInboxFilters(true);
    return;
  }
  if (view.inboxFilters && !event.isComposing && event.target.matches('[data-action="inbox-department"]')) {
    const options = [...root.querySelectorAll('#inbox-department-panel [role="option"]')];
    const index = options.indexOf(event.target);
    const next = { ArrowDown: index + 1, ArrowUp: index - 1, Home: 0, End: options.length - 1 }[event.key];
    if (typeof next === 'number') {
      event.preventDefault();
      focusInboxDepartment(options[Math.max(0, Math.min(next, options.length - 1))]);
    } else if (event.key === 'Tab') setInboxFilters(false, true);
    return;
  }
  if (!root.querySelector('#quick-reply-picker')?.hidden && root.querySelector('#quick-reply-picker')) {
    const choices = [...root.querySelectorAll('.quick-reply-choice')];
    if (event.target.matches('[data-quick-reply-search]') && event.key === 'Enter' && !event.isComposing) {
      event.preventDefault();
      if (choices.length === 1) insertQuickReply(choices[0].dataset.id);
      else choices[0]?.focus();
      return;
    }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      const index = choices.indexOf(document.activeElement);
      const next = event.key === 'ArrowDown' ? index + 1 : index < 0 ? choices.length - 1 : index - 1;
      if (choices.length) { event.preventDefault(); choices[(next + choices.length) % choices.length].focus(); return; }
    }
    // Enter while choosing a shortcut never sends the command to a patient.
    if (event.target.id === 'message' && event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      if (choices.length === 1) insertQuickReply(choices[0].dataset.id);
      else if (choices.length) choices[0].focus();
      return;
    }
  }
  if (event.target.id !== 'message' || event.key !== 'Enter' || event.shiftKey || event.isComposing || compactNavigation.matches) return;
  event.preventDefault();
  if (!event.target.form.dataset.busy) event.target.form.requestSubmit();
});
document.addEventListener('pointerdown', event => {
  if (root.querySelector('#quick-reply-picker:not([hidden])') && !event.target.closest('.quick-reply-anchor')) showQuickReplies(false);
  if (view.inboxFilters && !event.target.closest('#inbox-department-panel, [data-action="inbox-filters"]')) setInboxFilters(false);
});
root.addEventListener('compositionend', e => {
  if (e.target.matches('[data-quick-reply-search]')) fillQuickReplies(e.target.value);
  if (e.target.dataset.adminFilter === 'query') updateAdminFilter(e.target);
  if (e.target.dataset.action === 'inbox-search') { view.query = e.target.value; view.selected = null; render(true); }
});
modal.addEventListener('click', e => { if (e.target === modal) requestLeave(() => modal.close(), { modalOnly: true }); });
modal.addEventListener('close', () => {
  if (modal.open || modal.dataset.view !== 'whatsapp-setup') return;
  clearTimeout(devicePoll);
  modal.querySelector('[data-device-qr]')?.removeAttribute('src');
});
document.addEventListener('submit', async e => {
  const form = e.target;
  if (form.matches('[data-admin-filter-form]')) { e.preventDefault(); return; }
  const kind = form.dataset.form;
  if (!kind) return;
  e.preventDefault();
  if (form.dataset.busy || !validateWizard(form)) return;
  const fd = new FormData(form);
  const v = Object.fromEntries(fd);
  const submit = e.submitter ?? form.querySelector('button[type="submit"]');
  const authForm = ['login', 'password-reset', 'password-change'].includes(kind);
  if (authForm ? !isProduction() : (!state || state.mustChangePassword)) return;
  if (isProduction() && kind === 'profile') return;
  if (kind === 'reply' && !replyDrafts.begin(v.id)) return;
  form.dataset.busy = 'true';
  if (tracksEdits(form)) { form.inert = true; form.setAttribute('aria-busy', 'true'); }
  if (kind === 'reply') setReplyBusy(form, true);
  if (submit) submit.disabled = true;
  if (authForm) {
    try {
      await submitAuthForm(form, v);
    } finally {
      delete form.dataset.busy;
      form.inert = false; form.removeAttribute('aria-busy');
      if (submit) submit.disabled = false;
    }
    return;
  }
  const openBefore = modal.open;
  const id = v.id;
  const epoch = sessionEpoch;
  let switchProfile = false;
  let profileSaveComplete = false;
  const actions = {
    'support-report': async () => {
      if (currentUser(state)?.role !== 'admin' || !state.whatsapp?.connected) throw new Error('O WhatsApp do hospital ainda está desconectado.');
      const page = activePage()?.[1] ?? 'Visão geral';
      const description = v.description?.trim() ?? '';
      if (description.length < 8 || description.length > 600) throw new Error('Descreva o problema com 8 a 600 caracteres.');
      const link = form.querySelector('[data-support-fallback]');
      link.href = `https://wa.me/${SUPPORT_WHATSAPP}?text=${encodeURIComponent(supportMessage(page, description))}`;
      link.hidden = true;
      if (!state.supportReport?.automatic) {
        link.click();
        return;
      }
      try {
        await productionClient.reportProblem({ requestId: v.requestId, page, description });
      } catch (error) {
        if ([404, 409].includes(error.status)) link.hidden = false;
        throw error;
      }
      return 'Reporte na fila de envio do WhatsApp.';
    },
    quickReply: async () => {
      await update({ type: 'saveQuickReply', quickReply: { id: id || undefined, title: v.title, shortcut: v.shortcut, body: v.body, departmentIds: fd.getAll('departmentIds'), active: v.active === 'true' } });
      return 'Mensagem rápida salva.';
    },
    reply: async () => {
      await update({type:'reply',id,text:v.text});
      if (epoch !== sessionEpoch) return;
      replyDrafts.sent(id, v.text);
      const composer = root.querySelector('#message');
      if (composer?.form.elements.id.value === id && composer.value === v.text) composer.value = '';
    },
    takeOver: async () => {
      await update({ type: 'takeOver', id, expectedAgentId: v.expectedAgentId, expectedAssignedAt: v.expectedAssignedAt });
      return 'Atendimento atribuído a você.';
    },
    close: async () => { await update({type:'close',id,categoryId:v.categoryId,notes:v.notes}); view.tab = 'all'; return state.leads.some(l => l.conversationId === id) ? 'Atendimento encerrado e lead encaminhado.' : 'Atendimento encerrado.'; },
    transfer: async () => {
      await update({type:'transfer',id,departmentId:v.departmentId,notes:v.notes});
      view.tab = 'all';
      if (!getVisibleConversations(state).some(conversation => conversation.id === view.selected)) view.selected = null;
      return 'Atendimento transferido com o histórico preservado.';
    },
    profile: async () => { await update({type:'switchUser',id}); switchProfile = true; return 'Perfil de demonstração atualizado.'; },
    presence: async () => { await update({type:'setPresence',status:v.status}); return 'Disponibilidade atualizada.'; },
    'profile-theme': async () => { await changeTheme(v.theme); return 'Tema do perfil atualizado.'; },
    user: async () => {
      await update({ type: 'saveUser', user: {
        ...v, capacity: v.capacity ? Number(v.capacity) : undefined, active: v.active === 'true',
        departmentIds: fd.getAll('departmentIds'), receptionBackup: fd.has('receptionBackup'),
      } });
      return 'Usuário salvo.';
    },
    department: async () => { await update({type:'saveDepartment',department:{...v,active:v.active === 'true'}}); return 'Departamento salvo.'; },
    category: async () => { await update({type:'saveCategory',category:{...v,active:v.active === 'true'}}); return 'Motivo salvo.'; },
    flow: async () => { const ids=fd.getAll('optionId'), departments=fd.getAll('optionDepartmentId'); await update({type:'saveFlow',flow:{welcome:v.welcome,afterHours:v.afterHours,fallbackDepartmentId:v.fallbackDepartmentId,options:fd.getAll('optionLabel').map((label,i) => ({id:ids[i],label,departmentId:departments[i]}))}}); return 'Fluxo de pré-atendimento salvo.'; },
    settings: async () => {
      await update({ type: 'saveSettings', settings: { routing: v.routing, ...(v.capacity !== undefined && { capacity: Number(v.capacity) }) } });
      return 'Distribuição salva.';
    },
    'settings-sla': async () => {
      await update({ type: 'saveSettings', settings: { slaMinutes: Number(v.slaMinutes) } });
      return 'Meta de resposta salva.';
    },
    lead: async () => { await update({type:'updateLead',id,status:v.status}); return 'Lead atualizado.'; },
    reassignLead: async () => {
      await update({type:'reassignLead',id,departmentId:v.departmentId,expectedDepartmentId:v.expectedDepartmentId,notes:v.notes});
      return 'Lead encaminhado para a equipe de destino.';
    },
    reviewLeadClassification: async () => { await update({ type: 'reviewLeadClassification', id, topicId: v.topicId }); return 'Classificação confirmada.'; },
    saveLeadConsent: async () => { await update({ type: 'saveLeadConsent', id, allowed: v.allowed === 'true', source: v.source }); return 'Preferência de contato registrada.'; },
    draftMessage: async () => {
      if (!isProduction()) throw new Error('A geração pela DeepSeek fica disponível com a configuração privada no servidor.');
      const { draft } = await productionClient.draftMessage({ topicId: v.topicId, purpose: v.purpose });
      const output = form.querySelector('[data-message-draft]');
      if (output) { output.hidden = false; output.textContent = draft.text; }
      else notify(draft.text);
    },
    saveTopic: async () => {
      await update({ type: 'saveTopic', topic: { id: id || undefined, name: v.name, description: v.description ?? '', keywords: (v.keywords ?? '').split(/[,;\n]/).map(x => x.trim()).filter(Boolean), departmentId: v.departmentId, active: v.active !== 'false' } });
      return 'Assunto salvo. As próximas classificações usam esta configuração.';
    },
    saveAutomationSettings: async () => {
      await update({ type: 'saveAutomationSettings', settings: { classificationEnabled: v.classificationEnabled === 'true' || v.classificationEnabled === 'on', provider: v.provider, requireReview: v.requireReview !== 'false', externalAiEnabled: v.externalAiEnabled === 'true' || v.externalAiEnabled === 'on' } });
      return 'Configurações de automação salvas.';
    },
    saveCampaign: async () => {
      await update({ type: 'saveCampaign', campaign: { id: id || undefined, name: v.name, topicIds: fd.getAll('topicIds'), departmentIds: fd.getAll('departmentIds'), templateName: v.templateName ?? '', language: v.language || 'pt_BR', notes: v.notes ?? '', status: v.status || 'draft' } });
      return 'Campanha salva para revisão. Nenhuma mensagem foi enviada.';
    },
    launchCampaign: async () => {
      if (!isProduction()) throw new Error('Os envios exigem o servidor e a conexão oficial configurados.');
      const { result } = await productionClient.launchCampaign({ campaignId: v.campaignId, nonce: v.nonce, confirmName: v.confirmName, confirmCount: Number(v.confirmCount) });
      const { state: next } = await productionClient.getState();
      if (epoch === sessionEpoch) { acceptProductionState(next); delete view.campaignPreview; }
      return `${result.count} envio${result.count === 1 ? '' : 's'} reservado${result.count === 1 ? '' : 's'}. Acompanhe os resultados na campanha.`;
    },
    testClassification: async () => {
      const result = isProduction() ? (await productionClient.testClassification(v.text)).result : classifyText(v.text, normalizeAutomation(state.automation).topics);
      const topic = normalizeAutomation(state.automation).topics.find(t => t.id === result?.topicId);
      const output = form.querySelector('[data-classification-result]');
      const message = topic ? `Assunto: ${topic.name}. ${result.source === 'deepseek' ? 'Classificado pela DeepSeek.' : 'Correspondência por palavras-chave.'}` : 'Sem correspondência segura. Encaminhar para revisão da equipe.';
      if (output) { output.hidden = false; output.textContent = message; }
      else notify(message);
    },
    testIntake: async () => {
      const { result, aiAvailable } = await productionClient.testIntake(v.text);
      const output = form.querySelector('[data-intake-result]');
      output.textContent = result ? `${result.departmentName} · ${result.optionLabel} · ${result.source === 'deepseek' ? 'Confirmado pela DeepSeek' : 'Regra local'}`
        : aiAvailable ? 'Sem destino confirmado. A central apresenta o menu inicial.' : 'A DeepSeek está indisponível e as regras locais não encontraram um destino.';
    },
    saveIntakeRule: async () => {
      const phrases = v.phrases.split(/\r?\n/).map(phrase => phrase.trim()).filter(Boolean);
      await update({ type: 'saveIntakeRule', rule: { optionId: v.id, phrases } });
      return 'Exemplos de encaminhamento salvos.';
    },
  };
  try {
    if (kind === 'profile-photo') {
      const draft = profilePhotoDrafts.get(form);
      const photo = draft?.file === form.elements.photo.files[0] && draft?.data ? draft.data : await encodeProfilePhoto(v.photo);
      if (epoch === sessionEpoch) {
        await setProfilePhoto(photo);
        profileSaveComplete = true;
      }
      return;
    }
    if (!actions[kind]) return;
    const message = await actions[kind]();
    if (epoch !== sessionEpoch) return;
    if (['testClassification', 'testIntake', 'draftMessage'].includes(kind)) { delete form.dataset.edited; return; }
    formEdits.saved(form);
    delete form.dataset.edited;
    if (['presence', 'profile-theme'].includes(kind) && modal.open && modal.contains(form)) {
      if (kind === 'presence') form.dataset.currentPresence = currentUser(state).status;
      render();
      profileSaveComplete = true;
      if (message) notify(message);
      return;
    }
    if (kind === 'lead' && leadDrafts.get(id) === v.status) leadDrafts.delete(id);
    if (openBefore && modal.contains(form)) modal.close();
    if (switchProfile) {
      clearAdminSession();
      go(currentUser(state).role === 'agent' ? 'inbox' : 'dashboard', undefined, undefined, true);
    }
    else render();
    if (kind === 'reply') {
      const composer = root.querySelector('#message');
      if (composer?.form.elements.id.value === id) composer.focus({ preventScroll: true });
    }
    if (message) notify(message);
  } catch (error) {
    if (epoch === sessionEpoch && !handleAuthError(error)) showFormError(form, error.message);
  } finally {
    delete form.dataset.busy;
    form.inert = false; form.removeAttribute('aria-busy');
    if (form.matches('[data-current-presence]')) syncProfilePresence(form);
    else if (submit) submit.disabled = false;
    if (profileSaveComplete && modal.open && modal.contains(form)) {
      const control = kind === 'profile-photo' ? form.elements.photo : form.querySelector('input:checked');
      control?.focus({ preventScroll: true });
    }
    if (kind === 'reply' && epoch === sessionEpoch) {
      replyDrafts.finish(id);
      const composer = root.querySelector('#message');
      if (composer?.form.elements.id.value === id) setReplyBusy(composer.form, false);
    }
  }
});
boot();
