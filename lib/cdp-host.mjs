import { createHash, randomBytes } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, posix, win32 } from 'node:path';
import { fileURLToPath } from 'node:url';

export const HOST_BINDING = '__ptmodStickyBoardHost';
const RENDERER_PATH = join(dirname(fileURLToPath(import.meta.url)), 'renderer.js');

const HUB_TITLE_RE = /(?:(?:^| - |\(\d+\) )Antigravity(?:\s*(?:\([^)]+\)|\[[^\]]+\]))?|(?:\s|^)(?:\((?:SSH|WSL):\s*[^)]+\)|\[(?:SSH|WSL):\s*[^\]]+\]))$/;
const HUB_PATH_RE = /^\/(?:c\/[a-zA-Z0-9][a-zA-Z0-9_~%-]{0,220}|powertools|customizations|automations)?(?:\/|$)/;
export const AUTH_SCREEN_PATH_RE = /^\/(?:onboarding|login|signin|sign-in|auth|oauth|welcome)(?:\/|$)/i;
const PAGE_WS_PATH_RE = /^\/devtools\/page\/[A-Za-z0-9._-]+$/;

export function antigravityUserDataDir({ platform = process.platform, env = process.env, home = homedir() } = {}) {
  if (env.ANTIGRAVITY_USER_DATA_DIR) return env.ANTIGRAVITY_USER_DATA_DIR;
  const p = platform === 'win32' ? win32 : posix;
  if (platform === 'win32') return p.join(env.APPDATA || p.join(home, 'AppData', 'Roaming'), 'Antigravity');
  if (platform === 'darwin') return p.join(home, 'Library', 'Application Support', 'Antigravity');
  return p.join(env.XDG_CONFIG_HOME || p.join(home, '.config'), 'Antigravity');
}

export function resolveDevToolsPortFile(options = {}) {
  const env = options.env || process.env;
  const p = (options.platform || process.platform) === 'win32' ? win32 : posix;
  return options.portFile
    || env.ANTIGRAVITY_CDP_PORT_FILE
    || env.AGY_BROWSER_ACTIVE_PORT_FILE
    || p.join(antigravityUserDataDir(options), 'DevToolsActivePort');
}

export function isLoopbackHostname(hostname) {
  const host = String(hostname || '').toLowerCase();
  return host === 'localhost' || host === '127.0.0.1' || host === '[::1]' || host === '::1';
}

export function isLoopbackUrl(url) {
  if (!url) return false;
  let parsed = url;
  if (typeof url === 'string') {
    try { parsed = new URL(url); } catch { return false; }
  }
  return (parsed.protocol === 'http:' || parsed.protocol === 'https:')
    && isLoopbackHostname(parsed.hostname);
}

export function isLoopbackWsUrl(wsUrl, expectedPort = null) {
  if (typeof wsUrl !== 'string' || !wsUrl) return false;
  let parsed;
  try { parsed = new URL(wsUrl); } catch { return false; }
  if (parsed.protocol !== 'ws:') return false;
  if (!isLoopbackHostname(parsed.hostname)) return false;
  if (!PAGE_WS_PATH_RE.test(parsed.pathname)) return false;
  if (expectedPort !== null && expectedPort !== undefined) {
    const portNum = Number(parsed.port);
    if (!Number.isInteger(portNum) || portNum !== Number(expectedPort)) return false;
  }
  return true;
}

export function isAllowedHubUrl(href, expectedOrigin = '') {
  if (typeof href !== 'string' || !href) return false;
  let parsed;
  try { parsed = new URL(href); } catch { return false; }
  if (!isLoopbackUrl(parsed)) return false;
  if (expectedOrigin && parsed.origin !== expectedOrigin) return false;
  if (AUTH_SCREEN_PATH_RE.test(parsed.pathname)) return false;
  return true;
}

