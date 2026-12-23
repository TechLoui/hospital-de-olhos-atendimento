import assert from 'node:assert/strict';
import test from 'node:test';
import { applyAutomationAction, classifyText, getCampaignRecipientPreview, normalizeAutomation } from '../src/automation.js';
import { applyInboundClassification, createClassifier, getAutomationCapabilities } from '../server/automation.mjs';

const topics = [
  { id: 'consulta', name: 'Agendamento', description: 'Pedido explícito de agendamento', keywords: ['marcar consulta', 'agendamento'], departmentId: 'recepcao', active: true },
  { id: 'resultados', name: 'Resultados', description: 'Consultar resultados', keywords: ['resultado', 'exame'], departmentId: 'exames', active: true },
];
const settings = { classificationEnabled: true, provider: 'rules', requireReview: true, externalAiEnabled: false };
const at = '2026-12-06T12:00:00.000Z';
function state() {
  return {
    currentUserId: 'admin', users: [
      { id: 'admin', active: true, role: 'admin', departmentIds: [] },
      { id: 'supervisor', active: true, role: 'supervisor', departmentIds: ['exames'] },
      { id: 'agent', active: true, role: 'agent', departmentIds: ['exames'] },
    ],
    departments: [{ id: 'recepcao', active: true }, { id: 'exames', active: true }, { id: 'inactive', active: false }],
    leads: [{ id: 'lead', conversationId: 'case', name: 'Não transmitir nome', phone: '15550783881', departmentId: 'exames', status: 'new' }],
    conversations: [{ id: 'case', phone: '15550783881', messages: [
      { from: 'patient', text: 'Quero marcar consulta', at: '2026-12-05T10:00:00Z' },
      { from: 'patient', text: 'Quero resultado', at },
      { from: 'agent', text: 'agendamento', at: '2026-12-06T13:00:00Z' },
    ] }], audit: [], automation: { topics, campaigns: [], settings },
  };
}

test('rules use Unicode whole words, tolerate accents, and abstain on ambiguity or weak substrings', () => {
  assert.equal(classifyText('QUERO AGENDAMÉNTO', topics).topicId, 'consulta');
  assert.equal(classifyText('Resultado, por favor.', topics).topicId, 'resultados');
  assert.equal(classifyText('agendamentos', topics), null);
  assert.equal(classifyText('resultado e agendamento', topics), null);
  assert.equal(classifyText('Quero orientação', topics), null);
  assert.equal(classifyText('resultado', [{ ...topics[1], active: false }]), null);
  assert.equal(classifyText('a'.repeat(4097), topics), null);
});

test('topic and campaign controls require administration and validate live departments without mutating input', () => {
  const original = state();
  const before = structuredClone(original);
  const topic = { name: 'Informações', keywords: ['horário', 'endereço'], departmentId: 'recepcao', active: true };
  for (const actorId of ['agent', 'supervisor', 'missing']) assert.throws(() => applyAutomationAction(original, { type: 'saveTopic', topic }, { actorId }), { status: 403 });
  assert.throws(() => applyAutomationAction(original, { type: 'saveTopic', topic: { ...topic, departmentId: 'inactive' } }), { status: 400 });
  const next = applyAutomationAction(original, { type: 'saveTopic', topic }, { now: at });
  assert.equal(next.automation.topics.length, 3);
  assert.deepEqual(next.automation.topics[2].keywords, ['horario', 'endereco']);
  assert.deepEqual(original, before);
  assert.deepEqual(normalizeAutomation().settings, { classificationEnabled: false, provider: 'rules', requireReview: true, externalAiEnabled: false });
});

