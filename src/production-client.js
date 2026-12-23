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
  const officialHost = ['atendimentohospitaldeolhos.com.br', 'www.atendimentohospitaldeolhos.com.br']
    .includes(globalThis.location?.hostname);
  const requiresServer = officialHost || globalThis.document?.querySelector('meta[name="hospital-runtime"]')?.content === 'production';
  if (response.status === 404 || (response.ok && !isJson(response))) {
    if (requiresServer) throw new ApiError(503, 'Não foi possível conectar ao servidor da central. Confira a publicação e tente novamente.');
    return null;
  }
  if (!response.ok) throw new ApiError(response.status, 'A central está temporariamente indisponível.');
  const config = await response.json().catch(() => null);
  if (config?.mode === 'production') return config;
  if (config?.mode === 'demo' && !requiresServer) return null;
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
  saveAccountTheme: (theme) => request('profile/preferences', { theme }),
  readNotifications: () => request('notifications/read', {}),
  reportProblem: (report) => request('support/report', report),
  testClassification: (text) => request('automation/test', { text }),
  testIntake: (text) => request('automation/intake-test', { text }),
  draftMessage: (value) => request('automation/draft', value),
  previewCampaign: (campaignId) => request('campaigns/preview', { campaignId }),
  launchCampaign: (value) => request('campaigns/launch', value),
  beginMetaConnection: () => request('integrations/meta/begin', {}),
  completeMetaConnection: (value) => request('integrations/meta/complete', value),
  beginDeviceConnection: () => request('integrations/device/begin', {}),
  deviceConnectionStatus: () => request('integrations/device'),
};

export function watchProductionState({ onState, onOpen, onError, onSessionEnded }) {
  if (typeof EventSource !== 'function') return null;
  const stream = new EventSource('/api/events');
  const close = stream.close.bind(stream);
  let heartbeatTimer;
  let heartbeatBusy = false;
  let stopped = false;
  const stopHeartbeat = () => clearInterval(heartbeatTimer);
  async function heartbeat() {
    if (stopped || heartbeatBusy || stream.readyState !== EventSource.OPEN) return;
    heartbeatBusy = true;
    try {
      await request('presence/heartbeat', {});
    } catch (error) {
      if (stopped) return;
      if ([401, 403].includes(error.status)) {
        stopHeartbeat();
        onSessionEnded();
      } else onError();
    } finally {
      heartbeatBusy = false;
    }
  }
  stream.close = () => {
    stopped = true;
    stopHeartbeat();
    close();
  };
  stream.addEventListener('state', (event) => {
    let data;
    try { data = JSON.parse(event.data); } catch { onError(); return; }
    if (data?.state) onState(data.state);
  });
  stream.addEventListener('open', () => {
    stopHeartbeat();
    if (stopped) return;
    heartbeatTimer = setInterval(heartbeat, 45_000);
    onOpen();
  });
  stream.addEventListener('error', () => { stopHeartbeat(); onError(); });
  stream.addEventListener('session-ended', () => { stopHeartbeat(); onSessionEnded(); });
  return stream;
}
