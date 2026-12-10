import assert from 'node:assert/strict';
import test from 'node:test';
import { createHash } from 'node:crypto';
import { createCampaigns } from '../server/campaigns.mjs';
import { createOutbox } from '../server/outbox.mjs';

const root = 'hospitalOperations/main';
const at = '2026-12-06T12:00:00.000Z';
const now = Date.parse(at);
const profile = { id: 'admin', role: 'admin', active: true, sessionId: 'a'.repeat(64) };
const phone = '12025550101';
const hash = value => createHash('sha256').update(value).digest('hex');
const env = { WHATSAPP_CAMPAIGNS_ENABLED: 'true', META_CAMPAIGNS_ROUTING_CONFIRMED: 'true',
  META_WABA_ID: '1234567', META_PHONE_NUMBER_ID: '7654321', META_GRAPH_API_VERSION: 'v27.0' };
const campaign = { id: 'campaign', name: 'Retorno autorizado', topicIds: ['topic'], departmentIds: ['department'],
  status: 'prepared', templateName: 'retorno_hospital', language: 'pt_BR', createdAt: at, updatedAt: at };
const topic = { id: 'topic', name: 'Agendamento', active: true, departmentId: 'department', keywords: ['agendamento'] };
const lead = (extra = {}) => ({ conversationId: 'case', departmentId: 'department', topicId: 'topic', status: 'new',
  classification: { status: 'classified', source: 'human' }, marketingConsent: true, marketingOptOut: false,
  marketingConsentAt: at, marketingConsentSource: 'Autorização expressa', ...extra });
const template = { id: '321', name: campaign.templateName, language: campaign.language, status: 'APPROVED',
  components: [{ type: 'HEADER', format: 'TEXT', text: 'Hospital de Olhos' },
    { type: 'BODY', text: 'O hospital está disponível para agendamento. Para não receber comunicações, solicite a saída.' },
    { type: 'FOOTER', text: 'Hospital de Olhos Rio Verde' }] };

// Transactions serialize commits and reject reads after any write. Queries run
// against the transaction snapshot rather than the live map.
function database() {
  let docs = new Map([
    [root, { revision: 1, whatsappChannel: { mode: 'active', generation: 'generation-1' },
      automation: { topics: [topic], campaigns: [campaign] } }],
    [`${root}/users/admin`, { role: 'admin', active: true }],
    [`${root}/sessions/${profile.sessionId}`, { userId: 'admin', expiresAt: '2026-12-07T12:00:00.000Z' }],
    [`${root}/departments/department`, { active: true, name: 'Recepção' }],
    [`${root}/leads/lead`, lead()],
    [`${root}/conversations/case`, { recipient: phone, phone, name: 'Contato fictício' }],
  ].map(([path, value]) => [path, structuredClone(value)]));
  let tail = Promise.resolve();
  const snapshot = (values, path) => ({ id: path.split('/').at(-1), exists: values.has(path), ref: ref(path),
    data: () => structuredClone(values.get(path)) });
  function result(values, target) {
    if (!target.query) return snapshot(values, target.path);
    let matches = [...values].filter(([path, value]) => path.startsWith(target.path + '/')
      && !path.slice(target.path.length + 1).includes('/') && target.filters.every(([field, operator, expected]) =>
      operator === '==' ? value[field] === expected : typeof value[field] === 'string' && value[field] <= expected));
    if (target.sort) matches.sort((left, right) => String(left[1][target.sort]).localeCompare(String(right[1][target.sort])));
    return { docs: matches.slice(0, target.maximum).map(([path]) => snapshot(values, path)) };
  }
  function ref(path) {
    return { path, id: path.split('/').at(-1), collection: name => query(`${path}/${name}`),
      async get() { return snapshot(docs, path); },
      async set(value) { docs.set(path, structuredClone(value)); },
      async update(value) { assert.ok(docs.has(path)); docs.set(path, { ...docs.get(path), ...structuredClone(value) }); } };
  }
  function query(path, filters = [], sort, maximum = Infinity) {
    return { query: true, path, filters, sort, maximum, doc: id => ref(`${path}/${id}`),
      where: (...filter) => query(path, [...filters, filter], sort, maximum),
      orderBy: field => query(path, filters, field, maximum),
      limit: count => query(path, filters, sort, count), async get() { return result(docs, this); } };
  }
  return { doc: ref, get: path => structuredClone(docs.get(path)),
    set: (path, value) => docs.set(path, structuredClone(value)),
    entries: path => [...docs].filter(([key]) => key.startsWith(`${root}/${path}/`)).map(([key, value]) => ({ id: key.split('/').at(-1), ...structuredClone(value) })),
    runTransaction(work, options) {
      const job = tail.then(async () => {
        const next = structuredClone(docs); let wrote = false;
        const result = await work({
          async get(target) { assert.equal(wrote, false, 'Transaction reads precede writes'); return resultFor(target); },
          set(target, value) { assert.ok(!options?.readOnly); wrote = true; next.set(target.path, structuredClone(value)); },
          create(target, value) { assert.ok(!options?.readOnly); assert.ok(!next.has(target.path)); wrote = true; next.set(target.path, structuredClone(value)); },
          update(target, value) { assert.ok(!options?.readOnly); assert.ok(next.has(target.path)); wrote = true; next.set(target.path, { ...next.get(target.path), ...structuredClone(value) }); },
        });
        docs = next; return result;
        function resultFor(target) { return resultQuery(next, target); }
      });
      tail = job.catch(() => {}); return job;
    },
  };
  function resultQuery(values, target) { return result(values, target); }
}

