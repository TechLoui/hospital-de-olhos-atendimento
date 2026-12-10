import { getVisibleLeads } from './operations.js';

const idPattern = /^[a-zA-Z0-9_-]{1,128}$/;
const defaults = { classificationEnabled: false, provider: 'rules', requireReview: true, externalAiEnabled: false };
const clean = value => typeof value === 'string' ? value.trim() : '';
const fold = value => clean(value).normalize('NFKD').replace(/\p{M}/gu, '').toLocaleLowerCase('pt-BR').match(/[\p{L}\p{N}]+/gu)?.join(' ') ?? '';
const fail = (message, status = 400) => { throw Object.assign(new Error(message), { status, code: status === 403 ? 'forbidden' : 'invalid_action' }); };
const unique = values => [...new Set(values)];
const freshId = () => globalThis.crypto.randomUUID();

export function normalizeAutomation(value) {
  const raw = value?.automation ?? value ?? {};
  const settings = raw.settings ?? {};
  return {
    topics: Array.isArray(raw.topics) ? structuredClone(raw.topics) : [],
    campaigns: Array.isArray(raw.campaigns) ? structuredClone(raw.campaigns) : [],
    ...(Array.isArray(raw.intakeRules) && { intakeRules: structuredClone(raw.intakeRules) }),
    settings: {
      classificationEnabled: settings.classificationEnabled === true,
      provider: settings.provider === 'deepseek' ? 'deepseek' : 'rules',
      requireReview: settings.requireReview !== false,
      externalAiEnabled: settings.externalAiEnabled === true,
    },
  };
}

function text(value, max, label, required = false) {
  if (typeof value !== 'string' || value.length > max || (required && !value.trim())) fail(`Confira ${label}.`);
  return value.trim();
}

function actorFor(state, actorId, admin = true) {
  const actor = state.users?.find(user => user.id === actorId && user.active);
  if (!actor || actor.mustChangePassword || (admin && actor.role !== 'admin')) fail('Seu perfil não tem permissão para esta ação.', 403);
  return actor;
}

function activeDepartment(state, id) {
  return state.departments?.some(department => department.id === id && department.active);
}

function record(state, description, actorId, at) {
  (state.audit ??= []).unshift({ id: freshId(), at, actorId, description });
}

export function classifyText(input, topics = []) {
  if (typeof input !== 'string' || !input.trim() || input.length > 4096 || !Array.isArray(topics)) return null;
  const utterance = ` ${fold(input)} `;
  const matches = topics.filter(topic => topic.active && Array.isArray(topic.keywords)).map(topic => {
    const matchedKeywords = unique(topic.keywords.map(fold).filter(keyword => keyword.length >= 3 && utterance.includes(` ${keyword} `)));
    return { topicId: topic.id, source: 'rules', confidence: 1, matchedKeywords };
  }).filter(result => typeof result.topicId === 'string' && idPattern.test(result.topicId) && result.matchedKeywords.length);
  // No score competition: matching more than one administrative topic requires review.
  return matches.length === 1 ? matches[0] : null;
}

export function latestPatientUtterance(state, lead) {
  const conversation = state.conversations?.find(item => item.id === lead.conversationId);
  return [...(conversation?.messages ?? [])].filter(message => message.from === 'patient' && !message.media)
    .sort((left, right) => String(right.at).localeCompare(String(left.at)))[0]?.text ?? '';
}

export function attachLeadClassification(lead, result, settings = defaults, at = new Date().toISOString()) {
  const next = structuredClone(lead);
  if (result && (!idPattern.test(result.topicId ?? '') || !['rules', 'deepseek', 'human'].includes(result.source)
    || !Number.isFinite(result.confidence) || result.confidence < 0.8 || result.confidence > 1)) result = null;
  next.topicId = result?.topicId ?? null;
  next.classification = result ? {
    source: result.source, confidence: result.confidence, at,
    status: settings.requireReview === false ? 'classified' : 'pending_review',
    ...(result.source === 'rules' && { matchedKeywords: [...(result.matchedKeywords ?? [])] }),
  } : { source: settings.provider === 'deepseek' ? 'deepseek' : 'rules', confidence: 0, at, status: 'unclassified' };
  return next;
}