export function isHubTarget(target, expectedPort = null) {
  if (target?.type !== 'page' || !isLoopbackWsUrl(target?.webSocketDebuggerUrl, expectedPort)) return false;
  let url;
  try { url = new URL(target.url); } catch { return false; }
  if (!isAllowedHubUrl(url.href)) return false;
  return HUB_TITLE_RE.test(target.title || '') || HUB_PATH_RE.test(url.pathname);
}

export function connectCdp(wsUrl) {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(wsUrl);
    const pending = new Map();
    const listeners = new Set();
    let seq = 0;

    const timeout = setTimeout(() => {
      try { socket.close(); } catch {}
      reject(new Error('CDP connection timeout'));
    }, 4500);

    const failPending = (reason) => {
      for (const entry of pending.values()) {
        clearTimeout(entry.timer);
        entry.reject(new Error(reason));
      }
      pending.clear();
    };

    socket.addEventListener('error', () => {
      clearTimeout(timeout);
      reject(new Error('CDP WebSocket unavailable'));
    });

    socket.addEventListener('close', () => {
      failPending('CDP disconnected');
    });

    socket.addEventListener('message', (event) => {
      let msg;
      try { msg = JSON.parse(event.data); } catch { return; }
      if (msg.id && pending.has(msg.id)) {
        const entry = pending.get(msg.id);
        clearTimeout(entry.timer);
        pending.delete(msg.id);
        if (msg.error) entry.reject(new Error(msg.error.message || 'CDP error'));
        else entry.resolve(msg.result);
      } else {
        for (const fn of listeners) {
          try { fn(msg); } catch {}
        }
      }
    });

    socket.addEventListener('open', () => {
      clearTimeout(timeout);
      resolve({
        socket,
        onEvent(fn) {
          listeners.add(fn);
          return () => listeners.delete(fn);
        },
        send(method, params = {}) {
          if (socket.readyState !== WebSocket.OPEN) {
            return Promise.reject(new Error('CDP socket closed'));
          }
          return new Promise((res, rej) => {
            const id = ++seq;
            const ms = method === 'Runtime.evaluate' ? 12000 : 5000;
            const timer = setTimeout(() => {
              pending.delete(id);
              rej(new Error(`${method} timeout`));
            }, ms);
            pending.set(id, { resolve: res, reject: rej, timer });
            socket.send(JSON.stringify({ id, method, params }));
          });
        },
        close() {
          try { socket.close(); } catch {}
        }
      });
    });
  });
}

let cachedBundle = null; // { mtimeMs, size, version, rendererCode, buildHash }

export function defaultReadBundle(version) {
  const ver = String(version || '');
  try {
    const st = statSync(RENDERER_PATH);
    if (
      cachedBundle
      && cachedBundle.version === ver
      && cachedBundle.mtimeMs === st.mtimeMs
      && cachedBundle.size === st.size
    ) {
      return { rendererCode: cachedBundle.rendererCode, buildHash: cachedBundle.buildHash };
    }
    const rendererCode = readFileSync(RENDERER_PATH, 'utf8');
    const buildHash = createHash('sha256').update(ver + ':' + rendererCode).digest('hex').slice(0, 12);
    cachedBundle = { mtimeMs: st.mtimeMs, size: st.size, version: ver, rendererCode, buildHash };
    return { rendererCode, buildHash };
  } catch {
    const rendererCode = readFileSync(RENDERER_PATH, 'utf8');
    const buildHash = createHash('sha256').update(ver + ':' + rendererCode).digest('hex').slice(0, 12);
    return { rendererCode, buildHash };
  }
}

/**
 * Fail-closed CDP session manager for a single verified Antigravity Hub target.
 *
 * Security invariants:
 * - Immediately suspends RPC acceptance & state pushes on navigation or context teardown.
 * - Requires a verified main-frame default execution context with non-empty `uniqueId`.
 * - Rejects subframes, non-default worlds, missing/stale executionContextId, and auth routes.
 * - Locks the loopback origin across navigations and revokes binding on origin/route mismatch.
 */
