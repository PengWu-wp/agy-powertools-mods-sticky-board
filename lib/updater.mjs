import { createHash, randomBytes } from 'node:crypto';
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync
} from 'node:fs';
import { request as httpsRequest } from 'node:https';
import { connect as netConnect } from 'node:net';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { connect as tlsConnect } from 'node:tls';
import { gunzipSync, gzipSync } from 'node:zlib';

export const PLUGIN_ID = 'agy-powertools-mods-sticky-board';
export const REPO_OWNER = 'PengWu-wp';
export const REPO_NAME = 'agy-powertools-mods-sticky-board';
export const GITHUB_REPO_URL = `https://github.com/${REPO_OWNER}/${REPO_NAME}`;
export const RELEASES_URL = `${GITHUB_REPO_URL}/releases`;

export const ALLOWED_BUNDLE_FILES = Object.freeze([
  'plugin.json',
  'package.json',
  'LICENSE',
  'README.md',
  'README_EN.md',
  'install.sh',
  'uninstall.sh',
  'install.ps1',
  'uninstall.ps1',
  'docs/INSTALL_AGENT.md',
  'lib/store.mjs',
  'lib/cdp-host.mjs',
  'lib/updater.mjs',
  'lib/renderer.js',
  'scripts/install.mjs',
  'scripts/uninstall.mjs',
  'scripts/build-release-bundle.mjs',
  'sidecars/sticky-board/sidecar.json',
  'sidecars/sticky-board/main.mjs'
]);

const ALLOWED_FILE_SET = new Set(ALLOWED_BUNDLE_FILES);

const DEFAULT_CHECK_TTL_MS = 6 * 60 * 60 * 1000;
const UNINSTALLABLE_TTL_MS = 15 * 60 * 1000;
const TOTAL_CHECK_TIMEOUT_MS = 15_000;
const API_CHECK_TIMEOUT_MS = 9_500;
const DOWNLOAD_TIMEOUT_MS = 25_000;
const MAX_API_JSON_BYTES = 512 * 1024;
const MAX_CHECKSUM_BYTES = 4096;
const MAX_BUNDLE_GZ_BYTES = 2 * 1024 * 1024;
const MAX_BUNDLE_RAW_BYTES = 4 * 1024 * 1024;

export function bundleFilenameForVersion(version) {
  const clean = String(version || '').trim().replace(/^v/i, '');
  return `sticky-board-v${clean}.bundle.json.gz`;
}

export function checksumFilenameForVersion(version) {
  return `${bundleFilenameForVersion(version)}.sha256`;
}

export function sha256Hex(buffer) {
  return createHash('sha256').update(buffer).digest('hex');
}

function parseSemver(value) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 64) return null;
  const match = /^v?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/.exec(trimmed);
  if (!match) return null;
  if (match[4]?.split('.').some((id) => /^0\d+$/.test(id))) return null;
  return match;
}

export function isStableVersion(value) {
  const m = parseSemver(value);
  return Boolean(m && !m[4] && !String(value).includes('+'));
}

function compareNumericStr(a, b) {
  if (a.length !== b.length) return a.length > b.length ? 1 : -1;
  return a === b ? 0 : (a > b ? 1 : -1);
}

export function compareVersions(a, b) {
  const x = parseSemver(a);
  const y = parseSemver(b);
  if (!x || !y) return null;
  for (let i = 1; i <= 3; i++) {
    const cmp = compareNumericStr(x[i], y[i]);
    if (cmp !== 0) return cmp;
  }
  if (!x[4] && !y[4]) return 0;
  if (!x[4]) return 1;
  if (!y[4]) return -1;
  const left = x[4].split('.');
  const right = y[4].split('.');
  for (let i = 0; i < Math.max(left.length, right.length); i++) {
    if (left[i] === undefined) return -1;
    if (right[i] === undefined) return 1;
    if (left[i] === right[i]) continue;
    const ln = /^\d+$/.test(left[i]);
    const rn = /^\d+$/.test(right[i]);
    if (ln && rn) return compareNumericStr(left[i], right[i]);
    if (ln !== rn) return ln ? -1 : 1;
    return left[i] > right[i] ? 1 : -1;
  }
  return 0;
}

export function isAssetStorageUrl(rawUrl) {
  try {
    const u = new URL(rawUrl);
    return u.protocol === 'https:'
      && !u.port
      && !u.username
      && !u.password
      && u.hostname.endsWith('.githubusercontent.com')
      && u.hostname.length > '.githubusercontent.com'.length;
  } catch {
    return false;
  }
}

export function isAllowedDownloadUrl(rawUrl, { owner = REPO_OWNER, repo = REPO_NAME } = {}) {
  if (isAssetStorageUrl(rawUrl)) return true;
  try {
    const u = new URL(rawUrl);
    return u.protocol === 'https:'
      && !u.port
      && !u.username
      && !u.password
      && u.hostname === 'github.com'
      && u.pathname.toLowerCase().startsWith(`/${owner}/${repo}/releases/download/`.toLowerCase());
  } catch {
    return false;
  }
}

export function isAllowedApiUrl(rawUrl, { owner = REPO_OWNER, repo = REPO_NAME } = {}) {
  try {
    const u = new URL(rawUrl);
    return u.protocol === 'https:'
      && !u.port
      && !u.username
      && !u.password
      && u.hostname === 'api.github.com'
      && u.pathname.toLowerCase() === `/repos/${owner}/${repo}/releases/latest`.toLowerCase()
      && !u.search
      && !u.hash;
  } catch {
    return false;
  }
}

