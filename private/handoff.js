import { decode, encode, random } from './vault.js?v=4';

const STORAGE_KEY = 'jonathan-project-handoff-v1';
const LIFETIME_MS = 30000;
const encoder = new TextEncoder();

export const PROJECTS = new Map([
  ['career', '/App_Career_Studio/'],
  ['newspaper', '/App_Newspaper/'],
  ['newspaper-morning', '/App_Newspaper/morning.html'],
  ['newspaper-evening', '/App_Newspaper/evening.html'],
]);

function parameters(iv, target, expires) {
  return { name: 'AES-GCM', iv, additionalData: encoder.encode(JSON.stringify([target, expires])) };
}

export async function goWithUnlock(target, rawKey, replace = false) {
  const path = target === 'home' ? '/private/' : PROJECTS.get(target);
  if (!path || rawKey.length !== 32) throw new Error('Invalid handoff');
  const secret = random(32);
  try {
    const key = await crypto.subtle.importKey('raw', secret, 'AES-GCM', false, ['encrypt']);
    const iv = random(12);
    const expires = Date.now() + LIFETIME_MS;
    const ciphertext = await crypto.subtle.encrypt(parameters(iv, target, expires), key, rawKey);
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify({
      target, expires, iv: encode(iv), box: encode(new Uint8Array(ciphertext)),
    }));
    const url = path + '#unlock=' + encode(secret);
    if (replace) location.replace(url);
    else location.assign(url);
  } finally {
    secret.fill(0);
  }
}

export async function takeUnlock(target) {
  const fragment = location.hash.match(/^#unlock=([A-Za-z0-9_-]{43})$/);
  if (!fragment) return null;
  history.replaceState(null, '', location.pathname + location.search);
  try {
    const stored = sessionStorage.getItem(STORAGE_KEY);
    sessionStorage.removeItem(STORAGE_KEY);
    if (!stored) return null;
    const handoff = JSON.parse(stored);
    if (handoff.target !== target || !Number.isFinite(handoff.expires) ||
        handoff.expires <= Date.now() || handoff.expires > Date.now() + LIFETIME_MS) return null;
    const secret = decode(fragment[1]);
    try {
      const key = await crypto.subtle.importKey('raw', secret, 'AES-GCM', false, ['decrypt']);
      const result = new Uint8Array(await crypto.subtle.decrypt(
        parameters(decode(handoff.iv), target, handoff.expires), key, decode(handoff.box),
      ));
      return result.length === 32 ? result : null;
    } finally {
      secret.fill(0);
    }
  } catch {
    return null;
  }
}
