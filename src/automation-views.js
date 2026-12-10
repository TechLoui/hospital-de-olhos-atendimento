import { can, getVisibleLeads } from './operations.js';
import { getCampaignRecipientPreview } from './automation.js';
import { badge, esc, fmtDate, icon, selectOptions, wizardForm } from './ui.js';
import { visualMark } from './page-identity.js';

const field = (label, control, hint = '') => `<label class="field"><span>${esc(label)}</span>${control}${hint ? `<small>${esc(hint)}</small>` : ''}</label>`;
const departmentName = (state, id) => state.departments.find(item => item.id === id)?.name ?? 'Sem destino';
const automationState = state => ({ topics: [], campaigns: [], settings: { classificationEnabled: false, provider: 'rules', requireReview: true }, ...state.automation });
const editButton = (label, modal, id = '') => `<button class="btn btn-secondary" type="button" data-action="modal" data-modal="${esc(modal)}"${id ? ` data-id="${esc(id)}"` : ''}>${icon('edit', 16)} ${esc(label)}</button>`;
const addButton = (label, modal) => `<button class="btn btn-primary" type="button" data-action="modal" data-modal="${esc(modal)}">${icon('plus', 17)} ${esc(label)}</button>`;

function panel(title, description, content, actions = '', classes = '') {
  return `<section class="panel admin-section ${classes}"><header class="panel-head"><div><h2>${esc(title)}</h2><p>${esc(description)}</p></div>${actions ? `<div class="admin-panel-actions">${actions}</div>` : ''}</header><div class="admin-section-body">${content}</div></section>`;
}

function empty(glyph, title, description, action = '') {
  return `<div class="admin-empty"><span class="admin-empty-art">${icon(glyph, 24)}</span><h3>${esc(title)}</h3><p>${esc(description)}</p>${action}</div>`;
}

function topicRows(state, topics) {
  if (!topics.length) return empty('tag', 'Comece pelos assuntos do hospital', 'Defina o que a equipe precisa identificar nas conversas e o setor que acompanhará cada assunto.', addButton('Criar primeiro assunto', 'topic'));
  return `<ul class="automation-topic-list">${topics.map(topic => `<li class="automation-topic-row">
    <span class="automation-topic-icon">${icon('tag', 19)}</span>
    <div class="automation-topic-copy"><strong>${esc(topic.name)}</strong>${topic.description ? `<p>${esc(topic.description)}</p>` : ''}
      <div class="automation-keywords">${(topic.keywords ?? []).slice(0, 5).map(word => `<span>${esc(word)}</span>`).join('')}${(topic.keywords?.length ?? 0) > 5 ? `<small>+${topic.keywords.length - 5}</small>` : ''}</div>
    </div>
    <div class="automation-topic-destination"><span>Encaminhamento</span><strong>${esc(departmentName(state, topic.departmentId))}</strong></div>
    ${badge(topic.active ? 'Ativo' : 'Pausado', topic.active ? 'green' : 'gray')}${editButton('Editar', 'topic', topic.id)}
  </li>`).join('')}</ul>`;
}

function settingsPanel(state, automation) {
  const capability = state.automationCapabilities ?? {};
  const settings = automation.settings ?? {};
  const aiReady = capability.aiConfigured && capability.externalAiAllowed;
  return `<form class="admin-form automation-settings-form" data-form="saveAutomationSettings">
    <div class="form-grid">
      ${field('Classificação das conversas', `<select name="classificationEnabled">${selectOptions([['false', 'Pausada'], ['true', 'Ativada']], String(Boolean(settings.classificationEnabled)))}</select>`)}
      ${field('Método de classificação', `<select name="provider"><option value="rules"${settings.provider !== 'deepseek' ? ' selected' : ''}>Regras por palavras-chave</option><option value="deepseek"${settings.provider === 'deepseek' ? ' selected' : ''}${aiReady ? '' : ' disabled'}>DeepSeek${aiReady ? '' : ' · integração pendente'}</option></select>`)}
    </div>
    ${field('Revisão da classificação', `<select name="requireReview">${selectOptions([['true', 'A equipe confirma cada classificação'], ['false', 'Aplicar classificações claras automaticamente']], String(settings.requireReview !== false))}</select>`)}
    <p class="automation-method-note">${icon(aiReady && settings.provider === 'deepseek' ? 'sparkles' : 'filter', 17)}<span>${aiReady && settings.provider === 'deepseek' ? 'A DeepSeek usa os assuntos configurados pelo administrador. Resultados incertos permanecem para revisão.' : 'Palavras-chave reconhecem os assuntos cadastrados. Mensagens com mais de um assunto ou sem correspondência ficam para revisão.'}</span></p>
    <label class="automation-consent"><input type="checkbox" name="externalAiEnabled" value="true"${settings.externalAiEnabled ? ' checked' : ''}${aiReady ? '' : ' disabled'}><span>Permitir que o texto das mensagens seja processado pela DeepSeek para classificar assuntos.<small>O envio é limitado ao texto necessário. A central não acrescenta nome ou telefone; o próprio texto pode conter informações pessoais.</small></span></label>
    ${!aiReady ? `<p class="automation-integration-note">${icon('link', 16)}<span>A conexão com a DeepSeek ainda precisa ser configurada no servidor. As regras por palavras-chave funcionam sem um serviço externo.</span></p>` : ''}
    <div class="admin-rule-actions"><button type="submit" class="btn btn-primary">${icon('check', 16)} Salvar classificação</button></div>
  </form>`;
}