function graph(options = {}) {
  const calls = [];
  return { calls, async fetchImpl(url, init) {
    calls.push({ url, init }); const parsed = new URL(url);
    assert.equal(parsed.origin, 'https://graph.facebook.com');
    assert.equal(parsed.pathname, `/v27.0/${env.META_WABA_ID}/message_templates`);
    assert.equal(init.method ?? 'GET', 'GET', 'Review/launch must never send messages');
    assert.equal(parsed.searchParams.get('name'), campaign.templateName);
    assert.equal(parsed.searchParams.get('fields'), 'id,name,language,status,components');
    assert.equal(init.redirect, 'error'); assert.ok(init.signal);
    assert.equal(init.headers.Authorization, 'Bearer FAKE_LOCAL_TEST_TOKEN');
    return options.error ? new Response('private-token-and-provider-error', { status: 400 })
      : Response.json({ data: options.templates ?? [template] });
  } };
}

function setup({ environment = env, graphOptions, time = () => now } = {}) {
  const db = database(); const provider = graph(graphOptions);
  const campaigns = createCampaigns({ env: environment, db, getAccessToken: async () => 'FAKE_LOCAL_TEST_TOKEN',
    fetchImpl: provider.fetchImpl, now: time });
  return { db, provider, campaigns };
}
const input = preview => ({ campaignId: preview.campaignId, nonce: preview.nonce,
  confirmName: preview.campaignName, confirmCount: preview.count });

test('campaign launch requires both explicit server gates and active channel; review exposes only masked phones', async () => {
  for (const gate of ['WHATSAPP_CAMPAIGNS_ENABLED', 'META_CAMPAIGNS_ROUTING_CONFIRMED']) {
    const { campaigns, db } = setup({ environment: { ...env, [gate]: 'false' } });
    const preview = await campaigns.preview(profile, { campaignId: campaign.id });
    assert.equal(campaigns.publicConfig().configured, false);
    assert.equal(preview.launchable, false); assert.ok(preview.reason);
    await assert.rejects(campaigns.launch(profile, input(preview)), { status: 503 });
    assert.deepEqual(db.entries('whatsappOutbox'), []);
  }
  const { campaigns, db } = setup();
  db.set(root, { ...db.get(root), whatsappChannel: { mode: 'observe', generation: 'generation-1' } });
  const preview = await campaigns.preview(profile, { campaignId: campaign.id });
  assert.equal(preview.launchable, false); assert.equal(preview.count, 1);
  assert.equal(JSON.stringify(preview).includes(phone), false);
  assert.equal(JSON.stringify(preview).includes('FAKE_LOCAL_TEST_TOKEN'), false);
  assert.equal(preview.template.body, template.components[1].text);
  await assert.rejects(campaigns.launch(profile, input(preview)), { status: 409 });
  assert.deepEqual(db.entries('whatsappOutbox'), []);
});

