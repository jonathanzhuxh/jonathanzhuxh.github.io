import { accessPath, continueTo, safeRoute } from './routes.js?v=1';
import { readSession, saveSession } from './session.js?v=1';
import {
  createFamilyVault, decode, listAllPasskeys, MAX_VAULT_LENGTH, MEMBERS,
  parseVault, random, unlockPasskey, unlockPassword, verifyContentKey,
} from './vault.js?v=1';
import { fingerprint, readLocalVault, readPublishedVault, saveLocalVault } from './vault-store.js?v=1';

const el = (id) => document.getElementById(id);
const recovery = document.documentElement.dataset.access === 'recovery';
const next = safeRoute(new URLSearchParams(location.search).get('next'));
const canUsePasskey = Boolean(window.PublicKeyCredential && navigator.credentials);
const LAST_MEMBER_KEY = 'jz:family:last-member';

const form = el('credentials');
const setupForm = el('setup-form');
const nameInput = el('username');
const passwordInput = el('password');
const rememberInput = el('remember-device');

let vault = null;
let base = null;
let busy = false;
let selectedMember = (() => {
  try {
    const saved = localStorage.getItem(LAST_MEMBER_KEY);
    return MEMBERS.includes(saved) ? saved : 'Z';
  } catch {
    return 'Z';
  }
})();

function report(message, error = false) {
  const feedback = el('access-status');
  if (!feedback) return;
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

function setMember(member) {
  if (!MEMBERS.includes(member)) return;
  selectedMember = member;
  try { localStorage.setItem(LAST_MEMBER_KEY, member); } catch {}
  for (const btn of document.querySelectorAll('[data-member-choice]')) {
    btn.setAttribute('aria-pressed', String(btn.dataset.memberChoice === member));
  }
  updatePasskeyButton();
}

function updatePasskeyButton() {
  const btn = el('passkey-unlock');
  if (!btn) return;
  const all = listAllPasskeys(vault);
  btn.hidden = !canUsePasskey || all.length === 0;
}

function configureForm() {
  if (form) form.hidden = false;
  if (setupForm) setupForm.hidden = true;
  setMember(selectedMember);
  updatePasskeyButton();
}

async function enter(opened, targetRoute = next) {
  try {
    showLogin(false);
    const remember = Boolean(rememberInput?.checked);
    await saveSession(opened.rawKey, opened.member, { remember });
    try { localStorage.setItem(LAST_MEMBER_KEY, opened.member); } catch {}
    saveLocalVault(vault, base);
    continueTo(targetRoute);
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
  } catch (err) {
    showLogin(true);
    report(err?.userMessage || failure, true);
  } finally {
    busy = false;
    for (const control of controls) control.disabled = false;
  }
}

for (const btn of document.querySelectorAll('[data-member-choice]')) {
  btn.addEventListener('click', () => setMember(btn.dataset.memberChoice));
}

form?.addEventListener('submit', (event) => {
  event.preventDefault();
  const name = nameInput.value.normalize('NFC').trim();
  const password = passwordInput.value;
  run(async () => {
    try {
      if (!vault) return;
      const opened = await unlockPassword(vault, name, password, selectedMember);
      await enter(opened);
    } finally {
      passwordInput.value = '';
    }
  }, '无法解锁。请检查成员、用户名、密码和浏览器存储权限。');
});

setupForm?.addEventListener('submit', (event) => {
  event.preventDefault();
  const zUser = el('setup-z-user').value.normalize('NFC').trim();
  const zPass = el('setup-z-pass').value;
  const sUser = el('setup-s-user').value.normalize('NFC').trim();
  const sPass = el('setup-s-pass').value;
  run(async () => {
    try {
      vault = await createFamilyVault([
        { member: 'Z', username: zUser, password: zPass },
        { member: 'S', username: sUser, password: sPass },
      ]);
      const opened = await unlockPassword(vault, zUser, zPass, 'Z');
      await enter(opened, 'settings');
    } finally {
      el('setup-z-pass').value = '';
      el('setup-s-pass').value = '';
    }
  }, '创建失败。请确认 Z 和 S 的用户名有效，且密码均不少于 10 个字符。');
});

el('passkey-unlock')?.addEventListener('click', () => {
  const all = listAllPasskeys(vault);
  if (!all.length) return;
  const mine = all.filter((p) => p.member === selectedMember);
  const candidates = mine.length ? mine : all;
  const evalByCredential = {};
  for (const pk of candidates) {
    evalByCredential[pk.id] = { first: decode(pk.salt) };
  }
  const prfExt = candidates.length === 1
    ? { eval: { first: decode(candidates[0].salt) }, evalByCredential }
    : { evalByCredential };

  run(async () => {
    const credential = await navigator.credentials.get({
      publicKey: {
        challenge: random(32),
        allowCredentials: candidates.map((pk) => ({ type: 'public-key', id: decode(pk.id) })),
        userVerification: 'required',
        extensions: { prf: prfExt },
      },
    });
    const result = credential?.getClientExtensionResults().prf?.results?.first;
    if (!result) throw new Error('Missing passkey PRF output');
    const output = new Uint8Array(result);
    try {
      await enter(await unlockPasskey(vault, credential.id, output));
    } finally {
      output.fill(0);
    }
  }, '无法用通行密钥解锁，请确认当前所选成员或改用密码登录。');
});

el('start-setup')?.addEventListener('click', () => {
  el('start-setup').hidden = true;
  if (form) form.hidden = true;
  if (setupForm) setupForm.hidden = false;
  el('setup-z-user')?.focus();
});

el('import-file')?.addEventListener('change', (event) => {
  const file = event.target.files[0];
  event.target.value = '';
  if (!file) return;
  run(async () => {
    if (file.size > MAX_VAULT_LENGTH) throw new Error('Vault too large');
    vault = parseVault(await file.text());
    if (el('start-setup')) el('start-setup').hidden = true;
    configureForm();
    nameInput?.focus();
  }, '无法打开这个家庭加密档案（请确认是 /family/vault.json）。');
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
    if (el('start-setup')) el('start-setup').hidden = Boolean(vault) || published === undefined;
    return;
  }
  if (!vault) {
    showLogin(true);
    report('尚未创建家庭加密档案。请前往下方「档案初始化 / 恢复」为 Z 和 S 创建双人档案。', true);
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
