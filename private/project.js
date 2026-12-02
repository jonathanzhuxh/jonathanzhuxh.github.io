import { loadApplication } from './applications.js?v=6';
import { takeUnlock } from './handoff.js?v=1';
import { accessPath, PROJECTS } from './routes.js?v=4';
import { clearSession, readSession, saveSession } from './session.js?v=1';
import { verifyContentKey } from './vault.js?v=4';
import { readLocalVault, readPublishedVault } from './vault-store.js?v=1';

const target = document.documentElement.dataset.project;
const portal = document.getElementById('return-link');
const view = document.getElementById('project-view');
const feedback = document.getElementById('project-state');
const editions = document.getElementById('project-editions');
const careerTools = document.getElementById('career-tools');
const controller = new AbortController();
let key = null;
let expiryTimer = null;
let objectUrls = [];
let active = target;
let renderId = 0;
let languageObserver = null;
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
  languageObserver?.disconnect();
  if (historyBridgeHandler) {
    window.removeEventListener('message', historyBridgeHandler);
    historyBridgeHandler = null;
  }
  if (careerTools) careerTools.hidden = true;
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

function bindCareerTools(frame) {
  if (!careerTools) return;
  frame.addEventListener('load', () => {
    const doc = frame.contentDocument;
    const buttons = Array.from(careerTools.querySelectorAll('[data-tool]'));
    const controls = buttons.map(button => doc?.getElementById(button.dataset.tool));
    if (controls.some(control => !control)) return;
    const syncLanguage = () => { buttons[0].textContent = controls[0].textContent; };
    syncLanguage();
    languageObserver?.disconnect();
    languageObserver = new MutationObserver(syncLanguage);
    languageObserver.observe(controls[0], { childList: true, characterData: true, subtree: true });
    for (const [index, button] of buttons.entries()) button.onclick = () => controls[index].click();
    const originalHeader = controls[0].closest('header');
    if (originalHeader) originalHeader.style.display = 'none';
    careerTools.hidden = false;
  }, { once: true });
}

async function showProject(route) {
  const request = ++renderId;
  clearView();
  feedback.textContent = '正在从 GitHub 读取。';
  for (const link of editions?.querySelectorAll('[data-edition]') ?? []) {
    if (link.dataset.edition === route) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
  try {
    const { frame, urls } = await loadApplication(route, controller.signal);
    if (controller.signal.aborted || !key || request !== renderId) {
      for (const url of urls) URL.revokeObjectURL(url);
      return;
    }
    objectUrls = urls;
    if (route === 'career') bindCareerTools(frame);
    if (route === 'history') bindHistoryUnlock(frame);
    if (route === 'newspaper') {
      frame.addEventListener('load', () => {
        const heading = frame.contentDocument?.querySelector('h1.masthead-title')?.textContent || frame.contentDocument?.title || '';
        const resolved = heading.toLowerCase().includes('morning') ? 'newspaper-morning' : 'newspaper-evening';
        for (const link of editions?.querySelectorAll('[data-edition]') ?? []) {
          if (link.dataset.edition === resolved) link.setAttribute('aria-current', 'page');
          else link.removeAttribute('aria-current');
        }
      }, { once: true });
    }
    view.replaceChildren(frame);
    feedback.textContent = '';
  } catch {
    if (!controller.signal.aborted && request === renderId) {
      feedback.textContent = '暂时无法读取项目。可以返回私人主页后重试。';
    }
  }
}

editions?.addEventListener('click', (event) => {
  const link = event.target.closest('a[data-edition]');
  if (!link || !key || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
  event.preventDefault();
  const route = link.dataset.edition;
  if (route === active || !route.startsWith('newspaper') || !PROJECTS.has(route)) return;
  history.pushState({ route }, '', PROJECTS.get(route));
  active = route;
  showProject(route);
});
window.addEventListener('popstate', (event) => {
  if (!key || target === 'career') return;
  const route = event.state?.route ?? target;
  if (!route.startsWith('newspaper') || !PROJECTS.has(route) || route === active) return;
  active = route;
  showProject(route);
});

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
      location.replace(accessPath(active));
    }, Math.max(0, expires - Date.now()));
  } catch {
    conceal();
    location.replace(accessPath(target));
    return;
  }
  portal.href = '/private/';
  if (editions) editions.hidden = false;
  showProject(target);
}

start();
