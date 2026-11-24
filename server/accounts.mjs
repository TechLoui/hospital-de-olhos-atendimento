import { createHash, randomUUID } from 'node:crypto';
import { applicationDefault, cert, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';

export const sessionMs = 8 * 60 * 60 * 1000;
const validEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export const normalizeEmail = value => String(value ?? '').trim().toLowerCase();

export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export function validatePassword(password) {
  if (typeof password !== 'string' || password.length < 12 || password.length > 128) {
    throw new HttpError(400, 'Use uma senha de 12 a 128 caracteres.');
  }
}

export function connectFirebase(env = process.env) {
  const projectId = env.FIREBASE_PROJECT_ID?.trim();
  const authEmulator = env.FIREBASE_AUTH_EMULATOR_HOST;
  const firestoreEmulator = env.FIRESTORE_EMULATOR_HOST;
  if (!projectId) throw new Error('Defina FIREBASE_PROJECT_ID.');
  if (Boolean(authEmulator) !== Boolean(firestoreEmulator)) throw new Error('Configure os dois emuladores ou use os serviços reais.');
  if (env.RAILWAY_ENVIRONMENT && authEmulator) throw new Error('Emuladores Firebase não são permitidos no Railway.');
  let credential;
  if (!authEmulator) {
    try {
      credential = env.FIREBASE_SERVICE_ACCOUNT_JSON
        ? cert(JSON.parse(env.FIREBASE_SERVICE_ACCOUNT_JSON))
        : applicationDefault();
    } catch {
      throw new Error('Não foi possível carregar a credencial do Firebase.');
    }
  }
  const app = initializeApp({ projectId, ...(credential && { credential }) });
  return { auth: getAuth(app), db: getFirestore(app) };
}

export function createAccounts(auth, store, env = process.env, fetcher = fetch) {
  const emulator = env.FIREBASE_AUTH_EMULATOR_HOST;
  const apiKey = env.FIREBASE_WEB_API_KEY || (emulator ? 'demo-key' : '');
  if (!apiKey) throw new Error('Defina FIREBASE_WEB_API_KEY.');
  const api = emulator
    ? `http://${emulator}/identitytoolkit.googleapis.com/v1/accounts`
    : 'https://identitytoolkit.googleapis.com/v1/accounts';

  function sessionDetails(cookie) {
    if (typeof cookie !== 'string' || cookie.length > 4096 || !/^[a-f0-9-]{36}~[^~]+$/.test(cookie)) {
      throw new HttpError(401, 'Entre novamente para continuar.');
    }
    return { id: createHash('sha256').update(cookie).digest('hex'), token: cookie.slice(37) };
  }

  async function identityRequest(operation, input) {
    let response;
    try {
      response = await fetcher(`${api}:${operation}?key=${encodeURIComponent(apiKey)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(input),
        signal: AbortSignal.timeout(10000),
      });
    } catch {
      throw new HttpError(503, 'O serviço de login está indisponível. Tente novamente.');
    }
    if (response.status >= 500) throw new HttpError(503, 'O serviço de login está indisponível. Tente novamente.');
    if (response.status === 429) throw new HttpError(429, 'Muitas tentativas. Aguarde e tente novamente.');
    if (!response.ok) throw new HttpError(401, 'E-mail ou senha inválidos.');
    return response.json();
  }

  async function authenticate(email, password) {
    const normalized = normalizeEmail(email);
    if (!validEmail.test(normalized) || normalized.length > 254 || typeof password !== 'string' || !password || password.length > 128) {
      throw new HttpError(401, 'E-mail ou senha inválidos.');
    }
    const result = await identityRequest('signInWithPassword', { email: normalized, password, returnSecureToken: true });
    if (!result.idToken || !result.localId) throw new HttpError(503, 'O serviço de login está indisponível.');
    return result;
  }

  async function login({ email, password }) {
    const { localId, idToken } = await authenticate(email, password);
    const profile = await store.getUser(localId);
    if (!profile?.active || profile.email !== normalizeEmail(email)) throw new HttpError(401, 'E-mail ou senha inválidos.');
    const token = await auth.createSessionCookie(idToken, { expiresIn: sessionMs });
    // A nonce distinguishes browser sessions even if Firebase issues identical
    // cookies for two logins by the same user within the same second.
    const cookie = `${randomUUID()}~${token}`;
    const { id: sessionId } = sessionDetails(cookie);
    await store.registerSession(localId, sessionId, new Date(Date.now() + sessionMs).toISOString());
    return { uid: localId, cookie, sessionId };
  }

  async function verifiedCookie(cookie) {
    const { id: sessionId, token } = sessionDetails(cookie);
    let decoded;
    try {
      decoded = await auth.verifySessionCookie(token, true);
    } catch (error) {
      if (['auth/invalid-session-cookie', 'auth/session-cookie-expired', 'auth/session-cookie-revoked', 'auth/user-disabled', 'auth/user-not-found', 'auth/argument-error'].includes(error.code)) {
        throw new HttpError(401, 'Entre novamente para continuar.');
      }
      throw new HttpError(503, 'Não foi possível verificar sua sessão.');
    }
    return { decoded, sessionId };
  }

  async function verify(cookie) {
    const { decoded, sessionId } = await verifiedCookie(cookie);
    const [profile, session] = await Promise.all([store.getUser(decoded.uid), store.getSession(sessionId)]);
    if (!profile?.active || profile.email !== normalizeEmail(decoded.email)) throw new HttpError(401, 'Entre novamente para continuar.');
    if (session?.userId !== decoded.uid || !(session.expiresAt > new Date().toISOString())) throw new HttpError(401, 'Entre novamente para continuar.');
    return { ...profile, sessionId };
  }

  async function renewPresence(profile) {
    if (!profile.mustChangePassword) await store.renewPresence(profile.id, profile.sessionId);
  }

  async function heartbeat(cookie) {
    const { decoded, sessionId } = await verifiedCookie(cookie);
    await store.renewPresence(decoded.uid, sessionId, { email: normalizeEmail(decoded.email) });
  }

  async function logout(cookie) {
    let sessionId;
    try { sessionId = sessionDetails(cookie).id; } catch { return; }
    await store.endSession(sessionId);
  }

  async function provision(actorId, draft, { sessionId } = {}) {
    const { initialPassword, ...user } = draft ?? {};
    validatePassword(initialPassword);
    const email = normalizeEmail(user.email);
    if (!validEmail.test(email) || email.length > 254) throw new HttpError(400, 'Informe um e-mail válido.');
    const uid = randomUUID();
    try {
      await auth.createUser({ uid, email, password: initialPassword });
    } catch (error) {
      if (error.code === 'auth/email-already-exists') throw new HttpError(409, 'Já existe um login com este e-mail.');
      if (error.code === 'auth/invalid-password') throw new HttpError(400, 'A senha não atende à política configurada no Firebase.');
      throw error;
    }
    try {
      return await store.act(actorId, { type: 'saveUser', user: { ...user, id: uid, email } }, { allowCreateWithId: true, sessionId });
    } catch (error) {
      // Compensate only if Firestore confirms the profile was never written.
      // A timeout after commit must not delete a working identity.
      try {
        if (!await store.getUser(uid)) await auth.deleteUser(uid);
      } catch {
        console.warn('Não foi possível verificar a reversão do cadastro no Firebase.');
      }
      throw error;
    }
  }

  async function changePassword(profile, { currentPassword, newPassword }) {
    validatePassword(newPassword);
    if (currentPassword === newPassword) throw new HttpError(400, 'Escolha uma senha diferente da atual.');
    const result = await authenticate(profile.email, currentPassword);
    if (result.localId !== profile.id) throw new HttpError(401, 'E-mail ou senha inválidos.');
    try {
      await auth.updateUser(profile.id, { password: newPassword });
    } catch (error) {
      if (error.code === 'auth/invalid-password') throw new HttpError(400, 'A senha não atende à política configurada no Firebase.');
      throw error;
    }
    // Firebase revokes existing sessions on a password change.
    await store.setPasswordChanged(profile.id);
    return login({ email: profile.email, password: newPassword });
  }

  async function resetPassword(email) {
    const normalized = normalizeEmail(email);
    if (!validEmail.test(normalized) || normalized.length > 254) return;
    try {
      const user = await auth.getUserByEmail(normalized);
      if (!(await store.getUser(user.uid))?.active) return;
      await identityRequest('sendOobCode', { requestType: 'PASSWORD_RESET', email: normalized });
    } catch (error) {
      if (error.code !== 'auth/user-not-found' && error.status !== 401) throw error;
    }
  }

  return { login, verify, provision, changePassword, resetPassword, renewPresence, heartbeat, logout };
}
