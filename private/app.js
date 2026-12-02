import { addPasskey, changePassword, decode, encode, random, removePasskey, unlockWithContentKey } from './vault.js?v=4';
import { takeUnlock } from './handoff.js?v=1';
import { accessPath, PROJECTS, safeRoute } from './routes.js?v=2';
import { clearSession, readSession, saveSession } from './session.js?v=1';
import { fingerprint as archiveFingerprint, readLocalVault, readPublishedVault, saveLocalVault } from './vault-store.js?v=1';

const el = (id) => document.getElementById(id);
const passwordForm = el('change-password');
const canUsePasskey = Boolean(window.PublicKeyCredential && navigator.credentials);
let vault = null;
let publishedVault = null;
let vaultBase = null;
let checkingPublication = false;
let session = null;
let expiryTimer = null;
let pendingPasskey = null;
let ready = false;
let busy = false;
let generation = 0;

function status(message = '', error = false) {
  const feedback = el('status');
  feedback.textContent = message;
  feedback.hidden = !message;
  feedback.toggleAttribute('data-error', error);
}

function saveLocal() {
  return saveLocalVault(vault, vaultBase);
}

function activeRoute() {
  return safeRoute(location.hash.slice(1));
}

function setCurrent(link, current) {
  if (current) link.setAttribute('aria-current', 'page');
  else link.removeAttribute('aria-current');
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
  el('private-nav').hidden = !unlocked;
  const projectRoute = PROJECTS.has(route);
  el('dashboard').hidden = !unlocked || Boolean(route && !projectRoute);
  const legacyEntry = el('legacy-project-entry');
  legacyEntry.hidden = !unlocked || !projectRoute;
  if (projectRoute) {
    const link = el('legacy-project-link');
    link.href = PROJECTS.get(route);
    link.textContent = route === 'career' ? '打开 Career Studio' : '打开 Newspaper';
  }
  el('settings').hidden = !unlocked || route !== 'settings';
  el('archive').hidden = !unlocked || route !== 'history';
  el('enroll').hidden = !canUsePasskey || Boolean(vault?.passkey);
  el('remove-passkey').hidden = !vault?.passkey;
  el('passkey-state').textContent = vault?.passkey
    ? '当前加密档案已设置通行密钥。'
    : '当前加密档案未设置通行密钥。';
  el('enroll').textContent = pendingPasskey ? '完成通行密钥设置' : '设置通行密钥';
  renderSyncNotice();
  el('account-name').value = session?.contents.name ?? '';
  el('home-nav').hidden = !route;
  setCurrent(el('settings-nav'), route === 'settings');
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

function conceal() {
  clearTimeout(expiryTimer);
  generation += 1;
  session?.rawKey.fill(0);
  session = null;
  pendingPasskey = null;
  passwordForm.reset();
  el('archive-items').replaceChildren();
  el('article-title').textContent = '';
  el('article-body').textContent = '';
  el('archive').hidden = true;
  el('article').hidden = true;
  status();
  render();
}

function showUnlocked(opened, started, expires) {
  if (started !== generation) {
    opened.rawKey.fill(0);
    return;
  }
  session = opened;
  expiryTimer = setTimeout(lock, Math.max(0, expires - Date.now()));
  renderContents();
  status();
  render();
}

async function run(callback, fallback) {
  if (busy) return;
  busy = true;
  const controlIds = ['enroll', 'remove-passkey', 'save-password'];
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

el('download').addEventListener('click', () => {
  if (!session || activeRoute() !== 'settings' || !vault) return;
  const url = URL.createObjectURL(new Blob([JSON.stringify(vault, null, 2) + '\n'], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = 'vault.json';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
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

function lock() {
  clearSession();
  conceal();
  location.replace(accessPath(activeRoute()));
}

el('lock').addEventListener('click', lock);
window.addEventListener('pagehide', conceal);
window.addEventListener('pageshow', (event) => {
  if (event.persisted && !session) location.reload();
});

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
    if (!session && !busy && !hasLocalChanges()) {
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
  const legacy = await takeUnlock('home');
  const saved = legacy ? { rawKey: legacy, expires: 0 } : await readSession();
  if (!saved) {
    location.replace(accessPath(activeRoute()));
    return;
  }
  const local = readLocalVault();
  try {
    publishedVault = await readPublishedVault();
    ready = true;
    vaultBase = archiveFingerprint(publishedVault);
    vault = local && local.base === vaultBase ? local.vault : publishedVault;
  } catch {
    vault = local?.vault ?? null;
    vaultBase = local?.base ?? null;
  }
  const started = generation;
  try {
    if (!vault) throw new Error('Missing vault');
    const opened = await unlockWithContentKey(vault, saved.rawKey);
    const expires = legacy ? await saveSession(saved.rawKey) : saved.expires;
    showUnlocked(opened, started, expires);
  } catch {
    saved.rawKey.fill(0);
    clearSession();
    location.replace(accessPath(activeRoute()));
  }
}

window.addEventListener('focus', checkPublication);
document.addEventListener('visibilitychange', checkPublication);
setInterval(() => {
  if (hasLocalChanges()) checkPublication();
}, 15000);

init();