export function parseRemoteWindowTitle(title = '') {
  const clean = String(title || '').replace(/^\(\d+\)\s+/, '').trim();
  const sshMatch = clean.match(/\((?:SSH|ssh):\s*([^)]+)\)\s*$/) || clean.match(/\[(?:SSH|ssh):\s*([^\]]+)\]\s*$/);
  if (sshMatch) {
    const host = sshMatch[1].trim();
    if (host) return { kind: 'ssh', host, scopeKey: `ssh:${host}`, label: `SSH · ${host}` };
  }
  const wslMatch = clean.match(/\((?:WSL|wsl):\s*([^)]+)\)\s*$/) || clean.match(/\[(?:WSL|wsl):\s*([^\]]+)\]\s*$/);
  if (wslMatch) {
    const distro = wslMatch[1].trim();
    if (distro) return { kind: 'wsl', host: distro, scopeKey: `wsl:${distro}`, label: `WSL · ${distro}` };
  }
  return { kind: 'local', host: '', scopeKey: 'local', label: '' };
}

export function resolveWindowScope(probe = {}, fallbackTitle = '', targetId = '') {
  const kind = typeof probe?.kind === 'string' ? probe.kind.trim().toLowerCase() : '';
  const host = typeof probe?.host === 'string' ? probe.host.trim() : '';
  if (kind === 'ssh' && host) {
    return { kind: 'ssh', host, scopeKey: `ssh:${host}`, label: `SSH · ${host}` };
  }
  const fromDocTitle = parseRemoteWindowTitle(probe?.title || '');
  if (fromDocTitle.kind !== 'local') return fromDocTitle;
  const fromTargetTitle = parseRemoteWindowTitle(fallbackTitle || '');
  if (fromTargetTitle.kind !== 'local') return fromTargetTitle;
  if (kind === 'ssh') {
    const suffix = String(targetId || 'remote').slice(0, 8) || 'remote';
    return { kind: 'ssh', host: 'remote', scopeKey: `ssh:pending-${suffix}`, label: 'SSH' };
  }
  return { kind: 'local', host: '', scopeKey: 'local', label: '' };
}

