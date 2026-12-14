// Shared Obsidian write-back PAT manager for all private apps
// (Career Studio, Family Storage, Little Orbit, and future private apps).
//
// The PAT is encrypted under an AES-256-GCM key derived (HKDF) from the vault content key,
// cached in localStorage, and published to /private/write-token.enc.json on jonathanzhuxh.github.io
// so every signed-in device and private app shares a single write-back token automatically.
import { decode, encode } from './vault.js?v=4';

const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true });

export const META_OWNER = 'jonathanzhuxh';
export const META_REPO = 'meta_obsidian';
export const SITE_REPO = 'jonathanzhuxh.github.io';
export const SHARED_TOKEN_URL = '/private/write-token.enc.json';
export const SHARED_TOKEN_REPO_PATH = 'private/write-token.enc.json';

const LOCAL_STORE_KEY = 'jz:private:write-token-box-v1';
const KEY_SALT = encoder.encode('private-write-token');
const KEY_INFO = encoder.encode('private/github-write-token/key-v1');
const BOX_AAD = encoder.encode('private/github-write-token/v1');

function readStore() {
  try {
    return localStorage.getItem(LOCAL_STORE_KEY);
  } catch {
    return null;
  }
}

function writeStore(value) {
  try {
    localStorage.setItem(LOCAL_STORE_KEY, value);
  } catch {}
}

function removeStore() {
  try {
    localStorage.removeItem(LOCAL_STORE_KEY);
  } catch {}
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

export async function deriveWriteTokenKey(rawKey) {
  const source = await crypto.subtle.importKey('raw', rawKey, 'HKDF', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt: KEY_SALT, info: KEY_INFO },
    source,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

export async function encryptSharedWriteToken(tokenKey, pat) {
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

export async function decryptSharedWriteToken(tokenKey, box) {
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
    return decoder.decode(plaintext);
  } finally {
    plaintext.fill(0);
  }
}

// Network-first on /private/write-token.enc.json so token rotations in Profile propagate immediately
// to all signed-in devices; falls back to localStorage when offline or when only saved locally.
export async function loadSharedWriteToken(tokenKey, { signal } = {}) {
  if (!tokenKey) return { token: '', source: '' };

  try {
    const res = await fetch(SHARED_TOKEN_URL, { cache: 'no-cache', credentials: 'omit', signal });
    if (res.ok) {
      const box = await res.json();
      const token = await decryptSharedWriteToken(tokenKey, box);
      if (token) {
        writeStore(JSON.stringify(box));
        return { token, source: 'remote' };
      }
    }
  } catch {
    // Offline or not yet published; fall back to local cache.
  }

  const raw = readStore();
  if (raw) {
    try {
      const token = await decryptSharedWriteToken(tokenKey, JSON.parse(raw));
      if (token) return { token, source: 'local' };
    } catch {
      removeStore();
    }
  }

  return { token: '', source: '' };
}

async function githubFetch(method, apiPath, pat, body, signal) {
  const headers = {
    Accept: 'application/vnd.github+json',
    Authorization: `Bearer ${pat}`,
    'X-GitHub-Api-Version': '2022-11-28',
  };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  return fetch(`https://api.github.com${apiPath}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
    cache: 'no-store',
    credentials: 'omit',
    signal,
  });
}

export async function verifyMetaObsidianToken(pat, { signal } = {}) {
  const res = await githubFetch('GET', `/repos/${META_OWNER}/${META_REPO}`, pat, undefined, signal);
  if (res.status === 401) throw new Error('令牌无效或已过期（HTTP 401）。');
  if (res.status === 403) throw new Error(`令牌缺少 ${META_REPO} 的读写权限（HTTP 403）。`);
  if (res.status === 404) throw new Error(`无法访问 ${META_OWNER}/${META_REPO}（HTTP 404），请确认已勾选该仓库。`);
  if (!res.ok) throw new Error(`GitHub 验权失败（HTTP ${res.status}）。`);
  const data = await res.json().catch(() => null);
  if (data?.permissions && data.permissions.push === false) {
    throw new Error(`令牌对 ${META_REPO} 仅有只读权限，请勾选 Contents: Read and write。`);
  }
}

export async function saveSharedWriteToken(tokenKey, pat, { signal } = {}) {
  const trimmed = String(pat || '').trim();
  if (!trimmed) throw new Error('请先输入 GitHub Fine-Grained PAT。');
  await verifyMetaObsidianToken(trimmed, { signal });

  const box = await encryptSharedWriteToken(tokenKey, trimmed);
  writeStore(JSON.stringify(box));

  // Best-effort publish to jonathanzhuxh.github.io/private/write-token.enc.json for cross-device sharing.
  let shared = false;
  try {
    const apiPath = `/repos/${META_OWNER}/${SITE_REPO}/contents/${SHARED_TOKEN_REPO_PATH}`;
    let sha;
    const existing = await githubFetch('GET', `${apiPath}?ref=main`, trimmed, undefined, signal);
    if (existing.ok) sha = (await existing.json()).sha;
    const put = await githubFetch('PUT', apiPath, trimmed, {
      message: 'chore(private): update unified Obsidian write-back token',
      content: toBase64Utf8(JSON.stringify(box, null, 2) + '\n'),
      branch: 'main',
      ...(sha ? { sha } : {}),
    }, signal);
    shared = put.ok;
  } catch {
    shared = false;
  }

  return { box, shared, masked: maskWriteToken(trimmed) };
}

export async function clearSharedWriteToken(pat = '', { signal } = {}) {
  removeStore();
  let removedRemote = false;
  if (pat) {
    try {
      const apiPath = `/repos/${META_OWNER}/${SITE_REPO}/contents/${SHARED_TOKEN_REPO_PATH}`;
      const existing = await githubFetch('GET', `${apiPath}?ref=main`, pat, undefined, signal);
      if (existing.ok) {
        const { sha } = await existing.json();
        const del = await githubFetch('DELETE', apiPath, pat, {
          message: 'chore(private): remove unified Obsidian write-back token',
          sha,
          branch: 'main',
        }, signal);
        removedRemote = del.ok;
      }
    } catch {
      removedRemote = false;
    }
  }
  return { removedRemote };
}
