import assert from 'node:assert/strict';
import { EventEmitter, once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { createDeviceConnection, readDeviceConfig } from '../server/whatsapp-device.mjs';

test('a persistent QR session can be prepared while Meta is the selected transport', () => {
  const volume = join(tmpdir(), 'hospital-volume-test');
  const config = {
    WHATSAPP_TRANSPORT: 'meta',
    WHATSAPP_DEVICE_PAIRING_ENABLED: 'true',
    WHATSAPP_DEVICE_PHONE: '5511000000000',
    WHATSAPP_DEVICE_SESSION_PATH: join(volume, 'whatsapp'),
    RAILWAY_ENVIRONMENT: 'production',
    RAILWAY_VOLUME_MOUNT_PATH: volume,
  };
  assert.equal(readDeviceConfig({ ...config, WHATSAPP_DEVICE_PAIRING_ENABLED: 'false' }), undefined);
  assert.equal(readDeviceConfig(config).authDirectory, join(volume, 'whatsapp', 'device-5511000000000'));
  assert.throws(() => readDeviceConfig({ ...config, RAILWAY_VOLUME_MOUNT_PATH: '' }), /Monte o volume/);
});

test('device session renders a temporary QR, ignores history and groups, and exchanges text after linking', async context => {
  const directory = await mkdtemp(join(tmpdir(), 'hospital-device-test-'));
  const received = [];
  const sent = [];
  const events = new EventEmitter();
  const expectedPhone = '5511000000000';
  let starts = 0;
  let now = Date.now();
  const connector = createDeviceConnection({
    authDirectory: directory, expectedPhone, now: () => now,
    onReceive: action => { received.push(action); },
    async load() {
      return {
        useMultiFileAuthState: async () => ({ state: { creds: {} }, saveCreds: async () => {} }),
        makeWASocket() {
          starts++;
          events.emit('started');
          return { ev: events, user: { id: `${expectedPhone}:4@s.whatsapp.net` }, end() {},
            sendMessage: async (to, message) => { sent.push({ to, message }); return { key: { id: 'OUT' } }; },
            sendPresenceUpdate: async (kind, to) => { sent.push({ kind, to }); },
          };
        },
        Browsers: { macOS: name => [name] }, normalizeMessageContent: value => value,
      };
    },
  });
  context.after(async () => { connector.stop(); await rm(directory, { recursive: true, force: true }); });
  const starting = once(events, 'started');
  assert.equal(connector.begin().status, 'connecting');
  connector.begin();
  await starting;
  assert.equal(starts, 1);
  events.emit('connection.update', { qr: 'synthetic test payload' });
  for (let i = 0; i < 100 && connector.snapshot().status !== 'qr'; i++) await delay(10);
  assert.match(connector.snapshot({ includeQr: true }).qr, /^data:image\/png;base64,/);
  assert.equal(connector.snapshot().qr, undefined);
  now += 26_000;
  assert.equal(connector.snapshot({ includeQr: true }).qr, undefined);
  events.emit('connection.update', { connection: 'open' });
  await delay(0);
  assert.equal(connector.snapshot().status, 'connected');
  const message = { key: { id: 'MSG', remoteJid: '1173@lid', remoteJidAlt: '5511000000001@s.whatsapp.net' },
    message: { conversation: 'Quero agendar um exame' }, messageTimestamp: Math.floor(now / 1000) };
  events.emit('messages.upsert', { type: 'append', messages: [message] });
  events.emit('messages.upsert', { type: 'notify', messages: [message,
    { ...message, key: { ...message.key, fromMe: true } },
    { ...message, key: { ...message.key, remoteJid: '1173@g.us' } },
  ] });
  await delay(0);
  assert.equal(received.length, 1);
  assert.equal(received[0].recipient, '5511000000001');
  assert.equal(received[0].externalMessageId, 'device:MSG');
  assert.equal(await connector.client.showTyping('device:MSG'), true);
  assert.deepEqual(await connector.client.sendMenu(received[0].recipient, { body: 'Como podemos ajudar?', options: [{ label: 'Exames' }] }),
    { id: 'device:OUT', status: 'accepted' });
  assert.deepEqual(sent, [{ kind: 'composing', to: '1173@lid' },
    { to: '5511000000001@s.whatsapp.net', message: { text: 'Como podemos ajudar?\n\n1. Exames' } },
  ]);
});