export function createTargetSession({
  targetId,
  expectedOrigin,
  initialTitle = '',
  client,
  store = null,
  storeManager = null,
  updateManager = null,
  getVersion = () => '0.3.6',
  readBundle = defaultReadBundle,
  onBroadcast = () => {},
  onRevoke = () => {},
  onLog = () => {}
}) {
  if (!isLoopbackUrl(expectedOrigin)) {
    throw new Error(`Invalid non-loopback expectedOrigin: ${expectedOrigin}`);
  }

  const resolveStoreForScope = (scopeKey) => {
    if (storeManager && typeof storeManager.forScope === 'function') {
      return storeManager.forScope(scopeKey);
    }
    return store;
  };

  const contexts = new Map(); // numeric contextId -> { id, uniqueId, frameId, isDefault, origin }
  const cdpSessionId = `${String(targetId || 't').slice(0, 8)}_${randomBytes(6).toString('hex')}`;
  let mainFrameId = '';
  let verified = false;
  let verifiedContextId = null;
  let verifiedUniqueId = '';
  let activeScope = parseRemoteWindowTitle(initialTitle);
  let sessionGen = 0;
  let closed = false;
  let verifying = null;

  function suspend(reason = '', { quiet = false } = {}) {
    sessionGen++;
    verified = false;
    verifiedContextId = null;
    verifiedUniqueId = '';
    if (reason && !quiet) onLog(`Suspended target ${targetId}: ${reason}`);
  }

  function isValidMainDefaultContext(ctx) {
    if (!ctx || typeof ctx !== 'object') return false;
    if (!mainFrameId || ctx.frameId !== mainFrameId) return false;
    if (ctx.isDefault !== true) return false;
    if (typeof ctx.uniqueId !== 'string' || ctx.uniqueId.length === 0) return false;
    if (ctx.origin && ctx.origin !== expectedOrigin) return false;
    return true;
  }

  function findCandidateContext() {
    for (const ctx of contexts.values()) {
      if (isValidMainDefaultContext(ctx)) return ctx;
    }
    return null;
  }

  function isContextStillTrusted(ctxId, uid, gen) {
    if (closed || gen !== sessionGen) return false;
    const live = contexts.get(ctxId);
    return Boolean(live && isValidMainDefaultContext(live) && live.uniqueId === uid);
  }

  async function revokeAndClose(reason) {
    suspend(reason);
    closed = true;
    try {
      await client.send('Runtime.removeBinding', { name: HOST_BINDING });
    } catch {}
    try { client.close(); } catch {}
    onRevoke(targetId, reason);
  }

  async function evaluateHrefInContext(ctxId) {
    const res = await client.send('Runtime.evaluate', {
      expression: 'String(globalThis.location?.href || "")',
      contextId: ctxId,
      returnByValue: true
    });
    if (res?.exceptionDetails) return '';
    return typeof res?.result?.value === 'string' ? res.result.value : '';
  }

  async function probeScopeInContext(ctxId) {
    try {
      const res = await client.send('Runtime.evaluate', {
        expression: `(async()=>{const ssh=globalThis.sshRemote;const kind=typeof ssh?.kind==='string'?ssh.kind.trim().toLowerCase():'';let host='';if(kind==='ssh'&&typeof ssh?.getState==='function'){try{const st=await ssh.getState();if(typeof st?.currentHost==='string')host=st.currentHost.trim();}catch{}}return {kind,host,title:typeof document!=='undefined'?String(document.title||''):''};})()`,
        contextId: ctxId,
        awaitPromise: true,
        returnByValue: true
      });
      if (res?.exceptionDetails) return resolveWindowScope({}, initialTitle, targetId);
      return resolveWindowScope(res?.result?.value || {}, initialTitle, targetId);
    } catch {
      return resolveWindowScope({}, initialTitle, targetId);
    }
  }

  async function verifyAndMount({ forceInject = false } = {}) {
    if (closed) return false;
    if (verifying) return verifying;

    const run = (async () => {
      const candidate = findCandidateContext();
      if (!candidate) return false;

      const gen = sessionGen;
      const ctxId = candidate.id;
      const uid = candidate.uniqueId;

      // 1. Pre-check location.href inside the candidate main-frame default context
      const hrefBefore = await evaluateHrefInContext(ctxId);
      if (!isContextStillTrusted(ctxId, uid, gen)) return false;
      if (!isAllowedHubUrl(hrefBefore, expectedOrigin)) {
        await revokeAndClose(`Origin or route mismatch (${hrefBefore || 'empty'})`);
        return false;
      }

      // 2. Resolve window scope (local vs SSH host vs WSL distro)
      const nextScope = await probeScopeInContext(ctxId);
      if (!isContextStillTrusted(ctxId, uid, gen)) return false;
      activeScope = nextScope;
      const scopedStore = resolveStoreForScope(activeScope.scopeKey);

      const ver = String(getVersion() || '0.3.6');
      const { rendererCode, buildHash } = readBundle(ver);

      let needsInject = forceInject;
      if (!needsInject) {
        const check = await client.send('Runtime.evaluate', {
          expression: `Boolean(globalThis.__ptmodStickyBoard?.active && globalThis.__ptmodStickyBoard?.buildHash === ${JSON.stringify(buildHash)} && globalThis.__ptmodStickyBoard?.scopeKey === ${JSON.stringify(activeScope.scopeKey)} && globalThis.__ptmodStickyBoard?.sessionId === ${JSON.stringify(cdpSessionId)})`,
          contextId: ctxId,
          returnByValue: true
        });
        if (!isContextStillTrusted(ctxId, uid, gen)) return false;
        needsInject = !check?.result?.value;
      }

      if (needsInject) {
        await client.send('Runtime.addBinding', { name: HOST_BINDING, executionContextId: ctxId });
        if (!isContextStillTrusted(ctxId, uid, gen)) return false;

        const boot = `globalThis.__ptmodStickyBoardBoot = ${JSON.stringify({
          version: ver,
          buildHash,
          sessionId: cdpSessionId,
          bindingName: HOST_BINDING,
          scope: activeScope,
          initialState: scopedStore.reload(),
          legacyScopes: activeScope.scopeKey === 'local' ? (storeManager?.listLegacyScopes?.() || []) : [],
          initialUpdateState: updateManager?.getStatus?.() || null
        })};`;
        const evalRes = await client.send('Runtime.evaluate', {
          expression: `${boot}\n${rendererCode}`,
          contextId: ctxId
        });
        if (!isContextStillTrusted(ctxId, uid, gen)) return false;
        if (evalRes?.exceptionDetails) {
          const msg = evalRes.exceptionDetails.exception?.description || evalRes.exceptionDetails.text || 'Inject error';
          throw new Error(msg);
        }
        onLog(`Mounted Sticky Board v${ver} (${buildHash}) on target ${targetId} [scope=${activeScope.scopeKey}]`);
      }

      // 3. Post-verify location.href & context generation before accepting RPCs
      const hrefAfter = await evaluateHrefInContext(ctxId);
      if (!isContextStillTrusted(ctxId, uid, gen)) return false;
      if (!isAllowedHubUrl(hrefAfter, expectedOrigin)) {
        await revokeAndClose(`Post-mount origin/route mismatch (${hrefAfter || 'empty'})`);
        return false;
      }

      verified = true;
      verifiedContextId = ctxId;
      verifiedUniqueId = uid;
      return true;
    })();

    verifying = run;
    try {
      return await run;
    } finally {
      if (verifying === run) verifying = null;
    }
  }

  async function reply(ctxId, uid, gen, requestId, payload) {
    if (!verified || closed || !isContextStillTrusted(ctxId, uid, gen)) return;
    const expr = `globalThis.__ptmodStickyBoard?.receive?.(${JSON.stringify(requestId)}, ${JSON.stringify(payload)})`;
    await client.send('Runtime.evaluate', {
      expression: expr,
      contextId: ctxId
    }).catch(() => {});
  }

  async function handleBindingCalled(params) {
    if (closed || !verified) return;
    if (params?.name !== HOST_BINDING) return;
    const ctxId = params?.executionContextId;
    if (!Number.isInteger(ctxId) || ctxId !== verifiedContextId) return;
    const ctx = contexts.get(ctxId);
    if (!ctx || !isValidMainDefaultContext(ctx) || ctx.uniqueId !== verifiedUniqueId) {
      suspend('context identity mismatch on bindingCalled');
      return;
    }

    const gen = sessionGen;
    const uid = verifiedUniqueId;
    const scopeKey = activeScope.scopeKey;
    const scopedStore = resolveStoreForScope(scopeKey);
    let req;
    try { req = JSON.parse(params.payload); } catch { return; }
    const { id, method, params: rpcParams } = req || {};
    if (!id || !method) return;

    try {
      if (closed || !verified || !isContextStillTrusted(ctxId, uid, gen)) return;
      if (method === 'board.load') {
        const state = scopedStore.reload();
        await reply(ctxId, uid, gen, id, {
          ok: !scopedStore.isCorrupted?.(),
          state,
          ...(scopedStore.isCorrupted?.() ? { error: scopedStore.getLastError?.() || 'Corrupt board file' } : {})
        });
        return;
      }
      if (method === 'board.save') {
        if (closed || !verified || !isContextStillTrusted(ctxId, uid, gen)) return;
        const saved = scopedStore.save(rpcParams?.state);
        await reply(ctxId, uid, gen, id, { ok: true, state: saved });
        onBroadcast(saved, targetId, scopeKey);
        return;
      }
      if (method === 'board.ping') {
        await reply(ctxId, uid, gen, id, { ok: true, version: String(getVersion() || '0.3.6'), scope: activeScope });
        return;
      }
      if (method === 'board.listLegacyScopes') {
        const scopes = activeScope.scopeKey === 'local' ? (storeManager?.listLegacyScopes?.() || []) : [];
        await reply(ctxId, uid, gen, id, { ok: true, scopes });
        return;
      }
      if (method === 'update.status') {
        if (!updateManager) {
          await reply(ctxId, uid, gen, id, { ok: false, error: 'Updater unavailable' });
          return;
        }
        await reply(ctxId, uid, gen, id, { ok: true, state: updateManager.getStatus() });
        return;
      }
      if (method === 'update.check') {
        if (!updateManager) {
          await reply(ctxId, uid, gen, id, { ok: false, error: 'Updater unavailable' });
          return;
        }
        const state = await updateManager.check({ force: Boolean(rpcParams?.force) });
        await reply(ctxId, uid, gen, id, { ok: true, state });
        return;
      }
      if (method === 'update.dismiss') {
        if (!updateManager) {
          await reply(ctxId, uid, gen, id, { ok: false, error: 'Updater unavailable' });
          return;
        }
        const state = updateManager.dismiss(String(rpcParams?.version || ''));
        await reply(ctxId, uid, gen, id, { ok: true, state });
        return;
      }
      if (method === 'update.install') {
        if (!updateManager) {
          await reply(ctxId, uid, gen, id, { ok: false, error: 'Updater unavailable' });
          return;
        }
        const res = await updateManager.install();
        await reply(ctxId, uid, gen, id, res);
        return;
      }
      await reply(ctxId, uid, gen, id, { ok: false, error: `Unknown method: ${method}` });
    } catch (err) {
      await reply(ctxId, uid, gen, id, { ok: false, error: err?.message || 'Host error' });
    }
  }

  const unsub = client.onEvent((event) => {
    if (closed || !event?.method) return;
    const { method, params } = event;

    if (method === 'Runtime.executionContextCreated') {
      const raw = params?.context;
      if (!raw || !Number.isInteger(raw.id)) return;
      const entry = {
        id: raw.id,
        uniqueId: typeof raw.uniqueId === 'string' ? raw.uniqueId : '',
        frameId: String(raw.auxData?.frameId || ''),
        isDefault: raw.auxData?.isDefault === true,
        origin: typeof raw.origin === 'string' ? raw.origin : ''
      };
      contexts.set(raw.id, entry);
      if (!verified && isValidMainDefaultContext(entry)) {
        void verifyAndMount({ forceInject: false }).catch(() => {});
      }
      return;
    }

    if (method === 'Runtime.executionContextDestroyed') {
      const destroyedId = params?.executionContextId;
      if (Number.isInteger(destroyedId)) contexts.delete(destroyedId);
      const destroyedUid = params?.executionContextUniqueId;
      if (destroyedId === verifiedContextId || (destroyedUid && destroyedUid === verifiedUniqueId)) {
        suspend('executionContextDestroyed');
      }
      return;
    }

    if (method === 'Runtime.executionContextsCleared') {
      contexts.clear();
      suspend('executionContextsCleared');
      return;
    }

    if (method === 'Page.frameStartedNavigating' || method === 'Page.frameStartedLoading') {
      const fid = params?.frameId;
      if (!fid || !mainFrameId || fid === mainFrameId) {
        suspend(method, { quiet: true });
      }
      return;
    }

    if (method === 'Page.frameNavigated') {
      const frame = params?.frame;
      if (!frame || !frame.parentId || frame.id === mainFrameId) {
        if (frame?.id && !frame.parentId) mainFrameId = frame.id;
        suspend('Page.frameNavigated', { quiet: true });
        if (frame?.url && !isAllowedHubUrl(frame.url, expectedOrigin)) {
          void revokeAndClose(`Disallowed frame navigation (${frame.url})`);
        }
      }
      return;
    }

    if (method === 'Page.navigatedWithinDocument') {
      const fid = params?.frameId;
      if (!fid || !mainFrameId || fid === mainFrameId) {
        suspend('Page.navigatedWithinDocument', { quiet: true });
        const nextUrl = params?.url || '';
        if (nextUrl && !isAllowedHubUrl(nextUrl, expectedOrigin)) {
          void revokeAndClose(`Disallowed SPA navigation (${nextUrl})`);
          return;
        }
        void verifyAndMount({ forceInject: false }).catch(() => {});
      }
      return;
    }

    if (method === 'Page.frameStoppedLoading' || method === 'Page.loadEventFired') {
      const fid = params?.frameId;
      if (!fid || !mainFrameId || fid === mainFrameId) {
        void verifyAndMount({ forceInject: false }).catch(() => {});
      }
      return;
    }

    if (method === 'Runtime.bindingCalled') {
      void handleBindingCalled(params);
    }
  });

  return {
    targetId,
    expectedOrigin,
    getScope() {
      return activeScope;
    },
    isVerified() {
      return !closed && verified && verifiedContextId !== null && Boolean(verifiedUniqueId);
    },
    getVerifiedContext() {
      return this.isVerified() ? { contextId: verifiedContextId, uniqueId: verifiedUniqueId } : null;
    },
    async start() {
      await client.send('Page.enable');
      const tree = await client.send('Page.getFrameTree');
      mainFrameId = String(tree?.frameTree?.frame?.id || '');
      if (!mainFrameId) throw new Error('Unable to resolve mainFrameId');
      await client.send('Runtime.enable');
      return verifyAndMount({ forceInject: true });
    },
    async ensureHealthy() {
      if (closed) return false;
      if (client.socket && client.socket.readyState !== 1) {
        throw new Error('CDP socket not open');
      }
      if (verifying) return false;
      return verifyAndMount({ forceInject: false });
    },
    async pushState(state) {
      if (!this.isVerified()) return false;
      const ctxId = verifiedContextId;
      const uid = verifiedUniqueId;
      const gen = sessionGen;
      if (!isContextStillTrusted(ctxId, uid, gen)) return false;
      const expr = `globalThis.__ptmodStickyBoard?.syncState?.(${JSON.stringify(state)})`;
      await client.send('Runtime.evaluate', { expression: expr, contextId: ctxId }).catch(() => {});
      return true;
    },
    async pushUpdateState(updateState) {
      if (!this.isVerified()) return false;
      const ctxId = verifiedContextId;
      const uid = verifiedUniqueId;
      const gen = sessionGen;
      if (!isContextStillTrusted(ctxId, uid, gen)) return false;
      const expr = `globalThis.__ptmodStickyBoard?.syncUpdateState?.(${JSON.stringify(updateState)})`;
      await client.send('Runtime.evaluate', { expression: expr, contextId: ctxId }).catch(() => {});
      return true;
    },
    async stop({ disposeUi = true } = {}) {
      const prevCtxId = verified ? verifiedContextId : null;
      suspend('session stop');
      closed = true;
      try { unsub?.(); } catch {}
      if (disposeUi && prevCtxId !== null) {
        await client.send('Runtime.evaluate', {
          expression: 'try { globalThis.__ptmodStickyBoard?.dispose?.(); } catch {}',
          contextId: prevCtxId
        }).catch(() => {});
      }
      try {
        await client.send('Runtime.removeBinding', { name: HOST_BINDING });
      } catch {}
      try { client.close(); } catch {}
    }
  };
}

