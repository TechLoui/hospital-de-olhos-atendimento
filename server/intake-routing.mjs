const intents = [
  { id: 'menu-agendamentos', name: 'Consultas', signals: [
    [/\bconsultas?\b/, 'consulta'], [/\bretorno\b/, 'retorno'],
  ] },
  { id: 'menu-exames', name: 'Exames', signals: [
    [/\bexames?\b/, 'exame'], [/\blaudos?\b/, 'laudo'], [/\bpreparo\b/, 'preparo'],
    [/\b(?:retinografia|tonometria|campimetria|paquimetria|topografia)\b/, 'procedimento de exame'],
  ] },
  { id: 'menu-lentes', name: 'Lentes de contato', signals: [
    [/\blentes?\s+(?:de\s+)?contato\b/, 'lentes de contato'], [/\blentes?\s+gelatinosas?\b/, 'lentes gelatinosas'],
  ] },
  { id: 'menu-secretarias', name: 'Secretaria de um médico', signals: [
    [/\bsecretari[ao]s?\b/, 'secretaria'], [/\bconsultorios?\b/, 'consultório'],
  ] },
];

const actions = [
  [/\b(?:agendar|agendamento|marcar)\b/, 'agendamento'],
  [/\b(?:remarcar|reagendar)\b/, 'remarcação'],
  [/\b(?:cancelar|cancelamento)\b/, 'cancelamento'],
  [/\bresultados?\b/, 'resultado'], [/\b(?:orcamento|preco|comprar)\b/, 'informação comercial'],
];

const fold = text => String(text ?? '').normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

export function intakePlan(state) {
  const active = new Set(state.departments.filter(department => department.active).map(department => department.id));
  return { options: state.flow.options.filter(option => active.has(option.departmentId)), rules: state.automation?.intakeRules ?? [] };
}

export function createIntakeRouter(classifier) {
  async function inspect(text, { options, rules = [] } = {}) {
    const query = fold(String(text ?? '').slice(0, 800));
    if (/\bnao\s+(?:e|era|quero|preciso|desejo|gostaria)\b/.test(query)) return null;
    const choices = options ?? intents.map(intent => ({ id: intent.id, label: intent.name }));
    const prepared = choices.map(choice => ({ ...choice,
      signals: intents.find(intent => intent.id === choice.id)?.signals ?? [],
      phrases: (rules.find(rule => rule.optionId === choice.id)?.phrases ?? []).map(fold).filter(Boolean),
    }));
    // Send only vocabulary supplied by the administrator or the built-in rules.
    const taught = prepared.map(choice => ({ choice,
      terms: choice.phrases.filter(phrase => ` ${query} `.includes(` ${phrase} `)),
    })).filter(match => match.terms.length);
    const matches = taught.length ? taught : prepared.map(choice => ({ choice,
      terms: choice.signals.filter(([pattern]) => pattern.test(query)).map(([, term]) => term),
    })).filter(match => match.terms.length);
    if (matches.length !== 1) return null;
    const [{ choice, terms }] = matches;
    if (!classifier?.capabilities.aiAvailable) return { optionId: choice.id, source: 'rules' };
    const topics = prepared.map(({ id, label, signals, phrases }) => ({ id, name: label, active: true, keywords: [...phrases, ...signals.map(([, term]) => term)] }));
    const result = await classifier.classify({
      text: [...terms, ...actions.filter(([pattern]) => pattern.test(query)).map(([, term]) => term)].join(', '),
      topics, settings: { classificationEnabled: true, externalAiEnabled: true, provider: 'deepseek' },
    });
    return result?.topicId === choice.id ? { optionId: choice.id, source: 'deepseek' } : null;
  }
  return Object.assign(async (text, plan) => (await inspect(text, plan))?.optionId ?? null, { inspect });
}
