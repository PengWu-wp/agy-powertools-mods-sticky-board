import { createHash, randomUUID } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve, sep } from 'node:path';

export const PLUGIN_ID = 'agy-powertools-mods-sticky-board';
export const MAX_BOARD_BYTES = 1024 * 1024; // 1 MiB hard cap
export const VALID_COLORS = new Set(['amber', 'rose', 'emerald', 'sky', 'violet', 'slate']);
export const VALID_TAGS = new Set(['', 'blocked', 'review', 'urgent', 'done']);
export const VALID_BACKGROUNDS = new Set(['dots', 'lanes', 'quadrants']);
export const VALID_CARD_SIZES = new Set(['normal', 'compact']);
export const VALID_LANGUAGES = new Set(['auto', 'zh', 'en']);

export function defaultDataDir(home = homedir()) {
  return join(home, '.gemini', 'antigravity', 'plugin_data', PLUGIN_ID);
}

export function defaultBoardState() {
  return {
    version: 1,
    updatedAtMs: Date.now(),
    ui: {
      minimapCollapsed: false,
      minimapHeight: 108,
      backgroundMode: 'dots',
      cardSize: 'normal',
      language: 'auto',
      customLabels: {}
    },
    notes: []
  };
}

function clampCoord(value, fallback = 0.5) {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(0.02, Math.min(0.98, Math.round(num * 10000) / 10000));
}

function clampHeight(value, fallback = 108) {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(64, Math.min(260, Math.round(num)));
}

function cleanString(value, maxLen = 240) {
  if (typeof value !== 'string') return '';
  return value.replace(/\r\n/g, '\n').slice(0, maxLen);
}

function sanitizeCustomLabels(raw) {
  const out = {};
  if (!raw || typeof raw !== 'object') return out;
  const allowedKeys = new Set(['lane0', 'lane1', 'lane2', 'quad0', 'quad1', 'quad2', 'quad3']);
  for (const [k, v] of Object.entries(raw)) {
    if (!allowedKeys.has(k)) continue;
    const cleaned = cleanString(v, 40).trim();
    if (cleaned) out[k] = cleaned;
  }
  return out;
}

export function sanitizeNote(raw, index = 0) {
  if (!raw || typeof raw !== 'object') return null;
  const kind = raw.kind === 'memo' ? 'memo' : 'conversation';
  const conversationId = kind === 'conversation' ? cleanString(raw.conversationId, 160).trim() : '';
  if (kind === 'conversation' && !conversationId) return null;

  const id = cleanString(raw.id, 120).trim() || (kind === 'conversation' ? `conv:${conversationId}` : `memo:${randomUUID()}`);
  const color = VALID_COLORS.has(raw.color) ? raw.color : 'amber';
  const tag = VALID_TAGS.has(raw.tag) ? raw.tag : '';
  const defaultX = 0.12 + ((index % 4) * 0.24);
  const defaultY = 0.16 + (Math.floor(index / 4) % 3) * 0.30;

  return {
    id,
    kind,
    conversationId,
    title: cleanString(raw.title, 200).trim(),
    projectName: cleanString(raw.projectName, 120).trim(),
    memo: cleanString(raw.memo, 500),
    color,
    tag,
    x: clampCoord(raw.x, defaultX),
    y: clampCoord(raw.y, defaultY),
    zIndex: Number.isFinite(Number(raw.zIndex)) ? Math.max(1, Math.min(100000, Math.floor(Number(raw.zIndex)))) : index + 1,
    createdAtMs: Number.isFinite(Number(raw.createdAtMs)) && Number(raw.createdAtMs) > 0 ? Number(raw.createdAtMs) : Date.now(),
    lastSeenAtMs: Number.isFinite(Number(raw.lastSeenAtMs)) && Number(raw.lastSeenAtMs) > 0 ? Number(raw.lastSeenAtMs) : 0
  };
}

export function sanitizeBoardState(raw) {
  const base = defaultBoardState();
  if (!raw || typeof raw !== 'object') return base;
  const uiRaw = raw.ui && typeof raw.ui === 'object' ? raw.ui : {};
  const notesRaw = Array.isArray(raw.notes) ? raw.notes : [];
  const seenIds = new Set();
  const seenConvIds = new Set();
  const notes = [];
  for (let i = 0; i < notesRaw.length && notes.length < 120; i++) {
    const clean = sanitizeNote(notesRaw[i], i);
    if (!clean) continue;
    if (seenIds.has(clean.id)) continue;
    if (clean.kind === 'conversation' && seenConvIds.has(clean.conversationId)) continue;
    seenIds.add(clean.id);
    if (clean.conversationId) seenConvIds.add(clean.conversationId);
    notes.push(clean);
  }
  return {
    version: 1,
    updatedAtMs: Number.isFinite(Number(raw.updatedAtMs)) && Number(raw.updatedAtMs) > 0 ? Number(raw.updatedAtMs) : Date.now(),
    ui: {
      minimapCollapsed: Boolean(uiRaw.minimapCollapsed),
      minimapHeight: clampHeight(uiRaw.minimapHeight, 108),
      backgroundMode: VALID_BACKGROUNDS.has(uiRaw.backgroundMode) ? uiRaw.backgroundMode : 'dots',
      cardSize: VALID_CARD_SIZES.has(uiRaw.cardSize) ? uiRaw.cardSize : 'normal',
      language: VALID_LANGUAGES.has(uiRaw.language) ? uiRaw.language : 'auto',
      customLabels: sanitizeCustomLabels(uiRaw.customLabels)
    },
    notes
  };
}

