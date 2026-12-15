// Shared Family SQLite (sql.js WASM) + Conflict-Free GitHub (meta_family) Sync Engine.
// Used by Family Finance, Family Storage, and Little Orbit.
//
// Design guarantees:
// 1. Z and S write to separate per-user JSONL shards (zero merge conflicts on concurrent mobile edits).
// 2. IndexedDB caches file contents by SHA/path so mobile PWAs open instantaneously and sync delta in background.
// 3. Real SQLite (sql.js WASM vendored at /family/vendor/) hydrates live views, SQL queries, and .sqlite export.

import { FAMILY_OWNER, FAMILY_REPO } from './write-token.js?v=1';

const CACHE_DB_NAME = 'jz-family-meta-cache-v1';
const API_BASE = `https://api.github.com/repos/${FAMILY_OWNER}/${FAMILY_REPO}/contents`;
const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8');

let sqlJsPromise = null;

function toBase64Utf8(str) {
  const bytes = encoder.encode(str);
  let bin = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}

function fromBase64Utf8(b64) {
  const clean = String(b64 || '').replace(/\s+/g, '');
  const bin = atob(clean);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
  return decoder.decode(bytes);
}

// ============================================================================
// IndexedDB local cache for meta_family files
// ============================================================================

let cacheDbPromise = null;

function openCacheDb() {
  if (cacheDbPromise) return cacheDbPromise;
  cacheDbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(CACHE_DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('files')) db.createObjectStore('files', { keyPath: 'path' });
      if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta', { keyPath: 'key' });
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onversionchange = () => {
        db.close();
        cacheDbPromise = null;
      };
      db.onclose = () => {
        cacheDbPromise = null;
      };
      resolve(db);
    };
    req.onerror = () => {
      cacheDbPromise = null;
      reject(req.error);
    };
  });
  return cacheDbPromise;
}

async function idbGet(storeName, key) {
  try {
    const db = await openCacheDb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, 'readonly');
      const req = tx.objectStore(storeName).get(key);
      req.onsuccess = () => resolve(req.result ?? null);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return null;
  }
}

async function idbPut(storeName, value) {
  try {
    const db = await openCacheDb();
    await new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, 'readwrite');
      tx.objectStore(storeName).put(value);
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error);
    });
  } catch {
    // Cache failure is non-fatal.
  }
}

async function idbGetByPrefix(prefix) {
  try {
    const db = await openCacheDb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction('files', 'readonly');
      const req = tx.objectStore('files').getAll();
      req.onsuccess = () => resolve((req.result || []).filter((item) => item.path.startsWith(prefix)));
      req.onerror = () => reject(req.error);
    });
  } catch {
    return [];
  }
}

// ============================================================================
// Vendored SQLite WASM loader (/family/vendor/sql-wasm.js + .wasm)
// ============================================================================

export async function loadSqlJs() {
  if (sqlJsPromise) return sqlJsPromise;
  sqlJsPromise = new Promise((resolve, reject) => {
    const boot = () => {
      if (typeof window.initSqlJs !== 'function') {
        reject(new Error('SQLite WASM 运行时加载失败'));
        return;
      }
      window.initSqlJs({ locateFile: () => '/family/vendor/sql-wasm.wasm' })
        .then(resolve)
        .catch(reject);
    };
    if (typeof window.initSqlJs === 'function') {
      boot();
      return;
    }
    const script = document.createElement('script');
    script.src = '/family/vendor/sql-wasm.js';
    script.async = true;
    script.onload = boot;
    script.onerror = () => reject(new Error('无法加载本地 SQLite 引擎 (/family/vendor/sql-wasm.js)'));
    document.head.appendChild(script);
  });
  return sqlJsPromise;
}

// ============================================================================
// JSONL & LWW helpers (identical semantics to meta_family/.github/scripts/build_sqlite.py)
// ============================================================================

