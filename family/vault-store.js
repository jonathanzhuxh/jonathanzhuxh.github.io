import { parseVault } from './vault.js?v=1';

const LOCAL_KEY = 'jz-family-vault-v1';

export function fingerprint(vault) {
  if (!vault) return null;
  const userParts = (vault.users || []).map((u) => {
    const pks = (u.passkeys || []).map((p) => p.box.iv).join(',');
    return `${u.member}:${u.password.box.iv}:${pks}`;
  });
  return [vault.content.iv, ...userParts].join('|');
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
  const url = new URL('/family/vault.json', location.origin);
  url.searchParams.set('refresh', String(Date.now()));
  const response = await fetch(url, { cache: 'no-store', credentials: 'omit' });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error('Unable to read family vault');
  return parseVault(await response.text());
}
