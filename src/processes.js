export function departmentDependencies(state, id) {
  return [
    ['conversations', state.conversations.filter(item => item.departmentId === id && item.status !== 'closed').length, 'atendimento aberto', 'atendimentos abertos'],
    ['leads', (state.leads ?? []).filter(item => item.departmentId === id && ['new', 'in_progress'].includes(item.status)).length, 'lead pendente de acompanhamento', 'leads pendentes de acompanhamento'],
    ['users', state.users.filter(user => user.active && user.role !== 'admin' && user.departmentIds.includes(id)
      && !state.departments.some(department => department.id !== id && department.active && user.departmentIds.includes(department.id))).length, 'usuário sem outro departamento ativo', 'usuários sem outro departamento ativo'],
    ['flow', Number(state.flow.fallbackDepartmentId === id) + state.flow.options.filter(item => item.departmentId === id).length, 'destino no pré-atendimento', 'destinos no pré-atendimento'],
    ['categories', state.categories.filter(item => item.active && item.leadDepartmentId === id).length, 'motivo ativo de encerramento', 'motivos ativos de encerramento'],
    ['topics', (state.automation?.topics ?? []).filter(item => item.active && item.departmentId === id).length, 'assunto ativo de automação', 'assuntos ativos de automação'],
  ].filter(([, count]) => count).map(([kind, count, single, plural]) => ({ kind, count, label: count === 1 ? single : plural }));
}

export function userDepartmentError(state, { role, active, departmentIds = [] }) {
  if (active && role !== 'admin' && !state.departments.some(department => department.active && departmentIds.includes(department.id))) {
    return 'Selecione pelo menos um departamento ativo para este usuário.';
  }
}

export function lastCategoryError(state, draft) {
  const previous = state.categories.find(item => item.id === draft.id);
  if (previous?.active && draft.active === false && !state.categories.some(item => item.id !== previous.id && item.active)) {
    return 'Mantenha pelo menos um motivo de encerramento ativo para a equipe concluir os atendimentos.';
  }
}

/** Early form feedback uses the same dependency rules enforced during the commit. */
export function processFormIssue(kind, values, state) {
  if (kind === 'user') {
    if (values.id === state.currentUserId && (values.active === 'false' || values.role !== 'admin')) {
      return { field: values.active === 'false' ? 'active' : 'role', message: 'Seu próprio acesso administrativo precisa permanecer ativo.' };
    }
    const message = userDepartmentError(state, { role: values.role, active: values.active !== 'false', departmentIds: values.departmentIds });
    if (message) return { field: 'departmentIds', message };
  }
  if (kind === 'department' && values.active === 'false') {
    const previous = state.departments.find(item => item.id === values.id);
    if (previous?.active && departmentDependencies(state, previous.id).length) {
      return { field: 'active', message: 'Este departamento ainda está em uso. Resolva os vínculos listados antes de desativá-lo.' };
    }
  }
  if (kind === 'category') {
    const message = lastCategoryError(state, { id: values.id, active: values.active !== 'false' });
    if (message) return { field: 'active', message };
  }
}
