import {
  addPasskey, changePassword, createVault, decode, encode, MAX_VAULT_LENGTH, MIN_PASSWORD_LENGTH,
  parseVault, random, removePasskey, unlockPasskey, unlockPassword,
} from './vault.js?v=3';
import { loadApplication } from './applications.js?v=1';

const ROUTES = new Set(['settings', 'history', 'career', 'newspaper', 'newspaper-morning', 'newspaper-evening']);
const LOCAL_KEY = 'jonathan-private-vault-v1';
const el = (id) => document.getElementById(id);
const form = el('credentials');
const username = el('username');
const password = el('password');
const passwordForm = el('change-password');
const canUsePasskey = Boolean(window.PublicKeyCredential && navigator.credentials);
let vault = null;
let publishedVault = null;
let vaultBase = null;
let checkingPublication = false;
let session = null;
let pendingPasskey = null;
let setup = false;
let ready = false;
let busy = false;
let generation = 0;
let readerRoute = null;
let readerController = null;
let readerUrls = [];

function status(message = '', error = false) {
  const feedback = el('status');
  feedback.textContent = message;
  feedback.hidden = !message;
  feedback.toggleAttribute('data-error', error);
}

function archiveFingerprint(item) {
  return item ? [item.password.box.iv, item.content.iv, item.passkey?.box.iv ?? ''].join('.') : null;
}

function saveLocal() {
  try {
    localStorage.setItem(LOCAL_KEY, JSON.stringify({ vault, base: vaultBase }));
    return true;
  } catch {
    return false;
  }
}

function readLocal() {
  try {
    const cached = JSON.parse(localStorage.getItem(LOCAL_KEY));
    if (!cached || cached.base !== vaultBase) return null;
    return parseVault(JSON.stringify(cached.vault));
  } catch {
    return null;
  }
}

function activeRoute() {
  const route = location.hash.slice(1);
  return ROUTES.has(route) ? route : '';
}

function setCurrent(link, current) {
  if (current) link.setAttribute('aria-current', 'page');
  else link.removeAttribute('aria-current');
}

function closeReader() {
  readerController?.abort();
  readerController = null;
  readerRoute = null;
  el('application').replaceChildren();
  for (const url of readerUrls) URL.revokeObjectURL(url);
  readerUrls = [];
}

async function openReader(route) {
  if (readerRoute === route) return;
  closeReader();
  const controller = new AbortController();
  readerController = controller;
  readerRoute = route;
  el('reader-title').textContent = route === 'career' ? 'Career Studio' : 'Newspaper';
  el('editions').hidden = route === 'career';
  for (const link of el('editions').querySelectorAll('a')) setCurrent(link, link.dataset.edition === route);
  el('reader-state').textContent = '正在从 GitHub 读取。';
  try {
    const { frame, urls } = await loadApplication(route, controller.signal);
    if (controller.signal.aborted || !session) {
      for (const url of urls) URL.revokeObjectURL(url);
      return;
    }
    readerUrls = urls;
    el('application').replaceChildren(frame);
    el('reader-state').textContent = '';
  } catch {
    if (controller.signal.aborted) return;
    readerRoute = null;
    el('reader-state').textContent = '目前无法读取应用，请刷新后重新解锁，或返回私人主页再试。';
  }
}

function hasLocalChanges() {
  return archiveFingerprint(vault) !== vaultBase;
}

function renderSyncNotice() {
  const pending = hasLocalChanges();
  el('publish-note').hidden = !pending;
  el('pending-changes').hidden = !pending;
}

function render() {
  const unlocked = Boolean(session);
  const route = activeRoute();
  const reading = unlocked && (route === 'career' || route.startsWith('newspaper'));
  el('heading').textContent = setup ? '设置私人领域' : '解锁私人领域';
  el('sign-in').hidden = unlocked;
  el('locked-route').hidden = setup || !route;
  form.hidden = unlocked || (!vault && !setup);
  el('start-setup').hidden = !ready || Boolean(vault) || setup;
  el('private-nav').hidden = !unlocked;
  el('dashboard').hidden = !unlocked || Boolean(route);
  el('settings').hidden = !unlocked || route !== 'settings';
  el('archive').hidden = !unlocked || route !== 'history';
  el('reader').hidden = !reading;
  el('password-hint').hidden = !setup;
  el('passkey-unlock').hidden = setup || !canUsePasskey || !vault?.passkey;
  el('enroll').hidden = !canUsePasskey || Boolean(vault?.passkey);
  el('remove-passkey').hidden = !vault?.passkey;
  el('passkey-state').textContent = vault?.passkey
    ? '当前加密档案已设置通行密钥。'
    : '当前加密档案未设置通行密钥。';
  el('enroll').textContent = pendingPasskey ? '完成通行密钥设置' : '设置通行密钥';
  el('submit').textContent = setup ? '创建并解锁' : '解锁';
  renderSyncNotice();
  el('account-name').value = session?.contents.name ?? '';
  setCurrent(el('home-nav'), !route);
  setCurrent(el('settings-nav'), route === 'settings');
  if (setup) password.minLength = MIN_PASSWORD_LENGTH;
  else password.removeAttribute('minlength');
  password.autocomplete = setup ? 'new-password' : 'current-password';
  if (reading) openReader(route);
  else if (readerController) closeReader();
}

