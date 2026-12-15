import {
  addMemberPasskey, changeOwnPassword, decode, random, removeMemberPasskey,
  unlockWithContentKey, updateMemberCredentials,
} from './vault.js?v=1';
import { accessPath } from './routes.js?v=1';
import { clearSession, readSession } from './session.js?v=2';
import { fingerprint as archiveFingerprint, readLocalVault, readPublishedVault, saveLocalVault } from './vault-store.js?v=1';
import {
  clearFamilyWriteToken, deriveFamilyTokenKey, downloadJson,
  loadFamilyWriteToken, maskWriteToken, saveFamilyWriteToken,
} from './write-token.js?v=1';

const el = (id) => document.getElementById(id);
const passwordForm = el('change-password');
const partnerForm = el('partner-form');
const writeTokenForm = el('write-token-form');
const canUsePasskey = Boolean(window.PublicKeyCredential && navigator.credentials);

let vault = null;
let publishedVault = null;
let vaultBase = null;
let checkingPublication = false;
let session = null;
let sessionPersistent = false;
let writeTokenKey = null;
let activeWriteToken = '';
let writeTokenSource = '';
let pendingWriteTokenBox = null;
let expiryTimer = null;
let pendingPasskey = null;
let ready = false;
let busy = false;
let generation = 0;

function otherMember() {
  return session?.member === 'Z' ? 'S' : 'Z';
}

function status(message = '', error = false) {
  const feedback = el('status');
  feedback.textContent = message;
  feedback.hidden = !message;
  feedback.toggleAttribute('data-error', error);
}

function saveLocal() {
  return saveLocalVault(vault, vaultBase);
}

function hasLocalChanges() {
  return Boolean(vault && archiveFingerprint(vault) !== vaultBase);
}

function renderWriteToken() {
  const stateEl = el('write-token-state');
  const clearBtn = el('clear-write-token');
  const dlBtn = el('download-write-token');
  const noteEl = el('write-token-upload-note');
  if (!stateEl) return;
  const connected = Boolean(activeWriteToken);
  stateEl.toggleAttribute('data-connected', connected);
  if (connected) {
    const scopeText = writeTokenSource === 'remote' ? '双人设备已共享' : '仅本设备生效';
    stateEl.textContent = `✓ 已连接 meta_family（${maskWriteToken(activeWriteToken)} · ${scopeText}）`;
  } else {
    stateEl.textContent = '未配置家庭数据回写令牌（保存后 Family Finance / Storage / Little Orbit 共用）';
  }
  if (clearBtn) clearBtn.hidden = !connected;
  if (dlBtn) dlBtn.hidden = !pendingWriteTokenBox;
  if (noteEl) noteEl.hidden = !pendingWriteTokenBox;
}

function displayNameFor(member) {
  return session?.contents?.members?.[member]?.username || member;
}

function renderPasskeys() {
  const listEl = el('passkey-list');
  const stateEl = el('passkey-state');
  if (!listEl || !stateEl || !session || !vault) return;
  const myName = displayNameFor(session.member);
  const userSlot = vault.users.find((u) => u.member === session.member);
  const pks = userSlot?.passkeys || [];
  stateEl.textContent = pks.length
    ? `${myName} 已绑定 ${pks.length} 个通行密钥（FaceID / 指纹）。`
    : `${myName} 尚未绑定通行密钥。`;

  listEl.replaceChildren();
  for (const pk of pks) {
    const li = document.createElement('li');
    li.className = 'passkey-item';
    const meta = document.createElement('div');
    meta.className = 'passkey-meta';
    const strong = document.createElement('strong');
    strong.textContent = pk.label || `${myName} 设备`;
    const sub = document.createElement('span');
    sub.textContent = pk.createdAt ? `添加于 ${pk.createdAt}` : '已绑定';
    meta.append(strong, sub);

    const removeBtn = document.createElement('button');
    removeBtn.type = 'button';
    removeBtn.className = 'family-button danger';
    removeBtn.textContent = '移除';
    removeBtn.addEventListener('click', () => {
      if (busy) return;
      if (!window.confirm(`移除通行密钥「${pk.label || myName}」？`)) return;
      vault = removeMemberPasskey(vault, session.member, pk.id);
      const saved = saveLocal();
      render();
      status(saved ? '已移除通行密钥。请下载并上传新版 family/vault.json 以同步所有设备。' : '已移除通行密钥，请下载新版 vault.json。');
    });

    li.append(meta, removeBtn);
    listEl.append(li);
  }
  el('enroll').hidden = !canUsePasskey;
  el('enroll').textContent = pendingPasskey ? '完成通行密钥绑定' : `为 ${myName} 添加本机通行密钥`;
}

