import { accessPath } from './routes.js?v=3';
import { clearSession, readSession } from './session.js?v=1';
import { unlockWithContentKey } from './vault.js?v=4';
import { fingerprint, readLocalVault, readPublishedVault } from './vault-store.js?v=1';

const el = id => document.getElementById(id);
let timer;

function conceal() {
  clearTimeout(timer);
  el('archive').hidden = true;
  el('archive-items').replaceChildren();
  el('article-title').textContent = '';
  el('article-body').textContent = '';
  el('article').hidden = true;
}

function lock() {
  clearSession();
  conceal();
  location.replace(accessPath('history'));
}

el('history-lock').addEventListener('click', lock);
window.addEventListener('pagehide', conceal);
window.addEventListener('pageshow', (event) => {
  if (event.persisted) location.reload();
});

async function start() {
  const session = await readSession();
  if (!session) {
    location.replace(accessPath('history'));
    return;
  }
  try {
    const local = readLocalVault();
    let vault = local?.vault;
    try {
      const published = await readPublishedVault();
      if (local?.base !== fingerprint(published)) vault = published;
    } catch {
      // Use the browser's encrypted copy when Pages is temporarily unavailable.
    }
    if (!vault || session.expires <= Date.now()) throw new Error('Unlock required');
    const { contents } = await unlockWithContentKey(vault, session.rawKey);
    for (const entry of contents.articles) {
      const item = document.createElement('li');
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'private-button';
      button.textContent = entry.title;
      button.addEventListener('click', () => {
        el('article-title').textContent = entry.title;
        el('article-body').textContent = entry.body;
        el('article').hidden = false;
      });
      item.append(button);
      el('archive-items').append(item);
    }
    el('empty-archive').hidden = contents.articles.length > 0;
    el('archive').hidden = false;
    timer = setTimeout(lock, Math.max(0, session.expires - Date.now()));
  } catch {
    lock();
  } finally {
    session.rawKey.fill(0);
  }
}

start();
