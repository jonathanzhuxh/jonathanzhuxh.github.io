import { accessPath, continueTo, safeRoute } from './routes.js?v=12';
import { readSession, saveSession } from './session.js?v=1';
import {
  createVault, decode, MAX_VAULT_LENGTH, parseVault, random,
  unlockPasskey, unlockPassword, verifyContentKey,
} from './vault.js?v=4';
import { fingerprint, readLocalVault, readPublishedVault, saveLocalVault } from './vault-store.js?v=1';

const el = (id) => document.getElementById(id);
const recovery = document.documentElement.dataset.access === 'recovery';
const next = safeRoute(new URLSearchParams(location.search).get('next'));
const canUsePasskey = Boolean(window.PublicKeyCredential && navigator.credentials);
const form = el('credentials');
const nameInput = el('username');
const passwordInput = el('password');
let vault = null;
let base = null;
let setup = false;
let busy = false;

function report(message, error = false) {
  const feedback = el('access-status');
  feedback.textContent = message;
  feedback.hidden = !message;
  feedback.toggleAttribute('data-error', error);
}

function showLogin(show) {
  if (recovery) return;
  el('login-loading').hidden = show;
  el('login-header').hidden = !show;
  el('login-panel').hidden = !show;
  el('login-footer').hidden = !show;
}

function configureForm() {
  form.hidden = false;
  passwordInput.autocomplete = setup ? 'new-password' : 'current-password';
  if (setup) passwordInput.minLength = 12;
  else passwordInput.removeAttribute('minlength');
  el('access-submit').textContent = setup ? '创建并解锁' : '解锁';
  if (el('passkey-unlock')) el('passkey-unlock').hidden = !canUsePasskey || !vault?.passkey;
}

async function enter(opened) {
  try {
    showLogin(false);
    await saveSession(opened.rawKey);
    saveLocalVault(vault, base);
    continueTo(next);
  } finally {
    opened.rawKey.fill(0);
  }
}

async function run(action, failure) {
  if (busy) return;
  busy = true;
  const controls = document.querySelectorAll('button, input');
  for (const control of controls) control.disabled = true;
  report('');
  try {
    await action();
  } catch {
    showLogin(true);
    report(failure, true);
  } finally {
    busy = false;
    for (const control of controls) control.disabled = false;
  }
}

form.addEventListener('submit', (event) => {
  event.preventDefault();
  const name = nameInput.value.normalize('NFC').trim();
  const password = passwordInput.value;
  run(async () => {
    try {
      if (setup) vault = await createVault(name, password, { name, apps: [], articles: [] });
      if (!vault) return;
      const opened = await unlockPassword(vault, name, password);
      await enter(opened);
    } finally {
      passwordInput.value = '';
    }
  }, setup ? '创建失败。请检查密码长度和浏览器存储权限。' : '无法解锁。请检查用户名、密码和浏览器存储权限。');
});

el('passkey-unlock')?.addEventListener('click', () => {
  if (!vault?.passkey) return;
  run(async () => {
    const credential = await navigator.credentials.get({
      publicKey: {
        challenge: random(32),
        allowCredentials: [{ type: 'public-key', id: decode(vault.passkey.id) }],
        userVerification: 'required',
        extensions: { prf: { eval: { first: decode(vault.passkey.salt) } } },
      },
    });
    const result = credential?.getClientExtensionResults().prf?.results?.first;
    if (!result) throw new Error('Missing passkey output');
    const output = new Uint8Array(result);
    try {
      await enter(await unlockPasskey(vault, output));
    } finally {
      output.fill(0);
    }
  }, '无法用通行密钥解锁，请使用密码或在支持的浏览器中重试。');
});

el('start-setup')?.addEventListener('click', () => {
  setup = true;
  el('start-setup').hidden = true;
  configureForm();
  nameInput.focus();
});

el('import-file')?.addEventListener('change', (event) => {
  const file = event.target.files[0];
  event.target.value = '';
  if (!file) return;
  run(async () => {
    if (file.size > MAX_VAULT_LENGTH) throw new Error('Vault too large');
    vault = parseVault(await file.text());
    setup = false;
    el('start-setup').hidden = true;
    configureForm();
    nameInput.focus();
  }, '无法打开这个加密档案。');
});

async function init() {
  if (el('other-access')) el('other-access').href = accessPath(next, !recovery);
  const local = readLocalVault();
  let published;
  try {
    published = await readPublishedVault();
    base = fingerprint(published);
    vault = local && local.base === base ? local.vault : published;
  } catch {
    vault = local?.vault ?? null;
    base = local?.base ?? null;
  }
  if (recovery) {
    el('start-setup').hidden = Boolean(vault) || published === undefined;
    return;
  }
  if (!vault) {
    showLogin(true);
    report('当前没有可用档案。请前往档案恢复。', true);
    return;
  }
  const saved = await readSession();
  if (saved) {
    try {
      if (await verifyContentKey(vault, saved.rawKey)) {
        continueTo(next);
        return;
      }
    } finally {
      saved.rawKey.fill(0);
    }
  }
  report('');
  configureForm();
  showLogin(true);
}

init();