function render() {
  const unlocked = Boolean(session);
  el('family-nav').hidden = !unlocked;
  el('settings').hidden = !unlocked;
  if (!unlocked) return;

  const myName = displayNameFor(session.member);
  const partner = otherMember();
  const partnerName = displayNameFor(partner);

  el('member-badge').textContent = `当前成员：${myName} · ${sessionPersistent ? '本机已记住 30 天' : '标准会话'}`;
  el('account-name').value = session.contents.members?.[session.member]?.username ?? '';
  el('own-password-title').textContent = `修改我的密码（${myName}）`;
  el('partner-title').textContent = `管理成员 ${partnerName} 账号`;
  el('partner-username').value = session.contents.members?.[partner]?.username ?? '';
  el('publish-note').hidden = !hasLocalChanges();
  renderPasskeys();
  renderWriteToken();
}

function conceal() {
  clearTimeout(expiryTimer);
  generation += 1;
  session?.rawKey.fill(0);
  session = null;
  writeTokenKey = null;
  activeWriteToken = '';
  writeTokenSource = '';
  pendingWriteTokenBox = null;
  pendingPasskey = null;
  passwordForm?.reset();
  partnerForm?.reset();
  writeTokenForm?.reset();
  status();
  render();
}

async function showUnlocked(opened, started, expires, persistent) {
  if (started !== generation) {
    opened.rawKey.fill(0);
    return;
  }
  session = opened;
  sessionPersistent = Boolean(persistent);
  const remaining = Math.max(0, expires - Date.now());
  if (remaining < 2147483647) {
    expiryTimer = setTimeout(lock, remaining);
  }
  status();
  render();
  try {
    const key = await deriveFamilyTokenKey(opened.rawKey);
    if (started !== generation) return;
    writeTokenKey = key;
    const loaded = await loadFamilyWriteToken(key);
    if (started !== generation) return;
    activeWriteToken = loaded.token;
    writeTokenSource = loaded.source;
    renderWriteToken();
  } catch {
    // Keep Settings usable even if token load fails.
  }
}

