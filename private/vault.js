const VERSION = 1;
const PBKDF2_ITERATIONS = 600000;
export const MIN_PASSWORD_LENGTH = 12;
export const MAX_VAULT_LENGTH = 3500000;
const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true });

export const random = (length) => crypto.getRandomValues(new Uint8Array(length));

export function encode(bytes) {
  const parts = [];
  for (let i = 0; i < bytes.length; i += 16384) {
    parts.push(String.fromCharCode(...bytes.subarray(i, i + 16384)));
  }
  return btoa(parts.join('')).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

export function decode(value) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]+$/.test(value)) throw new Error('Invalid encoding');
  const bytes = atob(value.replaceAll('-', '+').replaceAll('_', '/'));
  const out = new Uint8Array(bytes.length);
  for (let i = 0; i < bytes.length; i += 1) out[i] = bytes.charCodeAt(i);
  return out;
}

async function importKey(bytes) {
  if (bytes.length !== 32) throw new Error('Invalid key');
  return crypto.subtle.importKey('raw', bytes, 'AES-GCM', false, ['encrypt', 'decrypt']);
}

async function passwordKey(username, password, salt) {
  const material = await crypto.subtle.importKey('raw', encoder.encode(JSON.stringify([
    username.normalize('NFC').trim(), password,
  ])), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({
    name: 'PBKDF2', hash: 'SHA-256', iterations: PBKDF2_ITERATIONS, salt,
  }, material, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

function aesOptions(iv, purpose) {
  return { name: 'AES-GCM', iv, additionalData: encoder.encode('jonathan-private-v1/' + purpose), tagLength: 128 };
}

async function seal(key, data, purpose) {
  const iv = random(12);
  const ciphertext = await crypto.subtle.encrypt(aesOptions(iv, purpose), key, data);
  return { iv: encode(iv), ciphertext: encode(new Uint8Array(ciphertext)) };
}

async function open(key, box, purpose) {
  return new Uint8Array(await crypto.subtle.decrypt(aesOptions(decode(box.iv), purpose), key, decode(box.ciphertext)));
}

function checkBox(box, expectedLength) {
  if (decode(box?.iv).length !== 12) throw new Error('Invalid IV');
  const length = decode(box.ciphertext).length;
  if (expectedLength === undefined ? length < 17 : length !== expectedLength) throw new Error('Invalid ciphertext');
}

export function parseVault(text) {
  if (text.length > MAX_VAULT_LENGTH) throw new Error('Vault too large');
  const vault = JSON.parse(text);
  if (vault.version !== VERSION || decode(vault.password?.salt).length !== 16) throw new Error('Invalid vault');
  checkBox(vault.password.box, 48);
  checkBox(vault.content);
  if (vault.passkey) {
    if (decode(vault.passkey.salt).length !== 32 || decode(vault.passkey.id).length > 1024) throw new Error('Invalid passkey');
    checkBox(vault.passkey.box, 48);
  }
  return vault;
}

export async function createVault(username, password, data) {
  if (username.trim().length < 2 || username.trim().length > 48 ||
      password.length < MIN_PASSWORD_LENGTH || password.length > 128) throw new Error('Invalid credentials');
  const salt = random(16);
  const rawKey = random(32);
  try {
    return {
      version: VERSION,
      password: { salt: encode(salt), box: await seal(await passwordKey(username, password, salt), rawKey, 'password') },
      content: await seal(await importKey(rawKey), encoder.encode(JSON.stringify(data)), 'content'),
    };
  } finally {
    rawKey.fill(0);
  }
}

async function unlockContent(vault, rawKey) {
  try {
    const contents = JSON.parse(decoder.decode(await open(await importKey(rawKey), vault.content, 'content')));
    if (!Array.isArray(contents.apps) || !Array.isArray(contents.articles) ||
        typeof contents.name !== 'string') throw new Error('Invalid vault contents');
    for (const app of contents.apps) {
      if (typeof app.title !== 'string' || new URL(app.href).protocol !== 'https:') throw new Error('Invalid application');
    }
    for (const article of contents.articles) {
      if (typeof article.title !== 'string' || typeof article.body !== 'string') throw new Error('Invalid article');
    }
    return { contents, rawKey };
  } catch (error) {
    rawKey.fill(0);
    throw error;
  }
}

export async function verifyContentKey(vault, rawKey) {
  try {
    await open(await importKey(rawKey), vault.content, 'content');
    return true;
  } catch {
    return false;
  }
}

export function unlockWithContentKey(vault, rawKey) {
  return unlockContent(vault, rawKey);
}

export async function unlockPassword(vault, username, password) {
  const key = await passwordKey(username, password, decode(vault.password.salt));
  return unlockContent(vault, await open(key, vault.password.box, 'password'));
}

export async function changePassword(vault, username, currentPassword, newPassword) {
  if (newPassword.length < MIN_PASSWORD_LENGTH || newPassword.length > 128) throw new Error('Invalid password length');
  const current = await passwordKey(username, currentPassword, decode(vault.password.salt));
  const rawKey = await open(current, vault.password.box, 'password');
  try {
    const salt = random(16);
    const replacement = await passwordKey(username, newPassword, salt);
    return { ...vault, password: { salt: encode(salt), box: await seal(replacement, rawKey, 'password') } };
  } finally {
    rawKey.fill(0);
  }
}

export async function addPasskey(vault, rawKey, id, salt, output) {
  const box = await seal(await importKey(output), rawKey, 'passkey');
  return { ...vault, passkey: { id, salt: encode(salt), box } };
}

export function removePasskey(vault) {
  const { passkey, ...passwordVault } = vault;
  return passwordVault;
}

export async function unlockPasskey(vault, output) {
  return unlockContent(vault, await open(await importKey(output), vault.passkey.box, 'passkey'));
}