test('preview excludes unconsented, unreviewed, invalid and duplicate phones and known lost ownership', async () => {
  const { campaigns, db } = setup();
  db.set(`${root}/leads/duplicate`, lead());
  db.set(`${root}/leads/noConsent`, lead({ marketingConsent: false }));
  db.set(`${root}/leads/unreviewed`, lead({ classification: { status: 'pending_review' } }));
  db.set(`${root}/leads/invalid`, lead({ conversationId: 'invalid' }));
  db.set(`${root}/conversations/invalid`, { phone: 'invalid' });
  db.set(`${root}/leads/owner`, lead({ conversationId: 'owner' }));
  db.set(`${root}/conversations/owner`, { phone: '12025550102' });
  db.set(`${root}/whatsappThreadOwners/${hash('12025550102')}`, { owned: false });
  const preview = await campaigns.preview(profile, { campaignId: campaign.id });
  assert.equal(preview.count, 1); assert.equal(preview.recipients.length, 1);
  assert.deepEqual(preview.excluded, { total: 6, eligible: 1, withoutConsent: 1, unreachable: 1, excluded: 2, ownerBlocked: 1 });
});

test('fresh actor/session verification and nonce ownership protect campaign review and launch', async () => {
  const { campaigns, db } = setup();
  await assert.rejects(campaigns.preview({ ...profile, role: 'agent' }, { campaignId: campaign.id }), { status: 403 });
  const preview = await campaigns.preview(profile, { campaignId: campaign.id });
  const other = { ...profile, sessionId: 'b'.repeat(64) };
  db.set(`${root}/sessions/${other.sessionId}`, { userId: profile.id, expiresAt: '2026-12-07T12:00:00.000Z' });
  await assert.rejects(campaigns.launch(other, input(preview)), { status: 409 });
  db.set(`${root}/users/admin`, { role: 'admin', active: false });
  await assert.rejects(campaigns.launch(profile, input(preview)), { status: 403 });
  assert.deepEqual(db.entries('whatsappOutbox'), []);
});

test('only one exact approved static text template is accepted and provider errors conceal private data', async () => {
  const badTemplates = [
    [{ ...template, status: 'PENDING' }], [{ ...template, language: 'en_US' }],
    [{ ...template, components: [{ type: 'BODY', text: 'Olá {{1}}' }] }],
    [{ ...template, components: [{ type: 'BODY', text: 'Olá' }, { type: 'BUTTONS', buttons: [] }] }],
    [{ ...template, components: [{ type: 'BODY', text: 'Olá' }, { type: 'HEADER', format: 'IMAGE' }] }],
    [{ ...template, components: [] }], [template, template],
  ];
  for (const templates of badTemplates) {
    const { campaigns, db } = setup({ graphOptions: { templates } });
    await assert.rejects(campaigns.preview(profile, { campaignId: campaign.id }), { status: 409 });
    assert.deepEqual(db.entries('campaignReviews'), []);
  }
  const { campaigns } = setup({ graphOptions: { error: true } });
  await assert.rejects(campaigns.preview(profile, { campaignId: campaign.id }), error => error.status === 502
    && !error.message.includes('private-token') && !error.message.includes('provider-error'));
});