async function run(callback, fallback) {
  if (busy) return;
  busy = true;
  const controls = [...document.querySelectorAll('button, input')];
  for (const node of controls) node.disabled = true;
  status();
  const started = generation;
  try {
    await callback(started);
  } catch (err) {
    if (started === generation) status(err?.userMessage || fallback, true);
  } finally {
    busy = false;
    for (const node of controls) node.disabled = false;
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

el('enroll')?.addEventListener('click', () => {
  run(async (started) => {
    if (!session || !vault) return;
    const myName = displayNameFor(session.member);
    const label = (el('passkey-label')?.value || '').trim() || `${myName} 设备`;
    let output;
    if (!pendingPasskey) {
      const salt = random(32);
      const myUser = session.contents.members?.[session.member]?.username || session.member;
      const credential = await navigator.credentials.create({
        publicKey: {
          challenge: random(32),
          rp: { name: 'Family Space' },
          user: { id: random(32), name: myUser, displayName: `${myName} · ${label}` },
          pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
          authenticatorSelection: { residentKey: 'preferred', userVerification: 'required' },
          attestation: 'none',
          extensions: { prf: { eval: { first: salt } } },
        },
      });
      if (started !== generation) return;
      const prf = credential?.getClientExtensionResults().prf;
      if (!prf?.enabled && !prf?.results?.first) throw new Error('PRF unsupported');
      pendingPasskey = { id: credential.id, salt, label };
      output = extensionOutput(credential);
      if (!output) {
        render();
        status('请再点一次「完成通行密钥绑定」完成验证。');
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
      const updated = await addMemberPasskey(
        vault,
        session.rawKey,
        session.member,
        pendingPasskey.id,
        pendingPasskey.salt,
        output,
        pendingPasskey.label,
      );
      if (started !== generation) return;
      vault = updated;
      pendingPasskey = null;
      if (el('passkey-label')) el('passkey-label').value = '';
      saveLocal();
      render();
      status('通行密钥已添加！请下载新版 vault.json 并上传至 family/ 目录，之后即可在所有设备生效。');
    } finally {
      output.fill(0);
    }
  }, '当前设备或浏览器不支持 PRF 通行密钥，仍可使用密码 + 30 天本机记住模式。');
});

el('download')?.addEventListener('click', () => {
  if (!session || !vault) return;
  downloadJson('vault.json', vault);
});

writeTokenForm?.addEventListener('submit', (event) => {
  event.preventDefault();
  if (!session) return;
  const input = el('write-token-input');
  const pat = input.value.trim();
  if (!pat) return;
  run(async (started) => {
    const key = writeTokenKey || await deriveFamilyTokenKey(session.rawKey);
    if (started !== generation) return;
    writeTokenKey = key;
    try {
      const result = await saveFamilyWriteToken(key, pat);
      if (started !== generation) return;
      activeWriteToken = pat;
      writeTokenSource = result.shared ? 'remote' : 'local';
      pendingWriteTokenBox = result.shared ? null : result.box;
      input.value = '';
      renderWriteToken();
      status(
        result.shared
          ? `家庭回写令牌已保存（${result.masked}），并已加密同步至所有家庭设备。`
          : `家庭回写令牌已在本设备验证并保存（${result.masked}）。因令牌遵循最小权限仅授权 meta_family，请点击「下载 write-token.enc.json」并上传至主站 family/ 目录，另一位成员即可自动免配共享。`,
      );
    } catch (err) {
      const wrapped = new Error(err?.message || '保存家庭回写令牌失败');
      wrapped.userMessage = err?.message || '保存失败，请检查 Fine-Grained PAT 权限与网络。';
      throw wrapped;
    }
  }, '保存家庭回写令牌失败。');
});

el('clear-write-token')?.addEventListener('click', () => {
  if (!session || busy) return;
  if (!window.confirm('清除本设备的家庭回写令牌？')) return;
  run(async (started) => {
    await clearFamilyWriteToken();
    if (started !== generation) return;
    activeWriteToken = '';
    writeTokenSource = '';
    pendingWriteTokenBox = null;
    writeTokenForm?.reset();
    renderWriteToken();
    status('已清除本设备的家庭回写令牌。');
  }, '清除失败。');
});

el('download-write-token')?.addEventListener('click', () => {
  if (!pendingWriteTokenBox) return;
  downloadJson('write-token.enc.json', pendingWriteTokenBox);
});

passwordForm?.addEventListener('submit', (event) => {
  event.preventDefault();
  if (!session) return;
  const current = el('current-password').value;
  const replacement = el('new-password').value;
  if (replacement !== el('confirm-password').value) {
    status('两次输入的新密码不一致。', true);
    return;
  }
  const myUsername = session.contents.members?.[session.member]?.username;
  run(async (started) => {
    try {
      const updated = await changeOwnPassword(vault, session.member, myUsername, current, replacement);
      if (started !== generation) return;
      vault = updated;
      saveLocal();
      render();
      status('密码已更改。请下载新版 vault.json 并上传至 family/ 目录同步到其他设备。');
    } finally {
      el('current-password').value = '';
      el('new-password').value = '';
      el('confirm-password').value = '';
    }
  }, '更改密码失败，请确认当前密码正确且新密码不少于 10 个字符。');
});

partnerForm?.addEventListener('submit', (event) => {
  event.preventDefault();
  if (!session) return;
  const target = otherMember();
  const username = el('partner-username').value.normalize('NFC').trim();
  const pw = el('partner-password').value;
  run(async (started) => {
    try {
      const updated = await updateMemberCredentials(vault, session.rawKey, target, username, pw);
      if (started !== generation) return;
      vault = updated;
      session = await unlockWithContentKey(vault, session.rawKey.slice(), session.member);
      saveLocal();
      render();
      status(`已更新成员 ${target} 的用户名与密码。请下载并上传新版 vault.json 以同步。`);
    } finally {
      el('partner-password').value = '';
    }
  }, `更新成员 ${target} 失败，请确认用户名有效且密码不少于 10 个字符。`);
});

function lock() {
  clearSession();
  conceal();
  location.replace(accessPath('settings'));
}

el('lock')?.addEventListener('click', lock);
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
    const fp = archiveFingerprint(latest);
    if (fp === archiveFingerprint(publishedVault)) return;
    publishedVault = latest;
    if (fp === archiveFingerprint(vault)) {
      vaultBase = fp;
      saveLocal();
      render();
    }
  } catch {
    // Keep current state until next check.
  } finally {
    checkingPublication = false;
  }
}

async function init() {
  const saved = await readSession();
  if (!saved) {
    location.replace(accessPath('settings'));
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
    if (!vault) throw new Error('Missing family vault');
    const opened = await unlockWithContentKey(vault, saved.rawKey, saved.member);
    showUnlocked(opened, started, saved.expires, saved.persistent);
  } catch {
    saved.rawKey.fill(0);
    clearSession();
    location.replace(accessPath('settings'));
  }
}

window.addEventListener('focus', checkPublication);
document.addEventListener('visibilitychange', checkPublication);
setInterval(() => {
  if (hasLocalChanges()) checkPublication();
}, 15000);

init();
