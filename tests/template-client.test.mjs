import assert from 'node:assert/strict';
import test from 'node:test';
import { createWhatsAppClient } from '../server/whatsapp.mjs';

test('approved static template transport sends only the selected name and language and resolves the current private token', async () => {
  const requests = [];
  let tokens = 0;
  const client = createWhatsAppClient({
    phoneNumberId: '123456', accessToken: 'old-private-token', apiVersion: 'v25.0',
    accessTokenProvider: async () => { tokens++; return 'current-private-token'; },
    fetchImpl: async (url, options) => {
      requests.push({ url, options });
      return new Response(JSON.stringify({ messages: [{ id: 'wamid.synthetic' }] }), { status: 200 });
    },
  });
  const template = { name: 'acompanhamento_contato', language: 'pt_BR' };
  const result = await client.sendTemplate('5564990000001', template, { callbackData: 'campaign-job' });
  assert.equal(result.id, 'wamid.synthetic'); assert.equal(tokens, 1);
  assert.equal(requests[0].url, 'https://graph.facebook.com/v25.0/123456/messages');
  assert.equal(requests[0].options.headers.Authorization, 'Bearer current-private-token');
  const sent = JSON.parse(requests[0].options.body);
  assert.deepEqual(sent.template, { name: template.name, language: { code: template.language } });
  assert.equal(sent.type, 'template'); assert.equal(sent.biz_opaque_callback_data, 'campaign-job');
  for (const invalid of [{ ...template, name: 'Bad Name' }, { ...template, language: '../pt_BR' }, { ...template, components: [] }]) {
    assert.throws(() => client.sendTemplate('5564990000001', invalid), TypeError);
  }
  assert.equal(requests.length, 1);
});
