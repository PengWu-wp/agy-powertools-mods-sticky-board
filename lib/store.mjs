import { createHash, randomUUID } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve, sep } from 'node:path';

export const PLUGIN_ID = 'agy-powertools-mods-sticky-board';
export const MAX_BOARD_BYTES = 1024 * 1024; // 1 MiB hard cap
export const VALID_COLORS = new Set(['amber', 'rose', 'emerald', 'sky', 'violet', 'slate']);
export const VALID_TAGS = new Set(['', 'blocked', 'review', 'urgent', 'done']);
export const MAX_CUSTOM_TAGS = 16;
export const CUSTOM_TAG_ID_RE = /^custom:[a-zA-Z0-9_-]{1,32}$/;
export const VALID_BACKGROUNDS = new Set(['dots', 'lanes', 'quadrants']);
export const VALID_CARD_SIZES = new Set(['normal', 'compact']);
export const VALID_LANGUAGES = new Set(['auto', 'zh', 'en']);
export const VALID_REMOTE_KINDS = new Set(['', 'ssh', 'wsl', 'remote']);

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
      customLabels: {},
      customTags: [],
      unifiedSshNoticeSeen: false,
      migratedLegacyScopes: []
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

function sanitizeMigratedScopes(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  const seen = new Set();
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const clean = item.trim();
    if (!/^[a-z0-9._-]{1,120}\.json$/i.test(clean) || seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
    if (out.length >= 64) break;
  }
  return out;
}

function sliceChars(value, maxChars) {
  return Array.from(String(value || '')).slice(0, maxChars).join('');
}

function sanitizeCustomTags(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  const seen = new Set();
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const id = typeof item.id === 'string' ? item.id.trim() : '';
    if (!CUSTOM_TAG_ID_RE.test(id) || seen.has(id)) continue;
    const label = sliceChars(cleanString(item.label, 64).replace(/\n/g, ' ').trim(), 10).trim();
    if (!label) continue;
    const emoji = sliceChars(cleanString(item.emoji, 24).replace(/\s+/g, '').trim(), 4);
    seen.add(id);
    out.push({ id, emoji, label });
    if (out.length >= MAX_CUSTOM_TAGS) break;
  }
  return out;
}