export function parseJsonl(text, sourceName = '') {
  const out = [];
  const lines = String(text || '').split('\n');
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i].trim();
    if (!line) continue;
    const obj = JSON.parse(line);
    out.push({ ...obj, _source: sourceName, _line: i + 1 });
  }
  return out;
}

export function serializeJsonl(records) {
  return records
    .map((r) => {
      const clean = { ...r };
      delete clean._source;
      delete clean._line;
      return JSON.stringify(clean);
    })
    .join('\n') + (records.length ? '\n' : '');
}

export function sortEvents(events) {
  return [...events].sort((a, b) => {
    const ta = a.updated_at || '';
    const tb = b.updated_at || '';
    if (ta !== tb) return ta < tb ? -1 : 1;
    const sa = a._source || '';
    const sb = b._source || '';
    if (sa !== sb) return sa < sb ? -1 : 1;
    return (a._line || 0) - (b._line || 0);
  });
}

export function compactUserShard(existingRecords, newRecords, keyFn = (r) => `${r.entity || 'tx'}:${r.id}`) {
  const map = new Map();
  for (const r of [...existingRecords, ...newRecords]) {
    const k = keyFn(r);
    const prev = map.get(k);
    if (!prev || (r.updated_at || '') >= (prev.updated_at || '')) {
      map.set(k, r);
    }
  }
  return sortEvents([...map.values()]);
}

// ============================================================================
// GitHub Contents API client for meta_family
// ============================================================================

export class FamilyGitHubStore {
  constructor(pat, member) {
    this.pat = pat;
    this.member = member;
  }

