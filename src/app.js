import { initialState, applyAction, can, currentUser, getVisibleConversations, getVisibleLeads } from './operations.js';
import { icon, esc, avatar, badge, fmtDate } from './ui.js';
import { renderInbox, renderOperationModal } from './inbox.js';
import { renderAdmin, renderAdminModal, adminStyles } from './admin-views.js';
import { renderDashboard } from './dashboard.js';

const root = document.querySelector('#app');
const modal = document.querySelector('#modal');
const style = document.createElement('style');
style.textContent = adminStyles;
document.head.append(style);
const key = 'ho-atendimento-demo-v1';
const sessionKey = key + '-profile';
let profileId;
try { profileId = sessionStorage.getItem(sessionKey); } catch {}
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
let state = loadState(savedState());
const view = { page:'dashboard', selected:null, tab:'all', query:'', department:'', reportDays:7, dashboardDays:7, menu:false };
const groups = [
  ['OPERAÇÃO', [['dashboard','Visão geral','dashboard'],['inbox','Caixa de entrada','inbox'],['leads','Leads','leads','viewLeads'],['reports','Relatórios','chart','viewReports']]],
  ['GESTÃO', [['team','Equipe e usuários','users','manageUsers'],['roles','Perfis e permissões','shield','manageUsers'],['departments','Departamentos','building','manageDepartments'],['flow','Pré-atendimento','flow','manageFlow'],['categories','Motivos de encerramento','tag','manageCategories']]],
  ['CONFIGURAÇÕES', [['whatsapp','WhatsApp','whatsapp','manageSettings'],['settings','Preferências','settings','manageSettings'],['audit','Auditoria','audit','viewAudit']]]
];
const roleText = {admin:'Administradora',supervisor:'Supervisão',agent:'Atendimento'};
const activePage = () => groups.flatMap(([,items]) => items).find(([key]) => key === view.page);
function allowed(page) {
  const item = groups.flatMap(([,items]) => items).find(([key]) => key === page);
  return !!item && (!item[3] || can(state,item[3]));
}
function locationToView() {
  const [page,id] = location.hash.slice(1).split('/');
  view.page = allowed(page) ? page : currentUser(state).role === 'agent' ? 'inbox' : 'dashboard';
  view.selected = view.page === 'inbox' && id && getVisibleConversations(state).some(c => c.id === id) ? id : null;
  view.menu = false;
}
locationToView();
window.addEventListener('hashchange', () => { locationToView(); render(); });
window.addEventListener('storage', e => { if (e.key === key) { state = loadState(e.newValue); if (!allowed(view.page)) locationToView(); render(); } });

function go(page,id) {
  if (!allowed(page)) return;
  if (page !== view.page || id) { view.tab = 'all'; view.query = ''; view.department = ''; }
  view.page = page;
  view.selected = id || null;
  view.menu = false;
  history.replaceState(null,'','#' + page + (id ? '/' + id : ''));
  render();
  if (page !== 'inbox') window.scrollTo({top:0});
}

function sidebar(actor,queued) {
  return `<aside class="sidebar" id="sidebar" aria-label="Menu principal">
    <button class="brand" data-page="dashboard" aria-label="Hospital de Olhos de Rio Verde: visão geral">
      <span class="brand-icon"><img src="/brand/symbol.svg" width="29" height="29" alt=""></span>
      <span><strong>Hospital de Olhos</strong><small>RIO VERDE</small></span>
    </button>
    <nav class="side-nav">${groups.map(([label,items]) => {
      const menu = items.filter(item => !item[3] || can(state,item[3]));
      return menu.length ? `<div class="nav-group"><p>${label}</p>${menu.map(([id,name,symbol]) => `<button class="nav-item ${view.page === id ? 'is-active' : ''}" data-page="${id}" ${view.page === id ? 'aria-current="page"' : ''}>${icon(symbol,18)}<span>${name}</span>${id === 'inbox' && queued ? `<small>${queued}</small>` : ''}</button>`).join('')}</div>` : '';
    }).join('')}</nav>
    <div class="sidebar-foot">
      ${can(state,'manageSettings') ? `<button class="channel-card" data-page="whatsapp"><span class="channel-icon">${icon('whatsapp',19)}</span><span><strong>WhatsApp Business</strong><small><i></i> Não conectado</small></span>${icon('chevron',14)}</button>` : ''}
      <button class="side-profile" data-action="modal" data-modal="profile">${avatar(actor.name,35)}<span><strong>${esc(actor.name)}</strong><small>${roleText[actor.role]}</small></span>${icon('chevron-down',15)}</button>
    </div>
  </aside>`;
}