function headerValue(headers, name) {
  if (!headers) return '';
  if (typeof headers.get === 'function') return headers.get(name) || '';
  const lower = name.toLowerCase();
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === lower) {
      return Array.isArray(v) ? String(v[0] || '') : String(v || '');
    }
  }
  return '';
}

function isTransientStatus(status) {
  return status === 403 || status === 408 || status === 429 || status >= 500;
}

async function drainBody(res) {
  try {
    await res?.body?.cancel?.();
  } catch {}
}

async function readBufferLimited(res, maxBytes) {
  const rawLen = headerValue(res?.headers, 'content-length').trim();
  if (rawLen) {
    const len = Number(rawLen);
    if (!Number.isFinite(len) || len < 0 || len > maxBytes) {
      await drainBody(res);
      return null;
    }
  }
  if (res?.body && typeof res.body[Symbol.asyncIterator] === 'function') {
    const chunks = [];
    let total = 0;
    for await (const chunk of res.body) {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      total += buf.length;
      if (total > maxBytes) {
        await drainBody(res);
        return null;
      }
      chunks.push(buf);
    }
    return Buffer.concat(chunks);
  }
  if (typeof res?.arrayBuffer === 'function') {
    const ab = await res.arrayBuffer();
    const buf = Buffer.from(ab);
    return buf.length <= maxBytes ? buf : null;
  }
  if (typeof res?.text === 'function') {
    const buf = Buffer.from(await res.text(), 'utf8');
    return buf.length <= maxBytes ? buf : null;
  }
  return null;
}

// ---- Optional HTTP Proxy Tunnel (respects HTTPS_PROXY without affecting 127.0.0.1 CDP) ----

function shouldBypassProxy(targetUrl, noProxyRaw = '') {
  const list = String(noProxyRaw || '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
  if (!list.length) return false;
  let host = '';
  try {
    host = new URL(targetUrl).hostname.toLowerCase();
  } catch {
    return false;
  }
  for (const entry of list) {
    if (entry === '*') return true;
    const clean = entry.replace(/^\./, '').replace(/:\d+$/, '');
    if (host === clean || host.endsWith(`.${clean}`)) return true;
  }
  return false;
}

function httpsViaHttpProxy(targetUrl, proxyUrl, { method = 'GET', headers = {}, timeoutMs = 15_000 } = {}) {
  return new Promise((resolveReq, rejectReq) => {
    let target;
    let proxy;
    try {
      target = new URL(targetUrl);
      proxy = new URL(proxyUrl);
    } catch (err) {
      rejectReq(err);
      return;
    }
    if (target.protocol !== 'https:' || (proxy.protocol !== 'http:' && proxy.protocol !== 'https:')) {
      rejectReq(new Error('Unsupported proxy protocol'));
      return;
    }

    const proxyHost = proxy.hostname;
    const proxyPort = Number(proxy.port) || (proxy.protocol === 'https:' ? 443 : 80);
    const targetPort = Number(target.port) || 443;
    const connectHost = `${target.hostname}:${targetPort}`;

    let settled = false;
    let socket = null;
    let tlsSock = null;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      try { tlsSock?.destroy(); } catch {}
      try { socket?.destroy(); } catch {}
      rejectReq(new Error('Proxy request timed out'));
    }, timeoutMs);

    const fail = (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try { tlsSock?.destroy(); } catch {}
      try { socket?.destroy(); } catch {}
      rejectReq(err);
    };

    const proxyAuth = (proxy.username || proxy.password)
      ? `Proxy-Authorization: Basic ${Buffer.from(`${decodeURIComponent(proxy.username)}:${decodeURIComponent(proxy.password)}`).toString('base64')}\r\n`
      : '';

    socket = netConnect({ host: proxyHost, port: proxyPort });
    socket.on('error', fail);
    socket.on('connect', () => {
      socket.write(
        `CONNECT ${connectHost} HTTP/1.1\r\n` +
        `Host: ${connectHost}\r\n` +
        proxyAuth +
        `Connection: keep-alive\r\n\r\n`
      );
    });

    let headerBuf = '';
    const onProxyData = (chunk) => {
      headerBuf += chunk.toString('latin1');
      const idx = headerBuf.indexOf('\r\n\r\n');
      if (idx === -1) {
        if (headerBuf.length > 16384) fail(new Error('Proxy response headers too large'));
        return;
      }
      socket.off('data', onProxyData);
      const statusLine = headerBuf.slice(0, headerBuf.indexOf('\r\n'));
      const m = /^HTTP\/\d\.\d\s+(\d{3})/.exec(statusLine);
      if (!m || Number(m[1]) !== 200) {
        fail(new Error(`Proxy CONNECT failed (${statusLine || 'unknown'})`));
        return;
      }
      tlsSock = tlsConnect({
        socket,
        servername: target.hostname,
        minVersion: 'TLSv1.2'
      });
      tlsSock.on('error', fail);
      const req = httpsRequest({
        hostname: target.hostname,
        port: targetPort,
        path: `${target.pathname}${target.search}`,
        method,
        headers,
        createConnection: () => tlsSock
      }, (res) => {
        const chunks = [];
        res.on('data', (d) => chunks.push(d));
        res.on('error', fail);
        res.on('end', () => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          const bodyBuf = Buffer.concat(chunks);
          const status = res.statusCode || 0;
          resolveReq({
            status,
            ok: status >= 200 && status < 300,
            redirected: false,
            url: targetUrl,
            headers: res.headers,
            arrayBuffer: async () => bodyBuf.buffer.slice(bodyBuf.byteOffset, bodyBuf.byteOffset + bodyBuf.byteLength),
            text: async () => bodyBuf.toString('utf8'),
            body: { cancel: async () => {} }
          });
        });
      });
      req.on('error', fail);
      req.end();
    };
    socket.on('data', onProxyData);
  });
}

