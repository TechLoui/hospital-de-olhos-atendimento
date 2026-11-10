const jsonType = 'application/json';

export class ApiError extends Error {
  constructor(status, message) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

function isJson(response) {
  return response.headers.get('content-type')?.toLowerCase().includes(jsonType);
}

async function fetchApi(path, options = {}) {
  try {
    return await fetch(`/api/${path}`, {
      credentials: 'same-origin',
      cache: 'no-store',
      signal: AbortSignal.timeout(25_000),
      ...options,
      headers: { Accept: jsonType, ...options.headers },
    });
  } catch {
    throw new ApiError(0, 'Não foi possível alcançar o servidor. Confira a conexão e tente novamente.');
  }
}

export async function discoverProduction() {
  const response = await fetchApi('config');
  if (response.status === 404 || (response.ok && !isJson(response))) return null;
  if (!response.ok) throw new ApiError(response.status, 'A central está temporariamente indisponível.');
  const config = await response.json().catch(() => null);
  if (config?.mode === 'production') return config;
  if (config?.mode === 'demo') return null;
  throw new ApiError(502, 'O servidor retornou uma configuração inválida.');
}

async function request(path, body) {
  const response = await fetchApi(path, body === undefined ? {} : {
    method: 'POST',
    headers: { 'Content-Type': jsonType },
    body: JSON.stringify(body),
  });
  const data = isJson(response) ? await response.json().catch(() => null) : null;
  if (!response.ok) {
    throw new ApiError(response.status, typeof data?.error === 'string' ? data.error : 'O servidor não conseguiu concluir a solicitação.');
  }
  if (!data && response.status !== 204) throw new ApiError(502, 'O servidor retornou uma resposta inválida.');
  return data;
}

export const productionClient = {
  login: (email, password) => request('login', { email, password }),
  logout: () => request('logout', {}),
  getState: () => request('state'),
  getConversation: (id) => request(`conversations/${encodeURIComponent(id)}`),
  applyAction: (action) => request('actions', action),
  changePassword: (currentPassword, newPassword) => request('password', { currentPassword, newPassword }),
  resetPassword: (email) => request('password-reset', { email }),
  savePhoto: (data) => request('profile/photo', { data }),
  readNotifications: () => request('notifications/read', {}),
};

export function watchProductionState({ onState, onOpen, onError, onSessionEnded }) {
  if (typeof EventSource !== 'function') return null;
  const stream = new EventSource('/api/events');
  stream.addEventListener('state', (event) => {
    let data;
    try { data = JSON.parse(event.data); } catch { onError(); return; }
    if (data?.state) onState(data.state);
  });
  stream.addEventListener('open', onOpen);
  stream.addEventListener('error', onError);
  stream.addEventListener('session-ended', onSessionEnded);
  return stream;
}