function render(preserveSearch = false) {
  const actor = currentUser(state);
  if (!allowed(view.page)) locationToView();
  const queued = getVisibleConversations(state).filter(c => c.status === 'queued').length;
  const cursor = preserveSearch ? document.activeElement?.selectionStart : null;
  const page = view.page === 'dashboard' ? renderDashboard(state, view.dashboardDays)
    : view.page === 'inbox' ? renderInbox(state,view) : renderAdmin(view.page,state,{reportDays:view.reportDays});
  root.innerHTML = `<div class="app-shell ${view.menu ? 'menu-open' : ''}">
    ${sidebar(actor,queued)}
    <button class="nav-scrim" data-action="menu" aria-label="Fechar menu"></button>
    <div class="main-shell">
      <header class="topbar">
        <div class="breadcrumb"><button class="icon-button mobile-menu" aria-label="Abrir menu" aria-controls="sidebar" aria-expanded="${view.menu}" data-action="menu">${icon('menu',21)}</button>
          <span class="crumb-home">Central de atendimento</span>${icon('chevron',13)}<strong>${esc(activePage()?.[1] ?? 'Visão geral')}</strong>
        </div>
        <div class="top-actions">
          <span class="demo-pill"><i></i> Ambiente de demonstração</span>
          <button class="icon-button notification" aria-label="Ver notificações" data-action="modal" data-modal="notifications">${icon('bell',20)}${queued ? '<i></i>' : ''}</button>
          <span class="top-divider"></span>
          <button class="top-profile" aria-label="Abrir perfil de demonstração" data-action="modal" data-modal="profile">${avatar(actor.name,33)}${icon('chevron-down',14)}</button>
        </div>
      </header>
      <main id="main" tabindex="-1" class="main-content">${page}</main>
    </div>
  </div>`;
  const chat = document.querySelector('#chat-history');
  if (chat) chat.scrollTop = chat.scrollHeight;
  if (preserveSearch) {
    const input = root.querySelector('[data-action="inbox-search"]');
    input?.focus();
    if (typeof cursor === 'number') input?.setSelectionRange(cursor,cursor);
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
function update(action) {
  state = applyAction(state,action);
  try {
    if (action.type === 'switchUser') { profileId = state.currentUserId; sessionStorage.setItem(sessionKey,profileId); }
    else { const {currentUserId, ...shared} = state; localStorage.setItem(key,JSON.stringify(shared)); }
  } catch {}
}
function openModal(name,id) {
  let html = renderOperationModal(name,state,id) || renderAdminModal(name,state,id);
  if (name === 'notifications') {
    const waiting = getVisibleConversations(state).filter(c => c.status === 'queued').slice(0,5);
    html = `<div class="dialog-head"><div><h2 id="dialog-title">Notificações</h2><p>Acompanhe os atendimentos aguardando na fila.</p></div><button class="icon-button" data-action="close-modal" aria-label="Fechar">${icon('x')}</button></div><div class="dialog-body">${waiting.length ? waiting.map(c => `<button class="notification-row" data-action="conversation" data-id="${esc(c.id)}">${avatar(c.name,33)}<span><strong>${esc(c.name)}</strong><small>${fmtDate(c.createdAt)}</small></span>${badge('Na fila','amber')}</button>`).join('') : '<p class="small-empty">Não há atendimentos aguardando.</p>'}</div>`;
  }
  if (!html) return;
  modal.innerHTML = html;
  const heading = modal.querySelector('h2,h3');
  if (heading && !heading.id) heading.id = 'dialog-title';
  if (heading) modal.setAttribute('aria-labelledby', heading.id);
  modal.showModal();
}
function exportLeads() {
  if (!can(state,'viewLeads')) return;
  const headers = ['Contato','Departamento','Motivo','Status','Criado em'];
  const labels = {new:'Novo',in_progress:'Em acompanhamento',converted:'Convertido',lost:'Perdido'};
  const rows = getVisibleLeads(state).map(l => [l.name,state.departments.find(d => d.id === l.departmentId)?.name,state.categories.find(c => c.id === l.categoryId)?.name,labels[l.status] ?? l.status,fmtDate(l.createdAt)]);
  const cell = value => { const x = String(value ?? ''); return '"' + (/^\s*[=+@-]/.test(x) ? "'" : '') + x.replaceAll('"','""') + '"'; };
  const href = URL.createObjectURL(new Blob(['\ufeff' + [headers,...rows].map(row => row.map(cell).join(';')).join('\r\n')],{type:'text/csv;charset=utf-8'}));
  const anchor = document.createElement('a'); anchor.href = href; anchor.download = 'leads-hospital-de-olhos.csv'; anchor.click();
  setTimeout(() => URL.revokeObjectURL(href),1000);
  notify('Lista de leads exportada.');
}
document.addEventListener('click', e => {
  const target = e.target.closest('[data-page],[data-action]');
  if (!target || target.matches('input,select,textarea')) return;
  const {page,action,id,modal: modalName} = target.dataset;
  try {
    if (page) { if (modal.open) modal.close(); go(page); return; }
    switch (action) {
      case 'menu': view.menu = !view.menu; render(); break;
      case 'modal': openModal(modalName,id); break;
      case 'close-modal': modal.close(); break;
      case 'conversation':
        if (modal.open) modal.close();
        if (view.page !== 'inbox') go('inbox',id);
        else { view.selected = id; history.replaceState(null,'','#inbox/' + id); render(); }
        break;
      case 'inbox-back': view.selected = null; history.replaceState(null,'','#inbox'); render(); break;
      case 'inbox-tab': view.tab = id; view.selected = null; history.replaceState(null,'','#inbox'); render(); break;
      case 'claim': update({type:'claim',id}); render(); notify('Atendimento atribuído a você.'); break;
      case 'export-leads': exportLeads(); break;
      case 'add-flow-option': {
        const template = document.querySelector('#flow-option-template');
        const list = document.querySelector('[data-flow-options]');
        if (template && list) { list.append(template.content.cloneNode(true)); list.lastElementChild?.querySelector('input:not([type=hidden])')?.focus(); }
        break;
      }
      case 'remove-flow-option': target.closest('[data-flow-option]')?.remove(); break;
    }
  } catch (error) { notify(error.message,true); }
});
document.querySelector('.skip').addEventListener('click', e => {
  e.preventDefault();
  root.querySelector('#main')?.focus();
});
root.addEventListener('change', e => {
  const {action} = e.target.dataset;
  if (action === 'inbox-department') { view.department = e.target.value; view.selected = null; history.replaceState(null,'','#inbox'); render(); }
  if (action === 'dashboard-range') { view.dashboardDays = Number(e.target.value); render(); }
  if (action === 'report-range') { view.reportDays = Number(e.target.value); render(); }
});
root.addEventListener('input', e => {
  if (e.target.dataset.action === 'inbox-search') { view.query = e.target.value; view.selected = null; render(true); }
});
modal.addEventListener('click', e => { if (e.target === modal) modal.close(); });
document.addEventListener('submit', e => {
  const form = e.target;
  const kind = form.dataset.form;
  if (!kind) return;
  e.preventDefault();
  const fd = new FormData(form);
  const v = Object.fromEntries(fd);
  const openBefore = modal.open;
  const id = v.id;
  let followId, switchProfile = false;
  const actions = {
    simulate: () => {
      const digits = value => String(value ?? '').replace(/\D/g,'');
      const existing = state.conversations.find(c => c.status !== 'closed' && digits(c.phone) === digits(v.phone));
      const before = new Set(state.conversations.map(c => c.id));
      update({type:'receive',name:v.name,phone:v.phone,optionId:v.optionId === 'fallback' ? undefined : v.optionId,text:v.text});
      followId = existing?.id ?? state.conversations.find(c => !before.has(c.id))?.id;
      return existing ? 'Mensagem adicionada ao atendimento de teste.' : 'Atendimento de teste criado.';
    },
    reply: () => { update({type:'reply',id,text:v.text}); },
    close: () => { update({type:'close',id,categoryId:v.categoryId,notes:v.notes}); view.tab = 'all'; return state.leads.some(l => l.conversationId === id) ? 'Atendimento encerrado e lead encaminhado.' : 'Atendimento encerrado.'; },
    transfer: () => { update({type:'transfer',id,departmentId:v.departmentId}); view.tab = 'all'; return 'Atendimento transferido.'; },
    profile: () => { update({type:'switchUser',id}); switchProfile = true; return 'Perfil de demonstração atualizado.'; },
    presence: () => { update({type:'setPresence',status:v.status}); return 'Disponibilidade atualizada.'; },
    user: () => { update({type:'saveUser',user:{...v,capacity:v.capacity ? Number(v.capacity) : undefined,active:v.active === 'true',departmentIds:fd.getAll('departmentIds')}}); return 'Usuário salvo.'; },
    department: () => { update({type:'saveDepartment',department:{...v,active:v.active === 'true'}}); return 'Departamento salvo.'; },
    category: () => { update({type:'saveCategory',category:{...v,active:v.active === 'true'}}); return 'Motivo salvo.'; },
    flow: () => { const ids=fd.getAll('optionId'), departments=fd.getAll('optionDepartmentId'); update({type:'saveFlow',flow:{welcome:v.welcome,afterHours:v.afterHours,fallbackDepartmentId:v.fallbackDepartmentId,options:fd.getAll('optionLabel').map((label,i) => ({id:ids[i],label,departmentId:departments[i]}))}}); return 'Fluxo de pré-atendimento salvo.'; },
    settings: () => { update({type:'saveSettings',settings:{...v,capacity:Number(v.capacity),slaMinutes:Number(v.slaMinutes)}}); return 'Preferências salvas.'; },
    lead: () => { update({type:'updateLead',id,status:v.status}); return 'Lead atualizado.'; }
  };
  try {
    if (!actions[kind]) return;
    const message = actions[kind]();
    if (openBefore) modal.close();
    if (switchProfile) go(currentUser(state).role === 'agent' ? 'inbox' : 'dashboard');
    else if (followId) go('inbox',followId);
    else render();
    if (kind === 'reply') root.querySelector('#message')?.focus();
    if (message) notify(message);
  } catch(error) {
    if (modal.open) {
      const alert = modal.querySelector('.dialog-error') ?? document.createElement('p');
      alert.className = 'dialog-error';
      alert.setAttribute('role','alert');
      alert.textContent = error.message;
      if (!alert.isConnected) modal.firstElementChild?.after(alert);
    } else notify(error.message,true);
  }
});
render();