function renderContents() {
  const articles = session.contents.articles;
  el('empty-archive').hidden = articles.length > 0;
  for (const entry of articles) {
    const item = document.createElement('li');
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'secondary';
    button.textContent = entry.title;
    button.addEventListener('click', () => {
      el('article-title').textContent = entry.title;
      el('article-body').textContent = entry.body;
      el('article').hidden = false;
    });
    item.append(button);
    el('archive-items').append(item);
  }
}

function lock() {
  generation += 1;
  session?.rawKey.fill(0);
  session = null;
  pendingPasskey = null;
  form.reset();
  passwordForm.reset();
  closeReader();
  el('archive-items').replaceChildren();
  el('article-title').textContent = '';
  el('article-body').textContent = '';
  el('archive').hidden = true;
  el('article').hidden = true;
  status();
  render();
}

function showUnlocked(opened, started) {
  if (started !== generation) {
    opened.rawKey.fill(0);
    return;
  }
  session = opened;
  setup = false;
  renderContents();
  status();
  render();
  form.reset();
}

async function run(callback, fallback) {
  if (busy) return;
  busy = true;
  const controlIds = ['submit', 'passkey-unlock', 'enroll', 'remove-passkey', 'start-setup', 'import-file', 'save-password'];
  for (const id of controlIds) el(id).disabled = true;
  status();
  const started = generation;
  try {
    await callback(started);
  } catch {
    if (started === generation) status(fallback, true);
  } finally {
    busy = false;
    for (const id of controlIds) el(id).disabled = false;
  }
}

el('start-setup').addEventListener('click', () => {
  setup = true;
  status();
  render();
  username.focus();
});

form.addEventListener('submit', (event) => {
  event.preventDefault();
  const creating = setup;
  const name = username.value.normalize('NFC').trim();
  const secret = password.value;
  run(async (started) => {
    try {
      if (creating) {
        const generated = await createVault(name, secret, { name, apps: [], articles: [] });
        const opened = await unlockPassword(generated, name, secret);
        if (started !== generation) {
          opened.rawKey.fill(0);
          return;
        }
        vault = generated;
        const saved = saveLocal();
        showUnlocked(opened, started);
        status(saved ? '档案已加密并保存在此浏览器。' : '请下载加密档案以保留本次设置。');
        return;
      }
      if (!vault) return;
      const opened = await unlockPassword(vault, name, secret);
      if (started === generation) saveLocal();
      showUnlocked(opened, started);
    } finally {
      password.value = '';
    }
  }, creating ? '创建失败。请确认用户名至少 2 个字符，密码至少 12 个字符。' : '无法解锁。请检查用户名、密码和所选档案。');
});

function extensionOutput(credential) {
  const first = credential?.getClientExtensionResults().prf?.results?.first;
  return first ? new Uint8Array(first) : null;
}

function evaluatePasskey(id, salt) {
  return navigator.credentials.get({
    publicKey: {
      challenge: random(32),
      allowCredentials: [{ type: 'public-key', id: decode(id) }],
      userVerification: 'required',
      extensions: { prf: { eval: { first: salt } } },
    },
  });
}

el('enroll').addEventListener('click', () => {
  run(async (started) => {
    if (!session || activeRoute() !== 'settings' || vault.passkey) return;
    let output;
    if (!pendingPasskey) {
      const salt = random(32);
      const credential = await navigator.credentials.create({
        publicKey: {
          challenge: random(32),
          rp: { name: 'Jonathan 私人领域' },
          user: { id: random(32), name: session.contents.name, displayName: session.contents.name },
          pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
          authenticatorSelection: { residentKey: 'preferred', userVerification: 'required' },
          attestation: 'none',
          extensions: { prf: { eval: { first: salt } } },
        },
      });
      if (started !== generation) return;
      const prf = credential?.getClientExtensionResults().prf;
      if (!prf?.enabled && !prf?.results?.first) throw new Error('PRF unsupported');
      pendingPasskey = { id: credential.id, salt };
      output = extensionOutput(credential);
      if (!output) {
        render();
        status('请点「完成通行密钥设置」并再次验证。');
        return;
      }
    } else {
      output = extensionOutput(await evaluatePasskey(pendingPasskey.id, pendingPasskey.salt));
    }
    if (started !== generation) {
      output?.fill(0);
      return;
    }
    if (!output) throw new Error('No PRF output');
    try {
      const updated = await addPasskey(vault, session.rawKey, pendingPasskey.id, pendingPasskey.salt, output);
      if (started !== generation) return;
      vault = updated;
      pendingPasskey = null;
      const saved = saveLocal();
      render();
      status(saved ? '通行密钥已启用。其他设备需要新版加密档案。' : '通行密钥已启用，请下载新版加密档案。');
    } finally {
      output.fill(0);
    }
  }, '此设备或浏览器未完成通行密钥设置。你仍可使用密码解锁。');
});