  headers(extra = {}) {
    return {
      Authorization: `Bearer ${this.pat}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      ...extra,
    };
  }

  async listDir(dirPath) {
    const url = `${API_BASE}/${dirPath}?ref=main&_=${Date.now()}`;
    const res = await fetch(url, { headers: this.headers(), cache: 'no-store', credentials: 'omit' });
    if (res.status === 404) return [];
    if (!res.ok) throw new Error(`读取目录 ${dirPath} 失败（HTTP ${res.status}）`);
    const data = await res.json();
    return Array.isArray(data) ? data : [];
  }

  async readFile(filePath, { knownSha = null } = {}) {
    const cached = await idbGet('files', filePath);
    if (knownSha && cached && cached.sha === knownSha) {
      return { path: filePath, sha: cached.sha, text: cached.text, fromCache: true };
    }
    const url = `${API_BASE}/${filePath}?ref=main&_=${Date.now()}`;
    const res = await fetch(url, { headers: this.headers(), cache: 'no-store', credentials: 'omit' });
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`读取 ${filePath} 失败（HTTP ${res.status}）`);
    const data = await res.json();
    const text = fromBase64Utf8(data.content || '');
    await idbPut('files', { path: filePath, sha: data.sha, text, updatedAt: Date.now() });
    return { path: filePath, sha: data.sha, text, fromCache: false };
  }

  async readCachedPrefix(prefix) {
    return idbGetByPrefix(prefix);
  }

  async writeFile(filePath, text, message, sha = null) {
    const url = `${API_BASE}/${filePath}`;
    const body = {
      message,
      content: toBase64Utf8(text),
      branch: 'main',
      ...(sha ? { sha } : {}),
    };
    const res = await fetch(url, {
      method: 'PUT',
      headers: this.headers({ 'Content-Type': 'application/json' }),
      credentials: 'omit',
      body: JSON.stringify(body),
    });
    if (res.status === 409 || res.status === 422) {
      const err = new Error('CONFLICT');
      err.code = 'CONFLICT';
      throw err;
    }
    if (!res.ok) {
      const detail = await res.text().catch(() => '');
      throw new Error(`写入 ${filePath} 失败（HTTP ${res.status}）${detail ? `: ${detail.slice(0, 120)}` : ''}`);
    }
    const data = await res.json();
    const nextSha = data.content?.sha || null;
    if (nextSha) {
      await idbPut('files', { path: filePath, sha: nextSha, text, updatedAt: Date.now() });
    }
    return { sha: nextSha };
  }

  // Conflict-free append/upsert to current member's shard file with automatic retry on same-user multi-tab race
  async upsertShardEvents(filePath, newEvents, commitMessage, keyFn) {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const remote = await this.readFile(filePath);
      const existing = remote ? parseJsonl(remote.text, filePath) : [];
      const merged = compactUserShard(existing, newEvents, keyFn);
      const nextText = serializeJsonl(merged);
      try {
        return await this.writeFile(filePath, nextText, commitMessage, remote?.sha ?? null);
      } catch (err) {
        if (err.code === 'CONFLICT' && attempt < 2) continue;
        throw err;
      }
    }
    throw new Error(`写入 ${filePath} 重试失败，请刷新后重试。`);
  }

  // Optimistic read-modify-write for shared config.json (e.g. accounts / categories / budgets)
  async updateJson(filePath, updaterFn, commitMessage) {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const remote = await this.readFile(filePath);
      const current = remote ? JSON.parse(remote.text) : {};
      const next = await updaterFn(current);
      const nextText = JSON.stringify(next, null, 2) + '\n';
      try {
        await this.writeFile(filePath, nextText, commitMessage, remote?.sha ?? null);
        return next;
      } catch (err) {
        if (err.code === 'CONFLICT' && attempt < 2) continue;
        throw err;
      }
    }
    throw new Error(`更新 ${filePath} 发生并发冲突，请重试。`);
  }

  async loadDomainShards(dirPath) {
    const entries = await this.listDir(dirPath);
    const jsonlEntries = entries.filter((e) => e.type === 'file' && e.name.endsWith('.jsonl'));
    const loaded = await Promise.all(
      jsonlEntries.map((e) => this.readFile(e.path, { knownSha: e.sha })),
    );
    const events = [];
    for (const file of loaded) {
      if (!file) continue;
      events.push(...parseJsonl(file.text, file.path));
    }
    return sortEvents(events);
  }
}

// ============================================================================
// In-Browser SQLite Schema & Hydration Helpers
// ============================================================================

export const FINANCE_SCHEMA_SQL = `
CREATE TABLE fin_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE TABLE fin_accounts (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, owner TEXT NOT NULL,
  account_type TEXT NOT NULL, currency TEXT NOT NULL DEFAULT 'SGD',
  sort_order INTEGER NOT NULL DEFAULT 0, archived INTEGER NOT NULL DEFAULT 0,
  notes TEXT NOT NULL DEFAULT '', updated_at TEXT NOT NULL
);
CREATE TABLE fin_categories (
  id TEXT PRIMARY KEY, kind TEXT NOT NULL, group_name TEXT NOT NULL,
  name TEXT NOT NULL, sort_order INTEGER NOT NULL DEFAULT 0,
  archived INTEGER NOT NULL DEFAULT 0, updated_at TEXT NOT NULL
);
CREATE TABLE fin_transactions (
  id TEXT PRIMARY KEY, tx_date TEXT NOT NULL, tx_time TEXT NOT NULL DEFAULT '00:00',
  kind TEXT NOT NULL, category_id TEXT, account_id TEXT NOT NULL, to_account_id TEXT,
  amount REAL NOT NULL, currency TEXT NOT NULL, fx_rate_to_sgd REAL, to_amount REAL, to_currency TEXT,
  note TEXT NOT NULL DEFAULT '', created_by TEXT NOT NULL,
  include_in_stats INTEGER NOT NULL DEFAULT 1, include_in_budget INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL, updated_by TEXT NOT NULL
);
CREATE INDEX idx_fin_tx_date ON fin_transactions(tx_date DESC, tx_time DESC, id DESC);
CREATE INDEX idx_fin_tx_account ON fin_transactions(account_id, tx_date DESC);
CREATE INDEX idx_fin_tx_to_account ON fin_transactions(to_account_id, tx_date DESC);
CREATE INDEX idx_fin_tx_category ON fin_transactions(category_id);
CREATE TABLE fin_fx_rates (currency TEXT PRIMARY KEY, to_sgd REAL NOT NULL, updated_at TEXT NOT NULL);
CREATE TABLE fin_budgets (
  id TEXT PRIMARY KEY, year_month TEXT NOT NULL, scope_type TEXT NOT NULL,
  scope_key TEXT NOT NULL, amount_sgd REAL NOT NULL, updated_at TEXT NOT NULL
);
CREATE TABLE fin_recurring (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, kind TEXT NOT NULL, category_id TEXT,
  account_id TEXT NOT NULL, to_account_id TEXT, amount REAL NOT NULL, currency TEXT NOT NULL,
  to_amount REAL, to_currency TEXT, day_of_month INTEGER NOT NULL DEFAULT 1,
  note TEXT NOT NULL DEFAULT '', enabled INTEGER NOT NULL DEFAULT 1,
  sort_order INTEGER NOT NULL DEFAULT 0, updated_at TEXT NOT NULL
);
CREATE VIEW v_fin_account_balances AS
WITH latest_cp AS (
  SELECT account_id, amount AS cp_amount, tx_date AS cp_date, tx_time AS cp_time, id AS cp_id,
    ROW_NUMBER() OVER (PARTITION BY account_id ORDER BY tx_date DESC, tx_time DESC, updated_at DESC, id DESC) AS rn
  FROM fin_transactions WHERE kind = 'balance_update'
),
cp AS (SELECT account_id, cp_amount, cp_date, cp_time, cp_id FROM latest_cp WHERE rn = 1),
deltas AS (
  SELECT a.id AS account_id,
    COALESCE(SUM(CASE
      WHEN t.kind = 'income' AND t.account_id = a.id THEN t.amount
      WHEN t.kind = 'expense' AND t.account_id = a.id THEN -t.amount
      WHEN t.kind = 'transfer' AND t.account_id = a.id THEN -t.amount
      WHEN t.kind = 'transfer' AND t.to_account_id = a.id THEN COALESCE(t.to_amount, t.amount)
      ELSE 0 END), 0) AS delta_amount
  FROM fin_accounts a
  LEFT JOIN cp ON cp.account_id = a.id
  LEFT JOIN fin_transactions t ON t.kind IN ('income','expense','transfer')
    AND (t.account_id = a.id OR t.to_account_id = a.id)
    AND (cp.cp_date IS NULL OR t.tx_date > cp.cp_date
      OR (t.tx_date = cp.cp_date AND t.tx_time > cp.cp_time)
      OR (t.tx_date = cp.cp_date AND t.tx_time = cp.cp_time AND t.id > cp.cp_id))
  GROUP BY a.id
)
SELECT a.id, a.name, a.owner, a.account_type, a.currency, a.sort_order, a.archived,
  ROUND(COALESCE(cp.cp_amount, 0) + COALESCE(d.delta_amount, 0), 2) AS balance,
  COALESCE(fx.to_sgd, 1.0) AS to_sgd,
  ROUND((COALESCE(cp.cp_amount, 0) + COALESCE(d.delta_amount, 0)) * COALESCE(fx.to_sgd, 1.0), 2) AS balance_sgd,
  cp.cp_date AS last_calibrated_date
FROM fin_accounts a
LEFT JOIN cp ON cp.account_id = a.id
LEFT JOIN deltas d ON d.account_id = a.id
LEFT JOIN fin_fx_rates fx ON fx.currency = a.currency;

CREATE VIEW v_fin_monthly_summary AS
SELECT substr(t.tx_date, 1, 7) AS year_month,
  ROUND(SUM(CASE WHEN t.kind = 'income' THEN t.amount * COALESCE(t.fx_rate_to_sgd, fx.to_sgd, 1.0) ELSE 0 END), 2) AS income_sgd,
  ROUND(SUM(CASE WHEN t.kind = 'expense' THEN t.amount * COALESCE(t.fx_rate_to_sgd, fx.to_sgd, 1.0) ELSE 0 END), 2) AS expense_sgd,
  ROUND(
    SUM(CASE WHEN t.kind = 'income' THEN t.amount * COALESCE(t.fx_rate_to_sgd, fx.to_sgd, 1.0) ELSE 0 END) -
    SUM(CASE WHEN t.kind = 'expense' THEN t.amount * COALESCE(t.fx_rate_to_sgd, fx.to_sgd, 1.0) ELSE 0 END), 2
  ) AS net_sgd,
  COUNT(*) AS tx_count
FROM fin_transactions t
LEFT JOIN fin_fx_rates fx ON fx.currency = t.currency
WHERE t.kind IN ('income', 'expense') AND t.include_in_stats = 1
GROUP BY substr(t.tx_date, 1, 7)
ORDER BY year_month DESC;
`;

export const STORAGE_SCHEMA_SQL = `
CREATE TABLE storage_categories (name TEXT PRIMARY KEY, sort_order INTEGER NOT NULL DEFAULT 0);
CREATE TABLE storage_items (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, category TEXT NOT NULL,
  stock REAL NOT NULL DEFAULT 0, stock_note TEXT NOT NULL DEFAULT '',
  opened REAL NOT NULL DEFAULT 0, opened_note TEXT NOT NULL DEFAULT '',
  unit TEXT NOT NULL DEFAULT '', low_threshold REAL NOT NULL DEFAULT 1,
  note TEXT NOT NULL DEFAULT '', updated_at TEXT NOT NULL, updated_by TEXT NOT NULL
);
CREATE INDEX idx_storage_category ON storage_items(category);
`;

export const ORBIT_SCHEMA_SQL = `
CREATE TABLE orbit_profile (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE TABLE orbit_tasks (
  id TEXT PRIMARY KEY, title TEXT NOT NULL, mode TEXT NOT NULL, category TEXT NOT NULL,
  target_date TEXT NOT NULL DEFAULT '', repeat_cycle TEXT NOT NULL DEFAULT '',
  stage TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT '待办',
  last_completed TEXT NOT NULL DEFAULT '', note TEXT NOT NULL DEFAULT '', updated_at TEXT NOT NULL
);
CREATE TABLE orbit_measurements (
  id TEXT PRIMARY KEY, record_date TEXT NOT NULL, height_cm REAL, weight_kg REAL,
  note TEXT NOT NULL DEFAULT '', updated_at TEXT NOT NULL
);
CREATE TABLE orbit_medical (
  id TEXT PRIMARY KEY, record_date TEXT NOT NULL, record_type TEXT NOT NULL,
  item TEXT NOT NULL, clinic TEXT NOT NULL DEFAULT '', note TEXT NOT NULL DEFAULT '', updated_at TEXT NOT NULL
);
CREATE TABLE orbit_journal (
  id TEXT PRIMARY KEY, record_date TEXT NOT NULL, entry_type TEXT NOT NULL,
  title TEXT NOT NULL, content TEXT NOT NULL DEFAULT '', updated_at TEXT NOT NULL
);
CREATE TABLE orbit_education_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE TABLE orbit_schools (
  id TEXT PRIMARY KEY, city TEXT NOT NULL, name TEXT NOT NULL, school_type TEXT NOT NULL DEFAULT '',
  stage TEXT NOT NULL DEFAULT '', area TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT '', updated_at TEXT NOT NULL
);
`;

export function queryRows(db, sql, params = []) {
  const stmt = db.prepare(sql);
  try {
    if (params.length) stmt.bind(params);
    const rows = [];
    while (stmt.step()) rows.push(stmt.getAsObject());
    return rows;
  } finally {
    stmt.free();
  }
}

function runBatch(db, sql, rows) {
  if (!rows.length) return;
  const stmt = db.prepare(sql);
  try {
    for (let i = 0; i < rows.length; i += 1) {
      stmt.run(rows[i]);
    }
  } finally {
    stmt.free();
  }
}

export function hydrateFinanceDb(SQL, config, events) {
  const db = new SQL.Database();
  db.run(FINANCE_SCHEMA_SQL);
  const ts = config?.updated_at || new Date().toISOString();

  const live = new Map();
  for (const ev of sortEvents(events || [])) {
    if (!ev?.id) continue;
    if (ev.op === 'delete') live.delete(ev.id);
    else live.set(ev.id, ev);
  }

  db.run('BEGIN TRANSACTION');
  try {
    runBatch(
      db,
      'INSERT OR REPLACE INTO fin_meta VALUES (?, ?, ?)',
      Object.entries(config?.meta || {}).map(([k, v]) => [k, typeof v === 'string' ? v : JSON.stringify(v), ts]),
    );
    runBatch(
      db,
      'INSERT OR REPLACE INTO fin_fx_rates VALUES (?, ?, ?)',
      (config?.fx_rates || []).map((fx) => [fx.currency, Number(fx.to_sgd), fx.updated_at || ts]),
    );
    runBatch(
      db,
      'INSERT OR REPLACE INTO fin_accounts VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      (config?.accounts || []).map((a) => [
        a.id, a.name, a.owner, a.account_type, a.currency || 'SGD',
        Number(a.sort_order || 0), Number(a.archived || 0), a.notes || '', a.updated_at || ts,
      ]),
    );
    runBatch(
      db,
      'INSERT OR REPLACE INTO fin_categories VALUES (?, ?, ?, ?, ?, ?, ?)',
      (config?.categories || []).map((c) => [
        c.id, c.kind, c.group_name, c.name, Number(c.sort_order || 0), Number(c.archived || 0), c.updated_at || ts,
      ]),
    );
    runBatch(
      db,
      'INSERT OR REPLACE INTO fin_budgets VALUES (?, ?, ?, ?, ?, ?)',
      (config?.budgets || []).map((b) => [
        b.id, b.year_month, b.scope_type, b.scope_key, Number(b.amount_sgd), b.updated_at || ts,
      ]),
    );
    runBatch(
      db,
      'INSERT OR REPLACE INTO fin_recurring VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      (config?.recurring || []).map((r) => [
        r.id, r.name, r.kind, r.category_id || null, r.account_id, r.to_account_id || null,
        Number(r.amount), r.currency || 'SGD', r.to_amount != null ? Number(r.to_amount) : null,
        r.to_currency || null, Number(r.day_of_month || 1), r.note || '',
        Number(r.enabled ?? 1), Number(r.sort_order || 0), r.updated_at || ts,
      ]),
    );
    runBatch(
      db,
      'INSERT OR REPLACE INTO fin_transactions VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [...live.values()].map((tx) => [
        tx.id, tx.tx_date, tx.tx_time || '00:00', tx.kind, tx.category_id || null,
        tx.account_id, tx.to_account_id || null, Number(tx.amount), tx.currency,
        tx.fx_rate_to_sgd != null ? Number(tx.fx_rate_to_sgd) : null,
        tx.to_amount != null ? Number(tx.to_amount) : null, tx.to_currency || null,
        tx.note || '', tx.created_by || tx.updated_by || 'Z',
        Number(tx.include_in_stats ?? 1), Number(tx.include_in_budget ?? 1),
        tx.updated_at, tx.updated_by || tx.created_by || 'Z',
      ]),
    );
    db.run('COMMIT');
  } catch (err) {
    db.run('ROLLBACK');
    throw err;
  }
  return db;
}

export function hydrateStorageDb(SQL, config, events) {
  const db = new SQL.Database();
  db.run(STORAGE_SCHEMA_SQL);
  let categories = [...(config?.categories || [])];
  const items = new Map();
  for (const ev of sortEvents(events || [])) {
    if (ev.entity === 'categories' && ev.op !== 'delete') {
      categories = [...(ev.data?.categories || [])];
    } else if (ev.entity === 'item' && ev.id) {
      if (ev.op === 'delete') items.delete(ev.id);
      else items.set(ev.id, { ...(ev.data || {}), id: ev.id, updated_at: ev.updated_at || '', updated_by: ev.updated_by || 'Z' });
    }
  }
  db.run('BEGIN TRANSACTION');
  try {
    runBatch(
      db,
      'INSERT OR REPLACE INTO storage_categories VALUES (?, ?)',
      categories.map((name, idx) => [name, idx + 1]),
    );
    runBatch(
      db,
      'INSERT OR REPLACE INTO storage_items VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [...items.values()].map((it) => [
        it.id, it.name || '', it.category || '', Number(it.stock || 0), it.stock_note || '',
        Number(it.opened || 0), it.opened_note || '', it.unit || '',
        Number(it.low_threshold ?? 1), it.note || '', it.updated_at || '', it.updated_by || 'Z',
      ]),
    );
    db.run('COMMIT');
  } catch (err) {
    db.run('ROLLBACK');
    throw err;
  }
  return db;
}

export function hydrateOrbitDb(SQL, events) {
  const db = new SQL.Database();
  db.run(ORBIT_SCHEMA_SQL);
  const buckets = {
    profile: new Map(), task: new Map(), measurement: new Map(),
    medical: new Map(), journal: new Map(), education_meta: new Map(), school: new Map(),
  };
  for (const ev of sortEvents(events || [])) {
    const bucket = buckets[ev.entity];
    if (!bucket || !ev.id) continue;
    if (ev.op === 'delete') bucket.delete(ev.id);
    else bucket.set(ev.id, { ...(ev.data || {}), id: ev.id, updated_at: ev.updated_at || '' });
  }
  db.run('BEGIN TRANSACTION');
  try {
    runBatch(
      db,
      'INSERT OR REPLACE INTO orbit_profile VALUES (?, ?, ?)',
      [...buckets.profile].map(([k, row]) => [k, String(row.value ?? ''), row.updated_at]),
    );
    runBatch(
      db,
      'INSERT OR REPLACE INTO orbit_tasks VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [...buckets.task.values()].map((row) => [
        row.id, row.title || '', row.mode || '一次性', row.category || '', row.target_date || '',
        row.repeat_cycle || '', row.stage || '', row.status || '待办', row.last_completed || '',
        row.note || '', row.updated_at,
      ]),
    );
    runBatch(
      db,
      'INSERT OR REPLACE INTO orbit_measurements VALUES (?, ?, ?, ?, ?, ?)',
      [...buckets.measurement.values()].map((row) => [
        row.id, row.record_date || '',
        row.height_cm != null && row.height_cm !== '' ? Number(row.height_cm) : null,
        row.weight_kg != null && row.weight_kg !== '' ? Number(row.weight_kg) : null,
        row.note || '', row.updated_at,
      ]),
    );
    runBatch(
      db,
      'INSERT OR REPLACE INTO orbit_medical VALUES (?, ?, ?, ?, ?, ?, ?)',
      [...buckets.medical.values()].map((row) => [
        row.id, row.record_date || '', row.record_type || '', row.item || '',
        row.clinic || '', row.note || '', row.updated_at,
      ]),
    );
    runBatch(
      db,
      'INSERT OR REPLACE INTO orbit_journal VALUES (?, ?, ?, ?, ?, ?)',
      [...buckets.journal.values()].map((row) => [
        row.id, row.record_date || '', row.entry_type || '里程碑',
        row.title || '', row.content || '', row.updated_at,
      ]),
    );
    runBatch(
      db,
      'INSERT OR REPLACE INTO orbit_education_meta VALUES (?, ?, ?)',
      [...buckets.education_meta].map(([k, row]) => [k, String(row.value ?? ''), row.updated_at]),
    );
    runBatch(
      db,
      'INSERT OR REPLACE INTO orbit_schools VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [...buckets.school.values()].map((row) => [
        row.id, row.city || '', row.name || '', row.school_type || '', row.stage || '',
        row.area || '', row.status || '', row.note || '', row.updated_at,
      ]),
    );
    db.run('COMMIT');
  } catch (err) {
    db.run('ROLLBACK');
    throw err;
  }
  return db;
}
