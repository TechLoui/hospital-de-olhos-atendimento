import assert from 'node:assert/strict';
import { createHash, createHmac } from 'node:crypto';
import { once } from 'node:events';
import test from 'node:test';
import { createHospitalServer } from '../server/http.mjs';
import { createWebhook, readChannelMode } from '../server/main.mjs';
import { createWhatsAppClient, MAX_MEDIA_BYTES, parseWebhook } from '../server/whatsapp.mjs';

const account = { wabaId: '123456', phoneNumberId: '234567' };
const media = { id: '345678', type: 'image', mimeType: 'image/png', filename: 'exame.png' };
const png = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0]);
const url = 'https://lookaside.fbsbx.com/whatsapp_business/attachments/?mid=345678';
const metadata = (extra = {}) => ({ id: media.id, messaging_product: 'whatsapp', mime_type: 'image/png', file_size: String(png.length), url, ...extra });
const api = (fetchImpl, extra = {}) => createWhatsAppClient({ phoneNumberId: account.phoneNumberId, accessToken: 'fake-local-media-token', apiVersion: 'v25.0', fetchImpl, ...extra });

test('signed inbound media and official handovers normalize separately and dispatch to their system actions', async () => {
  const value = { messaging_product: 'whatsapp', metadata: { phone_number_id: account.phoneNumberId }, messages: [{
    id: 'wamid.media-test', from: '15550783881', timestamp: '1795500000', type: 'document',
    document: { id: '345678', mime_type: 'application/pdf', filename: 'pedido.pdf', caption: '<exame>', url: 'http://127.0.0.1/never-fetch' },
  }] };
  const handover = { messaging_product: 'whatsapp', sender: { phone_number: '15550783881' }, recipient: { phone_number_id: account.phoneNumberId },
    type: 'control_taken', timestamp: '1795500001', control_taken: { previous_owner_role: 'customer_service', new_owner_role: 'escalation', conversation_context: { private: 'ignored' } } };
  const raw = Buffer.from(JSON.stringify({ object: 'whatsapp_business_account', entry: [{ id: account.wabaId, changes: [
    { field: 'messages', value }, { field: 'messaging_handovers', value: handover },
    { field: 'messaging_handovers', value: { ...handover, recipient: { phone_number_id: '999' } } },
  ] }] }));
  const parsed = parseWebhook(raw, account);
  assert.deepEqual(parsed.messages[0].media, { id: '345678', type: 'document', mimeType: 'application/pdf', filename: 'pedido.pdf', caption: '<exame>' });
  assert.equal(parsed.handovers.length, 1);
  assert.equal(parsed.handovers[0].owned, false);
  assert.equal(parsed.handovers[0].phone, '15550783881');
  const calls = [];
  const webhook = createWebhook({ act: async (...args) => calls.push(args) }, { wake() {} }, { ...account, appSecret: 'fake-local-secret' });
  await webhook({ method: 'POST', headers: { 'x-hub-signature-256': 'sha256=' + createHmac('sha256', 'fake-local-secret').update(raw).digest('hex') } },
    { writeHead() {}, end() {} }, new URL('https://example.test/webhooks/whatsapp'), async () => raw);
  assert.equal(calls[0][1].type, 'handover');
  assert.deepEqual(calls[1][1].media, parsed.messages[0].media);
  assert.equal(readChannelMode({}), 'active');
  assert.equal(readChannelMode({ META_CHANNEL_MODE: 'observe' }), 'observe');
  assert.throws(() => readChannelMode({ META_CHANNEL_MODE: 'forged' }));
});

test('media retrieval uses a phone-bound Graph request and server Bearer, validates redirects and integrity', async () => {
  const calls = [];
  const client = api(async (target, options) => {
    calls.push({ target, options });
    if (calls.length === 1) return Response.json(metadata({ sha256: createHash('sha256').update(png).digest('base64') }));
    if (calls.length === 2) return new Response(null, { status: 302, headers: { location: '/whatsapp_business/attachments/?refreshed=1' } });
    return new Response(png, { headers: { 'Content-Type': 'image/png' } });
  });
  const file = await client.getMedia(media);
  assert.deepEqual(file.data, png);
  assert.equal(file.inline, true);
  assert.equal(file.mimeType, 'image/png');
  assert.equal(calls[0].target, 'https://graph.facebook.com/v25.0/345678?phone_number_id=234567');
  for (const call of calls) {
    assert.equal(call.options.redirect, 'manual');
    assert.equal(call.options.headers.Authorization, 'Bearer fake-local-media-token');
  }
});