el('remove-passkey').addEventListener('click', () => {
  if (!session || activeRoute() !== 'settings' || busy || !vault?.passkey) return;
  if (!window.confirm('移除这份档案的通行密钥？你仍可使用现有的用户名和密码。')) return;
  vault = removePasskey(vault);
  pendingPasskey = null;
  const saved = saveLocal();
  render();
  status(saved ? '已移除通行密钥。你可以重新设置。' : '已移除通行密钥，请下载新版加密档案以保存。');
});

el('passkey-unlock').addEventListener('click', () => {
  run(async (started) => {
    const credential = await evaluatePasskey(vault.passkey.id, decode(vault.passkey.salt));
    const output = extensionOutput(credential);
    if (!output) throw new Error('No PRF output');
    try {
      const opened = await unlockPasskey(vault, output);
      showUnlocked(opened, started);
    } finally {
      output.fill(0);
    }
  }, '无法用通行密钥解锁，请使用密码或在支持的浏览器里重试。');
});

el('download').addEventListener('click', () => {
  if (!session || activeRoute() !== 'settings' || !vault) return;
  const url = URL.createObjectURL(new Blob([JSON.stringify(vault, null, 2) + '\n'], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = 'vault.json';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
});

el('import-file').addEventListener('change', (event) => {
  const file = event.target.files[0];
  if (!file) return;
  run(async () => {
    if (file.size > MAX_VAULT_LENGTH) throw new Error('Vault too large');
    vault = parseVault(await file.text());
    vaultBase = archiveFingerprint(publishedVault);
    setup = false;
    render();
    username.focus();
  }, '无法打开这个加密档案。');
  event.target.value = '';
});

passwordForm.addEventListener('submit', (event) => {
  event.preventDefault();
  if (!session || activeRoute() !== 'settings') return;
  const current = el('current-password').value;
  const replacement = el('new-password').value;
  if (replacement !== el('confirm-password').value) {
    status('两次输入的新密码不一致。', true);
    return;
  }
  run(async (started) => {
    try {
      const updated = await changePassword(vault, session.contents.name, current, replacement);
      if (started !== generation) return;
      vault = updated;
      const saved = saveLocal();
      render();
      status(saved ? '密码已更改。上传新版加密档案后，其他设备会使用新密码。' : '密码已更改，请下载新版加密档案以保存。');
    } finally {
      el('current-password').value = '';
      el('new-password').value = '';
      el('confirm-password').value = '';
    }
  }, '无法更改密码。请确认当前密码正确，并使用至少 12 个字符的新密码。');
});

window.addEventListener('hashchange', () => {
  el('current-password').value = '';
  el('new-password').value = '';
  el('confirm-password').value = '';
  status();
  render();
});

el('lock').addEventListener('click', lock);
window.addEventListener('pagehide', lock);

async function readPublishedVault() {
  const url = new URL('./vault.json', location.href);
  url.searchParams.set('refresh', String(Date.now()));
  const response = await fetch(url, { cache: 'no-store', credentials: 'omit' });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error('Unable to read vault');
  return parseVault(await response.text());
}

async function checkPublication() {
  if (!ready || checkingPublication || document.hidden) return;
  checkingPublication = true;
  try {
    const latest = await readPublishedVault();
    if (!latest) return;
    const fingerprint = archiveFingerprint(latest);
    if (fingerprint === archiveFingerprint(publishedVault)) return;
    publishedVault = latest;
    if (fingerprint === archiveFingerprint(vault)) {
      vaultBase = fingerprint;
      saveLocal();
      renderSyncNotice();
      return;
    }
    if (!session && !busy && !setup && !hasLocalChanges()) {
      vault = latest;
      vaultBase = fingerprint;
      render();
    }
  } catch {
    // Retain the current vault and publication state until a later check succeeds.
  } finally {
    checkingPublication = false;
  }
}

async function init() {
  try {
    publishedVault = await readPublishedVault();
    ready = true;
    status();
  } catch {
    status('无法读取 GitHub 上的加密档案。你可以打开手头的档案文件。', true);
  }
  vaultBase = archiveFingerprint(publishedVault);
  vault = readLocal() ?? publishedVault;
  render();
}

window.addEventListener('focus', checkPublication);
document.addEventListener('visibilitychange', checkPublication);
setInterval(() => {
  if (hasLocalChanges()) checkPublication();
}, 15000);

init();
