// Shared family GitHub PAT manager strictly scoped to jonathanzhuxh/meta_family.
// Encrypted under an HKDF key derived from the /family/ vault rawKey (completely isolated from /private/).

import { decode, encode } from './vault.js?v=1';

const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true });

export const FAMILY_OWNER = 'jonathanzhuxh';
export const FAMILY_REPO = 'meta_family';
export const SITE_REPO = 'jonathanzhuxh.github.io';
export const FAMILY_TOKEN_URL = '/family/write-token.enc.json';
export const FAMILY_TOKEN_REPO_PATH = 'family/write-token.enc.json';

const LOCAL_STORE_KEY = 'jz:family:write-token-box-v1';
const KEY_SALT = encoder.encode('family-write-token');
const KEY_INFO = encoder.encode('family/github-write-token/key-v1');
const BOX_AAD = encoder.encode('family/github-write-token/v1');

function readStore() {
  try { return localStorage.getItem(LOCAL_STORE_KEY); } catch { return null; }
}

function writeStore(value) {
  try { localStorage.setItem(LOCAL_STORE_KEY, value); } catch {}
}

function removeStore() {
  try { localStorage.removeItem(LOCAL_STORE_KEY); } catch {}
}

function toBase64Utf8(str) {
  const bytes = encoder.encode(str);
  let bin = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}

export function maskWriteToken(pat) {
  if (!pat) return '';
  if (pat.length < 10) return '已配置';
  return `${pat.slice(0, 8)}••••${pat.slice(-4)}`;
}

export async function deriveFamilyTokenKey(rawKey) {
  const source = await crypto.subtle.importKey('raw', rawKey, 'HKDF', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt: KEY_SALT, info: KEY_INFO },
    source,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

export async function encryptFamilyWriteToken(tokenKey, pat) {
  const raw = encoder.encode(pat);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  try {
    const encrypted = await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv, additionalData: BOX_AAD },
      tokenKey,
      raw,
    );
    return {
      version: 1,
      iv: encode(iv),
      ciphertext: encode(new Uint8Array(encrypted)),
    };
  } finally {
    raw.fill(0);
  }
}

export async function decryptFamilyWriteToken(tokenKey, box) {
  if (!tokenKey || !box || box.version !== 1 || typeof box.iv !== 'string' || typeof box.ciphertext !== 'string') {
    return '';
  }
  const plaintext = new Uint8Array(
    await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: decode(box.iv), additionalData: BOX_AAD },
      tokenKey,
      decode(box.ciphertext),
    ),
  );
  try {
    return decoder.decode(plaintext).trim();
  } finally {
    plaintext.fill(0);
  }
}

export async function verifyFamilyRepoAccess(pat) {
  const headers = {
    Authorization: `Bearer ${pat}`,
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
  };
  const res = await fetch(`https://api.github.com/repos/${FAMILY_OWNER}/${FAMILY_REPO}`, {
    headers,
    cache: 'no-store',
    credentials: 'omit',
  });
  if (res.status === 401) throw new Error('Token 无效或已过期，请检查 Fine-Grained PAT。');
  if (res.status === 403 || res.status === 404) {
    throw new Error(`该 Token 无权访问私有仓库 ${FAMILY_OWNER}/${FAMILY_REPO}。请确认已勾选 Contents: Read and write。`);
  }
  if (!res.ok) throw new Error(`验证失败（HTTP ${res.status}）。`);
  const data = await res.json();
  if (data.permissions && data.permissions.push === false) {
    throw new Error(`该 Token 对 ${FAMILY_REPO} 仅有只读权限，请勾选 Contents: Read and write。`);
  }
  return true;
}

export async function loadFamilyWriteToken(tokenKey) {
  if (!tokenKey) return { token: '', source: '' };
  try {
    const url = new URL(FAMILY_TOKEN_URL, location.origin);
    url.searchParams.set('refresh', String(Date.now()));
    const res = await fetch(url, { cache: 'no-store', credentials: 'omit' });
    if (res.ok) {
      const box = await res.json();
      const pat = await decryptFamilyWriteToken(tokenKey, box);
      if (pat) {
        writeStore(JSON.stringify(box));
        return { token: pat, source: 'remote' };
      }
    }
  } catch {
    // Fallback to localStorage cache.
  }

  const cached = readStore();
  if (cached) {
    try {
      const pat = await decryptFamilyWriteToken(tokenKey, JSON.parse(cached));
      if (pat) return { token: pat, source: 'local' };
    } catch {
      removeStore();
    }
  }
  return { token: '', source: '' };
}

export async function saveFamilyWriteToken(tokenKey, pat) {
  const clean = String(pat || '').trim();
  if (!clean) throw new Error('请输入有效的 GitHub Fine-Grained PAT。');
  await verifyFamilyRepoAccess(clean);
  const box = await encryptFamilyWriteToken(tokenKey, clean);
  writeStore(JSON.stringify(box));

  // Optional auto-publish to jonathanzhuxh.github.io/family/write-token.enc.json if PAT includes site repo write.
  // If PAT is strictly meta_family-only (recommended minimum privilege), user simply uploads write-token.enc.json once.
  let shared = false;
  try {
    const apiUrl = `https://api.github.com/repos/${FAMILY_OWNER}/${SITE_REPO}/contents/${FAMILY_TOKEN_REPO_PATH}`;
    const headers = {
      Authorization: `Bearer ${clean}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
    };
    let sha;
    const getRes = await fetch(apiUrl, { headers, cache: 'no-store', credentials: 'omit' });
    if (getRes.ok) {
      const existing = await getRes.json();
      sha = existing.sha;
    }
    const putRes = await fetch(apiUrl, {
      method: 'PUT',
      headers: { ...headers, 'Content-Type': 'application/json' },
      credentials: 'omit',
      body: JSON.stringify({
        message: 'chore(family): update encrypted family write token',
        content: toBase64Utf8(JSON.stringify(box, null, 2) + '\n'),
        ...(sha ? { sha } : {}),
      }),
    });
    if (putRes.ok) shared = true;
  } catch {
    shared = false;
  }
  return { box, shared, masked: maskWriteToken(clean) };
}

export async function clearFamilyWriteToken() {
  removeStore();
  return true;
}

export function downloadJson(filename, payload) {
  const blob = new Blob([JSON.stringify(payload, null, 2) + '\n'], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
