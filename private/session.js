import { decode, encode, random } from './vault.js?v=4';

const STORAGE = 'jonathan-private-session-v1';
const DURATION = 8 * 60 * 60 * 1000;

function openKeys() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('jonathan-private-session', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('keys');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error('Session storage unavailable'));
  });
}

async function wrappingKey(create) {
  const candidate = create
    ? await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])
    : null;
  const db = await openKeys();
  try {
    return await new Promise((resolve, reject) => {
      const transaction = db.transaction('keys', create ? 'readwrite' : 'readonly');
      const keys = transaction.objectStore('keys');
      let key;
      transaction.oncomplete = () => resolve(key);
      transaction.onabort = () => reject(transaction.error);
      const request = keys.get('wrap');
      request.onsuccess = () => {
        key = request.result ?? candidate;
        if (!request.result && candidate) keys.add(candidate, 'wrap');
      };
    });
  } finally {
    db.close();
  }
}

export function clearSession() {
  try {
    sessionStorage.removeItem(STORAGE);
  } catch {
    // No writable session storage is available.
  }
}

function parameters(iv, expires) {
  return { name: 'AES-GCM', iv, additionalData: new TextEncoder().encode(String(expires)) };
}

export async function saveSession(rawKey) {
  if (rawKey.length !== 32) throw new Error('Invalid content key');
  const expires = Date.now() + DURATION;
  const iv = random(12);
  const box = await crypto.subtle.encrypt(parameters(iv, expires), await wrappingKey(true), rawKey);
  sessionStorage.setItem(STORAGE, JSON.stringify({ expires, iv: encode(iv), box: encode(new Uint8Array(box)) }));
  return expires;
}

export async function readSession() {
  try {
    const record = JSON.parse(sessionStorage.getItem(STORAGE));
    if (!record) return null;
    const { expires } = record;
    if (!Number.isFinite(expires) || expires <= Date.now() || expires > Date.now() + DURATION) {
      throw new Error('Expired session');
    }
    const key = await wrappingKey(false);
    if (!key) throw new Error('Missing wrapping key');
    const rawKey = new Uint8Array(await crypto.subtle.decrypt(parameters(decode(record.iv), expires), key, decode(record.box)));
    if (rawKey.length !== 32) {
      rawKey.fill(0);
      throw new Error('Invalid content key');
    }
    return { rawKey, expires };
  } catch {
    clearSession();
    return null;
  }
}
