import { esc, icon, selectOptions } from './ui.js';
import { visualMark } from './page-identity.js';
import { accountAvatar } from './account-profile.js';

function authShell(title, description, content) {
  return `<main class="auth-page auth-page-glass" id="main" tabindex="-1">
    <div class="auth-background auth-background-desktop" data-glass-fold="desktop" data-glass-color1="#46688a" data-glass-color2="#101f2b" data-glass-color3="#d4c5b0" aria-hidden="true"></div>
    <div class="auth-background auth-background-mobile" data-glass-fold="mobile" data-glass-color1="#46688a" data-glass-color2="#101f2b" data-glass-color3="#d4c5b0" aria-hidden="true"></div>
    <div class="auth-toolbar">
      <button type="button" class="theme-toggle auth-theme-toggle" data-action="theme-toggle" aria-label="Alterar tema">${icon('sun', 18)}</button>
    </div>
    <div class="auth-stack">
      <header class="auth-brand">
        <img src="/brand/logo-login.svg" width="292" height="64" alt="Hospital de Olhos de Rio Verde" decoding="async">
      </header>
      <section class="auth-card" aria-labelledby="auth-heading" aria-describedby="auth-description">
        <div class="auth-content">
          <div class="auth-heading"><h1 id="auth-heading">${esc(title)}</h1><p id="auth-description">${esc(description)}</p></div>
          ${content}
        </div>
        <div class="auth-card-foot">${icon('lock', 14)} <span>Seu acesso é pessoal e protegido.</span></div>
      </section>
      <footer class="auth-footer"><a href="/privacidade">Privacidade</a><span aria-hidden="true">·</span><span>Central de atendimento</span></footer>
    </div>
  </main>`;
}

function authFeedback(message = '', tone = 'error') {
  return `<p class="auth-feedback auth-feedback-${tone}" data-auth-feedback role="${tone === 'error' ? 'alert' : 'status'}"${message ? '' : ' hidden'}>${esc(message)}</p>`;
}

function field(label, input) {
  return `<label class="field"><span>${label}</span>${input}</label>`;
}

function accessPassword() {
  return `<div class="field auth-password-field"><label for="auth-password">Senha</label>
    <div class="auth-password-control"><input id="auth-password" name="password" type="password" autocomplete="current-password" placeholder="Digite sua senha" required maxlength="128">
      <button class="auth-password-toggle" type="button" data-action="auth-password-toggle" aria-controls="auth-password" aria-label="Mostrar senha" aria-pressed="false">${icon('eye', 19)}</button>
    </div></div>`;
}

export function renderStartup(message) {
  return authShell(message ? 'Central indisponível' : 'Carregando a central', message || 'Aguarde enquanto verificamos sua sessão.',
    message
      ? `<button type="button" class="btn btn-primary auth-submit" data-action="retry-startup">${icon('arrow', 16)} Tentar novamente</button>`
      : '<div class="auth-loading" aria-hidden="true"></div>');
}

export function renderLogin({ email = '', message = '', tone = 'error' } = {}) {
  return authShell('Acesse sua conta', 'Bem-vindo de volta. Entre para continuar.',
    `<form class="auth-form" data-form="login">
      ${authFeedback(message, tone)}
      ${field('E-mail', `<input name="email" type="email" inputmode="email" autocomplete="username" autocapitalize="none" spellcheck="false" placeholder="seu@email.com" required maxlength="254" value="${esc(email)}">`)}
      ${accessPassword()}
      <button type="button" class="auth-link auth-forgot" data-action="password-reset-screen">Esqueci minha senha</button>
      <button type="submit" class="btn btn-primary auth-submit">Entrar na central</button>
    </form>`);
}