test('explicit reviewed launch is atomic and concurrent retries cannot create duplicate recipients', async () => {
  const { campaigns, db } = setup();
  const preview = await campaigns.preview(profile, { campaignId: campaign.id });
  const results = await Promise.all([campaigns.launch(profile, input(preview)), campaigns.launch(profile, input(preview))]);
  assert.deepEqual(results.map(item => item.idempotent).sort(), [false, true]);
  const jobs = db.entries('whatsappOutbox'); assert.equal(jobs.length, 1);
  assert.equal(jobs[0].id, hash(`${campaign.id}:${phone}`));
  assert.equal(jobs[0].kind, 'template'); assert.equal(jobs[0].attempts, 0);
  assert.deepEqual(jobs[0].template, { name: campaign.templateName, language: campaign.language });
  const saved = db.get(root).automation.campaigns[0];
  assert.equal(saved.status, 'queued'); assert.equal(saved.count, 1); assert.equal(saved.stats.pending, 1);
  assert.equal(db.entries('campaignLaunches').length, 1);
  await assert.rejects(campaigns.launch(profile, { ...input(preview), confirmName: 'Outro nome' }), { status: 409 });
});

test('expired review, changed consent, changed template and changed routing invalidate launch', async () => {
  const mutations = [
    ({ db }) => db.set(`${root}/leads/lead`, lead({ marketingConsent: false })),
    ({ db }) => { const meta = db.get(root); meta.automation.topics[0].name = 'Outro assunto'; db.set(root, meta); },
    ({ db }) => db.set(root, { ...db.get(root), whatsappChannel: { mode: 'active', generation: 'different-generation' } }),
  ];
  for (const mutate of mutations) {
    const current = setup(); const preview = await current.campaigns.preview(profile, { campaignId: campaign.id });
    mutate(current);
    await assert.rejects(current.campaigns.launch(profile, input(preview)), { status: 409 });
    assert.deepEqual(current.db.entries('whatsappOutbox'), []);
  }
  let clock = now; const current = setup({ time: () => clock });
  const preview = await current.campaigns.preview(profile, { campaignId: campaign.id });
  clock += 300_001;
  await assert.rejects(current.campaigns.launch(profile, input(preview)), { status: 409 });
  const changed = setup(); const reviewed = await changed.campaigns.preview(profile, { campaignId: campaign.id });
  const replacement = { ...template, components: [{ type: 'BODY', text: 'Outro texto aprovado' }] };
  // The fake provider is deliberately mutable between review and launch.
  const changedCampaigns = createCampaigns({ env, db: changed.db, getAccessToken: async () => 'FAKE_LOCAL_TEST_TOKEN',
    fetchImpl: graph({ templates: [replacement] }).fetchImpl, now: () => now });
  await assert.rejects(changedCampaigns.launch(profile, input(reviewed)), { status: 409 });
});

test('a campaign larger than the reviewed limit is rejected instead of partially queued', async () => {
  const { campaigns, db } = setup();
  for (let index = 0; index < 100; index++) {
    db.set(`${root}/leads/extra-${index}`, lead({ conversationId: `extra-${index}` }));
    db.set(`${root}/conversations/extra-${index}`, { phone: String(12025551000 + index) });
  }
  await assert.rejects(campaigns.preview(profile, { campaignId: campaign.id }), error => error.status === 409 && error.message.includes('100'));
  assert.deepEqual(db.entries('whatsappOutbox'), []);
});

async function queuedFixture() {
  const current = setup();
  const review = await current.campaigns.preview(profile, { campaignId: campaign.id });
  await current.campaigns.launch(profile, input(review));
  return current;
}