function classificationTest(view, hasTopics, automation, capability) {
  const externalBlocked = automation.settings?.provider === 'deepseek' && (!capability?.aiAvailable || automation.settings?.externalAiEnabled !== true);
  const result = view.classificationResult;
  let feedback = '';
  if (result) {
    const name = result.topicName || result.topic?.name || result.name;
    feedback = `<div class="automation-test-result" role="status">${icon(name ? 'check-circle' : 'info', 20)}<div><strong>${name ? esc(name) : 'Revisão necessária'}</strong><p>${esc(result.reason || result.explanation || (name ? 'O texto corresponde ao assunto configurado.' : 'Não há uma correspondência única para este texto.'))}</p></div></div>`;
  }
  return `<form class="admin-form automation-test-form" data-form="testClassification">
    ${field('Mensagem de exemplo', '<textarea name="text" rows="3" required maxlength="2000" placeholder="Ex.: Gostaria de informações sobre uma consulta"></textarea>', 'Use um exemplo fictício, sem nome, telefone ou dados de pacientes.')}
    <button class="btn btn-secondary" type="submit"${hasTopics && !externalBlocked ? '' : ' disabled'}>${icon('play', 16)} Testar classificação</button>
    ${!hasTopics ? '<p class="automation-integration-note">Crie um assunto ativo para testar a classificação.</p>' : externalBlocked ? '<p class="automation-integration-note">Confirme a conexão com a DeepSeek e a permissão de processamento externo em Como classificar, ou selecione regras por palavras-chave.</p>' : ''}<output data-classification-result aria-live="polite">${feedback}</output>
  </form>`;
}

function initialRouting(state, automation) {
  const options = state.flow.options.filter(option => state.departments.some(department => department.id === option.departmentId && department.active));
  const ready = state.automationCapabilities?.aiAvailable;
  const rows = options.map(option => {
    const phrases = automation.intakeRules?.find(rule => rule.optionId === option.id)?.phrases ?? [];
    return `<li class="automation-topic-row intake-training-row"><span class="automation-topic-icon">${icon('flow', 19)}</span>
      <div class="automation-topic-copy"><strong>${esc(option.label)}</strong><p>${esc(departmentName(state, option.departmentId))}</p>
      ${phrases.length ? `<div class="automation-keywords">${phrases.map(phrase => `<span>${esc(phrase)}</span>`).join('')}</div>` : ''}</div>
      ${editButton('Ensinar', 'intake-rule', option.id)}</li>`;
  }).join('');
  return `<div class="automation-two-columns"><div>${rows ? `<ul class="automation-topic-list">${rows}</ul>` : '<p class="automation-integration-note">Cadastre opções com departamentos ativos no Pré-atendimento.</p>'}</div>
    <form class="admin-form automation-test-form" data-form="testIntake">
      ${field('Mensagem de exemplo', '<textarea name="text" rows="3" required maxlength="800" placeholder="Ex.: Quero saber se meu laudo está pronto"></textarea>', 'Use uma frase fictícia, sem dados de pacientes.')}
      <button class="btn btn-secondary" type="submit"${rows && state.mode === 'production' ? '' : ' disabled'}>${icon('play', 16)} Testar encaminhamento</button>
      <output data-intake-result aria-live="polite">${ready ? 'DeepSeek configurada no servidor.' : state.mode === 'production' ? 'Teste disponível com as regras locais.' : 'Teste disponível na central autenticada.'}</output>
    </form></div>`;
}