export function applyAutomationAction(state, action, { actorId = state.currentUserId, now = new Date().toISOString() } = {}) {
  const at = new Date(now).toISOString();
  const actor = actorFor(state, actorId, !['classifyLead', 'reviewLeadClassification'].includes(action?.type));
  const next = structuredClone(state);
  next.automation = normalizeAutomation(state.automation);
  const { topics, campaigns, settings } = next.automation;
  switch (action?.type) {
    case 'saveIntakeRule': {
      const { optionId, phrases } = action.rule ?? {};
      if (!state.flow?.options.some(option => option.id === optionId)) fail('Escolha uma opção do pré-atendimento.');
      if (!Array.isArray(phrases) || phrases.length > 12) fail('Informe até 12 expressões para a etapa.');
      const examples = new Map(phrases.map(phrase => {
        const example = text(phrase, 80, 'as expressões de triagem', true);
        return [fold(example), example];
      }));
      if ([...examples.keys()].some(phrase => phrase.length < 4 || /\d{4,}/.test(phrase))) fail('Use exemplos genéricos com pelo menos quatro letras, sem identificadores.');
      const rules = (next.automation.intakeRules ?? []).filter(rule => rule.optionId !== optionId && state.flow.options.some(option => option.id === rule.optionId));
      if (examples.size) rules.push({ optionId, phrases: [...examples.values()] });
      next.automation.intakeRules = rules;
      record(next, 'Exemplos do encaminhamento inicial atualizados.', actorId, at);
      break;
    }
    case 'saveTopic': {
      const draft = action.topic ?? {};
      const previous = topics.find(topic => topic.id === draft.id);
      if (draft.id && !previous) fail('Assunto não encontrado.');
      const name = text(draft.name ?? previous?.name, 80, 'o nome do assunto', true);
      const description = text(draft.description ?? previous?.description ?? '', 300, 'a descrição');
      const departmentId = draft.departmentId ?? previous?.departmentId;
      if (!idPattern.test(departmentId ?? '') || !activeDepartment(state, departmentId)) fail('Selecione um departamento ativo.');
      const raw = draft.keywords ?? previous?.keywords;
      if (!Array.isArray(raw) || !raw.length || raw.length > 40) fail('Informe de 1 a 40 palavras ou expressões.');
      const keywords = unique(raw.map(keyword => fold(text(keyword, 80, 'as palavras-chave', true))));
      if (keywords.some(keyword => keyword.length < 3 || keyword.split(' ').length > 8)) fail('Use palavras-chave com pelo menos 3 caracteres e até 8 palavras.');
      if (topics.some(topic => topic.id !== previous?.id && fold(topic.name) === fold(name))) fail('Já existe um assunto com esse nome.');
      const active = draft.active ?? previous?.active ?? true;
      if (typeof active !== 'boolean') fail('Confira a disponibilidade do assunto.');
      const topic = { id: previous?.id ?? freshId(), name, description, keywords, departmentId, active, createdAt: previous?.createdAt ?? at, updatedAt: at };
      if (previous) topics[topics.indexOf(previous)] = topic; else {
        if (topics.length >= 100) fail('O limite é de 100 assuntos.');
        topics.push(topic);
      }
      record(next, `Assunto ${previous ? 'atualizado' : 'criado'}: ${name}.`, actorId, at);
      break;
    }
    case 'saveAutomationSettings': {
      const draft = action.settings ?? {};
      for (const field of ['classificationEnabled', 'requireReview', 'externalAiEnabled']) {
        if (draft[field] !== undefined && typeof draft[field] !== 'boolean') fail('Confira as opções de automação.');
      }
      if (draft.provider !== undefined && !['rules', 'deepseek'].includes(draft.provider)) fail('Selecione um classificador válido.');
      next.automation.settings = Object.fromEntries(Object.keys(defaults).map(key => [key, draft[key] ?? settings[key]]));
      record(next, 'Configuração de classificação atualizada.', actorId, at);
      break;
    }
    case 'classifyLead': {
      const scoped = { ...state, currentUserId: actor.id };
      const lead = getVisibleLeads(scoped).find(item => item.id === action.id);
      if (!lead) fail('Lead indisponível para este perfil.', 403);
      const input = action.text === undefined ? latestPatientUtterance(state, lead) : text(action.text, 4096, 'o texto da classificação');
      const result = classifyText(input, topics.filter(topic => activeDepartment(state, topic.departmentId)));
      next.leads[next.leads.findIndex(item => item.id === lead.id)] = attachLeadClassification(lead, result, settings, at);
      record(next, 'Classificação de assunto de lead revisada.', actorId, at);
      break;
    }
    case 'reviewLeadClassification': {
      const lead = getVisibleLeads({ ...state, currentUserId: actor.id }).find(item => item.id === action.id);
      if (!lead) fail('Lead indisponível para este perfil.', 403);
      const topic = topics.find(item => item.id === action.topicId && item.active && activeDepartment(state, item.departmentId));
      if (!topic) fail('Selecione um assunto ativo.');
      if (actor.role !== 'admin' && !actor.departmentIds?.includes(topic.departmentId)) fail('Seu perfil não pode encaminhar leads para esse departamento.', 403);
      const updated = attachLeadClassification(lead, { topicId: topic.id, source: 'human', confidence: 1 }, { requireReview: false }, at);
      updated.departmentId = topic.departmentId;
      updated.classification.reviewedBy = actor.id;
      next.leads[next.leads.findIndex(item => item.id === lead.id)] = updated;
      record(next, 'Assunto e encaminhamento de lead confirmados por usuário autorizado.', actorId, at);
      break;
    }
    case 'saveLeadConsent': {
      const lead = getVisibleLeads({ ...state, currentUserId: actor.id }).find(item => item.id === action.id);
      if (!lead) fail('Lead indisponível para este perfil.', 403);
      if (typeof action.allowed !== 'boolean') fail('Registre uma opção explícita de consentimento.');
      const source = text(action.source, 200, 'a origem do consentimento', true);
      Object.assign(next.leads[next.leads.findIndex(item => item.id === lead.id)], {
        marketingConsent: action.allowed, marketingOptOut: !action.allowed,
        marketingConsentAt: at, marketingConsentSource: source, marketingConsentBy: actor.id,
      });
      record(next, `Consentimento para comunicações ${action.allowed ? 'registrado' : 'revogado'} pela administração.`, actorId, at);
      break;
    }
    case 'saveCampaign': {
      const draft = action.campaign ?? {};
      const previous = campaigns.find(campaign => campaign.id === draft.id);
      if (draft.id && !previous) fail('Campanha não encontrada.');
      if (previous && !['draft', 'prepared'].includes(previous.status)) fail('Uma campanha com envios reservados não pode ser alterada. Crie um novo rascunho.');
      const name = text(draft.name ?? previous?.name, 100, 'o nome da campanha', true);
      const selection = (raw, allowed, label) => {
        if (!Array.isArray(raw) || raw.length > 100 || raw.some(id => !idPattern.test(id) || !allowed(id))) fail(`Confira ${label}.`);
        return unique(raw);
      };
      const topicIds = selection(draft.topicIds ?? previous?.topicIds ?? [], id => topics.some(topic => topic.id === id && topic.active), 'os assuntos');
      const departmentIds = selection(draft.departmentIds ?? previous?.departmentIds ?? [], id => activeDepartment(state, id), 'os departamentos');
      const templateName = text(draft.templateName ?? previous?.templateName ?? '', 512, 'o modelo do WhatsApp');
      const language = text(draft.language ?? previous?.language ?? 'pt_BR', 16, 'o idioma');
      const notes = text(draft.notes ?? previous?.notes ?? '', 1000, 'as observações');
      const status = draft.status ?? previous?.status ?? 'draft';
      if (!['draft', 'prepared'].includes(status)) fail('Salve como rascunho ou preparada. O início dos envios exige uma revisão separada.');
      if (templateName && !/^[a-z][a-z0-9_]{0,511}$/.test(templateName)) fail('Informe o nome técnico válido do modelo.');
      if (!/^[a-z]{2,3}(?:_[A-Z]{2})?$/.test(language)) fail('Confira o idioma do modelo.');
      if (status === 'prepared' && (!templateName || !topicIds.length || !departmentIds.length)) fail('Selecione assuntos, departamentos e um modelo antes de preparar.');
      const campaign = { id: previous?.id ?? freshId(), name, topicIds, departmentIds, templateName, language, notes, status, createdAt: previous?.createdAt ?? at, updatedAt: at };
      if (previous) campaigns[campaigns.indexOf(previous)] = campaign; else {
        if (campaigns.length >= 100) fail('O limite é de 100 campanhas.');
        campaigns.push(campaign);
      }
      record(next, `Rascunho de campanha ${previous ? 'atualizado' : 'criado'}: ${name}.`, actorId, at);
      break;
    }
    default: fail('Ação de automação indisponível.');
  }
  return next;
}

