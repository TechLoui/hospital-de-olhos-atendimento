import assert from 'node:assert/strict';
import { once } from 'node:events';
import test from 'node:test';
import { createHospitalServer } from '../server/http.mjs';
import { createClassifier, getAutomationCapabilities } from '../server/automation.mjs';
import { applyAction, initialState } from '../src/operations.js';
import { applyAutomationAction } from '../src/automation.js';

async function serverFixture(context, options = {}) {
  const state = { ...initialState(), revision: 1, automation: {
    topics: [{ id: 'only-exams', name: 'Resultados', keywords: ['resultado'], active: true, departmentId: 'exames' }, { id: 'private-topic', name: 'Administração privada', keywords: ['financeiro'], active: true, departmentId: 'convenios' }],
    campaigns: [{ id: 'private-campaign', name: 'Rascunho administrativo', status: 'draft', notes: 'Somente administrador' }],
    settings: { classificationEnabled: true, provider: 'deepseek', requireReview: true, externalAiEnabled: true },
  } };
  const supervisor = { id: 'scope-supervisor', name: 'Supervisor', active: true, role: 'supervisor', departmentIds: ['exames'] };
  state.users.push(supervisor);
  let externalCalls = 0;
  const classifier = createClassifier({ env: {}, fetchImpl: async () => { externalCalls++; throw new Error('External calls disabled.'); } });
  const server = createHospitalServer({
    store: { subscribe: () => () => {}, read: async id => structuredClone({ ...state, currentUserId: id }), ...options.store },
    accounts: { async verify(cookie) {
      const actor = state.users.find(user => user.id === cookie && user.active);
      if (!actor) throw Object.assign(new Error('Entre novamente.'), { status: 401 });
      return actor;
    } },
    appOrigin: 'http://127.0.0.1', staticDirectory: process.cwd(), classifier,
    automationCapabilities: getAutomationCapabilities({}),
    campaigns: options.campaigns, wakeOutbox: options.wakeOutbox, ready: options.ready, device: options.device,
  });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  context.after(async () => { server.stopStreams(); server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); });
  async function request(path, uid, body) {
    const response = await fetch(`http://127.0.0.1:${server.address().port}${path}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { Origin: 'http://127.0.0.1', ...(uid && { Cookie: 'ho_local_session=' + uid }), ...(body && { 'Content-Type': 'application/json' }) },
      body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(5000),
    });
    return { status: response.status, data: await response.json() };
  }
  return { state, request, externalCalls: () => externalCalls };
}

test('device pairing and its short-lived QR are restricted to the administrator endpoint', async context => {
  const qr = 'data:image/png;base64,ZmFrZQ==';
  let starts = 0;
  const { request } = await serverFixture(context, { device: {
    snapshot: ({ includeQr } = {}) => ({ configured: true, status: 'qr', ...(includeQr && { qr }) }),
    connected: () => false,
    begin: () => { starts++; return { configured: true, status: 'connecting' }; },
  } });
  const path = '/api/integrations/device';
  assert.equal((await request(path)).status, 401);
  assert.equal((await request(path, 'scope-supervisor')).status, 403);
  assert.equal((await request(`${path}/begin`, 'scope-supervisor', {})).status, 403);
  assert.equal((await request(`${path}/begin`, 'admin', {})).status, 202);
  assert.equal(starts, 1);
  assert.equal((await request(path, 'admin')).data.qr, qr);
  assert.deepEqual((await request('/api/state', 'admin')).data.state.integrations.device, { configured: true, status: 'qr' });
  assert.equal((await request('/api/state', 'scope-supervisor')).data.state.integrations, undefined);
});

test('account theme is saved to the signed-in profile and hidden from other viewers', async context => {
  const changes = [];
  const { state, request } = await serverFixture(context, { store: {
    setAccountTheme: async (id, theme) => {
      changes.push({ id, theme });
    },
  } });
  const member = state.users.find(user => user.id === 'scope-supervisor');
  const admin = state.users.find(user => user.role === 'admin');
  member.accountTheme = 'dark';
  const path = '/api/profile/preferences';
  assert.equal((await request(path, undefined, { theme: 'dark' })).status, 401);
  assert.equal((await request(path, member.id, { theme: 'custom' })).status, 400);
  const own = await request(path, member.id, { theme: 'dark', id: admin.id });
  assert.equal(own.status, 200);
  assert.deepEqual(changes, [{ id: member.id, theme: 'dark' }]);
  assert.equal(own.data.state.users.find(user => user.id === member.id).accountTheme, 'dark');
  const other = await request('/api/state', admin.id);
  assert.equal(other.data.state.users.find(user => user.id === member.id).accountTheme, undefined);
});

test('saving distribution and response time updates only the preferences sent by each form', async context => {
  const { state, request } = await serverFixture(context, { store: {
    async act(id, action) {
      Object.assign(state, applyAction({ ...state, currentUserId: id }, action));
      return state;
    },
  } });
  const save = settings => request('/api/actions', 'admin', { type: 'saveSettings', settings });
  assert.equal((await save({ routing: 'least_load', capacity: 5 })).status, 200);
  assert.equal((await save({ slaMinutes: 17 })).status, 200);
  assert.deepEqual(state.settings, { routing: 'least_load', capacity: 5, slaMinutes: 17 });
  assert.equal((await save({ routing: 'fifo' })).status, 200);
  assert.deepEqual(state.settings, { routing: 'fifo', capacity: 5, slaMinutes: 17 });
  assert.equal((await save({})).status, 400);
  assert.equal((await save({ routing: 'least_load', capacity: 4, slaMinutes: 12 })).status, 200);
  assert.deepEqual(state.settings, { routing: 'least_load', capacity: 4, slaMinutes: 12 });
});

test('administrators can teach and test the initial route without queuing a message', async context => {
  let queued = 0;
  const { state, request } = await serverFixture(context, { wakeOutbox: () => { queued++; }, store: {
    async act(id, action) {
      Object.assign(state, applyAutomationAction({ ...state, currentUserId: id }, action, { actorId: id }));
      return state;
    },
  } });
  const option = state.flow.options.find(item => item.departmentId === 'exames');
  const rule = { optionId: option.id, phrases: ['Conferir o prazo do laudo'] };
  const sample = { text: 'Olá, queria conferir o prazo do laudo' };
  assert.equal((await request('/api/actions', 'admin', { type: 'saveIntakeRule', rule })).status, 200);
  assert.equal((await request('/api/automation/intake-test', 'scope-supervisor', sample)).status, 403);
  const result = await request('/api/automation/intake-test', 'admin', sample);
  assert.equal(result.status, 200);
  assert.deepEqual(result.data, { result: { optionId: option.id, departmentName: 'Exames', optionLabel: option.label, source: 'rules' }, aiAvailable: false });
  assert.equal(queued, 0);
});

test('automation HTTP endpoints restrict administration, report disabled AI honestly and scope projected data', async context => {
  const { request, externalCalls } = await serverFixture(context);
  assert.equal((await request('/api/automation/test', undefined, { text: 'resultado' })).status, 401);
  assert.equal((await request('/api/automation/test', 'scope-supervisor', { text: 'resultado' })).status, 403);
  assert.equal((await request('/api/automation/draft', 'scope-supervisor', { topicId: 'only-exams', purpose: 'Informação administrativa' })).status, 403);
  const testResult = await request('/api/automation/test', 'admin', { text: 'resultado' });
  assert.equal(testResult.status, 200); assert.equal(testResult.data.result, null);
  assert.equal((await request('/api/automation/draft', 'admin', { topicId: 'only-exams', purpose: 'Informação administrativa' })).status, 409);
  const administrative = (await request('/api/state', 'admin')).data.state;
  assert.equal(administrative.automationCapabilities.aiConfigured, false);
  assert.equal(administrative.automationCapabilities.campaignSendingAvailable, false);
  assert.equal(administrative.automation.campaigns.length, 1);
  const scoped = (await request('/api/state', 'scope-supervisor')).data.state;
  assert.deepEqual(scoped.automation.topics.map(topic => topic.id), ['only-exams']);
  assert.deepEqual(scoped.automation.campaigns, []);
  assert.deepEqual(scoped.automation.settings, {});
  assert.equal(scoped.automationCapabilities, undefined);
  assert.equal(externalCalls(), 0);
});

test('campaign HTTP review and launch require administration and reject forged confirmation before queue wakeup', async context => {
  const seen = [];
  let wakes = 0;
  const { request } = await serverFixture(context, { wakeOutbox: () => wakes++, campaigns: {
    publicConfig: () => ({ configured: true, maxRecipients: 100 }),
    async preview(profile, input) { seen.push({ operation: 'preview', actor: profile.id, input }); return { campaignId: input.campaignId, count: 1, launchable: true }; },
    async launch(profile, input) { seen.push({ operation: 'launch', actor: profile.id, input }); return { queued: true, campaignId: input.campaignId, count: 1 }; },
  } });
  assert.equal((await request('/api/campaigns/preview', undefined, { campaignId: 'campaign' })).status, 401);
  assert.equal((await request('/api/campaigns/launch', 'scope-supervisor', { campaignId: 'campaign' })).status, 403);
  assert.equal((await request('/api/campaigns/preview', 'admin', { campaignId: 'campaign', recipients: ['forged'] })).status, 200);
  assert.deepEqual(seen[0], { operation: 'preview', actor: 'admin', input: { campaignId: 'campaign' } });
  assert.equal((await request('/api/campaigns/launch', 'admin', { campaignId: 'campaign', nonce: 'nonce', confirmName: 'Name', confirmCount: '1' })).status, 400);
  assert.equal(wakes, 0);
  const confirmed = { campaignId: 'campaign', nonce: 'nonce', confirmName: 'Name', confirmCount: 1 };
  assert.equal((await request('/api/campaigns/launch', 'admin', { ...confirmed, recipients: ['forged'], template: 'forged' })).status, 200);
  assert.deepEqual(seen[1], { operation: 'launch', actor: 'admin', input: confirmed });
  assert.equal(wakes, 1);
  assert.equal((await request('/api/state', 'scope-supervisor')).data.state.automationCapabilities, undefined);
});

test('database unavailability keeps readiness failing independently of the process liveness', async context => {
  const { request } = await serverFixture(context, { ready: async () => false });
  const alive = await request('/livez');
  assert.equal(alive.status, 200); assert.equal(alive.data.status, 'alive');
  const health = await request('/healthz');
  assert.equal(health.status, 503); assert.match(health.data.error, /indisponível/);
});

test('classifyLead HTTP delegates persisted classification by ID and strips forged text, source and consent types', async context => {
  const seen = [];
  let responseState;
  const fixture = await serverFixture(context, { store: {
    async classifyLead(actorId, leadId, options) { seen.push({ actorId, leadId, options }); return responseState; },
    async act(_id, action) { seen.push(action); return responseState; },
  } });
  responseState = { ...fixture.state, currentUserId: 'admin' };
  const classified = await fixture.request('/api/actions', 'admin', { type: 'classifyLead', id: 'lead', text: 'FORGED', result: { source: 'human', confidence: 1 } });
  assert.equal(classified.status, 200);
  assert.equal(seen[0].actorId, 'admin'); assert.equal(seen[0].leadId, 'lead');
  assert.deepEqual(Object.keys(seen[0].options).sort(), ['classifier', 'sessionId']);
  const consent = await fixture.request('/api/actions', 'admin', { type: 'saveLeadConsent', id: 'lead', allowed: 'true', source: 'Registro' });
  assert.equal(consent.status, 400);
  assert.equal(seen.length, 1);
  assert.equal((await fixture.request('/api/actions', 'admin', { type: 'saveLeadConsent', id: 'lead', allowed: true, source: 'Registro explícito', role: 'admin' })).status, 200);
  assert.deepEqual(seen[1], { type: 'saveLeadConsent', id: 'lead', allowed: true, source: 'Registro explícito' });
});