export function renderPasswordReset(email = '') {
  return authShell('Redefinir senha', 'Informe o e-mail associado à sua conta de acesso.',
    `<form class="auth-form" data-form="password-reset">
      ${authFeedback()}
      ${field('E-mail', `<input name="email" type="email" inputmode="email" autocomplete="username" autocapitalize="none" spellcheck="false" placeholder="seu@email.com" required maxlength="254" value="${esc(email)}">`)}
      <button type="submit" class="btn btn-primary auth-submit">Enviar instruções</button>
      <button type="button" class="auth-link" data-action="login-screen">Voltar ao login</button>
    </form>`);
}

function passwordFields() {
  return [
    field('Senha atual', '<input name="currentPassword" type="password" autocomplete="current-password" required maxlength="128">'),
    field('Nova senha', '<input name="newPassword" type="password" autocomplete="new-password" required minlength="12" maxlength="128">'),
    field('Confirme a nova senha', '<input name="confirmPassword" type="password" autocomplete="new-password" required minlength="12" maxlength="128">'),
  ].join('');
}

export function renderPasswordGate() {
  return authShell('Crie uma nova senha', 'Altere a senha inicial da sua conta. A nova senha precisa ter pelo menos 12 caracteres.',
    `<form class="auth-form" data-form="password-change">
      ${authFeedback()}
      ${passwordFields()}
      <button type="submit" class="btn btn-primary auth-submit">Salvar senha e continuar ${icon('arrow', 16)}</button>
      <button type="button" class="auth-link" data-action="logout">Sair da conta</button>
    </form>`);
}

function dialogHead(title, description) {
  return `<div class="dialog-head"><div><h2 id="dialog-title">${title}</h2><p>${description}</p></div>
    <button class="icon-button" type="button" aria-label="Fechar janela" data-action="close-modal">${icon('x', 20)}</button>
  </div>`;
}