function campaignRows(state, campaigns) {
  if (!campaigns.length) return empty('send', 'Prepare a comunicação com os contatos', 'Organize o assunto, o público e o modelo aprovado pela Meta. Preparar uma campanha não envia mensagens.', addButton('Criar rascunho', 'campaign'));
  const capability = state.automationCapabilities?.campaigns ?? {};
  return `<div class="table-wrap admin-table-wrap"><table class="data-table admin-data-table"><thead><tr><th scope="col">Campanha</th><th scope="col">Modelo da Meta</th><th scope="col">Público elegível</th><th scope="col">Situação</th><th scope="col">Ações</th></tr></thead><tbody>${campaigns.map(campaign => {
    const reserved = ['queued', 'completed'].includes(campaign.status);
    let preview;
    if (!reserved) try { preview = getCampaignRecipientPreview(state, campaign.id); } catch {}
    return `<tr>
    <td data-column="Campanha"><strong>${esc(campaign.name)}</strong><small class="automation-table-meta">${campaign.updatedAt ? `Atualizada ${fmtDate(campaign.updatedAt)}` : 'Rascunho salvo'}</small>${reserved ? campaignStats(campaign.stats) : ''}</td>
    <td data-column="Modelo da Meta"><span>${esc(campaign.templateName || 'A definir')}</span><small class="automation-table-meta">${esc(campaign.language || 'pt_BR')}</small></td>
    <td data-column="Público elegível"><strong>${preview ? preview.counts.eligible : Number.isInteger(campaign.count) ? campaign.count : '—'}</strong><small class="automation-table-meta">${preview ? `${preview.counts.withoutConsent} sem autorização registrada` : reserved ? 'Público reservado na confirmação' : 'Confira os assuntos e departamentos'}</small></td>
    <td data-column="Situação">${badge(campaign.status === 'completed' ? 'Processada' : campaign.status === 'queued' ? 'Envios reservados' : campaign.status === 'prepared' ? 'Preparada' : 'Rascunho', campaign.status === 'completed' ? 'gray' : ['prepared', 'queued'].includes(campaign.status) ? 'blue' : 'gray')}</td>
    <td data-column="Ações"><div class="automation-campaign-actions">${reserved ? editButton('Resultados', 'campaign', campaign.id) : editButton('Revisar', 'campaign', campaign.id)}${campaign.status === 'prepared' ? `<button class="btn btn-primary" type="button" data-action="preview-campaign" data-id="${esc(campaign.id)}"${capability.configured ? '' : ' disabled aria-disabled="true"'}>${icon('eye', 16)} Conferir envio</button>` : ''}</div></td>
  </tr>`; }).join('')}</tbody></table></div>`;
}

function campaignStats(stats) {
  if (!stats || typeof stats !== 'object') return '';
  const labels = [['pending', 'na fila'], ['sending', 'em processamento'], ['accepted', 'aceitos pela Meta'], ['delivered', 'entregues'], ['read', 'lidos'], ['failed', 'com falha'], ['unknown', 'sem confirmação'], ['owner_blocked', 'bloqueados por controle'], ['consent_blocked', 'bloqueados por autorização'], ['cancelled', 'cancelados']];
  return `<dl class="automation-campaign-stats" aria-label="Situação dos envios">${labels.filter(([key]) => Number.isInteger(stats[key]) && (stats[key] > 0 || ['pending', 'accepted', 'delivered'].includes(key))).map(([key, label]) => `<div><dd>${stats[key]}</dd><dt>${label}</dt></div>`).join('')}</dl>`;
}