function assertSafeDir(dirPath) {
  if (!existsSync(dirPath)) return;
  const st = lstatSync(dirPath);
  if (st.isSymbolicLink()) {
    throw new Error(`Refusing symlink data directory: ${dirPath}`);
  }
  if (!st.isDirectory()) {
    throw new Error(`Data path is not a directory: ${dirPath}`);
  }
}

function assertSafeRegularFile(filePath) {
  if (!existsSync(filePath)) return null;
  const st = lstatSync(filePath);
  if (st.isSymbolicLink()) {
    throw new Error(`Refusing symlink board file: ${filePath}`);
  }
  if (!st.isFile()) {
    throw new Error(`Board path is not a regular file: ${filePath}`);
  }
  return st;
}

export function atomicWriteJson(filePath, data) {
  const dir = dirname(filePath);
  assertSafeDir(dir);
  mkdirSync(dir, { recursive: true });
  assertSafeDir(dir);
  assertSafeRegularFile(filePath);

  const payload = JSON.stringify(data, null, 2) + '\n';
  if (Buffer.byteLength(payload, 'utf8') > MAX_BOARD_BYTES) {
    throw new Error(`Board payload exceeds ${MAX_BOARD_BYTES} bytes limit`);
  }

  const tmpPath = `${filePath}.${process.pid}.${randomUUID().slice(0, 8)}.tmp`;
  writeFileSync(tmpPath, payload, { encoding: 'utf8', mode: 0o600, flag: 'wx' });
  try {
    // Re-check target right before atomic rename
    assertSafeRegularFile(filePath);
    renameSync(tmpPath, filePath);
  } catch (err) {
    try { unlinkSync(tmpPath); } catch {}
    throw err;
  }
}

export function resolveScopedBoardPath(baseDataDir, scopeKey = 'local') {
  const key = typeof scopeKey === 'string' ? scopeKey.trim() : '';
  if (!key || key === 'local') {
    return join(baseDataDir, 'board.json');
  }
  const match = /^(ssh|wsl):(.+)$/i.exec(key);
  const kind = match ? match[1].toLowerCase() : 'remote';
  const rawHost = match ? match[2].trim() : key;
  const slug = rawHost
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^[._-]+|[._-]+$/g, '')
    .slice(0, 32) || 'host';
  const digest = createHash('sha256').update(key).digest('hex').slice(0, 12);
  const scopesDir = resolve(join(baseDataDir, 'scopes'));
  const candidate = resolve(join(scopesDir, `${kind}-${slug}-${digest}.json`));
  if (!candidate.startsWith(scopesDir + sep)) {
    throw new Error(`Invalid scope path escape: ${scopeKey}`);
  }
  return candidate;
}

export function createBoardStore(dataDir = defaultDataDir(), { filePath: customFilePath = '' } = {}) {
  const filePath = customFilePath || join(dataDir, 'board.json');
  const fileDir = dirname(filePath);
  let state = defaultBoardState();
  let corrupted = false;
  let lastError = '';

  function load() {
    corrupted = false;
    lastError = '';
    try {
      assertSafeDir(dataDir);
      if (fileDir !== dataDir) assertSafeDir(fileDir);
      const st = assertSafeRegularFile(filePath);
      if (!st) {
        state = defaultBoardState();
        return state;
      }
      if (st.size > MAX_BOARD_BYTES) {
        corrupted = true;
        lastError = `Board file exceeds ${MAX_BOARD_BYTES} bytes; preserving untouched on disk`;
        state = defaultBoardState();
        return state;
      }
      const raw = readFileSync(filePath, 'utf8');
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        corrupted = true;
        lastError = 'Board file root must be a JSON object; preserving untouched on disk';
        state = defaultBoardState();
        return state;
      }
      state = sanitizeBoardState(parsed);
      return state;
    } catch (err) {
      corrupted = true;
      lastError = err?.message || 'Failed to read board file; preserving untouched on disk';
      state = defaultBoardState();
      return state;
    }
  }

  function save(nextRaw) {
    if (corrupted) {
      throw new Error(`Read-only protection active (${lastError})`);
    }
    assertSafeDir(dataDir);
    if (fileDir !== dataDir) assertSafeDir(fileDir);
    const next = sanitizeBoardState({
      ...nextRaw,
      updatedAtMs: Date.now()
    });
    atomicWriteJson(filePath, next);
    state = next;
    return state;
  }

  load();

  return {
    filePath,
    get() {
      return state;
    },
    isCorrupted() {
      return corrupted;
    },
    getLastError() {
      return lastError;
    },
    reload() {
      return load();
    },
    save
  };
}

export function createScopedBoardStoreManager(baseDataDir = defaultDataDir()) {
  const stores = new Map();

  function normalizeScopeKey(scopeKey) {
    const raw = typeof scopeKey === 'string' ? scopeKey.trim() : '';
    return raw || 'local';
  }

  function forScope(scopeKey = 'local') {
    const key = normalizeScopeKey(scopeKey);
    let entry = stores.get(key);
    if (!entry) {
      const targetPath = resolveScopedBoardPath(baseDataDir, key);
      entry = createBoardStore(baseDataDir, { filePath: targetPath });
      stores.set(key, entry);
    }
    return entry;
  }

  return {
    baseDataDir,
    forScope,
    getDefaultStore() {
      return forScope('local');
    }
  };
}