export function createGitHubFetcher({ env = process.env, fallback = fetch } = {}) {
  return async (url, options = {}) => {
    const proxyUrl = env.HTTPS_PROXY || env.https_proxy || env.HTTP_PROXY || env.http_proxy || '';
    const noProxy = env.NO_PROXY || env.no_proxy || '';
    if (proxyUrl && /^https:/i.test(String(url)) && !shouldBypassProxy(url, noProxy)) {
      try {
        return await httpsViaHttpProxy(url, proxyUrl, {
          method: options.method || 'GET',
          headers: options.headers || {},
          timeoutMs: options.timeoutMs || 12_000
        });
      } catch {
        // Fall through to direct fetch if proxy tunnel fails
      }
    }
    return fallback(url, options);
  };
}

// ---- Strict GitHub Asset Fetching (Manual Redirect Validation) ----

async function fetchAllowedAssetBuffer({ url, headers, maxBytes, timeoutMs, doFetch, repoOpts }) {
  let current = url;
  const deadline = Date.now() + timeoutMs;
  for (let hop = 0; hop <= 3; hop++) {
    if (!isAllowedDownloadUrl(current, repoOpts)) {
      return { status: 'invalid', error: 'Disallowed download URL' };
    }
    const budget = Math.max(500, deadline - Date.now());
    if (budget <= 500 && hop > 0) return { status: 'transient', error: 'Download timed out' };
    const res = await doFetch(current, {
      method: 'GET',
      headers,
      signal: AbortSignal.timeout(budget),
      timeoutMs: budget,
      redirect: 'manual'
    });
    if ([301, 302, 303, 307, 308].includes(res.status)) {
      const loc = headerValue(res.headers, 'location');
      await drainBody(res);
      let next = '';
      try { next = loc ? new URL(loc, current).toString() : ''; } catch {}
      if (!next || !isAllowedDownloadUrl(next, repoOpts)) {
        return { status: 'invalid', error: 'Disallowed redirect target' };
      }
      current = next;
      continue;
    }
    if (res.ok && (!res.url || isAllowedDownloadUrl(res.url, repoOpts))) {
      const buf = await readBufferLimited(res, maxBytes);
      if (!buf) return { status: 'invalid', error: 'Download exceeded size limit' };
      return { status: 'ok', buffer: buf };
    }
    const code = res.status;
    await drainBody(res);
    return isTransientStatus(code)
      ? { status: 'transient', error: `HTTP ${code}` }
      : { status: 'invalid', error: `HTTP ${code}` };
  }
  return { status: 'invalid', error: 'Too many redirects' };
}

async function probeAllowedAsset({ url, headers, remainingMs, doFetch, repoOpts }) {
  let current = url;
  for (let hop = 0; hop <= 3; hop++) {
    if (!isAllowedDownloadUrl(current, repoOpts)) return { status: 'invalid' };
    const budget = remainingMs();
    if (budget <= 0) return { status: 'transient' };
    let res;
    try {
      res = await doFetch(current, {
        method: 'HEAD',
        headers,
        signal: AbortSignal.timeout(Math.min(4500, budget)),
        timeoutMs: Math.min(4500, budget),
        redirect: 'manual'
      });
    } catch {
      return { status: 'transient' };
    }
    await drainBody(res);
    if (isTransientStatus(res.status)) return { status: 'transient' };
    if ([301, 302, 303, 307, 308].includes(res.status)) {
      const loc = headerValue(res.headers, 'location');
      let next = '';
      try { next = loc ? new URL(loc, current).toString() : ''; } catch {}
      if (!next || !isAllowedDownloadUrl(next, repoOpts)) return { status: 'invalid' };
      if (isAssetStorageUrl(next)) return { status: 'ok' };
      current = next;
      continue;
    }
    if (res.status === 200) return { status: 'ok' };
    return { status: 'invalid' };
  }
  return { status: 'invalid' };
}

export function parseChecksumText(text, expectedFilename) {
  const lines = String(text || '').replace(/\r\n?/g, '\n').split('\n');
  for (const line of lines) {
    const m = /^([a-f0-9]{64})\s+\*?([^\r\n]+)$/i.exec(line.trim());
    if (m && m[2].trim() === expectedFilename) {
      return m[1].toLowerCase();
    }
  }
  return '';
}

