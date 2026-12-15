import { unlockWithContentKey } from './vault.js?v=1';
import { accessPath, FAMILY_APPS, safeRoute } from './routes.js?v=1';
import { clearSession, readSession } from './session.js?v=2';
import { fingerprint as archiveFingerprint, readLocalVault, readPublishedVault, saveLocalVault } from './vault-store.js?v=1';

const el = (id) => document.getElementById(id);
let vault = null;
let publishedVault = null;
let vaultBase = null;
let checkingPublication = false;
let session = null;
let expiryTimer = null;
let ready = false;
let generation = 0;

function legacyRoute() {
  return safeRoute(location.hash.slice(1));
}

function hasLocalChanges() {
  return Boolean(vault && archiveFingerprint(vault) !== vaultBase);
}

function render() {
  const unlocked = Boolean(session);
  el('space-loading').hidden = unlocked;
  el('space-header').hidden = !unlocked;
  el('space-footer').hidden = !unlocked;
  el('family-nav').hidden = !unlocked;
  el('dashboard').hidden = !unlocked;
  el('pending-changes').hidden = !unlocked || !hasLocalChanges();
  if (unlocked && el('member-badge')) {
    const displayName = session.contents?.members?.[session.member]?.username || session.member;
    el('member-badge').textContent = `当前成员：${displayName}`;
  }
}

function conceal() {
  clearTimeout(expiryTimer);
  generation += 1;
  session?.rawKey.fill(0);
  session = null;
  render();
}

function lock() {
  clearSession();
  conceal();
  location.replace(accessPath(''));
}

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
      saveLocalVault(vault, vaultBase);
      render();
    }
  } catch {
    // Keep current state until next check succeeds.
  } finally {
    checkingPublication = false;
  }
}

async function init() {
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('./sw.js', { scope: './' }).catch(() => {});
  }
  const route = legacyRoute();
  if (route === 'settings') {
    location.replace('/family/settings/');
    return;
  }
  const saved = await readSession();
  if (!saved) {
    location.replace(accessPath(route));
    return;
  }
  if (FAMILY_APPS.has(route)) {
    saved.rawKey.fill(0);
    location.replace(FAMILY_APPS.get(route));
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
    if (started !== generation) {
      opened.rawKey.fill(0);
      return;
    }
    session = opened;
    const remaining = Math.max(0, saved.expires - Date.now());
    if (remaining < 2147483647) {
      expiryTimer = setTimeout(lock, remaining);
    }
    render();
  } catch {
    saved.rawKey.fill(0);
    clearSession();
    location.replace(accessPath(''));
  }
}

el('lock')?.addEventListener('click', lock);
window.addEventListener('hashchange', () => {
  const route = legacyRoute();
  if (route === 'settings') location.replace('/family/settings/');
  else if (FAMILY_APPS.has(route)) location.replace(FAMILY_APPS.get(route));
});
window.addEventListener('pagehide', conceal);
window.addEventListener('pageshow', (event) => {
  if (event.persisted && !session) location.reload();
});
window.addEventListener('focus', checkPublication);
document.addEventListener('visibilitychange', checkPublication);

init();