test('manual classification uses only latest patient utterance and enforces supervisor department scope', () => {
  const original = state();
  const classified = applyAutomationAction(original, { type: 'classifyLead', id: 'lead' }, { actorId: 'supervisor', now: at });
  assert.equal(classified.leads[0].topicId, 'resultados');
  assert.equal(classified.leads[0].classification.status, 'pending_review');
  assert.ok(!JSON.stringify(classified.leads[0].classification).includes('Quero resultado'));
  assert.equal(original.leads[0].topicId, undefined);
  assert.throws(() => applyAutomationAction(original, { type: 'classifyLead', id: 'lead' }, { actorId: 'agent' }), { status: 403 });
  original.leads[0].departmentId = 'recepcao';
  assert.throws(() => applyAutomationAction(original, { type: 'classifyLead', id: 'lead' }, { actorId: 'supervisor' }), { status: 403 });
});

test('campaigns remain drafts/prepared and preview never treats lead collection as marketing consent', () => {
  let current = state();
  const campaign = { name: 'Contato autorizado', topicIds: ['resultados'], departmentIds: ['exames'], templateName: 'retorno_agendado', language: 'pt_BR', status: 'prepared' };
  current = applyAutomationAction(current, { type: 'saveCampaign', campaign }, { now: at });
  const id = current.automation.campaigns[0].id;
  current.leads[0].topicId = 'resultados';
  assert.equal(getCampaignRecipientPreview(current, id).counts.eligible, 0);
  current.leads[0].marketingConsent = true;
  current.leads[0].classification = { status: 'classified', source: 'human', confidence: 1 };
  assert.deepEqual(getCampaignRecipientPreview(current, id).eligibleLeadIds, ['lead']);
  current.leads[0].marketingOptOut = true;
  assert.equal(getCampaignRecipientPreview(current, id).counts.eligible, 0);
  assert.throws(() => applyAutomationAction(current, { type: 'saveCampaign', campaign: { ...campaign, status: 'sent' } }), { status: 400 });
  assert.throws(() => getCampaignRecipientPreview(current, id, { actorId: 'supervisor' }), { status: 403 });
});

const environment = { DEEPSEEK_API_KEY: 'fake-test-key', DEEPSEEK_MODEL: 'explicit-test-model', AUTOMATION_EXTERNAL_AI_ALLOWED: 'true' };
const aiSettings = { ...settings, provider: 'deepseek', externalAiEnabled: true };
const completion = (result, extra = {}) => Response.json({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(result) } }], ...extra });

test('external classification is off until explicit server and admin opt-ins plus model and key exist', async () => {
  let calls = 0;
  const fetchImpl = async () => { calls++; throw new Error('No real requests'); };
  for (const env of [{}, { ...environment, DEEPSEEK_MODEL: undefined }, { ...environment, AUTOMATION_EXTERNAL_AI_ALLOWED: 'false' }]) {
    const classifier = createClassifier({ env, fetchImpl });
    assert.equal(await classifier.classify({ text: 'resultado', topics, settings: aiSettings }), null);
  }
  const classifier = createClassifier({ env: environment, fetchImpl });
  assert.equal(await classifier.classify({ text: 'resultado', topics, settings: { ...aiSettings, externalAiEnabled: false } }), null);
  assert.equal(calls, 0);
  assert.equal(getAutomationCapabilities({ ...environment, DEEPSEEK_MODEL: '' }).aiConfigured, false);
  assert.equal(classifier.capabilities.provider, 'deepseek');
  assert.equal(classifier.capabilities.campaignSendingAvailable, false);
});