async function checkForUpdatesViaWeb({ currentVersion, doFetch, remainingMs, owner, repo }) {
  const repoOpts = { owner, repo };
  const latestUrl = `https://github.com/${owner}/${repo}/releases/latest`;
  const headers = { 'User-Agent': `${PLUGIN_ID}/${currentVersion}` };
  const budget = remainingMs();
  if (budget <= 0) return null;

  const res = await doFetch(latestUrl, {
    method: 'HEAD',
    headers,
    signal: AbortSignal.timeout(budget),
    timeoutMs: budget,
    redirect: 'manual'
  });
  await drainBody(res);
  if (res.status === 404) return { status: 'no-release', currentVersion };
  if (isTransientStatus(res.status)) return null;

  const rawLoc = [301, 302, 303, 307, 308].includes(res.status)
    ? headerValue(res.headers, 'location')
    : (res.status === 200 && res.url && res.url !== latestUrl ? res.url : '');

  let target;
  try { target = rawLoc ? new URL(rawLoc, latestUrl) : null; } catch { return null; }
  if (!target || target.protocol !== 'https:' || target.hostname !== 'github.com' || target.port || target.username || target.password || target.search || target.hash) {
    return null;
  }
  const cleanPath = target.pathname.replace(/\/+$/, '');
  if (cleanPath.toLowerCase() === `/${owner}/${repo}/releases`.toLowerCase()) {
    return { status: 'no-release', currentVersion };
  }
  const tagMatch = /^\/([^/]+)\/([^/]+)\/releases\/tag\/([^/]+)$/.exec(cleanPath);
  if (!tagMatch || tagMatch[1].toLowerCase() !== owner.toLowerCase() || tagMatch[2].toLowerCase() !== repo.toLowerCase()) {
    return null;
  }
  let tag = '';
  try { tag = decodeURIComponent(tagMatch[3]); } catch { return null; }
  if (!tag || /[\\/]|\.\./.test(tag)) return null;

  const cmp = compareVersions(tag, currentVersion);
  if (cmp === null || !isStableVersion(tag)) {
    return { status: 'unsupported-release', currentVersion };
  }
  const version = tag.replace(/^v/i, '');
  const releaseUrl = `https://github.com/${owner}/${repo}/releases/tag/${encodeURIComponent(tag)}`;
  if (cmp <= 0) {
    return { status: 'current', currentVersion, version, releaseUrl, notes: '', canInstall: false, asset: null };
  }

  const pkgName = bundleFilenameForVersion(version);
  const shaName = checksumFilenameForVersion(version);
  const base = `https://github.com/${owner}/${repo}/releases/download/${encodeURIComponent(tag)}/`;
  const assetUrl = base + encodeURIComponent(pkgName);
  const checksumUrl = base + encodeURIComponent(shaName);

  const shaRes = await fetchAllowedAssetBuffer({
    url: checksumUrl,
    headers,
    maxBytes: MAX_CHECKSUM_BYTES,
    timeoutMs: Math.max(1000, remainingMs()),
    doFetch,
    repoOpts
  });
  if (shaRes.status === 'transient') return null;
  const sha256 = shaRes.status === 'ok' ? parseChecksumText(shaRes.buffer.toString('utf8'), pkgName) : '';

  let assetReady = false;
  if (sha256) {
    const probe = await probeAllowedAsset({ url: assetUrl, headers, remainingMs, doFetch, repoOpts });
    if (probe.status === 'transient') return null;
    assetReady = probe.status === 'ok';
  }

  const canInstall = Boolean(sha256 && assetReady);
  return {
    status: 'available',
    currentVersion,
    version,
    releaseUrl,
    notes: '',
    canInstall,
    asset: canInstall ? { name: pkgName, url: assetUrl, sha256, checksumUrl } : null
  };
}

