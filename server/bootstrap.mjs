import { connectFirebase, normalizeEmail, validatePassword } from './accounts.mjs';
import { createStore } from './store.mjs';

const email = normalizeEmail(process.env.BOOTSTRAP_ADMIN_EMAIL);
const password = process.env.BOOTSTRAP_ADMIN_PASSWORD;
const name = process.env.BOOTSTRAP_ADMIN_NAME?.trim();
try {
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !name || name.length > 100) throw new Error('Informe BOOTSTRAP_ADMIN_EMAIL e BOOTSTRAP_ADMIN_NAME.');
  validatePassword(password);
  const { auth, db } = connectFirebase();
  const store = createStore(db);
  let user;
  try {
    user = await auth.getUserByEmail(email);
  } catch (error) {
    if (error.code !== 'auth/user-not-found') throw error;
  }
  if (user) {
    const existing = await store.getUser(user.uid);
    if (!existing?.active || existing.role !== 'admin') {
      throw new Error('Este e-mail já existe no Firebase Auth. Use uma conta nova para inicializar a central.');
    }
    console.log('Administrador inicial já configurado.');
  } else {
    user = await auth.createUser({ email, password, displayName: name });
    try {
      await store.init({ id: user.uid, email, name });
      if (!(await store.getUser(user.uid))?.active) throw new Error('O banco já foi inicializado.');
    } catch (error) {
      if (!await store.getUser(user.uid).catch(() => true)) await auth.deleteUser(user.uid).catch(() => {});
      throw error;
    }
    console.log('Administrador inicial configurado.');
  }
} catch (error) {
  console.error('Falha ao inicializar o administrador.', error.code ?? error.message);
  process.exitCode = 1;
}