export function renderCampaignPreview(preview) {
  if (!preview || typeof preview !== 'object') return '<p class="automation-integration-note">A prévia não está disponível. Prepare a campanha e tente novamente.</p>';
  const count = Number.isSafeInteger(preview.count) && preview.count >= 0 ? preview.count : 0;
  const launchable = preview.launchable === true && count > 0 && typeof preview.nonce === 'string' && preview.nonce.length > 0;
  const excluded = preview.excluded ?? {};
  const reasons = [['withoutConsent', 'sem autorização'], ['unreachable', 'sem destinatário válido'], ['excluded', 'fora dos critérios'], ['ownerBlocked', 'sob controle de outra integração']];
  const recipients = Array.isArray(preview.recipients) ? preview.recipients : [];
  const recipientLines = recipients.map(recipient => typeof recipient?.phoneMasked === 'string' ? `<li>${icon('phone', 14)}${esc(recipient.phoneMasked)}</li>` : '').filter(Boolean).join('');
  return `<form class="dialog-body admin-form automation-launch-form" data-form="launchCampaign" novalidate>
    <input type="hidden" name="campaignId" value="${esc(preview.campaignId)}"><input type="hidden" name="nonce" value="${esc(preview.nonce || '')}"><input type="hidden" name="confirmCount" value="${count}">
    <div class="automation-launch-summary"><strong>${count}</strong><div><h3>${count === 1 ? 'contato elegível nesta prévia' : 'contatos elegíveis nesta prévia'}</h3><p>${esc(preview.campaignName || '')}</p></div></div>
    ${Number.isInteger(preview.intervalSeconds) ? `<p class="automation-integration-note">Intervalo mínimo de ${preview.intervalSeconds} segundos entre os envios de campanha.</p>` : ''}
    ${!launchable ? `<p class="automation-launch-blocked" role="status">${icon('lock', 18)}<span>${esc(preview.reason || (count ? 'O envio está indisponível. Confira a conexão e as regras da campanha.' : 'Nenhum contato está elegível para esta campanha.'))}</span></p>` : ''}
    <section class="automation-template-preview"><div><h3>Mensagem aprovada na Meta</h3><span>${esc(preview.template?.name || '')} · ${esc(preview.template?.language || '')}</span></div>${preview.template?.header ? `<strong>${esc(preview.template.header)}</strong>` : ''}<p>${esc(preview.template?.body || '')}</p>${preview.template?.footer ? `<small>${esc(preview.template.footer)}</small>` : ''}</section>
    <p class="automation-integration-note">Este é o texto do modelo aprovado consultado na Meta. A sugestão gerada pela IA não é usada automaticamente no envio.</p>
    ${reasons.some(([key]) => Number.isInteger(excluded[key]) && excluded[key] > 0) ? `<dl class="automation-excluded">${reasons.filter(([key]) => Number.isInteger(excluded[key]) && excluded[key] > 0).map(([key, label]) => `<div><dd>${excluded[key]}</dd><dt>${label}</dt></div>`).join('')}</dl>` : ''}
    ${recipientLines ? `<details class="automation-recipient-preview"><summary>Conferir destinatários</summary><ul>${recipientLines}</ul></details>` : ''}
    ${preview.expiresAt ? `<p class="automation-integration-note">Prévia válida até ${fmtDate(preview.expiresAt)}. Alterações no público exigem uma nova conferência.</p>` : ''}
    ${field('Digite o nome da campanha para confirmar', `<input name="confirmName" required maxlength="100" autocomplete="off" spellcheck="false" placeholder="${esc(preview.campaignName || '')}"${launchable ? '' : ' disabled'}>`, 'A confirmação reserva os envios reais pelo WhatsApp oficial. Verifique a mensagem e o público antes de continuar.')}
    <div class="dialog-foot admin-form-footer"><button class="btn btn-secondary" type="button" data-action="close-modal">Voltar</button><button class="btn btn-primary" type="submit"${launchable ? '' : ' disabled aria-disabled="true"'}>${icon('send', 17)} Reservar ${count} ${count === 1 ? 'envio' : 'envios'}</button></div>
  </form>`;
}

