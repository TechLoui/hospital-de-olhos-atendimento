import { createHash, randomBytes } from 'node:crypto';
import { normalizeAutomation, getCampaignRecipientPreview } from '../src/automation.js';

const rootPath = 'hospitalOperations/main';
const idPattern = /^[a-zA-Z0-9_-]{1,128}$/;
const hash = value => createHash('sha256').update(value).digest('hex');
const iso = value => new Date(value).toISOString();
const fail = (status, message) => { throw Object.assign(new Error(message), { name: 'CampaignError', status }); };
const maskPhone = phone => '+' + phone.slice(0, 2) + ' ' + '•'.repeat(Math.max(4, phone.length - 6)) + phone.slice(-4);

export const campaignLeadFingerprint = lead => hash(JSON.stringify({
  id: lead.id, conversationId: lead.conversationId ?? null, departmentId: lead.departmentId ?? null,
  topicId: lead.topicId ?? null, status: lead.status ?? null, classificationStatus: lead.classification?.status ?? null,
  marketingConsent: lead.marketingConsent === true, marketingOptOut: lead.marketingOptOut === true,
  marketingConsentAt: lead.marketingConsentAt ?? null, marketingConsentSource: lead.marketingConsentSource ?? null,
}));

function verifyActor(profile) {
  if (profile?.role !== 'admin' || !profile.active || profile.mustChangePassword || !idPattern.test(profile.id ?? '')
    || !/^[a-f0-9]{64}$/.test(profile.sessionId ?? '')) fail(403, 'Somente a administração pode revisar e iniciar campanhas.');
}

async function safeJson(response) {
  const reader = response.body?.getReader();
  if (!reader) throw new Error('Invalid provider response');
  let size = 0; const chunks = [];
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > 262_144) { await reader.cancel(); throw new Error('Provider response too large'); }
    chunks.push(Buffer.from(value));
  }
  return JSON.parse(Buffer.concat(chunks, size).toString('utf8'));
}

export function campaignInterval(value) {
  const seconds = value ? Number(value) : 8;
  if (!Number.isInteger(seconds) || seconds < 3 || seconds > 60) {
    throw new Error('WHATSAPP_CAMPAIGN_INTERVAL_SECONDS deve ser um inteiro de 3 a 60.');
  }
  return seconds * 1000;
}

