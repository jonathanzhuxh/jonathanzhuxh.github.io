import { parseVault } from './vault.js?v=4';

const LOCAL_KEY = 'jonathan-private-vault-v1';

export function fingerprint(vault) {
  return vault ? [vault.password.box.iv, vault.content.iv, vault.passkey?.box.iv ?? ''].join('.') : null;
}

export function saveLocalVault(vault, base) {
  try {
    localStorage.setItem(LOCAL_KEY, JSON.stringify({ vault, base }));
    return true;
  } catch {
    return false;
  }
}

export function readLocalVault() {
  try {
    const item = JSON.parse(localStorage.getItem(LOCAL_KEY));
    return item ? { vault: parseVault(JSON.stringify(item.vault)), base: item.base } : null;
  } catch {
    return null;
  }
}

export async function readPublishedVault() {
  const url = new URL('/private/vault.json', location.origin);
  url.searchParams.set('refresh', String(Date.now()));
  const response = await fetch(url, { cache: 'no-store', credentials: 'omit' });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error('Unable to read vault');
  return parseVault(await response.text());
}
