import { loadApplication } from './applications.js?v=2';
import { goWithUnlock, PROJECTS, takeUnlock } from './handoff.js?v=1';
import { parseVault, verifyContentKey } from './vault.js?v=4';

const target = document.documentElement.dataset.project;
const portal = document.getElementById('return-link');
const view = document.getElementById('project-view');
const feedback = document.getElementById('project-state');
const editions = document.getElementById('project-editions');
const controller = new AbortController();
let key = null;
let opening = false;
let objectUrls = [];
let active = target;
let renderId = 0;

async function checkKey(rawKey) {
  try {
    const stored = localStorage.getItem('jonathan-private-vault-v1');
    if (stored && await verifyContentKey(parseVault(JSON.stringify(JSON.parse(stored).vault)), rawKey)) return true;
  } catch {
    // The active vault may be available only from GitHub Pages.
  }
  try {
    const response = await fetch('/private/vault.json', { cache: 'no-store', credentials: 'omit' });
    return response.ok && await verifyContentKey(parseVault(await response.text()), rawKey);
  } catch {
    return false;
  }
}

function clearView() {
  view.replaceChildren();
  for (const url of objectUrls) URL.revokeObjectURL(url);
  objectUrls = [];
}

async function showProject(route) {
  const request = ++renderId;
  clearView();
  feedback.textContent = '正在从 GitHub 读取。';
  for (const link of editions.querySelectorAll('[data-edition]')) {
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
    view.replaceChildren(frame);
    feedback.textContent = '';
  } catch {
    if (!controller.signal.aborted && request === renderId) {
      feedback.textContent = '暂时无法读取项目。可以返回私人主页后重试。';
    }
  }
}

portal.addEventListener('click', async (event) => {
  if (!key || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
  event.preventDefault();
  if (opening) return;
  opening = true;
  try {
    await goWithUnlock('home', key);
  } catch {
    location.assign('/private/');
  }
});

editions.addEventListener('click', (event) => {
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

window.addEventListener('pagehide', () => {
  controller.abort();
  key?.fill(0);
  key = null;
  clearView();
});
window.addEventListener('pageshow', (event) => {
  if (event.persisted && !key) location.reload();
});

async function start() {
  if (!PROJECTS.has(target)) return;
  key = await takeUnlock(target);
  if (!key || !await checkKey(key)) {
    key?.fill(0);
    key = null;
    location.replace('/private/#' + target);
    return;
  }
  portal.href = '/private/';
  editions.hidden = target === 'career';
  showProject(target);
}

start();