export function createCampaigns({ env = {}, db, getAccessToken, fetchImpl = globalThis.fetch, now = Date.now } = {}) {
  const root = db?.doc(rootPath);
  const reviews = root?.collection('campaignReviews');
  const launches = root?.collection('campaignLaunches');
  const outbox = root?.collection('whatsappOutbox');

  function publicConfig() {
    let reason;
    if (env.WHATSAPP_CAMPAIGNS_ENABLED !== 'true') reason = 'O envio de campanhas ainda precisa ser habilitado no serviço.';
    else if (env.META_CAMPAIGNS_ROUTING_CONFIRMED !== 'true') reason = 'Confirme a transição do atendimento e o controle do número antes de habilitar campanhas.';
    else if (!/^\d{1,30}$/.test(env.META_WABA_ID ?? '') || !/^\d{1,30}$/.test(env.META_PHONE_NUMBER_ID ?? '')
      || !/^v\d{1,3}\.\d{1,2}$/.test(env.META_GRAPH_API_VERSION ?? '') || typeof getAccessToken !== 'function' || !root) {
      reason = 'A conexão oficial do WhatsApp ainda não está disponível para campanhas.';
    }
    return { configured: !reason, maxRecipients: 100, intervalSeconds: campaignInterval(env.WHATSAPP_CAMPAIGN_INTERVAL_SECONDS) / 1000, reason: reason ?? null };
  }

  async function authenticated(transaction, profile) {
    verifyActor(profile);
    const [metadata, actor, session] = await Promise.all([
      transaction.get(root), transaction.get(root.collection('users').doc(profile.id)),
      transaction.get(root.collection('sessions').doc(profile.sessionId)),
    ]);
    const user = actor.data(); const registered = session.data();
    if (!user?.active || user.role !== 'admin' || user.mustChangePassword || !registered
      || registered.userId !== profile.id || !(registered.expiresAt > iso(now()))) fail(403, 'Entre novamente com uma conta administrativa para revisar a campanha.');
    if (!Number.isSafeInteger(metadata.data()?.revision)) fail(503, 'A central ainda não foi configurada.');
    return metadata.data();
  }

  async function loadSelection(transaction, profile, campaignId) {
    const metadata = await authenticated(transaction, profile);
    const automation = normalizeAutomation(metadata.automation);
    const campaign = automation.campaigns.find(item => item.id === campaignId);
    if (!campaign || !['prepared', 'queued', 'completed'].includes(campaign.status)) fail(409, 'Prepare o público e o modelo da campanha antes de revisar o envio.');
    const [departments, leads] = await Promise.all([
      transaction.get(root.collection('departments')),
      transaction.get(root.collection('leads').limit(1001)),
    ]);
    // Fail closed rather than presenting an incomplete recipient selection.
    if (leads.docs.length > 1000) fail(409, 'Este público exige uma seleção paginada. A campanha não foi iniciada; limite a base de acompanhamento antes de enviar.');
    const data = leads.docs.map(doc => ({ ...doc.data(), id: doc.id }));
    const possible = data.filter(lead => campaign.topicIds.includes(lead.topicId) && campaign.departmentIds.includes(lead.departmentId));
    const conversationIds = [...new Set(possible.map(lead => lead.conversationId).filter(value => idPattern.test(value ?? '')))];
    const conversations = await Promise.all(conversationIds.map(id => transaction.get(root.collection('conversations').doc(id))));
    const state = { ...metadata, automation, currentUserId: profile.id, users: [{ ...profile, active: true }],
      departments: departments.docs.map(doc => ({ ...doc.data(), id: doc.id })), leads: possible,
      conversations: conversations.filter(doc => doc.exists).map(doc => ({ ...doc.data(), id: doc.id })) };
    const preview = getCampaignRecipientPreview(state, campaignId, { actorId: profile.id });
    const records = preview.eligibleLeadIds.map(id => {
      const lead = possible.find(item => item.id === id);
      const conversation = state.conversations.find(item => item.id === lead.conversationId);
      const phone = String(conversation?.recipient || conversation?.phone || lead.phone).replace(/\D/g, '');
      return { leadId: id, conversationId: lead.conversationId ?? null, phone, topicId: lead.topicId,
        departmentId: lead.departmentId, leadFingerprint: campaignLeadFingerprint(lead) };
    }).sort((left, right) => left.phone.localeCompare(right.phone));
    const owners = await Promise.all(records.map(item => transaction.get(root.collection('whatsappThreadOwners').doc(hash(item.phone)))));
    let ownerBlocked = 0;
    const recipients = records.filter((_, index) => { if (owners[index].data()?.owned === false) { ownerBlocked++; return false; } return true; });
    if (recipients.length > 100) fail(409, 'Divida a campanha em públicos de até 100 contatos por revisão.');
    return { metadata, campaign, recipients,
      selectionRules: { topics: automation.topics.filter(topic => campaign.topicIds.includes(topic.id)),
        departments: state.departments.filter(department => campaign.departmentIds.includes(department.id)) },
      counts: { ...preview.counts, eligible: recipients.length, ownerBlocked } };
  }

  async function approvedTemplate(campaign) {
    if (!/^[a-z][a-z0-9_]{0,511}$/.test(campaign.templateName ?? '') || !/^[a-z]{2,3}(?:_[A-Z]{2})?$/.test(campaign.language ?? '')) {
      fail(409, 'Informe o nome e o idioma exatos do modelo aprovado na Meta.');
    }
    try {
      const url = new URL(`https://graph.facebook.com/${env.META_GRAPH_API_VERSION}/${env.META_WABA_ID}/message_templates`);
      url.searchParams.set('name', campaign.templateName);
      url.searchParams.set('fields', 'id,name,language,status,components'); url.searchParams.set('limit', '100');
      const response = await fetchImpl(url.href, { redirect: 'error', signal: AbortSignal.timeout(10_000),
        headers: { Authorization: `Bearer ${await getAccessToken()}`, Accept: 'application/json' } });
      if (!response.ok) { await response.body?.cancel(); throw new Error('Provider rejected'); }
      const result = await safeJson(response);
      const templates = result.data?.filter(item => item.name === campaign.templateName && item.language === campaign.language && item.status === 'APPROVED') ?? [];
      if (templates.length !== 1) fail(409, 'O modelo e o idioma precisam estar aprovados na Meta para iniciar esta campanha.');
      const template = templates[0]; const components = template.components;
      if (!/^\d{1,30}$/.test(template.id ?? '')) fail(409, 'A Meta não identificou o modelo aprovado. Revise a campanha novamente.');
      if (!Array.isArray(components) || components.some(item => !['BODY', 'HEADER', 'FOOTER'].includes(item.type)
        || (item.type === 'HEADER' && item.format !== 'TEXT') || typeof item.text !== 'string' || /\{\{|\}\}/.test(item.text))) {
        fail(409, 'Esta versão aceita somente modelos de texto sem variáveis, mídia ou botões. Escolha outro modelo.');
      }
      const body = components.filter(item => item.type === 'BODY');
      if (body.length !== 1 || components.filter(item => item.type === 'HEADER').length > 1
        || components.filter(item => item.type === 'FOOTER').length > 1 || !body[0].text.trim()
        || body[0].text.length > 4096) fail(409, 'O corpo do modelo aprovado não é compatível com esta campanha.');
      return { id: template.id, name: template.name, language: template.language, body: body[0].text,
        ...(components.find(item => item.type === 'HEADER') && { header: components.find(item => item.type === 'HEADER').text }),
        ...(components.find(item => item.type === 'FOOTER') && { footer: components.find(item => item.type === 'FOOTER').text }) };
    } catch (error) {
      if (error.status === 409) throw error;
      fail(502, 'Não foi possível confirmar o modelo aprovado na Meta. Nenhum envio foi iniciado.');
    }
  }

  const fingerprint = (selection, template) => hash(JSON.stringify({ campaign: selection.campaign,
    recipients: selection.recipients, selectionRules: selection.selectionRules,
    template, generation: selection.metadata.whatsappChannel?.generation ?? null }));

  async function preview(profile, { campaignId } = {}) {
    verifyActor(profile);
    if (!idPattern.test(campaignId ?? '')) fail(400, 'Selecione uma campanha válida.');
    if (!root || typeof getAccessToken !== 'function') fail(503, 'A conexão com o WhatsApp ainda não está disponível.');
    const selection = await db.runTransaction(transaction => loadSelection(transaction, profile, campaignId), { readOnly: true });
    if (selection.campaign.status !== 'prepared') fail(409, 'Esta campanha já foi iniciada. Crie outro rascunho para um novo envio.');
    const template = await approvedTemplate(selection.campaign);
    const nonce = randomBytes(32).toString('hex'); const expiresAt = iso(now() + 300_000);
    const reason = publicConfig().reason ?? (selection.metadata.whatsappChannel?.mode !== 'active'
      ? 'O canal está em observação. Ative o atendimento antes de iniciar envios.'
      : selection.recipients.length === 0 ? 'Nenhum contato atende aos critérios e consentimentos desta campanha.' : null);
    await reviews.doc(hash(nonce)).set({ campaignId, profileId: profile.id, sessionId: profile.sessionId,
      fingerprint: fingerprint(selection, template), template, count: selection.recipients.length, expiresAt, consumed: false });
    return { campaignId, campaignName: selection.campaign.name, nonce, expiresAt, count: selection.recipients.length,
      excluded: selection.counts, template, recipients: selection.recipients.map(item => ({ phoneMasked: maskPhone(item.phone) })),
      launchable: !reason, reason, intervalSeconds: publicConfig().intervalSeconds };
  }

  async function launch(profile, { campaignId, nonce, confirmName, confirmCount } = {}) {
    verifyActor(profile);
    const config = publicConfig(); if (!config.configured) fail(503, config.reason);
    if (!idPattern.test(campaignId ?? '') || !/^[a-f0-9]{64}$/.test(nonce ?? '') || !Number.isSafeInteger(confirmCount) || confirmCount < 1 || confirmCount > 100) {
      fail(400, 'Revise o público e confirme o nome e a quantidade de destinatários.');
    }
    // Fresh Meta approval is verified before the atomic commit. No outbound
    // provider request occurs here; only the durable outbox may send later.
    const review = (await reviews.doc(hash(nonce)).get()).data();
    if (!review || review.profileId !== profile.id || review.sessionId !== profile.sessionId || review.campaignId !== campaignId) fail(409, 'Esta revisão não pertence à sessão atual. Revise a campanha novamente.');
    const currentTemplate = await approvedTemplate({ templateName: review.template.name, language: review.template.language });
    return db.runTransaction(async transaction => {
      const selection = await loadSelection(transaction, profile, campaignId);
      const [savedReview, launched] = await Promise.all([transaction.get(reviews.doc(hash(nonce))), transaction.get(launches.doc(campaignId))]);
      const saved = savedReview.data(); const existing = launched.data();
      if (selection.metadata.whatsappChannel?.mode !== 'active' || !selection.metadata.whatsappChannel?.generation) fail(409, 'O canal precisa estar ativo para enviar a campanha.');
      if (existing) {
        if (existing.reviewHash !== hash(nonce) || existing.profileId !== profile.id || existing.sessionId !== profile.sessionId
          || confirmName !== existing.campaignName || confirmCount !== existing.count) fail(409, 'Esta campanha já foi iniciada. Não é possível iniciar outro envio com o mesmo rascunho.');
        return { queued: true, campaignId, count: existing.count, idempotent: true };
      }
      if (!saved || saved.consumed || !(saved.expiresAt > iso(now())) || saved.profileId !== profile.id || saved.sessionId !== profile.sessionId
        || saved.campaignId !== campaignId || selection.campaign.status !== 'prepared' || confirmName !== selection.campaign.name
        || confirmCount !== saved.count || saved.count !== selection.recipients.length || !saved.count
        || saved.fingerprint !== fingerprint(selection, currentTemplate)) fail(409, 'O público, o modelo ou a campanha mudou. Revise e confirme novamente antes de enviar.');
      const jobs = selection.recipients.map(recipient => ({ recipient, ref: outbox.doc(hash(`${campaignId}:${recipient.phone}`)) }));
      const existingJobs = await Promise.all(jobs.map(item => transaction.get(item.ref)));
      if (existingJobs.some(item => item.exists)) fail(409, 'Já existe um envio para esta campanha. Confira o acompanhamento antes de tentar novamente.');
      const at = iso(now());
      for (const { recipient, ref } of jobs) transaction.create(ref, {
        kind: 'template', campaignId, leadId: recipient.leadId, leadFingerprint: recipient.leadFingerprint,
        topicId: recipient.topicId, departmentId: recipient.departmentId, phone: recipient.phone, to: recipient.phone,
        template: { name: currentTemplate.name, language: currentTemplate.language }, templateId: currentTemplate.id,
        channelGeneration: selection.metadata.whatsappChannel.generation,
        status: 'pending', attempts: 0, createdAt: at, nextAttemptAt: at,
      });
      const automation = normalizeAutomation(selection.metadata.automation);
      const index = automation.campaigns.findIndex(item => item.id === campaignId);
      automation.campaigns[index] = { ...automation.campaigns[index], status: 'queued', launchedAt: at, launchedBy: profile.id,
        count: jobs.length,
        stats: { pending: jobs.length, sending: 0, accepted: 0, delivered: 0, read: 0, failed: 0, unknown: 0, cancelled: 0, owner_blocked: 0, consent_blocked: 0 } };
      transaction.create(launches.doc(campaignId), { campaignId, campaignName: selection.campaign.name, reviewHash: hash(nonce),
        profileId: profile.id, sessionId: profile.sessionId, count: jobs.length, createdAt: at });
      transaction.update(reviews.doc(hash(nonce)), { consumed: true, consumedAt: at });
      transaction.update(root, { automation, revision: selection.metadata.revision + 1 });
      return { queued: true, campaignId, count: jobs.length, idempotent: false };
    });
  }

  return { publicConfig, preview, launch };
}