export function renderAccountProfile(actor, role, demoUsers, { theme = 'system', departments = [] } = {}) {
  const admin = actor.role === 'admin';
  const options = [
    { value: 'available', label: 'Disponível', detail: admin ? 'Pode assumir conversas' : 'Recebe novas conversas', icon: 'headset', tone: 'jade' },
    { value: 'away', label: 'Em pausa', detail: admin ? 'Pausa no atendimento' : 'Pausa novas conversas', icon: 'clock', tone: 'sand' },
    { value: 'offline', label: 'Offline', detail: 'Fora do atendimento', icon: 'moon', tone: 'indigo' },
  ];
  const status = options.find(option => option.value === actor.status) ?? options.at(-1);
  const roles = { admin: 'Administração', supervisor: 'Supervisão', agent: 'Atendimento' };
  const demoProfiles = demoUsers?.filter(user => user.active)
    .map(user => [user.id, `${user.name} · ${roles[user.role]}`]);
  return `<header class="account-header">
    <div class="account-heading"><h2 id="dialog-title">Minha conta</h2>
      <button class="account-close icon-button" type="button" aria-label="Fechar Minha conta" data-action="close-modal">${icon('x', 20)}</button>
    </div>
    <form class="account-photo-form" data-form="profile-photo">
      <div class="account-identity">
        <div class="account-portrait">
          <span class="account-avatar" data-profile-avatar>${accountAvatar(actor.name, 72, actor.avatarUrl)}</span>
          <img class="account-avatar-preview" data-profile-photo-preview alt="Prévia da nova foto" hidden>
          <label class="account-photo-picker" title="Alterar foto do perfil">
            <input class="sr-only" type="file" name="photo" accept="image/jpeg,image/png,image/webp" aria-label="Alterar foto do perfil" required>
            ${icon('camera', 18)}
          </label>
        </div>
        <div class="account-identity-copy">
          <strong>${esc(actor.name)}</strong>
          ${actor.email ? `<span class="account-email">${esc(actor.email)}</span>` : ''}
          <div class="account-identity-tags">
            <span class="account-role">${icon('shield', 13)}${esc(role)}</span>
            ${departments.map(name => `<span class="account-role">${esc(name)}</span>`).join('')}
          </div>
        </div>
      </div>
      <button class="account-remove-photo" type="button" data-action="remove-profile-photo"${actor.avatarUrl ? '' : ' hidden'}>Usar foto padrão</button>
      <div class="account-photo-edit" data-profile-photo-edit hidden>
        <span class="account-photo-name" data-profile-photo-name></span>
        <button class="btn btn-primary" type="submit" disabled>${icon('check', 16)} Salvar foto</button>
        <button class="account-close icon-button" type="button" data-action="cancel-profile-photo" aria-label="Descartar nova foto">${icon('x', 17)}</button>
      </div>
      ${authFeedback()}
    </form>
  </header>
  <div class="account-body">
    <form class="account-theme" data-form="profile-theme">
      <fieldset>
        <legend class="sr-only">Aparência</legend>
        <div class="account-section-head">
          <h3>Aparência</h3>
          <button class="btn btn-secondary account-theme-save" type="submit">Salvar tema</button>
        </div>
        <div class="account-theme-options">
          ${[['system', 'Sistema', 'settings'], ['light', 'Claro', 'sun'], ['dark', 'Escuro', 'moon']].map(([value, label, glyph]) => `
            <label class="account-theme-option">
              <input class="sr-only" type="radio" name="theme" value="${value}"${value === theme ? ' checked' : ''}>
              ${icon(glyph, 17)}<span>${label}</span>
            </label>`).join('')}
        </div>
      </fieldset>
      ${authFeedback()}
    </form>
    <form class="account-presence" data-form="presence" data-current-presence="${status.value}">
      <fieldset aria-labelledby="account-presence-title">
        <legend class="sr-only">Disponibilidade</legend>
        <div class="account-section-head">
          <h3 id="account-presence-title">Disponibilidade</h3>
          <button class="btn btn-primary account-presence-save" type="submit" disabled>Salvar</button>
        </div>
        <div class="account-presence-options">
          ${options.map(option => `<label class="account-presence-option" data-presence="${option.value}">
            <input class="sr-only" type="radio" name="status" value="${option.value}" aria-label="${option.label}"${option.value === status.value ? ' checked' : ''}>
            <span class="account-option-top">${visualMark(option.icon, option.tone, 18)}<span class="account-option-check">${icon('check', 12)}</span></span>
            <strong>${option.label}</strong><small>${option.detail}</small>
          </label>`).join('')}
        </div>
      </fieldset>
      ${authFeedback()}
    </form>
    ${demoProfiles ? `<details class="demo-profile-tools account-preview-tools">
      <summary>${icon('users', 17)} <span>Trocar perfil</span>${icon('chevron-down', 16)}</summary>
      <form class="account-profile-switch" data-form="profile">
        ${field('Perfil', `<select name="id">${selectOptions(demoProfiles, actor.id)}</select>`)}
        <button class="btn btn-secondary" type="submit">Abrir perfil</button>
      </form>
    </details>` : `<div class="account-security">
      <button type="button" class="account-password" data-action="modal" data-modal="password-change">${visualMark('lock', 'blue', 17)} <span>Alterar senha</span>${icon('chevron', 15)}</button>
      ${admin ? `<button type="button" class="account-password" data-action="modal" data-modal="user" data-id="${esc(actor.id)}">${icon('edit', 17)} <span>Editar cadastro</span></button>` : ''}
      <button type="button" class="account-signout" data-action="logout">${icon('logout', 17)} Sair da conta</button>
    </div>`}
  </div>`;
}

export function renderPasswordDialog() {
  return dialogHead('Alterar senha', 'Use pelo menos 12 caracteres na nova senha.') +
    `<form data-form="password-change">
      <div class="dialog-body auth-form">
        ${passwordFields()}
      </div>
      <div class="dialog-foot">
        <button class="btn btn-secondary" type="button" data-action="close-modal">Cancelar</button>
        <button class="btn btn-primary" type="submit">Salvar senha</button>
      </div>
    </form>`;
}