function draftHelper(automation, capability) {
  const configured = capability?.generationAvailable ?? (capability?.aiConfigured && capability?.externalAiAllowed);
  const enabled = automation.settings?.provider === 'deepseek' && automation.settings?.externalAiEnabled === true;
  const hasTopics = (automation.topics || []).some(topic => topic.active);
  const aiReady = configured && enabled && hasTopics;
  return `<details class="automation-draft-helper"><summary>${icon('sparkles', 17)} Criar uma sugestão de texto com a DeepSeek</summary><form class="admin-form" data-form="draftMessage">
    ${field('Assunto', `<select name="topicId" required>${selectOptions([['', 'Escolha um assunto'], ...(automation.topics || []).filter(topic => topic.active).map(topic => [topic.id, topic.name])], '')}</select>`)}
    ${field('Objetivo da mensagem', '<textarea name="purpose" rows="2" maxlength="600" required placeholder="Ex.: Convidar os contatos interessados a falar com a equipe de agendamento"></textarea>', 'Descreva o objetivo sem incluir dados de pacientes.')}
    <button class="btn btn-secondary" type="submit"${aiReady ? '' : ' disabled'}>${icon('sparkles', 16)} Gerar sugestão</button>
    ${!aiReady ? `<p class="automation-integration-note">${!configured ? 'Configure a conexão com a DeepSeek no servidor para gerar sugestões.' : !enabled ? 'Selecione a DeepSeek e permita o processamento externo em Como classificar para gerar sugestões.' : 'Cadastre um assunto ativo antes de gerar uma sugestão.'}</p>` : ''}
    <output class="automation-draft-output" data-message-draft aria-live="polite"></output>
    <p class="automation-integration-note">A sugestão é um rascunho para revisão. O texto precisa ser aprovado como modelo na Meta antes de ser usado em campanhas.</p>
  </form></details>`;
}

export function renderAutomation({ state, view = {} }) {
  if (!can(state, 'manageSettings')) return '<div class="lente-admin lente-admin-automation"><header class="page-head admin-header"><div><h1>Acesso restrito</h1><p>A administração gerencia assuntos, classificação e campanhas.</p></div></header></div>';
  const automation = automationState(state);
  const topics = automation.topics ?? [];
  const campaigns = automation.campaigns ?? [];
  const activeTopics = topics.filter(topic => topic.active);
  const intake = state.automationCapabilities?.intakeRouting;
  const intakeLabel = intake === 'deepseek' ? 'Encaminhamento com DeepSeek' : intake === 'rules' ? 'Encaminhamento por palavras-chave' : 'Encaminhamento pelo menu';
  return `<div class="lente-admin lente-admin-automation">
    <header class="page-head admin-header"><h1 class="sr-only">Automação e IA</h1><p class="page-description">Assuntos, encaminhamento e campanhas.</p><div class="page-actions">${addButton('Novo assunto', 'topic')}</div></header>
    <div class="automation-overview"><div>${visualMark('tag', 'violet', 19)}<span><strong>${activeTopics.length}</strong> assuntos ativos</span></div><div>${visualMark('flow', intake === 'deepseek' ? 'jade' : 'sand', 19)}<span>${intakeLabel}</span></div><div>${visualMark('send', 'blue', 19)}<span><strong>${campaigns.length}</strong> campanhas cadastradas</span></div></div>
    ${panel('Encaminhamento inicial', 'Ensine frases para cada opção do pré-atendimento e teste o destino antes de usar.', initialRouting(state, automation), '', 'automation-topics')}
    ${panel('Assuntos e destinos', 'Os assuntos são definidos pelo hospital e identificam o motivo do contato.', topicRows(state, topics), '', 'automation-topics')}
    <div class="automation-two-columns">${panel('Como classificar', 'Escolha o método e o momento da revisão.', settingsPanel(state, automation))}${panel('Teste antes de ativar', 'Confira como uma mensagem de exemplo será classificada.', classificationTest(view, activeTopics.length > 0, automation, state.automationCapabilities))}</div>
    ${panel('Campanhas', 'Envios usam modelos aprovados e contatos com consentimento registrado.', campaignRows(state, campaigns), campaigns.length ? addButton('Novo rascunho', 'campaign') : '', 'automation-campaigns')}
    ${draftHelper(automation, state.automationCapabilities)}
    <p class="automation-campaign-footnote">${icon(state.automationCapabilities?.campaigns?.configured ? 'info' : 'lock', 16)}<span>${esc(state.automationCapabilities?.campaigns?.reason || (state.automationCapabilities?.campaigns?.configured ? 'Salvar um rascunho não envia mensagens. Campanhas preparadas precisam de uma prévia e confirmação explícita para reservar envios reais.' : 'Os envios de campanha ainda não estão liberados para este canal. Você pode organizar os rascunhos e o público enquanto prepara a conexão.'))}</span></p>
  </div>`;
}

function modal(title, description, content) {
  return `<div class="dialog-head admin-dialog-head"><div><h2>${esc(title)}</h2><p>${esc(description)}</p></div><button class="btn btn-secondary admin-icon-btn" type="button" data-action="close-modal" aria-label="Fechar janela">${icon('x', 18)}</button></div>${content}`;
}

