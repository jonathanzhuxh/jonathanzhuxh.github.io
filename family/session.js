// Session manager for /family/ with two modes:
// 1. Standard sessionStorage (8h expiry, cleared on browser/tab close)
// 2. Trusted-device localStorage (30-day rolling expiry for daily mobile PWA use)
// Completely isolated from /private/session.js.

import { decode, encode, MEMBERS, random, unlockWithContentKey } from './vault.js?v=1';
import { readLocalVault, readPublishedVault } from './vault-store.js?v=1';

const STORAGE_KEY = 'jz-family-session-v1';
const IDB_NAME = 'jonathan-family-session';
const SHORT_DURATION = 8 * 60 * 60 * 1000;
const TRUSTED_DURATION = 30 * 24 * 60 * 60 * 1000;

function openKeys() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(IDB_NAME, 1);
    request.onupgradeneeded = () => request.result.createObjectStore('keys');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error('Family session storage unavailable'));
  });
}

async function wrappingKey(create) {
  const candidate = create
    ? await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])
    : null;
  const db = await openKeys();
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction('keys', create ? 'readwrite' : 'readonly');
      const keys = tx.objectStore('keys');
      let key;
      tx.oncomplete = () => resolve(key);
      tx.onabort = () => reject(tx.error);
      const req = keys.get('wrap');
      req.onsuccess = () => {
        key = req.result ?? candidate;
        if (!req.result && candidate) keys.add(candidate, 'wrap');
      };
    });
  } finally {
    db.close();
  }
}

export function clearSession({ clearCache = true } = {}) {
  try { sessionStorage.removeItem(STORAGE_KEY); } catch {}
  try { localStorage.removeItem(STORAGE_KEY); } catch {}
  if (clearCache) {
    try { indexedDB.deleteDatabase('jz-family-meta-cache-v1'); } catch {}
  }
}

function parameters(iv, expires, member, persistent) {
  return {
    name: 'AES-GCM',
    iv,
    additionalData: new TextEncoder().encode(`family-v1|${member}|${persistent ? '1' : '0'}|${expires}`),
  };
}

export async function saveSession(rawKey, member, { remember = false, username = '' } = {}) {
  if (rawKey.length !== 32) throw new Error('Invalid family content key');
  if (!MEMBERS.includes(member)) throw new Error('Invalid family member');
  clearSession({ clearCache: false });
  const duration = remember ? TRUSTED_DURATION : SHORT_DURATION;
  const expires = Date.now() + duration;
  const iv = random(12);
  const cleanUser = String(username || '').trim();
  const box = await crypto.subtle.encrypt(
    parameters(iv, expires, member, remember),
    await wrappingKey(true),
    rawKey,
  );
  const payload = JSON.stringify({
    member,
    username: cleanUser,
    persistent: Boolean(remember),
    expires,
    iv: encode(iv),
    box: encode(new Uint8Array(box)),
  });
  const target = remember ? localStorage : sessionStorage;
  target.setItem(STORAGE_KEY, payload);
  return { expires, member, username: cleanUser, persistent: Boolean(remember) };
}

function readRawRecord() {
  try {
    const s = sessionStorage.getItem(STORAGE_KEY);
    if (s) return { record: JSON.parse(s), persistent: false };
  } catch {}
  try {
    const l = localStorage.getItem(STORAGE_KEY);
    if (l) return { record: JSON.parse(l), persistent: true };
  } catch {}
  return null;
}

async function resolveUsernameFromVault(rawKey, member) {
  try {
    const local = readLocalVault();
    const vault = local?.vault || await readPublishedVault();
    if (!vault) return '';
    const opened = await unlockWithContentKey(vault, rawKey.slice(), member);
    try {
      return String(opened.contents?.members?.[member]?.username || '').trim();
    } finally {
      opened.rawKey.fill(0);
    }
  } catch {
    return '';
  }
}

export async function readSession({ renewTrusted = true } = {}) {
  try {
    const found = readRawRecord();
    if (!found?.record) return null;
    const { record, persistent } = found;
    const { member, expires } = record;
    if (Boolean(record.persistent) !== persistent) {
      throw new Error('Mismatched family session storage tier');
    }
    const maxDuration = persistent ? TRUSTED_DURATION : SHORT_DURATION;
    if (!MEMBERS.includes(member) || !Number.isFinite(expires) || expires <= Date.now() || expires > Date.now() + maxDuration + 60000) {
      throw new Error('Expired family session');
    }
    const key = await wrappingKey(false);
    if (!key) throw new Error('Missing family wrapping key');
    const rawKey = new Uint8Array(
      await crypto.subtle.decrypt(
        parameters(decode(record.iv), expires, member, persistent),
        key,
        decode(record.box),
      ),
    );
    if (rawKey.length !== 32) {
      rawKey.fill(0);
      throw new Error('Invalid family content key');
    }

    let username = typeof record.username === 'string' ? record.username.trim() : '';
    if (!username) {
      username = await resolveUsernameFromVault(rawKey, member);
      if (username) {
        try {
          const target = persistent ? localStorage : sessionStorage;
          target.setItem(STORAGE_KEY, JSON.stringify({ ...record, username }));
        } catch {}
      }
    }

    // Sliding refresh when trusted-device session has < 20 days remaining
    if (persistent && renewTrusted && (expires - Date.now()) < (20 * 24 * 60 * 60 * 1000)) {
      const next = await saveSession(rawKey, member, { remember: true, username });
      return { rawKey, member, username, expires: next.expires, persistent: true };
    }
    return { rawKey, member, username, expires, persistent };
  } catch {
    clearSession();
    return null;
  }
}
