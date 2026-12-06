import { avatar, esc, icon, selectOptions } from './ui.js';

function authShell(title, description, content) {
  return `<main class="auth-page" id="main" tabindex="-1">
    <section class="auth-card" aria-labelledby="auth-heading">
      <div class="auth-intro">
        <img class="auth-photo" src="/brand/scenes/optical-photo-v3.webp" width="1280" height="853" alt="" decoding="async">
        <img class="auth-logo" src="/brand/mark-3d.svg" width="136" height="136" alt="">
        <p class="auth-hospital">Hospital de Olhos <span>de Rio Verde</span></p>
      </div>
      <div class="auth-content">
        <div><h1 id="auth-heading">${esc(title)}</h1><p>${esc(description)}</p></div>
        ${content}
      </div>
    </section>
    <p class="auth-footer">${icon('lock', 13)} Acesso da equipe do hospital</p>
  </main>`;
}

function authFeedback(message = '', tone = 'error') {
  return `<p class="auth-feedback auth-feedback-${tone}" data-auth-feedback role="${tone === 'error' ? 'alert' : 'status'}"${message ? '' : ' hidden'}>${esc(message)}</p>`;
}

function field(label, input) {
  return `<label class="field"><span>${label}</span>${input}</label>`;
}

export function renderStartup(message) {
  return authShell(message ? 'Central indisponível' : 'Carregando a central', message || 'Aguarde enquanto verificamos sua sessão.',
    message
      ? `<button type="button" class="btn btn-primary auth-submit" data-action="retry-startup">${icon('arrow', 16)} Tentar novamente</button>`
      : '<div class="auth-loading" aria-hidden="true"></div>');
}

export function renderLogin({ email = '', message = '', tone = 'error' } = {}) {
  return authShell('Acesse sua conta', 'Entre para acompanhar os atendimentos do hospital.',
    `<form class="auth-form" data-form="login">
      ${authFeedback(message, tone)}
      ${field('E-mail', `<input name="email" type="email" autocomplete="username" required maxlength="254" value="${esc(email)}">`)}
      ${field('Senha', '<input name="password" type="password" autocomplete="current-password" required maxlength="128">')}
      <button type="submit" class="btn btn-primary auth-submit">${icon('lock', 16)} Entrar</button>
      <button type="button" class="auth-link" data-action="password-reset-screen">Esqueci minha senha</button>
    </form>`);
}

export function renderPasswordReset(email = '') {
  return authShell('Redefinir senha', 'Informe o e-mail associado à sua conta de acesso.',
    `<form class="auth-form" data-form="password-reset">
      ${authFeedback()}
      ${field('E-mail', `<input name="email" type="email" autocomplete="username" required maxlength="254" value="${esc(email)}">`)}
      <button type="submit" class="btn btn-primary auth-submit">Enviar instruções ${icon('arrow', 16)}</button>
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

export function renderAccountProfile(actor, role, demoUsers) {
  const options = [['available', 'Disponível'], ['away', 'Em pausa'], ['offline', 'Offline']];
  const roles = { admin: 'Administração', supervisor: 'Supervisão', agent: 'Atendimento' };
  const demoProfiles = demoUsers?.filter(user => user.active)
    .map(user => [user.id, `${user.name} · ${roles[user.role]}`]);
  return dialogHead('Minha conta', 'Gerencie sua disponibilidade e seu acesso.') +
    `<div class="dialog-body auth-profile">
      <div class="auth-profile-actor">${avatar(actor.name, 48, actor.avatarUrl)}<div><strong>${esc(actor.name)}</strong><small>${esc(actor.email ?? role)}</small></div></div>
      <form class="auth-profile-photo" data-form="profile-photo">
        ${field('Foto do perfil', '<input name="photo" type="file" accept="image/jpeg,image/png,image/webp" required>')}
        <div class="auth-profile-photo-actions">
          <button class="btn btn-secondary" type="submit">Salvar foto</button>
          ${actor.avatarUrl ? '<button class="btn btn-secondary" type="button" data-action="remove-profile-photo">Remover foto</button>' : ''}
        </div>
      </form>
      <form class="auth-profile-presence" data-form="presence">
        ${field('Disponibilidade', `<select name="status">${selectOptions(options, actor.status)}</select>`)}
        <button class="btn btn-primary" type="submit">Atualizar presença</button>
      </form>
      ${demoProfiles ? `<details class="demo-profile-tools"><summary>Testar outro perfil</summary>
        <form class="auth-profile-presence" data-form="profile">
          ${field('Perfil de teste', `<select name="id">${selectOptions(demoProfiles, actor.id)}</select>`)}
          <button class="btn btn-secondary" type="submit">Trocar perfil</button>
        </form></details>` : ''}
    </div>
    ${demoProfiles ? '' : `<div class="dialog-foot">
      <button class="btn btn-secondary" type="button" data-action="modal" data-modal="password-change">${icon('lock', 16)} Alterar senha</button>
      <button class="btn btn-secondary" type="button" data-action="logout">${icon('logout', 16)} Sair da conta</button>
    </div>`}`;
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