export function getCampaignRecipientPreview(state, campaignId, { actorId = state.currentUserId } = {}) {
  actorFor(state, actorId);
  const campaign = normalizeAutomation(state.automation).campaigns.find(item => item.id === campaignId);
  if (!campaign) fail('Campanha não encontrada.');
  const counts = { total: 0, eligible: 0, withoutConsent: 0, unreachable: 0, excluded: 0 };
  const eligibleLeadIds = [];
  const recipients = new Set();
  const activeTopicIds = normalizeAutomation(state.automation).topics.filter(topic => topic.active && activeDepartment(state, topic.departmentId)).map(topic => topic.id);
  for (const lead of getVisibleLeads({ ...state, currentUserId: actorId })) {
    if (!campaign.topicIds.includes(lead.topicId) || !campaign.departmentIds.includes(lead.departmentId)) continue;
    counts.total++;
    if (!activeTopicIds.includes(lead.topicId) || !activeDepartment(state, lead.departmentId)) { counts.excluded++; continue; }
    if (lead.marketingConsent !== true || lead.marketingOptOut === true) { counts.withoutConsent++; continue; }
    if (lead.classification?.status !== 'classified' || lead.status === 'lost') { counts.excluded++; continue; }
    const conversation = state.conversations?.find(item => item.id === lead.conversationId);
    const recipient = conversation?.recipient || conversation?.phone || lead.phone;
    if (typeof recipient !== 'string' || !recipient.trim()) { counts.unreachable++; continue; }
    const key = /^[+\d\s().-]+$/.test(recipient) ? recipient.replace(/\D/g, '') : recipient;
    if (!/^[1-9]\d{6,14}$/.test(key)) { counts.unreachable++; continue; }
    if (recipients.has(key)) { counts.excluded++; continue; }
    recipients.add(key); eligibleLeadIds.push(lead.id); counts.eligible++;
  }
  return { eligibleLeadIds, counts, sendingAvailable: false };
}
