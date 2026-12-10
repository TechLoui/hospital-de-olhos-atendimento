import { esc, icon } from './ui.js';

export const SUPPORT_WHATSAPP = '5562992083976';

export function supportMessage(page, description) {
  return `*Central do Hospital de Olhos · Suporte*\nAba: ${page}\n\n${description.trim()}`;
}

export function renderSupportReport({ page, connected, automatic }) {
  const hint = automatic
    ? 'O reporte será encaminhado ao suporte pelo WhatsApp do hospital.'
    : connected ? 'A mensagem ficará pronta para você enviar pelo WhatsApp.'
      : 'Conecte o WhatsApp Business para encaminhar um reporte.';
  return `<div class="dialog-head admin-dialog-head"><div><h2>Reportar problema</h2><p>${hint}</p></div>
    <button type="button" class="icon-button" data-action="close-modal" aria-label="Fechar janela">${icon('x',20)}</button></div>
    <form data-form="support-report">
      <input type="hidden" name="requestId" value="${crypto.randomUUID()}">
      <div class="dialog-body support-fields">
        <p><strong>Aba</strong> <span>${esc(page)}</span></p>
        ${connected ? `<label class="field"><span>O que aconteceu?</span><textarea name="description" required minlength="8" maxlength="600" rows="4" placeholder="Conte o que tentou fazer e o que aconteceu." aria-describedby="support-privacy"></textarea></label>
        <small id="support-privacy">Descreva o problema sem incluir dados de pacientes.</small>
        <p class="auth-feedback auth-feedback-error" data-auth-feedback role="alert" hidden></p>
        <a class="support-fallback" data-support-fallback href="#" target="_blank" rel="noopener noreferrer" hidden>Abrir no WhatsApp</a>` : ''}
      </div>
      <div class="dialog-foot"><button class="btn btn-secondary" type="button" data-action="close-modal">${connected ? 'Cancelar' : 'Fechar'}</button>
        ${connected ? `<button class="btn btn-primary" type="submit">${icon('whatsapp',17)} ${automatic ? 'Enviar reporte' : 'Abrir WhatsApp'}</button>` : ''}</div>
    </form>`;
}
