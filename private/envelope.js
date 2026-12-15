// Shared envelope encryption for every private app (private-memory, career-studio, newspaper, project-eps).
//
// Publishers (GitHub Actions in meta_obsidian, or the local newspaper task) only ever hold the
// RSA *public* key, so they can encrypt but never decrypt. The matching private key is stored in
// the key configuration, encrypted under an app-specific key derived (HKDF) from the vault
// content key. Any device that can sign in to /private/ can therefore decrypt, with nothing else
// to set up.
//
// Wire format (identical to the original Career Studio format, so existing data keeps working):
//   key config : { version: 1, publicKey: {kty,n,e}, privateKeyBox: {iv, ciphertext} }
//   archive    : { version: 1, keyId, revision, iv, wrappedKey, ciphertext, encoding?: 'gzip' }
//   key info   : HKDF(salt = appId, info = `${appId}/obsidian/key-v1`)
//   archive AAD: `${appId}/obsidian/v1/${keyId}/${revision}`
import { decode, encode } from './vault.js?v=4';

const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true });
const RSA = { name: 'RSA-OAEP', hash: 'SHA-256' };

export const APPS = Object.freeze({
  'private-memory': { keyFile: 'memory-key.json', archiveFile: 'memory-data.enc.json' },
  'career-studio': { keyFile: 'obsidian-key.json', archiveFile: 'obsidian-data.enc.json' },
  newspaper: { keyFile: 'newspaper-key.json', archiveFile: 'editions.enc.json' },
  'project-eps': { keyFile: 'eps-key.json', archiveFile: 'eps-data.enc.json' },
});

export async function deriveAppKey(rawKey, appId) {
  const source = await crypto.subtle.importKey('raw', rawKey, 'HKDF', false, ['deriveKey']);
  return crypto.subtle.deriveKey({
    name: 'HKDF', hash: 'SHA-256', salt: encoder.encode(appId),
    info: encoder.encode(`${appId}/obsidian/key-v1`),
  }, source, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

const keyBox = (iv, appId) => ({
  name: 'AES-GCM', iv, additionalData: encoder.encode(`${appId}/obsidian/key-v1`),
});

export async function keyIdOf(config) {
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(config.publicKey.n)));
  return encode(hash);
}

export async function createKeyConfig(rawKey, appId) {
  if (!APPS[appId]) throw new Error('Unknown app');
  const vaultKey = await deriveAppKey(rawKey, appId);
  const pair = await crypto.subtle.generateKey({
    ...RSA, modulusLength: 3072, publicExponent: new Uint8Array([1, 0, 1]),
  }, true, ['encrypt', 'decrypt']);
  const { kty, n, e } = await crypto.subtle.exportKey('jwk', pair.publicKey);
  const rawPrivateKey = new Uint8Array(await crypto.subtle.exportKey('pkcs8', pair.privateKey));
  try {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const encrypted = await crypto.subtle.encrypt(keyBox(iv, appId), vaultKey, rawPrivateKey);
    return {
      version: 1, publicKey: { kty, n, e },
      privateKeyBox: { iv: encode(iv), ciphertext: encode(new Uint8Array(encrypted)) },
    };
  } finally {
    rawPrivateKey.fill(0);
  }
}

async function gunzipBytes(bytes) {
  const ds = new DecompressionStream('gzip');
  const stream = new Blob([bytes]).stream().pipeThrough(ds);
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

// Returns the decrypted archive plaintext as a UTF-8 string.
export async function openEnvelope(rawKey, appId, config, archive) {
  const keyId = await keyIdOf(config);
  if (config.version !== 1 || archive.version !== 1 || archive.keyId !== keyId ||
      !/^[A-Za-z0-9._-]{1,64}$/.test(archive.revision)) throw new Error('Invalid archive or key');
  const vaultKey = await deriveAppKey(rawKey, appId);
  const { iv, ciphertext } = config.privateKeyBox;
  const rawPrivateKey = new Uint8Array(await crypto.subtle.decrypt(keyBox(decode(iv), appId), vaultKey, decode(ciphertext)));
  let rawArchiveKey;
  let plaintext;
  let expanded;
  try {
    const privateKey = await crypto.subtle.importKey('pkcs8', rawPrivateKey, RSA, false, ['decrypt']);
    rawArchiveKey = new Uint8Array(await crypto.subtle.decrypt('RSA-OAEP', privateKey, decode(archive.wrappedKey)));
    const archiveKey = await crypto.subtle.importKey('raw', rawArchiveKey, 'AES-GCM', false, ['decrypt']);
    plaintext = new Uint8Array(await crypto.subtle.decrypt({
      name: 'AES-GCM', iv: decode(archive.iv),
      additionalData: encoder.encode(`${appId}/obsidian/v1/${keyId}/${archive.revision}`),
    }, archiveKey, decode(archive.ciphertext)));
    if (archive.encoding === 'gzip') {
      expanded = await gunzipBytes(plaintext);
      return decoder.decode(expanded);
    }
    return decoder.decode(plaintext);
  } finally {
    rawPrivateKey.fill(0);
    rawArchiveKey?.fill(0);
    plaintext?.fill(0);
    expanded?.fill(0);
  }
}

async function fetchJson(url, signal) {
  const response = await fetch(url, { cache: 'no-cache', credentials: 'omit', signal });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error('Unable to fetch encrypted data');
  return response.json();
}

// Fetch + decrypt an app's archive. `base` is the app's base URL (key + archive live there).
export async function loadArchive(rawKey, appId, base, { signal, archiveBase = base } = {}) {
  const files = APPS[appId];
  const [config, archive] = await Promise.all([
    fetchJson(new URL(files.keyFile, base), signal),
    fetchJson(new URL(files.archiveFile, archiveBase), signal),
  ]);
  if (!config) return { status: 'missing-key' };
  if (!archive) return { status: 'pending' };
  return { status: 'ready', text: await openEnvelope(rawKey, appId, config, archive), archive };
}

export function downloadJson(name, value) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(value) + '\n'], { type: 'application/json' }));
  const link = Object.assign(document.createElement('a'), { href: url, download: name });
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
