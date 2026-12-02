import { loadApplication } from './applications.js?v=9';
import { takeUnlock } from './handoff.js?v=1';
import { accessPath, PROJECTS } from './routes.js?v=6';
import { clearSession, readSession, saveSession } from './session.js?v=1';
import { verifyContentKey } from './vault.js?v=4';
import { readLocalVault, readPublishedVault } from './vault-store.js?v=1';

const target = document.documentElement.dataset.project;
const portal = document.getElementById('return-link');
const view = document.getElementById('project-view');
const feedback = document.getElementById('project-state');
const controller = new AbortController();
let key = null;
let expiryTimer = null;
let objectUrls = [];
let renderId = 0;
let historyBridgeHandler = null;

async function checkKey(rawKey) {
  const local = readLocalVault();
  if (local && await verifyContentKey(local.vault, rawKey)) return true;
  try {
    const published = await readPublishedVault();
    return Boolean(published && await verifyContentKey(published, rawKey));
  } catch {
    return false;
  }
}

function clearView() {
  if (historyBridgeHandler) {
    window.removeEventListener('message', historyBridgeHandler);
    historyBridgeHandler = null;
  }
  view.replaceChildren();
  for (const url of objectUrls) URL.revokeObjectURL(url);
  objectUrls = [];
}

function bindHistoryUnlock(frame) {
  const sendKey = () => {
    if (!key || !frame.contentWindow) return;
    frame.contentWindow.postMessage(
      { type: 'jonathan-private-history-unlock', rawKey: new Uint8Array(key) },
      '*'
    );
  };
  historyBridgeHandler = (event) => {
    if (event.source === frame.contentWindow && event.data?.type === 'jonathan-private-history-ready') {
      sendKey();
    }
  };
  window.addEventListener('message', historyBridgeHandler);
  frame.addEventListener('load', sendKey, { once: true });
}

async function showProject(route) {
  const request = ++renderId;
  clearView();
  feedback.textContent = '正在从 GitHub 读取。';
  try {
    const { frame, urls } = await loadApplication(route, controller.signal);
    if (controller.signal.aborted || !key || request !== renderId) {
      for (const url of urls) URL.revokeObjectURL(url);
      return;
    }
    objectUrls = urls;
    if (route === 'history') bindHistoryUnlock(frame);
    view.replaceChildren(frame);
    feedback.textContent = '';
  } catch {
    if (!controller.signal.aborted && request === renderId) {
      feedback.textContent = '暂时无法读取项目。可以返回私人主页后重试。';
    }
  }
}

function conceal() {
  clearTimeout(expiryTimer);
  controller.abort();
  key?.fill(0);
  key = null;
  clearView();
}

window.addEventListener('pagehide', conceal);
window.addEventListener('pageshow', (event) => {
  if (event.persisted && !key) location.reload();
});

async function start() {
  if (!PROJECTS.has(target)) return;
  const legacy = await takeUnlock(target);
  const saved = legacy ? { rawKey: legacy, expires: 0 } : await readSession();
  key = saved?.rawKey ?? null;
  if (!key || !await checkKey(key)) {
    clearSession();
    conceal();
    location.replace(accessPath(target));
    return;
  }
  try {
    const expires = legacy ? await saveSession(key) : saved.expires;
    expiryTimer = setTimeout(() => {
      clearSession();
      conceal();
      location.replace(accessPath(target));
    }, Math.max(0, expires - Date.now()));
  } catch {
    conceal();
    location.replace(accessPath(target));
    return;
  }
  portal.href = '/private/';
  showProject(target);
}

start();
