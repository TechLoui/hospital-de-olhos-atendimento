import assert from 'node:assert/strict';
import test from 'node:test';
import { renderInbox } from '../src/inbox.js';
import { initialState } from '../src/operations.js';

const at = '2026-11-24T14:30:00.000Z';
const media = (type, mimeType, rest = {}) => ({ id: '76543210987654321', type, mimeType, ...rest });

function render(messages, id = 'case-1') {
  const state = initialState();
  state.mode = 'production';
  state.conversations = [{
    id, name: 'Contato de teste', phone: '5564900000000', departmentId: 'exames', agentId: null,
    status: 'active', channel: 'whatsapp', createdAt: at, lastInboundAt: at,
    messages: messages.map(message => ({ from: 'patient', at, ...message })),
  }];
  return renderInbox(state, { selected: id, tab: 'all', query: '', department: '' });
}

function transcript(html) {
  const start = html.indexOf('id="chat-history"');
  assert.ok(start >= 0, 'The selected conversation must include its transcript.');
  return html.slice(start);
}

test('observe mode and known lost ownership keep conversation history visible without a reply composer', () => {
  const state = initialState();
  const at = new Date().toISOString();
  state.mode = 'production';
  state.conversations = [{ id: 'readonly-case', name: 'Contato', phone: '5564900000000', departmentId: 'exames',
    agentId: state.currentUserId, status: 'active', channel: 'whatsapp', createdAt: at, lastInboundAt: at,
    messages: [{ id: '1', from: 'patient', text: 'Histórico preservado', at }],
  }];
  const view = { selected: 'readonly-case', tab: 'all', query: '', department: '' };
  assert.match(renderInbox(state, view), /data-form="reply"/);
  state.whatsapp = { mode: 'observe' };
  const observed = renderInbox(state, view);
  assert.ok(!observed.includes('data-form="reply"'));
  assert.ok(observed.includes('Canal em observação.'));
  assert.ok(observed.includes('Histórico preservado'));
  state.whatsapp.mode = 'active';
  state.conversations[0].threadOwned = false;
  const blocked = renderInbox(state, view);
  assert.ok(!blocked.includes('data-form="reply"'));
  assert.ok(blocked.includes('sob controle de outro provedor'));
});

test('photo access is bound to conversation and message, uses lazy loading, and escapes captions and filenames', () => {
  const html = render([{
    id: 'message/one', text: 'Imagem recebida: legenda',
    media: media('image', 'image/jpeg', {
      filename: 'exame" onerror="alert(1).jpg', caption: '<script>legenda</script>',
      url: 'https://attacker.example/asset',
    }),
  }], 'case/one');
  const path = '/api/conversations/case%2Fone/messages/message%2Fone/media';
  assert.ok(html.includes(`src="${path}" loading="lazy"`));
  assert.ok(html.includes(`href="${path}?download=1" download`));
  assert.match(html, /alt="exame&quot; onerror=&quot;alert\(1\)\.jpg"/);
  assert.ok(html.includes('&lt;script&gt;legenda&lt;/script&gt;'));
  assert.ok(!html.includes('<script>'));
  assert.ok(!html.includes('https://attacker.example'));
  assert.ok(!html.includes('76543210987654321'), 'Provider media identifiers are not used as public URLs.');
});

test('audio has accessible controls without preloading or autoplay and an independent download fallback', () => {
  const html = render([{ id: '2', text: 'Áudio recebido', media: media('audio', 'audio/ogg; codecs=opus') }]);
  assert.match(html, /<audio controls preload="none" src="\/api\/conversations\/case-1\/messages\/2\/media" aria-label="Áudio recebido">/);
  assert.ok(!html.includes('autoplay'));
  assert.match(html, /class="chat-media-download"[^>]+aria-label="Baixar áudio"/);
  const unsupported = render([{ id: '3', text: 'Áudio recebido', media: media('audio', 'audio/amr') }]);
  assert.ok(!unsupported.includes('<audio'));
  assert.match(unsupported, /href="\/api\/conversations\/case-1\/messages\/3\/media\?download=1" download/);
});

test('documents and unsafe or unknown formats remain download-only with escaped labels', () => {
  const html = render([
    { id: '4', text: 'Documento recebido', media: media('document', 'application/pdf', { filename: '<img src=x>.pdf', caption: 'Nome & observações' }) },
    { id: '5', text: 'Imagem recebida', media: media('image', 'image/svg+xml', { filename: 'imagem.svg' }) },
    { id: '6', text: 'Documento recebido', media: media('document', 'text/html', { filename: 'relatorio.html' }) },
  ]);
  assert.ok(html.includes('&lt;img src=x&gt;.pdf'));
  assert.ok(html.includes('Nome &amp; observações'));
  assert.ok(html.includes('aria-label="Baixar documento: &lt;img src=x&gt;.pdf"'));
  assert.ok(!transcript(html).includes('<img '));
  assert.ok(!html.includes('<audio'));
  assert.ok(!html.includes('<iframe'));
  assert.equal((html.match(/class="chat-media-file"/g) ?? []).length, 3);
  assert.equal((html.match(/Disponibilidade temporária da Meta/g) ?? []).length, 1, 'Availability guidance is shown once per conversation.');
});

test('text messages, delivery labels, and old messages without a sequence ID retain their original rendering', () => {
  const html = render([
    { id: '7', text: 'Orientação de texto <segura>' },
    { id: '8', from: 'agent', text: 'Resposta da equipe', deliveryStatus: 'delivered' },
    { text: 'Imagem recebida', media: media('image', 'image/png') },
    { id: '9', from: 'agent', text: 'Eco enviado no celular', media: media('image', 'image/png') },
  ]);
  assert.ok(html.includes('Orientação de texto &lt;segura&gt;'));
  assert.ok(html.includes('Resposta da equipe'));
  assert.match(html, /data-delivery="delivered"/);
  assert.ok(html.includes('Entregue'));
  assert.ok(html.includes('datetime="2026-11-24T14:30:00.000Z"'));
  assert.ok(html.includes('Eco enviado no celular'));
  assert.ok(!transcript(html).includes('<img '));
  assert.ok(!html.includes('/messages/undefined/'));
});