test('DeepSeek uses fixed HTTPS JSON request and bounded sanitized utterance without patient record fields', async () => {
  const requests = [];
  const classifier = createClassifier({ env: environment, fetchImpl: async (url, options) => {
    requests.push({ url, options, body: JSON.parse(options.body) });
    return completion({ topicId: 'resultados', confidence: 0.95, ambiguous: false });
  } });
  const original = state();
  const next = await applyInboundClassification(original, { leadId: 'lead', text: 'resultado contato test@example.test +55 64 90000-0000', classifier, now: at });
  assert.equal(next.leads[0].topicId, 'resultados');
  assert.equal(next.leads[0].classification.source, 'rules', 'Provider settings from state control whether external calls are allowed.');
  original.automation.settings = aiSettings;
  const external = await applyInboundClassification(original, { leadId: 'lead', text: 'resultado contato test@example.test +55 64 90000-0000 ' + 'a'.repeat(3000), classifier, now: at });
  assert.equal(external.leads[0].classification.source, 'deepseek');
  const request = requests.at(-1);
  assert.equal(request.url, 'https://api.deepseek.com/chat/completions');
  assert.equal(request.options.redirect, 'error');
  assert.deepEqual(request.body.response_format, { type: 'json_object' });
  assert.deepEqual(request.body.thinking, { type: 'disabled' });
  assert.equal(request.body.temperature, 0);
  assert.equal(request.body.stream, false);
  assert.equal(request.body.max_tokens, 300);
  assert.ok(Buffer.byteLength(request.options.body) < 32 * 1024);
  assert.ok(request.body.messages[1].content.includes('[email]'));
  assert.ok(!request.body.messages[1].content.includes('Não transmitir nome'));
  assert.ok(!request.body.messages[1].content.includes('test@example.test'));
  assert.ok(!request.body.messages[1].content.includes('90000-0000'));
});

test('external output must name an existing topic, be confident, unambiguous and complete; failures abstain without retries', async () => {
  for (const result of [{ topicId: 'invented', confidence: 1, ambiguous: false }, { topicId: 'resultados', confidence: 0.7, ambiguous: false }, { topicId: 'resultados', confidence: 1, ambiguous: true }, { topicId: 'resultados', confidence: 1, ambiguous: false, diagnosis: 'forbidden' }]) {
    let calls = 0;
    const classifier = createClassifier({ env: environment, fetchImpl: async () => { calls++; return completion(result); } });
    assert.equal(await classifier.classify({ text: 'resultado', topics, settings: aiSettings }), null);
    assert.equal(calls, 1);
  }
  for (const response of [() => new Response('bad', { status: 503 }), () => Response.json({ choices: [{ finish_reason: 'stop', message: { content: '  ' } }] }), () => completion({ topicId: 'resultados', confidence: 1, ambiguous: false }, { choices: [] })]) {
    assert.equal(await createClassifier({ env: environment, fetchImpl: async () => response() }).classify({ text: 'resultado', topics, settings: aiSettings }), null);
  }
  const timed = createClassifier({ env: environment, timeoutMs: 5, fetchImpl: async (_url, { signal }) => new Promise((_, reject) => signal.addEventListener('abort', () => reject(new Error('timeout')), { once: true })) });
  assert.equal(await timed.classify({ text: 'resultado', topics, settings: aiSettings }), null);
});

test('human review is scoped, routes only into an authorized department, and automatic classification preserves it', async () => {
  const original = state();
  assert.throws(() => applyAutomationAction(original, { type: 'reviewLeadClassification', id: 'lead', topicId: 'consulta' }, { actorId: 'supervisor' }), { status: 403 });
  assert.throws(() => applyAutomationAction(original, { type: 'reviewLeadClassification', id: 'lead', topicId: 'resultados' }, { actorId: 'agent' }), { status: 403 });
  const reviewed = applyAutomationAction(original, { type: 'reviewLeadClassification', id: 'lead', topicId: 'resultados' }, { actorId: 'supervisor', now: at });
  assert.equal(reviewed.leads[0].classification.source, 'human');
  assert.equal(reviewed.leads[0].classification.status, 'classified');
  assert.equal(reviewed.leads[0].departmentId, 'exames');
  const moved = applyAutomationAction(original, { type: 'reviewLeadClassification', id: 'lead', topicId: 'consulta' }, { now: at });
  assert.equal(moved.leads[0].departmentId, 'recepcao');
  assert.equal(await applyInboundClassification(reviewed, { leadId: 'lead', text: 'agendamento' }), reviewed);
});