function topicModal(state, id) {
  const topic = automationState(state).topics?.find(item => item.id === id);
  const departments = state.departments.filter(item => item.active || item.id === topic?.departmentId);
  return modal(topic ? 'Editar assunto' : 'Novo assunto', 'Descreva como reconhecer o motivo do contato e quem deve acompanhá-lo.', wizardForm('saveTopic', [
    ['Assunto e identificação', `${field('Nome do assunto', `<input name="name" required maxlength="80" value="${esc(topic?.name || '')}" placeholder="Ex.: Agendamento de consulta">`)}${field('Descrição', `<textarea name="description" rows="2" maxlength="300">${esc(topic?.description || '')}</textarea>`, 'Ajude a equipe a entender quando usar este assunto.')}${field('Palavras-chave', `<textarea name="keywords" rows="3" required maxlength="3240" placeholder="Ex.: agendar, consulta, horário">${esc((topic?.keywords || []).join(', '))}</textarea>`, 'Use até 40 palavras ou expressões, separadas por vírgulas ou linhas.')}`],
    ['Destino e ativação', `${field('Departamento responsável', `<select name="departmentId" required>${selectOptions([['', 'Escolha um departamento'], ...departments.map(item => [item.id, item.name])], topic?.departmentId || '')}</select>`)}${field('Situação', `<select name="active">${selectOptions([['true', 'Ativo'], ['false', 'Pausado']], String(topic?.active ?? true))}</select>`)}<p class="automation-integration-note">A classificação identifica o assunto. A regra de revisão define se a equipe confirma o encaminhamento.</p>`],
  ], topic ? 'Salvar assunto' : 'Criar assunto', { id: topic?.id || '' }));
}

function campaignModal(state, id) {
  const automation = automationState(state);
  const campaign = automation.campaigns?.find(item => item.id === id);
  if (['queued', 'completed'].includes(campaign?.status)) return modal('Envios da campanha', 'O público já foi reservado. Acompanhe os recibos do WhatsApp.', `<div class="dialog-body admin-form"><h3>${esc(campaign.name)}</h3>${campaignStats(campaign.stats)}<p class="automation-integration-note">Esta campanha não pode ser editada depois da reserva. Aceitação pela Meta, entrega e leitura são etapas diferentes.</p><div class="dialog-foot admin-form-footer"><button class="btn btn-primary" type="button" data-action="close-modal">Concluir</button></div></div>`);
  const topics = (automation.topics || []).filter(topic => topic.active || campaign?.topicIds?.includes(topic.id));
  const departments = state.departments.filter(item => item.active || campaign?.departmentIds?.includes(item.id));
  const list = (name, items, selected) => items.map(item => `<label class="admin-check"><input name="${name}" type="checkbox" value="${esc(item.id)}"${selected?.includes(item.id) ? ' checked' : ''}><span>${esc(item.name)}</span></label>`).join('');
  return modal(campaign ? 'Revisar campanha' : 'Nova campanha', 'Prepare o público e o modelo. Nenhuma mensagem é enviada ao salvar.', wizardForm('saveCampaign', [
    ['Objetivo e público', `${field('Nome da campanha', `<input name="name" required maxlength="100" value="${esc(campaign?.name || '')}" placeholder="Ex.: Retorno de contatos interessados">`)}<fieldset class="admin-checklist"><legend>Assuntos de interesse</legend>${list('topicIds', topics, campaign?.topicIds) || '<p>Cadastre um assunto para selecionar o público.</p>'}</fieldset><fieldset class="admin-checklist"><legend>Departamentos</legend>${list('departmentIds', departments, campaign?.departmentIds)}</fieldset><p class="automation-integration-note">O assunto de uma conversa não representa consentimento para campanhas. Apenas contatos com autorização explícita podem receber disparos.</p>`],
    ['Modelo e revisão', `<div class="form-grid">${field('Nome do modelo aprovado na Meta', `<input name="templateName" maxlength="512" pattern="[a-z][a-z0-9_]{0,511}" value="${esc(campaign?.templateName || '')}" placeholder="Ex.: acompanhamento_contato">`, 'Use o nome exato, começando por uma letra minúscula.')}${field('Idioma do modelo', `<select name="language">${selectOptions([['pt_BR', 'Português do Brasil'], ['en_US', 'Inglês'], ['es', 'Espanhol']], campaign?.language || 'pt_BR')}</select>`)}</div>${field('Situação da preparação', `<select name="status" required>${selectOptions([['draft', 'Rascunho'], ['prepared', 'Preparada para revisão']], campaign?.status || 'draft')}</select>`, 'Para marcar como preparada, informe assuntos, departamentos e o modelo.')}${field('Observações para revisão', `<textarea name="notes" rows="3" maxlength="1000">${esc(campaign?.notes || '')}</textarea>`)}<p class="automation-integration-note">Salvar não envia mensagens. A situação Preparada registra a organização da campanha; não comprova aprovação do modelo na Meta nem libera disparos.</p>`],
  ], 'Salvar campanha', { id: campaign?.id || '' }));
}

