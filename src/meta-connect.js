const facebookOrigins = new Set(['https://facebook.com', 'https://www.facebook.com', 'https://web.facebook.com']);
const finishEvent = 'FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING';
let sdkLoading;
let connecting = false;
let preparing = false;

function loadFacebookSdk() {
  if (window.FB) return Promise.resolve(window.FB);
  if (sdkLoading) return sdkLoading;
  sdkLoading = new Promise((resolve, reject) => {
    const previous = window.fbAsyncInit;
    const script = document.createElement('script');
    let finished = false;
    const timer = setTimeout(() => fail(), 20_000);
    function cleanup() { clearTimeout(timer); if (window.fbAsyncInit === ready) window.fbAsyncInit = previous; }
    function ready() {
      if (finished) return;
      if (!window.FB) return fail();
      finished = true; cleanup(); resolve(window.FB);
    }
    function fail() {
      if (finished) return;
      finished = true; cleanup(); script.remove(); sdkLoading = undefined;
      reject(new Error('Não foi possível abrir a conexão da Meta. Confira a internet e os bloqueadores do navegador.'));
    }
    window.fbAsyncInit = ready;
    script.src = 'https://connect.facebook.net/pt_BR/sdk.js';
    script.async = true; script.defer = true; script.crossOrigin = 'anonymous';
    script.onerror = fail;
    script.onload = () => { if (window.FB) ready(); };
    document.head.append(script);
  });
  return sdkLoading;
}

/** First explicit click prepares the SDK and session-bound server challenge. */
export async function prepareMetaBusiness({ config, begin, complete, onProgress = () => {} }) {
  if (!config?.configured) throw new Error(config?.reason || 'A conexão do WhatsApp Business ainda não foi configurada.');
  if (connecting || preparing) throw new Error('Uma conexão com a Meta já está em andamento.');
  if (!/^\d{1,30}$/.test(config.appId ?? '') || !/^\d{1,30}$/.test(config.configId ?? '')
    || !/^v\d{1,3}\.\d{1,2}$/.test(config.graphVersion ?? '') || typeof begin !== 'function' || typeof complete !== 'function') {
    throw new Error('A configuração oficial da Meta está incompleta.');
  }
  preparing = true;
  let FB, attempt;
  try {
    onProgress('Preparando a conexão oficial da Meta…');
    FB = await loadFacebookSdk();
    FB.init({ appId: config.appId, autoLogAppEvents: false, xfbml: false, version: config.graphVersion });
    attempt = await begin();
    if (!/^[a-f0-9]{64}$/.test(attempt?.nonce ?? '') || !(Date.parse(attempt.expiresAt) > Date.now())) {
      throw new Error('Não foi possível iniciar uma conexão segura. Tente novamente.');
    }
  } finally { preparing = false; }
  let launched = false;

  // No async work precedes FB.login here. Call launch directly from the second
  // explicit click so the official SDK retains normal browser user activation.
  function launch() {
    if (launched) throw new Error('Esta tentativa já foi aberta. Prepare uma nova conexão.');
    if (connecting || preparing) throw new Error('Uma conexão com a Meta já está em andamento.');
    if (!(Date.parse(attempt.expiresAt) > Date.now())) throw new Error('A preparação expirou. Prepare uma nova conexão para continuar.');
    launched = true; connecting = true;
    return new Promise((resolve, reject) => {
      let code, eventData, done = false, submitting = false;
      // The server challenge remains valid for five minutes. This UI also
      // handles a long-open/cancelled Meta window without leaking listeners.
      const timer = setTimeout(() => fail('A janela da Meta expirou. Inicie a conexão novamente.'), Math.min(12 * 60_000, Date.parse(attempt.expiresAt) - Date.now()));
      function cleanup() { clearTimeout(timer); window.removeEventListener('message', receive); connecting = false; }
      function fail(message) { if (done) return; done = true; cleanup(); reject(new Error(message)); }
      async function submit() {
        if (!code || !eventData || submitting || done) return;
        submitting = true;
        onProgress('Verificando o número e protegendo a conexão…');
        try {
          const result = await complete({ nonce: attempt.nonce, code,
            phoneNumberId: eventData.phone_number_id, wabaId: eventData.waba_id, event: finishEvent });
          if (done) return;
          done = true; cleanup(); onProgress('WhatsApp Business conectado em observação.'); resolve(result);
        } catch (error) {
          fail(error?.message || 'Não foi possível verificar a conexão. Inicie novamente.');
        }
      }
      function receive(event) {
        if (submitting || !facebookOrigins.has(event.origin) || typeof event.data !== 'string' || event.data.length > 20_000) return;
        let payload;
        try { payload = JSON.parse(event.data); } catch { return; }
        if (payload?.type !== 'WA_EMBEDDED_SIGNUP') return;
        if (payload.event === 'CANCEL') return fail('Conexão cancelada na Meta. Nenhuma confirmação foi aplicada à central.');
        if (payload.event === 'ERROR') return fail('A Meta não concluiu a conexão. Confira a elegibilidade do número e tente novamente.');
        if (payload.event === 'FINISH') return fail('Na Meta, escolha conectar o número existente do WhatsApp Business para manter o aplicativo no celular.');
        if (payload.event !== finishEvent) return;
        const details = payload.data;
        const v5 = Array.isArray(details?.messaging_account_ids);
        // v5 returns Messaging account IDs. Older coexistence events supply
        // waba_id and may omit the phone. The server still verifies both assets.
        const wabaId = v5 ? config.wabaId : details?.waba_id;
        const phoneNumberId = v5 ? details.phone_number_id : details?.phone_number_id ?? config.phoneNumberId;
        if ((v5 && (details.is_on_biz_app !== true || !details.messaging_account_ids.includes(config.wabaId)))
          || !/^\d{1,30}$/.test(wabaId ?? '') || (config.wabaId && wabaId !== config.wabaId)) {
          return fail('A Meta não confirmou a conta WhatsApp Business autorizada do hospital.');
        }
        if (!/^\d{1,30}$/.test(phoneNumberId ?? '')) return fail('A Meta não identificou o número autorizado. Inicie a conexão novamente.');
        if (config.phoneNumberId && phoneNumberId !== config.phoneNumberId) return fail('O número selecionado na Meta é diferente do número autorizado do hospital.');
        eventData = { waba_id: wabaId, phone_number_id: phoneNumberId }; void submit();
      }
      window.addEventListener('message', receive);
      try {
        FB.login(response => {
          if (done) return;
          const receivedCode = response?.authResponse?.code;
          if (typeof receivedCode !== 'string' || receivedCode.length < 8 || receivedCode.length > 4096) {
            return fail('Conexão cancelada ou não autorizada na Meta.');
          }
          code = receivedCode; void submit();
        }, { config_id: config.configId, response_type: 'code', override_default_response_type: true,
          extras: { version: 'v5' } });
      } catch { fail('Não foi possível abrir a janela da Meta. Permita os pop-ups desta página e tente novamente.'); }
    });
  }
  onProgress('Conexão preparada. Clique em Continuar na Meta para confirmar.');
  return { expiresAt: attempt.expiresAt, launch };
}

/** Compatibility wrapper for callers that already allow Meta pop-ups.
 * Interactive UI should prefer prepareMetaBusiness and a second-click launch. */
export async function connectMetaBusiness(options) {
  const prepared = await prepareMetaBusiness(options);
  return prepared.launch();
}
