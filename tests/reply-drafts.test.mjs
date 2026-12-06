import assert from 'node:assert/strict';
import test from 'node:test';
import { createReplyDrafts } from '../src/reply-drafts.js';

test('switching conversations and refreshing live state keeps each contact draft separate', () => {
  const drafts = createReplyDrafts();
  drafts.scope('agent-a');
  drafts.set('contact-a', 'Olá, posso ajudar?');
  assert.equal(drafts.get('contact-b'), '');
  drafts.set('contact-b', 'Qual horário prefere?');
  for (let i = 0; i < 10; i++) {
    assert.equal(drafts.scope('agent-a'), true);
    drafts.retain(['contact-a', 'contact-b']);
  }
  assert.equal(drafts.get('contact-a'), 'Olá, posso ajudar?');
  assert.equal(drafts.get('contact-b'), 'Qual horário prefere?');
  drafts.set('contact-a', '');
  assert.equal(drafts.get('contact-a'), '');
  assert.equal(drafts.get('contact-b'), 'Qual horário prefere?');
});

test('navigation cannot start a duplicate send and an earlier receipt preserves newly typed text', () => {
  const drafts = createReplyDrafts();
  drafts.scope('agent-a');
  drafts.set('contact-a', 'Primeira mensagem');
  assert.equal(drafts.begin('contact-a'), true);
  drafts.scope('agent-a');
  assert.equal(drafts.isSending('contact-a'), true);
  assert.equal(drafts.begin('contact-a'), false);
  assert.equal(drafts.begin('contact-b'), true, 'Different contacts can send independently.');
  drafts.set('contact-a', 'Segunda mensagem ainda não enviada');
  drafts.sent('contact-a', 'Primeira mensagem');
  drafts.finish('contact-a');
  assert.equal(drafts.get('contact-a'), 'Segunda mensagem ainda não enviada');
  assert.equal(drafts.isSending('contact-a'), false);
  assert.equal(drafts.isSending('contact-b'), true);
  assert.equal(drafts.begin('contact-a'), true);
  drafts.sent('contact-a', 'Segunda mensagem ainda não enviada');
  drafts.finish('contact-a');
  assert.equal(drafts.get('contact-a'), '');
});

test('failed sends release the send control while retaining the exact unsent draft', () => {
  const drafts = createReplyDrafts();
  drafts.scope('agent-a');
  drafts.set('contact-a', '  Texto com acentuação e espaços  ');
  drafts.begin('contact-a');
  drafts.finish('contact-a');
  assert.equal(drafts.get('contact-a'), '  Texto com acentuação e espaços  ');
  assert.equal(drafts.begin('contact-a'), true);
});

test('closed or inaccessible conversations lose their drafts before another view can restore them', () => {
  const drafts = createReplyDrafts();
  drafts.scope('agent-a');
  drafts.set('closed-contact', 'Não restaurar');
  drafts.set('transferred-contact', 'Não restaurar');
  drafts.set('visible-contact', 'Manter');
  drafts.retain(['visible-contact']);
  assert.equal(drafts.get('closed-contact'), '');
  assert.equal(drafts.get('transferred-contact'), '');
  assert.equal(drafts.get('visible-contact'), 'Manter');
});

test('logout and actor changes erase drafts and pending sends without reusing the old DOM', () => {
  const drafts = createReplyDrafts();
  drafts.scope('agent-a');
  drafts.set('contact-a', 'Privado do primeiro atendente');
  drafts.begin('contact-a');
  assert.equal(drafts.scope('agent-b'), false, 'The caller must not capture the previous actor composer.');
  assert.equal(drafts.get('contact-a'), '');
  assert.equal(drafts.isSending('contact-a'), false);
  drafts.set('contact-a', 'Novo rascunho');
  drafts.begin('contact-a');
  drafts.clear();
  drafts.set('contact-a', 'Ignorar entrada sem sessão');
  assert.equal(drafts.begin('contact-a'), false);
  assert.equal(drafts.get('contact-a'), '');
  assert.equal(drafts.scope('agent-b'), false);
});