export async function checkForUpdates({
  currentVersion,
  owner = REPO_OWNER,
  repo = REPO_NAME,
  fetcher = null,
  env = process.env
} = {}) {
  const ver = String(currentVersion || '').trim();
  if (!parseSemver(ver)) {
    return { status: 'invalid-version', currentVersion: ver };
  }
  const doFetch = fetcher || createGitHubFetcher({ env });
  const deadline = Date.now() + TOTAL_CHECK_TIMEOUT_MS;
  const remainingMs = () => Math.max(0, deadline - Date.now());
  const apiUrl = `https://api.github.com/repos/${owner}/${repo}/releases/latest`;
  if (!isAllowedApiUrl(apiUrl, { owner, repo })) {
    return { status: 'invalid-config', currentVersion: ver };
  }

  const headers = {
    Accept: 'application/vnd.github+json',
    'User-Agent': `${PLUGIN_ID}/${ver}`
  };

  let res;
  try {
    res = await doFetch(apiUrl, {
      method: 'GET',
      headers,
      signal: AbortSignal.timeout(Math.min(API_CHECK_TIMEOUT_MS, remainingMs())),
      timeoutMs: Math.min(API_CHECK_TIMEOUT_MS, remainingMs()),
      redirect: 'error'
    });
  } catch (err) {
    // Try web fallback if API host failed transiently
    if (remainingMs() > 1500) {
      try {
        const fb = await checkForUpdatesViaWeb({ currentVersion: ver, doFetch, remainingMs, owner, repo });
        if (fb) return fb;
      } catch {}
    }
    throw err;
  }

  if (res.redirected || (res.url && res.url !== apiUrl)) {
    await drainBody(res);
    throw new Error('Unexpected redirect during update check');
  }
  if (res.status === 404) {
    await drainBody(res);
    return { status: 'no-release', currentVersion: ver };
  }
  if (res.status === 403 || res.status === 429) {
    await drainBody(res);
    if (remainingMs() > 1000) {
      try {
        const fb = await checkForUpdatesViaWeb({ currentVersion: ver, doFetch, remainingMs, owner, repo });
        if (fb) return fb;
      } catch {}
    }
    return { status: 'rate-limited', currentVersion: ver };
  }
  if (res.status !== 200) {
    await drainBody(res);
    throw new Error(`Update check failed (HTTP ${res.status})`);
  }

  const buf = await readBufferLimited(res, MAX_API_JSON_BYTES);
  if (!buf) throw new Error('Update metadata exceeded size limit');
  const release = JSON.parse(buf.toString('utf8'));
  const tag = String(release?.tag_name || '').trim();
  const cmp = compareVersions(tag, ver);
  if (cmp === null || release?.draft || release?.prerelease || !isStableVersion(tag)) {
    return { status: 'unsupported-release', currentVersion: ver };
  }

  const version = tag.replace(/^v/i, '');
  const releaseUrl = `https://github.com/${owner}/${repo}/releases/tag/${encodeURIComponent(tag)}`;
  const notes = typeof release?.body === 'string' ? release.body.trim().slice(0, 4000) : '';

  if (cmp <= 0) {
    return { status: 'current', currentVersion: ver, version, releaseUrl, notes, canInstall: false, asset: null };
  }

  const pkgName = bundleFilenameForVersion(version);
  const shaName = checksumFilenameForVersion(version);
  const assets = Array.isArray(release?.assets) ? release.assets : [];
  const bundleAsset = assets.find((a) => a?.name === pkgName && (!a.state || a.state === 'uploaded'));
  const shaAsset = assets.find((a) => a?.name === shaName && (!a.state || a.state === 'uploaded'));

  const base = `https://github.com/${owner}/${repo}/releases/download/${encodeURIComponent(tag)}/`;
  const digestMatch = typeof bundleAsset?.digest === 'string'
    ? /^sha256:([a-f0-9]{64})$/i.exec(bundleAsset.digest.trim())
    : null;
  const sha256 = digestMatch ? digestMatch[1].toLowerCase() : '';
  const hasChecksum = Boolean(sha256 || shaAsset);
  const canInstall = Boolean(bundleAsset && hasChecksum);

  return {
    status: 'available',
    currentVersion: ver,
    version,
    releaseUrl,
    notes,
    canInstall,
    asset: bundleAsset
      ? {
          name: pkgName,
          url: base + encodeURIComponent(pkgName),
          sha256,
          checksumUrl: shaAsset ? base + encodeURIComponent(shaName) : ''
        }
      : null
  };
}

// ---- Deterministic Bundle Builder & Verifier ----

export function buildReleaseBundle({ rootDir }) {
  const absRoot = resolve(rootDir);
  const manifestPath = join(absRoot, 'plugin.json');
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  if (manifest?.name !== PLUGIN_ID) {
    throw new Error(`Unexpected plugin.json name: ${manifest?.name}`);
  }
  const version = String(manifest?.version || '').trim();
  if (!isStableVersion(version)) {
    throw new Error(`Invalid stable release version: ${version}`);
  }

  const files = {};
  for (const relPath of ALLOWED_BUNDLE_FILES) {
    const absPath = join(absRoot, relPath);
    if (!existsSync(absPath)) continue;
    const st = lstatSync(absPath);
    if (st.isSymbolicLink() || !st.isFile()) {
      throw new Error(`Refusing non-regular file in release bundle: ${relPath}`);
    }
    files[relPath] = readFileSync(absPath, 'utf8');
  }

  if (!files['plugin.json'] || !files['lib/renderer.js'] || !files['sidecars/sticky-board/main.mjs']) {
    throw new Error('Release bundle is missing required plugin files');
  }

  const payload = {
    format: 1,
    pluginId: PLUGIN_ID,
    version,
    files
  };
  const gzBytes = gzipSync(Buffer.from(JSON.stringify(payload), 'utf8'), { level: 9 });
  const sha256 = sha256Hex(gzBytes);
  const bundleFilename = bundleFilenameForVersion(version);
  const checksumFilename = checksumFilenameForVersion(version);
  const checksumText = `${sha256}  ${bundleFilename}\n`;

  return {
    version,
    bundleFilename,
    checksumFilename,
    gzBytes,
    sha256,
    checksumText,
    fileCount: Object.keys(files).length
  };
}