test('worker checks consent, classification, ownership and routing again immediately before sending', async () => {
  const changes = [
    { status: 'consent_blocked', mutate: db => db.set(`${root}/leads/lead`, lead({ marketingOptOut: true })) },
    { status: 'cancelled', mutate: db => db.set(`${root}/leads/lead`, lead({ classification: { status: 'pending_review' } })) },
    { status: 'cancelled', mutate: db => db.set(`${root}/conversations/case`, { phone: '12025550109' }) },
    { status: 'cancelled', mutate: db => db.set(`${root}/departments/department`, { active: false }) },
    { status: 'cancelled', mutate: db => { const meta = db.get(root); meta.automation.topics[0].active = false; db.set(root, meta); } },
    { status: 'cancelled', mutate: db => { const meta = db.get(root); meta.automation.topics[0].departmentId = 'other'; db.set(root, meta); } },
    { status: 'owner_blocked', mutate: db => db.set(`${root}/whatsappThreadOwners/${hash(phone)}`, { owned: false }) },
  ];
  for (const { status, mutate } of changes) {
    const { db } = await queuedFixture(); let calls = 0; mutate(db);
    const worker = createOutbox(db, { async sendTemplate() { calls++; return { id: 'never' }; } },
      { now: () => now, campaignsEnabled: true, campaignRoutingConfirmed: true });
    await worker.runOnce(); assert.equal(calls, 0);
    assert.equal(db.entries('whatsappOutbox')[0].status, status);
    assert.equal(db.get(root).automation.campaigns[0].stats[status], 1);
  }
});

test('campaign workers stay disabled by default and retain existing text dispatch semantics', async () => {
  const { db } = await queuedFixture(); let calls = 0;
  const worker = createOutbox(db, { async sendTemplate() { calls++; } }, { now: () => now });
  await worker.runOnce(); assert.equal(calls, 0);
  assert.equal(db.entries('whatsappOutbox')[0].status, 'cancelled');
});

test('two workers share the durable minimum campaign interval', async () => {
  const { db, campaigns } = setup();
  db.set(`${root}/leads/second`, lead({ conversationId: 'second' }));
  db.set(`${root}/conversations/second`, { phone: '12025550102' });
  const review = await campaigns.preview(profile, { campaignId: campaign.id });
  assert.equal(review.intervalSeconds, 8);
  await campaigns.launch(profile, input(review));
  let time = now;
  const sent = [];
  const client = { async sendTemplate(to) { sent.push({ to, time }); return { id: `wamid.${to}` }; } };
  const options = { now: () => time, campaignsEnabled: true, campaignRoutingConfirmed: true, campaignIntervalMs: 8000 };
  const one = createOutbox(db, client, options);
  const two = createOutbox(db, client, options);
  await Promise.all([one.runOnce(), two.runOnce()]);
  assert.equal(sent.length, 1);
  time += 7999;
  await two.runOnce();
  assert.equal(sent.length, 1);
  time += 1;
  await one.runOnce();
  assert.equal(sent.length, 2);
  assert.equal(sent[1].time - sent[0].time, 8000);
});

test('durable template jobs track acceptance separately from delivered/read and duplicate receipts do not inflate totals', async () => {
  const { db } = await queuedFixture(); const sent = [];
  const worker = createOutbox(db, { async sendTemplate(to, message, options) {
    sent.push({ to, message, options }); return { id: 'wamid.campaign', status: 'accepted' };
  } }, { now: () => now, campaignsEnabled: true, campaignRoutingConfirmed: true });
  await Promise.all([worker.runOnce(), worker.runOnce()]);
  assert.equal(sent.length, 1); assert.equal(sent[0].to, phone);
  assert.deepEqual(sent[0].message, { name: campaign.templateName, language: campaign.language });
  const stats = () => db.get(root).automation.campaigns[0].stats;
  assert.equal(stats().pending, 0); assert.equal(stats().sending, 0); assert.equal(stats().accepted, 1);
  assert.equal(stats().delivered, 0); assert.equal(db.get(root).automation.campaigns[0].status, 'completed');
  const receipt = { callbackData: sent[0].options.callbackData, id: 'wamid.campaign', to: phone, at, status: 'delivered' };
  assert.equal(await worker.handleStatus(receipt), true);
  assert.equal(await worker.handleStatus(receipt), false);
  assert.equal(stats().accepted, 0); assert.equal(stats().delivered, 1);
  assert.equal(await worker.handleStatus({ ...receipt, status: 'read' }), true);
  assert.equal(stats().delivered, 0); assert.equal(stats().read, 1);
  await worker.runOnce(); assert.equal(sent.length, 1);
});