export function startStickyBoardHost({
  store = null,
  storeManager = null,
  updateManager = null,
  version = '0.3.6',
  getVersion = null,
  portFile,
  pollIntervalMs = 2500,
  onLog = () => {}
}) {
  const activePortFile = resolveDevToolsPortFile({ portFile });
  const sessions = new Map(); // targetId -> targetSession
  const lockedOrigins = new Map(); // targetId -> initial verified loopback origin
  let stopped = false;
  let polling = false;
  let timer = null;

  const currentVersion = () => {
    try {
      const v = typeof getVersion === 'function' ? getVersion() : version;
      return String(v || version);
    } catch {
      return version;
    }
  };

  function broadcastState(state, excludeTargetId = '', scopeKey = 'local') {
    if (stopped) return;
    for (const [targetId, session] of sessions) {
      if (targetId === excludeTargetId) continue;
      if (session.getScope?.()?.scopeKey !== scopeKey) continue;
      void session.pushState(state);
    }
  }

  function broadcastUpdateState(updateState) {
    if (stopped) return;
    for (const session of sessions.values()) {
      void session.pushUpdateState(updateState);
    }
  }

  async function attachTarget(target, expectedPort) {
    const targetId = target.id;
    if (sessions.has(targetId) || stopped) return;
    if (!isLoopbackWsUrl(target.webSocketDebuggerUrl, expectedPort)) return;

    let targetOrigin;
    try {
      const u = new URL(target.url);
      if (!isAllowedHubUrl(u.href)) return;
      targetOrigin = u.origin;
    } catch {
      return;
    }

    const priorOrigin = lockedOrigins.get(targetId);
    if (priorOrigin && priorOrigin !== targetOrigin) {
      onLog(`Blocked target ${targetId}: origin changed from ${priorOrigin} to ${targetOrigin}`);
      return;
    }
    lockedOrigins.set(targetId, targetOrigin);

    const client = await connectCdp(target.webSocketDebuggerUrl);
    const session = createTargetSession({
      targetId,
      expectedOrigin: targetOrigin,
      initialTitle: String(target.title || ''),
      client,
      store,
      storeManager,
      updateManager,
      getVersion: currentVersion,
      onBroadcast: broadcastState,
      onRevoke: (tid) => {
        sessions.delete(tid);
      },
      onLog
    });

    sessions.set(targetId, session);
    client.socket.addEventListener('close', () => {
      if (sessions.get(targetId) === session) sessions.delete(targetId);
    });

    try {
      await session.start();
    } catch (err) {
      sessions.delete(targetId);
      await session.stop({ disposeUi: false });
      throw err;
    }
  }

  async function poll() {
    if (stopped || polling) return;
    polling = true;
    try {
      let portRaw;
      try {
        portRaw = readFileSync(activePortFile, 'utf8');
      } catch {
        return;
      }
      const port = Number(portRaw.split('\n')[0]?.trim());
      if (!Number.isInteger(port) || port < 1 || port > 65535) return;

      const res = await fetch(`http://127.0.0.1:${port}/json/list`, {
        redirect: 'error',
        signal: AbortSignal.timeout(4000)
      });
      if (!res.ok) return;
      const targets = await res.json();
      if (!Array.isArray(targets)) return;

      // Prune lockedOrigins only for targets that have completely disappeared from Chrome/Electron
      const allTargetIds = new Set(targets.map((t) => t?.id).filter(Boolean));
      for (const tid of lockedOrigins.keys()) {
        if (!allTargetIds.has(tid)) lockedOrigins.delete(tid);
      }

      const hubTargets = targets.filter((t) => isHubTarget(t, port));
      const liveIds = new Set(hubTargets.map((t) => t.id));

      for (const [id, session] of [...sessions.entries()]) {
        if (!liveIds.has(id)) {
          sessions.delete(id);
          await session.stop({ disposeUi: false });
        }
      }

      for (const target of hubTargets) {
        if (stopped) break;
        const existing = sessions.get(target.id);
        if (!existing) {
          try {
            await attachTarget(target, port);
          } catch (err) {
            onLog(`Attach failed (${target.id}): ${err.message}`);
          }
        } else {
          try {
            await existing.ensureHealthy();
          } catch {
            sessions.delete(target.id);
            await existing.stop({ disposeUi: false });
          }
        }
      }
    } catch (err) {
      if (!/ECONNREFUSED|fetch failed|aborted/i.test(String(err?.message || ''))) {
        onLog(`Poll note: ${err.message}`);
      }
    } finally {
      polling = false;
    }
  }

  void poll();
  timer = setInterval(() => { void poll(); }, pollIntervalMs);
  timer.unref?.();

  return {
    async stop({ disposeUi = true } = {}) {
      stopped = true;
      if (timer) clearInterval(timer);
      const all = [...sessions.values()];
      sessions.clear();
      await Promise.allSettled(all.map((s) => s.stop({ disposeUi })));
    },
    broadcastUpdateState,
    getClientCount() {
      return sessions.size;
    }
  };
}