export function sanitizeNote(raw, index = 0, allowedCustomTagIds = null) {
  if (!raw || typeof raw !== 'object') return null;
  const kind = raw.kind === 'memo' ? 'memo' : 'conversation';
  const conversationId = kind === 'conversation' ? cleanString(raw.conversationId, 240).trim() : '';
  if (kind === 'conversation' && !conversationId) return null;

  const id = cleanString(raw.id, 260).trim() || (kind === 'conversation' ? `conv:${conversationId}` : `memo:${randomUUID()}`);
  const color = VALID_COLORS.has(raw.color) ? raw.color : 'amber';
  const rawTag = typeof raw.tag === 'string' ? raw.tag.trim() : '';
  const tag = VALID_TAGS.has(rawTag)
    ? rawTag
    : (CUSTOM_TAG_ID_RE.test(rawTag) && (!allowedCustomTagIds || allowedCustomTagIds.has(rawTag)) ? rawTag : '');
  const defaultX = 0.12 + ((index % 4) * 0.24);
  const defaultY = 0.16 + (Math.floor(index / 4) % 3) * 0.30;
  const remoteKind = kind === 'conversation' && VALID_REMOTE_KINDS.has(raw.remoteKind) ? raw.remoteKind : '';
  const remoteLocationId = kind === 'conversation' ? cleanString(raw.remoteLocationId, 160).trim() : '';
  const remoteHost = kind === 'conversation' ? cleanString(raw.remoteHost, 160).trim() : '';

  return {
    id,
    kind,
    conversationId,
    title: cleanString(raw.title, 200).trim(),
    projectName: cleanString(raw.projectName, 120).trim(),
    memo: cleanString(raw.memo, 500),
    color,
    tag,
    ...(remoteKind ? { remoteKind } : {}),
    ...(remoteLocationId ? { remoteLocationId } : {}),
    ...(remoteHost ? { remoteHost } : {}),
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
  const customTags = sanitizeCustomTags(uiRaw.customTags);
  const customTagIds = new Set(customTags.map((t) => t.id));
  const notesRaw = Array.isArray(raw.notes) ? raw.notes : [];
  const seenIds = new Set();
  const seenConvIds = new Set();
  const notes = [];
  for (let i = 0; i < notesRaw.length && notes.length < 120; i++) {
    const clean = sanitizeNote(notesRaw[i], i, customTagIds);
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
      customLabels: sanitizeCustomLabels(uiRaw.customLabels),
      customTags,
      unifiedSshNoticeSeen: Boolean(uiRaw.unifiedSshNoticeSeen),
      migratedLegacyScopes: sanitizeMigratedScopes(uiRaw.migratedLegacyScopes)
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

export function parseLegacyScopeFilename(fileName = '') {
  const m = /^(ssh|wsl|remote)-(.+)-([0-9a-f]{12})\.json$/i.exec(String(fileName || '').trim());
  if (!m) return null;
  return {
    fileName: String(fileName).trim(),
    kind: m[1].toLowerCase(),
    host: m[2].trim(),
    digest: m[3].toLowerCase()
  };
}

export function createBoardStore(dataDir = defaultDataDir(), { filePath: customFilePath = '', scopeMeta = null } = {}) {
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
    const toWrite = scopeMeta && scopeMeta.scopeKey && scopeMeta.scopeKey !== 'local'
      ? { ...next, scopeMeta }
      : next;
    atomicWriteJson(filePath, toWrite);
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

  function parseScopeMeta(scopeKey) {
    const key = normalizeScopeKey(scopeKey);
    if (key === 'local') return null;
    const match = /^(ssh|wsl):(.+)$/i.exec(key);
    return {
      scopeKey: key,
      kind: match ? match[1].toLowerCase() : 'remote',
      host: match ? match[2].trim() : key
    };
  }

  function forScope(scopeKey = 'local') {
    const key = normalizeScopeKey(scopeKey);
    let entry = stores.get(key);
    if (!entry) {
      const targetPath = resolveScopedBoardPath(baseDataDir, key);
      entry = createBoardStore(baseDataDir, { filePath: targetPath, scopeMeta: parseScopeMeta(key) });
      stores.set(key, entry);
    }
    return entry;
  }

  function listLegacyScopes() {
    const scopesDir = resolve(join(baseDataDir, 'scopes'));
    try {
      assertSafeDir(baseDataDir);
      if (!existsSync(scopesDir)) return [];
      assertSafeDir(scopesDir);
      const entries = readdirSync(scopesDir);
      const out = [];
      for (const name of entries) {
        const metaFromName = parseLegacyScopeFilename(name);
        if (!metaFromName) continue;
        const fullPath = resolve(join(scopesDir, name));
        if (!fullPath.startsWith(scopesDir + sep)) continue;
        try {
          const st = assertSafeRegularFile(fullPath);
          if (!st || st.size > MAX_BOARD_BYTES) continue;
          const parsed = JSON.parse(readFileSync(fullPath, 'utf8'));
          if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) continue;
          const clean = sanitizeBoardState(parsed);
          if (!clean.notes.length) continue;
          const savedMeta = parsed.scopeMeta && typeof parsed.scopeMeta === 'object' ? parsed.scopeMeta : null;
          const kind = VALID_REMOTE_KINDS.has(savedMeta?.kind) && savedMeta.kind ? savedMeta.kind : metaFromName.kind;
          const host = cleanString(savedMeta?.host || metaFromName.host, 160).trim() || metaFromName.host;
          const scopeKey = cleanString(savedMeta?.scopeKey || `${kind}:${host}`, 180).trim();
          out.push({
            fileName: name,
            scopeKey,
            kind,
            host,
            updatedAtMs: clean.updatedAtMs,
            noteCount: clean.notes.length,
            notes: clean.notes
          });
        } catch {}
      }
      out.sort((a, b) => (b.updatedAtMs || 0) - (a.updatedAtMs || 0) || a.host.localeCompare(b.host));
      return out;
    } catch {
      return [];
    }
  }

  return {
    baseDataDir,
    forScope,
    listLegacyScopes,
    getDefaultStore() {
      return forScope('local');
    }
  };
}