test('media refuses non-Meta hosts, credentials, plaintext and unsafe redirect targets before forwarding a token', async () => {
  for (const bad of ['http://lookaside.fbsbx.com/file', 'https://lookaside.fbsbx.com.evil.test/file', 'https://127.0.0.1/file', 'https://lookaside.fbsbx.com:444/file', 'https://user:pass@lookaside.fbsbx.com/file']) {
    let calls = 0;
    const client = api(async () => { calls++; return Response.json(metadata({ url: bad })); });
    await assert.rejects(client.getMedia(media), error => error.status === 502);
    assert.equal(calls, 1, bad);
  }
  let calls = 0;
  const client = api(async () => {
    calls++;
    return calls === 1 ? Response.json(metadata()) : new Response(null, { status: 302, headers: { location: 'https://attacker.example.test/token' } });
  });
  await assert.rejects(client.getMedia(media), error => error.status === 502);
  assert.equal(calls, 2);
  await assert.rejects(api(async () => new Response(null, { status: 404 })).getMedia(media), error => error.status === 410);
  await assert.rejects(api(async () => Response.json(metadata({ id: 'another-media-id' }))).getMedia(media), error => error.status === 502);
});

test('media bounds announced and streamed bytes, refuses HTML inline, and times out stalled bodies', async () => {
  let calls = 0;
  await assert.rejects(api(async () => { calls++; return Response.json(metadata({ file_size: MAX_MEDIA_BYTES + 1 })); }).getMedia(media), error => error.status === 413);
  assert.equal(calls, 1);
  for (const announced of [false, true]) {
    let requests = 0;
    const client = api(async () => ++requests === 1 ? Response.json(metadata()) : new Response(new ReadableStream({
      start(controller) { controller.enqueue(new Uint8Array(MAX_MEDIA_BYTES + 1)); controller.close(); },
    }), { headers: announced ? { 'Content-Length': String(MAX_MEDIA_BYTES + 1) } : {} }));
    await assert.rejects(client.getMedia(media), error => error.status === 413);
  }
  const html = Buffer.from('<script>unsafe()</script>');
  let requests = 0;
  const dangerous = await api(async () => ++requests === 1 ? Response.json(metadata({ file_size: html.length })) : new Response(html, { headers: { 'Content-Type': 'image/png' } })).getMedia(media);
  assert.equal(dangerous.inline, false);
  assert.equal(dangerous.mimeType, 'application/octet-stream');
  requests = 0;
  const stalled = api(async () => ++requests === 1 ? Response.json(metadata()) : new Response(new ReadableStream()), { mediaTimeoutMs: 20 });
  await assert.rejects(stalled.getMedia(media), error => error.status === 504);
});

test('authenticated media route binds stored IDs, rejects unauthorized scope, and downloads documents safely', async context => {
  let downloads = 0;
  const document = { ...media, type: 'document', mimeType: 'application/pdf', filename: 'pedido"\r\nX-Test: unsafe.pdf' };
  const server = createHospitalServer({
    appOrigin: 'http://127.0.0.1', staticDirectory: process.cwd(),
    accounts: { async verify(cookie) { if (!cookie) throw Object.assign(new Error('Entre novamente.'), { status: 401 }); return { id: cookie }; } },
    store: { subscribe: () => () => {}, async readMedia(actor, conversation, message) {
      if (actor !== 'allowed' || conversation !== 'case-1' || message !== '5') throw Object.assign(new Error('Anexo indisponível.'), { status: 404 });
      return document;
    } },
    mediaClient: { async getMedia(input) { downloads++; assert.deepEqual(input, document); return { data: Buffer.from('PDF'), mimeType: 'application/octet-stream', inline: false }; } },
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  context.after(async () => { server.stopStreams(); server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); });
  const endpoint = `http://127.0.0.1:${server.address().port}/api/conversations/case-1/messages/5/media`;
  const get = (target = endpoint, cookie, extra = {}) => fetch(target, { headers: { ...(cookie && { Cookie: 'ho_local_session=' + cookie }), ...extra } });
  for (const [target, cookie, status] of [[endpoint, undefined, 401], [endpoint, 'outsider', 404], [endpoint.replace('/5/', '/345678/'), 'allowed', 404]]) {
    const response = await get(target, cookie);
    assert.equal(response.status, status);
    await response.arrayBuffer();
  }
  assert.equal(downloads, 0);
  const response = await get(endpoint + '?url=http://127.0.0.1/&id=arbitrary', 'allowed');
  assert.equal(response.status, 200);
  assert.equal(await response.text(), 'PDF');
  assert.match(response.headers.get('content-disposition'), /^attachment;/);
  assert.ok(!response.headers.get('content-disposition').includes('\r\n'));
  assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
  assert.match(response.headers.get('cache-control'), /no-store/);
  assert.equal(response.headers.get('content-type'), 'application/octet-stream');
  const range = await get(endpoint, 'allowed', { Range: 'bytes=1-2' });
  assert.equal(range.status, 206);
  assert.equal(await range.text(), 'DF');
  assert.equal(range.headers.get('content-range'), 'bytes 1-2/3');
});