export function renderAutomationModal({ name, id, state, view = {} }) {
  if (name === 'intake-rule' && can(state, 'manageSettings')) {
    const option = state.flow.options.find(option => option.id === id);
    if (!option) return '';
    const phrases = automationState(state).intakeRules?.find(rule => rule.optionId === id)?.phrases ?? [];
    return modal('Ensinar encaminhamento', `${option.label} · ${departmentName(state, option.departmentId)}`, `<form data-form="saveIntakeRule" class="dialog-body admin-form">
      <input type="hidden" name="id" value="${esc(id)}">${field('Frases que indicam esse assunto', `<textarea name="phrases" rows="6" maxlength="972" placeholder="Ex.: quero saber quando meu laudo fica pronto">${esc(phrases.join('\n'))}</textarea>`, 'Use até 12 frases fictícias, uma por linha. A opção e o destino são definidos no Pré-atendimento.')}
      <div class="dialog-foot admin-form-footer"><button type="submit" class="btn btn-primary">${icon('check', 16)} Salvar exemplos</button></div></form>`);
  }
  if (name === 'lead-classification' && can(state, 'viewLeads')) {
    const lead = getVisibleLeads(state).find(item => item.id === id);
    if (!lead) return '';
    const actor = state.users.find(user => user.id === state.currentUserId);
    const topics = (automationState(state).topics || []).filter(topic => topic.active && (actor?.role === 'admin' || actor?.departmentIds?.includes(topic.departmentId)));
    const selected = topics.find(topic => topic.id === lead.topicId);
    return modal('Revisar assunto do contato', 'Confirme o assunto antes de encaminhar o acompanhamento.', wizardForm('reviewLeadClassification', [
      ['Assunto e destino', `<p class="automation-review-person">${icon('user', 18)}<strong>${esc(lead.name)}</strong></p>${field('Assunto confirmado', `<select name="topicId" required>${selectOptions([['', 'Escolha um assunto'], ...topics.map(topic => [topic.id, `${topic.name} · ${departmentName(state, topic.departmentId)}`])], selected?.id || '')}</select>`)}<p class="automation-integration-note">A confirmação é registrada pela pessoa responsável pela revisão.</p>`],
    ], 'Confirmar assunto', { id: lead.id }));
  }
  if (name === 'lead-consent' && can(state, 'manageSettings')) {
    const lead = getVisibleLeads(state).find(item => item.id === id);
    if (!lead) return '';
    return modal('Autorização para campanhas', 'Registre uma autorização comprovada ou a recusa do contato.', wizardForm('saveLeadConsent', [
      ['Autorização do contato', `<p class="automation-review-person">${icon('user', 18)}<strong>${esc(lead.name)}</strong></p>${field('O contato autorizou receber campanhas?', `<select name="allowed" required>${selectOptions([['', 'Escolha uma opção'], ['true', 'Sim, existe uma autorização comprovada'], ['false', 'Não autorizou ou solicitou a interrupção']], '')}</select>`)}${field('Como a autorização ou recusa foi obtida?', '<textarea name="source" required rows="3" maxlength="200" placeholder="Ex.: Autorização registrada no atendimento, com data e canal"></textarea>', 'Informe a origem e a data do registro. Não inclua informações clínicas.')}<p class="automation-integration-note">Um atendimento ou uma classificação por assunto não autoriza campanhas automaticamente.</p>`],
    ], 'Salvar registro', { id: lead.id }));
  }
  if (!can(state, 'manageSettings')) return '';
  if (name === 'campaign-launch') return modal('Conferir envio da campanha', 'Revise a mensagem, o público e a quantidade antes de confirmar.', renderCampaignPreview(view.campaignPreview));
  if (name === 'topic') return topicModal(state, id);
  if (name === 'campaign') return campaignModal(state, id);
  return '';
}