test('consent can only be explicitly recorded by administration and preview requires reviewed classification and valid phone', () => {
  let current = state();
  const consent = { type: 'saveLeadConsent', id: 'lead', allowed: true, source: 'Autorização explícita registrada pelo atendente' };
  assert.throws(() => applyAutomationAction(current, consent, { actorId: 'supervisor' }), { status: 403 });
  current = applyAutomationAction(current, consent, { now: at });
  assert.equal(current.leads[0].marketingConsent, true);
  assert.equal(current.leads[0].marketingOptOut, false);
  assert.equal(current.leads[0].marketingConsentAt, at);
  assert.ok(current.audit[0].description.includes('registrado'));
  current = applyAutomationAction(current, { type: 'saveCampaign', campaign: { name: 'Rascunho', topicIds: ['resultados'], departmentIds: ['exames'] } });
  const id = current.automation.campaigns[0].id;
  current.leads[0].topicId = 'resultados';
  assert.equal(getCampaignRecipientPreview(current, id).counts.eligible, 0);
  current = applyAutomationAction(current, { type: 'reviewLeadClassification', id: 'lead', topicId: 'resultados' }, { now: at });
  assert.equal(getCampaignRecipientPreview(current, id).counts.eligible, 1);
  current.conversations[0].phone = 'telefone inválido';
  assert.equal(getCampaignRecipientPreview(current, id).counts.unreachable, 1);
  current = applyAutomationAction(current, { ...consent, allowed: false }, { now: at });
  assert.equal(current.leads[0].marketingConsent, false);
  assert.equal(current.leads[0].marketingOptOut, true);
  assert.equal(getCampaignRecipientPreview(current, id).counts.eligible, 0);
});

test('message drafting uses only topic and purpose and returns a plain review-only draft without patient or sending data', async () => {
  let submitted;
  const classifier = createClassifier({ env: environment, fetchImpl: async (url, options) => {
    submitted = { url, body: JSON.parse(options.body) };
    return completion({ draft: 'Olá! Entre em contato para informações sobre agendamento.' });
  } });
  const result = await classifier.draftMessage({ topicId: 'consulta', purpose: 'Convidar para obter informações sobre agendamento', topics, settings: aiSettings, patient: { name: 'NUNCA_ENVIAR', phone: '15550783881' } });
  assert.deepEqual(result, { text: 'Olá! Entre em contato para informações sobre agendamento.', source: 'deepseek', status: 'draft' });
  assert.equal(submitted.url, 'https://api.deepseek.com/chat/completions');
  assert.equal(submitted.body.max_tokens, 400);
  assert.equal(submitted.body.stream, false);
  assert.ok(!JSON.stringify(submitted.body).includes('NUNCA_ENVIAR'));
  assert.equal(classifier.capabilities.generationAvailable, true);
});

test('drafting abstains for absent opt-in, invented output fields, medical guarantees, HTML, empty or timeout responses', async () => {
  let calls = 0;
  const disabled = createClassifier({ env: environment, fetchImpl: async () => { calls++; throw new Error('Must not call'); } });
  assert.equal(await disabled.draftMessage({ topicId: 'consulta', purpose: 'Contato', topics, settings: { ...aiSettings, externalAiEnabled: false } }), null);
  assert.equal(calls, 0);
  for (const result of [{ draft: 'Cura garantida e sem riscos.' }, { draft: '<b>Olá</b>' }, { draft: 'Olá', recipient: 'invented' }, { draft: '' }]) {
    const classifier = createClassifier({ env: environment, fetchImpl: async () => completion(result) });
    assert.equal(await classifier.draftMessage({ topicId: 'consulta', purpose: 'Contato administrativo', topics, settings: aiSettings }), null);
  }
  const timed = createClassifier({ env: environment, timeoutMs: 5, fetchImpl: async (_url, { signal }) => new Promise((_, reject) => signal.addEventListener('abort', () => reject(new Error('timeout')), { once: true })) });
  assert.equal(await timed.draftMessage({ topicId: 'consulta', purpose: 'Contato', topics, settings: aiSettings }), null);
});
