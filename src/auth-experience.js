import { startGlassFold } from './auth-background.js';
import { icon } from './ui.js';

export function createAuthExperience(root, { onMount = () => {} } = {}) {
  let surface;
  let renderer;
  const view = root.ownerDocument.defaultView;
  function sync() {
    const next = root.querySelector('.auth-page-glass');
    if (next === surface) return;
    if (next && surface && renderer) {
      // Keep the glass in motion between login and recovery; only the form changes.
      const decorations = [...surface.querySelectorAll('[data-glass-fold]')];
      const placeholders = [...next.querySelectorAll('[data-glass-fold]')];
      if (decorations.length === placeholders.length && decorations.length) {
        placeholders.forEach((element, index) => element.replaceWith(decorations[index]));
        surface = next;
        onMount();
        return;
      }
    }
    renderer?.dispose();
    renderer = undefined;
    surface = next;
    if (surface) {
      onMount();
      // Rendering is decorative. A browser or GPU failure cannot block authentication.
      try { renderer = startGlassFold(root.ownerDocument, view); } catch { /* CSS fallback remains visible. */ }
    }
  }
  const observer = new view.MutationObserver(sync);
  observer.observe(root, { childList: true });
  sync();
  return { dispose() { observer.disconnect(); renderer?.dispose(); renderer = undefined; surface = undefined; } };
}

export function toggleAuthPassword(button) {
  const input = button.closest('.auth-password-control')?.querySelector('input');
  if (!input) return;
  const show = input.type === 'password';
  input.type = show ? 'text' : 'password';
  button.setAttribute('aria-pressed', String(show));
  button.setAttribute('aria-label', show ? 'Ocultar senha' : 'Mostrar senha');
  button.innerHTML = icon('eye', 19) + (show ? '<span class="auth-eye-slash" aria-hidden="true"></span>' : '');
}
