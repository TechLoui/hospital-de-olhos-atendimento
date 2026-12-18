import assert from 'node:assert/strict';
import test from 'node:test';
import { discoverProduction, watchProductionState } from '../src/production-client.js';

const flush = () => new Promise(resolve => setImmediate(resolve));

class FakeEventSource extends EventTarget {
  static OPEN = 1;
  readyState = 0;
  constructor() { super(); }
  emit(type) {
    if (type === 'open') this.readyState = FakeEventSource.OPEN;
    if (type === 'error') this.readyState = 0;
    this.dispatchEvent(new Event(type));
  }
  close() { this.readyState = 2; }
}

test('a published frontend refuses demo fallback when its API route is absent or misconfigured', async context => {
  const previousFetch = globalThis.fetch;
  const previousDocument = globalThis.document;
  context.after(() => { globalThis.fetch = previousFetch; globalThis.document = previousDocument; });
  globalThis.document = { querySelector: () => ({ content: 'production' }) };
  for (const response of [new Response('Not found', { status: 404 }), new Response('<html>Wrong route</html>', { headers: { 'Content-Type': 'text/html' } }), Response.json({ mode: 'demo' })]) {
    globalThis.fetch = async () => response;
    await assert.rejects(discoverProduction(), error => error.status >= 500);
  }
  globalThis.fetch = async () => Response.json({ mode: 'production' });
  assert.deepEqual(await discoverProduction(), { mode: 'production' });
  globalThis.document = undefined;
  globalThis.fetch = async () => new Response('Not found', { status: 404 });
  assert.equal(await discoverProduction(), null, 'The independent Sites preview can still use demo mode.');
});

test('the official domain requires the live API even if the production marker is missing', async context => {
  const previousFetch = globalThis.fetch;
  const previousLocation = globalThis.location;
  context.after(() => { globalThis.fetch = previousFetch; globalThis.location = previousLocation; });
  globalThis.location = new URL('https://atendimentohospitaldeolhos.com.br/');
  globalThis.fetch = async () => Response.json({ mode: 'demo' });
  await assert.rejects(discoverProduction(), error => error.status >= 500);
});

test('browser confirms presence while SSE is open and stops on connection loss or logout', async context => {
  context.mock.timers.enable({ apis: ['setInterval'] });
  const oldSource = globalThis.EventSource;
  const oldFetch = globalThis.fetch;
  globalThis.EventSource = FakeEventSource;
  const requests = [];
  globalThis.fetch = async (path, options) => {
    requests.push({ path, options });
    return Response.json({ ok: true });
  };
  context.after(() => { globalThis.EventSource = oldSource; globalThis.fetch = oldFetch; });
  const stream = watchProductionState({ onState() {}, onOpen() {}, onError() {}, onSessionEnded() {} });
  context.after(() => stream.close());
  context.mock.timers.tick(45_000);
  await flush();
  assert.equal(requests.length, 0);
  stream.emit('open');
  context.mock.timers.tick(45_000);
  await flush();
  assert.equal(requests.length, 1);
  assert.equal(requests[0].path, '/api/presence/heartbeat');
  assert.equal(requests[0].options.method, 'POST');
  assert.equal(requests[0].options.credentials, 'same-origin');
  stream.emit('error');
  context.mock.timers.tick(90_000);
  await flush();
  assert.equal(requests.length, 1, 'Connection loss must stop browser presence confirmations.');
  stream.emit('open');
  context.mock.timers.tick(45_000);
  await flush();
  assert.equal(requests.length, 2);
  stream.close();
  context.mock.timers.tick(90_000);
  await flush();
  assert.equal(requests.length, 2, 'Logout must not leave a background presence timer.');
});

test('a rejected browser heartbeat ends the session and does not repeat', async context => {
  context.mock.timers.enable({ apis: ['setInterval'] });
  const oldSource = globalThis.EventSource;
  const oldFetch = globalThis.fetch;
  globalThis.EventSource = FakeEventSource;
  let requests = 0;
  let ended = 0;
  globalThis.fetch = async () => {
    requests++;
    return Response.json({ error: 'Sessão encerrada.' }, { status: 401 });
  };
  context.after(() => { globalThis.EventSource = oldSource; globalThis.fetch = oldFetch; });
  const stream = watchProductionState({ onState() {}, onOpen() {}, onError() {}, onSessionEnded() { ended++; } });
  context.after(() => stream.close());
  stream.emit('open');
  context.mock.timers.tick(45_000);
  await flush();
  assert.equal(ended, 1);
  context.mock.timers.tick(90_000);
  await flush();
  assert.equal(requests, 1);
});