export function decodeAndVerifyBundle({ gzBytes, expectedSha256, expectedVersion }) {
  if (!Buffer.isBuffer(gzBytes) || gzBytes.length === 0) {
    throw new Error('Empty update bundle');
  }
  if (gzBytes.length > MAX_BUNDLE_GZ_BYTES) {
    throw new Error('Update bundle exceeds maximum allowed size');
  }
  const cleanSha = String(expectedSha256 || '').trim().toLowerCase();
  if (!/^[a-f0-9]{64}$/.test(cleanSha)) {
    throw new Error('Missing or invalid expected SHA-256 checksum');
  }
  const actualSha = sha256Hex(gzBytes);
  if (actualSha !== cleanSha) {
    throw new Error('SHA-256 checksum verification failed');
  }

  const rawBytes = gunzipSync(gzBytes, { maxOutputLength: MAX_BUNDLE_RAW_BYTES });
  const parsed = JSON.parse(rawBytes.toString('utf8'));
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('Malformed update bundle payload');
  }
  if (parsed.format !== 1 || parsed.pluginId !== PLUGIN_ID) {
    throw new Error('Invalid update bundle identity');
  }
  const version = String(parsed.version || '').trim();
  if (!isStableVersion(version)) {
    throw new Error('Invalid version inside update bundle');
  }
  if (expectedVersion && version !== String(expectedVersion).trim().replace(/^v/i, '')) {
    throw new Error(`Bundle version mismatch: expected ${expectedVersion}, got ${version}`);
  }
  if (!parsed.files || typeof parsed.files !== 'object' || Array.isArray(parsed.files)) {
    throw new Error('Missing files map in update bundle');
  }

  const entries = Object.entries(parsed.files);
  if (entries.length === 0) {
    throw new Error('Update bundle contains no files');
  }

  const verifiedFiles = {};
  for (const [relPath, content] of entries) {
    if (!ALLOWED_FILE_SET.has(relPath)) {
      throw new Error(`Disallowed file path in update bundle: ${relPath}`);
    }
    if (typeof content !== 'string') {
      throw new Error(`Non-string file content in update bundle: ${relPath}`);
    }
    verifiedFiles[relPath] = content;
  }

  if (!verifiedFiles['plugin.json'] || !verifiedFiles['lib/renderer.js'] || !verifiedFiles['sidecars/sticky-board/main.mjs']) {
    throw new Error('Update bundle missing core runtime files');
  }
  const bundledManifest = JSON.parse(verifiedFiles['plugin.json']);
  if (bundledManifest?.name !== PLUGIN_ID || String(bundledManifest?.version || '').trim() !== version) {
    throw new Error('Bundled plugin.json metadata mismatch');
  }

  return { version, sha256: actualSha, files: verifiedFiles };
}

// ---- Atomic Symlink-Safe Plugin Installer with Rollback ----

function assertNoSymlinkInChain(rootDir, targetPath) {
  const absRoot = resolve(rootDir);
  const absTarget = resolve(targetPath);
  const rel = relative(absRoot, absTarget);
  if (rel.startsWith('..') || isAbsolute(rel)) {
    throw new Error(`Refusing path outside plugin directory: ${targetPath}`);
  }
  if (existsSync(absRoot) && lstatSync(absRoot).isSymbolicLink()) {
    throw new Error('Refusing symlinked plugin root directory');
  }
  if (!rel) return;
  const parts = rel.split(/[\\/]/).filter(Boolean);
  let cur = absRoot;
  for (const part of parts) {
    cur = join(cur, part);
    if (existsSync(cur) && lstatSync(cur).isSymbolicLink()) {
      throw new Error(`Refusing symlink inside plugin directory: ${part}`);
    }
  }
}

function writeFileAtomic(filePath, content, { mode } = {}) {
  mkdirSync(dirname(filePath), { recursive: true });
  const tmp = `${filePath}.tmp.${process.pid}.${randomBytes(4).toString('hex')}`;
  try {
    writeFileSync(tmp, content, mode ? { encoding: 'utf8', mode } : 'utf8');
    renameSync(tmp, filePath);
  } catch (err) {
    try { unlinkSync(tmp); } catch {}
    throw err;
  }
}

export function installVerifiedBundle({ bundle, targetDir, platform = process.platform }) {
  const absTarget = resolve(targetDir);
  if (existsSync(absTarget) && lstatSync(absTarget).isSymbolicLink()) {
    throw new Error('Refusing to update symlinked plugin directory');
  }
  mkdirSync(absTarget, { recursive: true });

  const entries = Object.entries(bundle.files);
  const backups = [];

  for (const [relPath] of entries) {
    const dst = join(absTarget, relPath);
    assertNoSymlinkInChain(absTarget, dst);
    if (existsSync(dst)) {
      backups.push({ path: dst, existed: true, content: readFileSync(dst, 'utf8') });
    } else {
      backups.push({ path: dst, existed: false, content: '' });
    }
  }

  try {
    for (const [relPath, content] of entries) {
      const dst = join(absTarget, relPath);
      writeFileAtomic(dst, content);
      if (platform !== 'win32' && relPath.endsWith('.sh')) {
        try { chmodSync(dst, 0o755); } catch {}
      }
    }

    const installMetaPath = join(absTarget, '.sticky-board-install.json');
    assertNoSymlinkInChain(absTarget, installMetaPath);
    const meta = {
      pluginId: PLUGIN_ID,
      version: bundle.version,
      installedAt: new Date().toISOString(),
      updatedVia: 'self-update',
      sha256: bundle.sha256,
      nodeVersion: process.versions.node,
      platform
    };
    writeFileAtomic(installMetaPath, JSON.stringify(meta, null, 2) + '\n');
  } catch (err) {
    // Roll back written files on partial failure
    for (const b of backups) {
      try {
        if (b.existed) writeFileAtomic(b.path, b.content);
        else if (existsSync(b.path)) unlinkSync(b.path);
      } catch {}
    }
    throw err;
  }

  return { ok: true, version: bundle.version, sha256: bundle.sha256, filesWritten: entries.length };
}

// ---- Stateful Update Manager (Persistent Cache, Dismiss, Check, Install) ----

function assertSafeStateFile(dataDir, filePath) {
  if (existsSync(dataDir) && lstatSync(dataDir).isSymbolicLink()) {
    throw new Error('Refusing symlinked data directory');
  }
  if (existsSync(filePath) && lstatSync(filePath).isSymbolicLink()) {
    throw new Error('Refusing symlinked update-check.json');
  }
}

export function createUpdateManager({
  dataDir,
  targetDir,
  getVersion,
  owner = REPO_OWNER,
  repo = REPO_NAME,
  fetcher = null,
  now = () => Date.now(),
  checkTtlMs = DEFAULT_CHECK_TTL_MS,
  onStateChange = () => {},
  onInstalled = () => {},
  onLog = () => {}
}) {
  const absDataDir = resolve(dataDir);
  const statePath = join(absDataDir, 'update-check.json');
  const repoOpts = { owner, repo };

  let checking = false;
  let installing = false;
  let installPhase = '';
  let lastError = '';
  let inflightCheck = null;
  let startupTimer = null;
  let periodicTimer = null;
  let stopped = false;

  const currentVer = () => String(typeof getVersion === 'function' ? getVersion() : (getVersion || '0.0.0')).trim();

  function loadPersisted() {
    const empty = { checkedAtMs: 0, lastClientVersion: '', dismissedVersion: '', latest: null };
    try {
      assertSafeStateFile(absDataDir, statePath);
      if (!existsSync(statePath)) return empty;
      const raw = JSON.parse(readFileSync(statePath, 'utf8'));
      return {
        checkedAtMs: Number.isFinite(raw?.checkedAtMs) ? raw.checkedAtMs : 0,
        lastClientVersion: typeof raw?.lastClientVersion === 'string' ? raw.lastClientVersion : '',
        dismissedVersion: typeof raw?.dismissedVersion === 'string' ? raw.dismissedVersion : '',
        latest: raw?.latest && typeof raw.latest === 'object' ? raw.latest : null
      };
    } catch {
      return empty;
    }
  }

  function savePersisted(next) {
    try {
      mkdirSync(absDataDir, { recursive: true });
      assertSafeStateFile(absDataDir, statePath);
      writeFileAtomic(statePath, JSON.stringify(next, null, 2) + '\n', { mode: 0o600 });
    } catch {}
  }

  let persisted = loadPersisted();
  let justUpgradedFrom = '';

  // Detect if sidecar just restarted into a newer version
  {
    const cur = currentVer();
    if (persisted.lastClientVersion && compareVersions(cur, persisted.lastClientVersion) > 0) {
      justUpgradedFrom = persisted.lastClientVersion;
    }
    if (persisted.lastClientVersion !== cur) {
      if (persisted.dismissedVersion && compareVersions(cur, persisted.dismissedVersion) >= 0) {
        persisted.dismissedVersion = '';
      }
      if (persisted.latest?.version && compareVersions(cur, persisted.latest.version) >= 0) {
        persisted.latest = { ...persisted.latest, status: 'current', canInstall: false };
      }
      persisted.lastClientVersion = cur;
      savePersisted(persisted);
    }
  }

  function formatStatus() {
    const cur = currentVer();
    let latest = persisted.latest;
    if (latest?.version && compareVersions(cur, latest.version) >= 0) {
      latest = { ...latest, status: 'current', canInstall: false };
    }
    const status = latest?.status === 'available'
      ? 'available'
      : (latest?.status === 'current' ? 'current' : 'idle');
    const dismissedVersion = persisted.dismissedVersion && compareVersions(cur, persisted.dismissedVersion) >= 0
      ? ''
      : persisted.dismissedVersion;

    return {
      status,
      currentVersion: cur,
      version: latest?.version || '',
      releaseUrl: latest?.releaseUrl || RELEASES_URL,
      notes: latest?.notes || '',
      canInstall: Boolean(status === 'available' && latest?.canInstall && latest?.asset?.url),
      dismissedVersion,
      checkedAtMs: persisted.checkedAtMs || 0,
      checking,
      installing,
      installPhase,
      error: lastError,
      justUpgradedFrom
    };
  }

  function emit() {
    if (stopped) return;
    try { onStateChange(formatStatus()); } catch {}
  }

  async function check({ force = false } = {}) {
    if (stopped) return formatStatus();
    if (inflightCheck) return inflightCheck;

    const cur = currentVer();
    const age = now() - (persisted.checkedAtMs || 0);
    const effectiveTtl = persisted.latest?.status === 'available' && !persisted.latest?.canInstall
      ? Math.min(checkTtlMs, UNINSTALLABLE_TTL_MS)
      : checkTtlMs;

    if (!force && persisted.checkedAtMs > 0 && age >= 0 && age < effectiveTtl) {
      return formatStatus();
    }

    const run = (async () => {
      checking = true;
      lastError = '';
      emit();
      try {
        const res = await checkForUpdates({ currentVersion: cur, owner, repo, fetcher });
        if (res.status === 'available' || res.status === 'current') {
          persisted = {
            ...persisted,
            checkedAtMs: now(),
            lastClientVersion: cur,
            // Manual check surfaces skipped update again if user explicitly asks
            dismissedVersion: force && res.status === 'available' ? '' : persisted.dismissedVersion,
            latest: {
              status: res.status,
              version: res.version,
              releaseUrl: res.releaseUrl,
              notes: res.notes || '',
              canInstall: Boolean(res.canInstall),
              asset: res.asset || null
            }
          };
          savePersisted(persisted);
        } else if (res.status === 'no-release' || res.status === 'unsupported-release') {
          persisted = {
            ...persisted,
            checkedAtMs: now(),
            lastClientVersion: cur,
            latest: { status: 'current', version: cur, releaseUrl: RELEASES_URL, notes: '', canInstall: false, asset: null }
          };
          savePersisted(persisted);
        } else if (force) {
          lastError = res.status === 'rate-limited' ? 'GitHub API rate-limited; try again later' : `Check status: ${res.status}`;
        }
      } catch (err) {
        if (force) {
          lastError = String(err?.message || err);
        }
        onLog(`Update check skipped: ${err?.message || err}`);
      } finally {
        checking = false;
        emit();
      }
      return formatStatus();
    })();

    inflightCheck = run;
    try {
      return await run;
    } finally {
      if (inflightCheck === run) inflightCheck = null;
    }
  }

  function dismiss(version = '') {
    const v = String(version || persisted.latest?.version || '').trim().replace(/^v/i, '');
    if (!v || !parseSemver(v)) return formatStatus();
    persisted = { ...persisted, dismissedVersion: v };
    lastError = '';
    savePersisted(persisted);
    emit();
    return formatStatus();
  }

  async function install() {
    if (stopped) return { ok: false, error: 'Updater stopped' };
    if (installing) return { ok: false, error: 'Update already in progress' };

    const cur = currentVer();
    if (!persisted.latest || persisted.latest.status !== 'available' || !persisted.latest.asset?.url) {
      await check({ force: true });
    }
    const latest = persisted.latest;
    if (!latest || latest.status !== 'available' || !latest.version || compareVersions(latest.version, cur) <= 0) {
      return { ok: false, error: 'Already on the latest version', state: formatStatus() };
    }
    if (!latest.canInstall || !latest.asset?.url) {
      return { ok: false, error: 'Release bundle asset is unavailable for one-click install', state: formatStatus() };
    }

    const doFetch = fetcher || createGitHubFetcher();
    const headers = { 'User-Agent': `${PLUGIN_ID}/${cur}` };

    installing = true;
    installPhase = 'downloading';
    lastError = '';
    emit();

    try {
      // 1. Obtain mandatory SHA-256 digest (either from API asset.digest or .sha256 sidecar asset)
      let expectedSha = String(latest.asset.sha256 || '').trim().toLowerCase();
      if (!/^[a-f0-9]{64}$/.test(expectedSha)) {
        if (!latest.asset.checksumUrl) {
          throw new Error('Release checksum file missing; refusing unverified install');
        }
        const shaRes = await fetchAllowedAssetBuffer({
          url: latest.asset.checksumUrl,
          headers,
          maxBytes: MAX_CHECKSUM_BYTES,
          timeoutMs: 10_000,
          doFetch,
          repoOpts
        });
        if (shaRes.status !== 'ok') {
          throw new Error(`Checksum download failed (${shaRes.error || shaRes.status})`);
        }
        expectedSha = parseChecksumText(shaRes.buffer.toString('utf8'), latest.asset.name);
        if (!expectedSha) {
          throw new Error('Checksum file did not match release bundle filename');
        }
      }

      // 2. Download gzipped bundle with strict URL, redirect, and size caps
      const dlRes = await fetchAllowedAssetBuffer({
        url: latest.asset.url,
        headers,
        maxBytes: MAX_BUNDLE_GZ_BYTES,
        timeoutMs: DOWNLOAD_TIMEOUT_MS,
        doFetch,
        repoOpts
      });
      if (dlRes.status !== 'ok') {
        throw new Error(`Bundle download failed (${dlRes.error || dlRes.status})`);
      }

      // 3. Verify SHA-256 & decode allowlisted bundle files
      installPhase = 'verifying';
      emit();
      const verified = decodeAndVerifyBundle({
        gzBytes: dlRes.buffer,
        expectedSha256: expectedSha,
        expectedVersion: latest.version
      });

      // 4. Atomic install into plugin directory (never touches plugin_data/)
      installPhase = 'installing';
      emit();
      installVerifiedBundle({ bundle: verified, targetDir });

      // Record current pre-restart version so the next sidecar boot knows it just upgraded
      persisted = {
        ...persisted,
        lastClientVersion: cur,
        dismissedVersion: '',
        latest: { ...latest, status: 'current', canInstall: false }
      };
      savePersisted(persisted);

      installPhase = 'restarting';
      emit();
      onLog(`Updated Sticky Board from v${cur} to v${verified.version} (sha256=${verified.sha256.slice(0, 12)})`);
      try { onInstalled(verified.version); } catch {}
      return { ok: true, version: verified.version, state: formatStatus() };
    } catch (err) {
      lastError = String(err?.message || err);
      installing = false;
      installPhase = '';
      emit();
      onLog(`Update failed: ${lastError}`);
      return { ok: false, error: lastError, state: formatStatus() };
    }
  }

  function startSchedule({ initialDelayMs = 10_000 } = {}) {
    if (stopped) return;
    startupTimer = setTimeout(() => {
      startupTimer = null;
      void check({ force: false });
    }, initialDelayMs);
    startupTimer.unref?.();

    periodicTimer = setInterval(() => {
      void check({ force: false });
    }, checkTtlMs);
    periodicTimer.unref?.();
  }

  function stop() {
    stopped = true;
    if (startupTimer) { clearTimeout(startupTimer); startupTimer = null; }
    if (periodicTimer) { clearInterval(periodicTimer); periodicTimer = null; }
  }

  return {
    getStatus: formatStatus,
    check,
    dismiss,
    install,
    startSchedule,
    stop
  };
}
