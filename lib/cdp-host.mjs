import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, posix, win32 } from 'node:path';
import { fileURLToPath } from 'node:url';

const HOST_BINDING = '__ptmodStickyBoardHost';
const RENDERER_PATH = join(dirname(fileURLToPath(import.meta.url)), 'renderer.js');

const HUB_TITLE_RE = /(?:(?:^| - |\(\d+\) )Antigravity(?:\s*(?:\([^)]+\)|\[[^\]]+\]))?|(?:\s|^)(?:\((?:SSH|WSL):\s*[^)]+\)|\[(?:SSH|WSL):\s*[^\]]+\]))$/;
const HUB_PATH_RE = /^\/(?:c\/[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}|powertools|customizations|automations)(?:\/|$)/;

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

export function isLoopbackUrl(url) {
  if (!url) return false;
  const host = String(url.hostname || '').toLowerCase();
  return (url.protocol === 'http:' || url.protocol === 'https:')
    && (host === 'localhost' || host === '127.0.0.1' || host === '[::1]' || host === '::1');
}

export function isHubTarget(target) {
  if (target?.type !== 'page' || !target?.webSocketDebuggerUrl) return false;
  let url;
  try { url = new URL(target.url); } catch { return false; }
  if (!isLoopbackUrl(url)) return false;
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

function readRendererBundle(version) {
  const rendererCode = readFileSync(RENDERER_PATH, 'utf8');
  const buildHash = createHash('sha256').update(version + ':' + rendererCode).digest('hex').slice(0, 12);
  return { rendererCode, buildHash };
}

function buildInjectSource(initialState, version) {
  const { rendererCode, buildHash } = readRendererBundle(version);
  const boot = `globalThis.__ptmodStickyBoardBoot = ${JSON.stringify({
    version,
    buildHash,
    bindingName: HOST_BINDING,
    initialState
  })};`;
  return { source: `${boot}\n${rendererCode}`, buildHash };
}

export function startStickyBoardHost({
  store,
  version = '0.2.0',
  getVersion = null,
  portFile,
  pollIntervalMs = 2500,
  onLog = () => {}
}) {
  const activePortFile = resolveDevToolsPortFile({ portFile });
  const clients = new Map();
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

  async function replyToClient(client, contextId, requestId, payload) {
    const expr = `globalThis.__ptmodStickyBoard?.receive?.(${JSON.stringify(requestId)}, ${JSON.stringify(payload)})`;
    await client.send('Runtime.evaluate', {
      expression: expr,
      ...(contextId ? { contextId } : {})
    }).catch(() => {});
  }

  function broadcastState(state, excludeTargetId = '') {
    const expr = `globalThis.__ptmodStickyBoard?.syncState?.(${JSON.stringify(state)})`;
    for (const [targetId, client] of clients) {
      if (targetId === excludeTargetId) continue;
      void client.send('Runtime.evaluate', { expression: expr }).catch(() => {});
    }
  }

  async function handleRpc(targetId, client, contextId, rawPayload) {
    let req;
    try { req = JSON.parse(rawPayload); } catch { return; }
    const { id, method, params } = req || {};
    if (!id || !method) return;
    try {
      if (method === 'board.load') {
        await replyToClient(client, contextId, id, { ok: true, state: store.reload() });
        return;
      }
      if (method === 'board.save') {
        const saved = store.save(params?.state);
        await replyToClient(client, contextId, id, { ok: true, state: saved });
        broadcastState(saved, targetId);
        return;
      }
      if (method === 'board.ping') {
        await replyToClient(client, contextId, id, { ok: true, version: currentVersion() });
        return;
      }
      await replyToClient(client, contextId, id, { ok: false, error: `Unknown method: ${method}` });
    } catch (err) {
      await replyToClient(client, contextId, id, { ok: false, error: err?.message || 'Host error' });
    }
  }

  async function injectIntoClient(targetId, client) {
    const ver = currentVersion();
    await client.send('Runtime.enable');
    await client.send('Runtime.addBinding', { name: HOST_BINDING });
    const { source, buildHash } = buildInjectSource(store.reload(), ver);
    const evalRes = await client.send('Runtime.evaluate', { expression: source });
    if (evalRes?.exceptionDetails) {
      const msg = evalRes.exceptionDetails.exception?.description || evalRes.exceptionDetails.text || 'Inject error';
      throw new Error(msg);
    }
    onLog(`Mounted Sticky Board v${ver} (${buildHash}) on target ${targetId}`);
  }

  async function attachTarget(target) {
    const targetId = target.id;
    if (clients.has(targetId)) return;
    const client = await connectCdp(target.webSocketDebuggerUrl);
    clients.set(targetId, client);

    client.socket.addEventListener('close', () => {
      clients.delete(targetId);
    });

    client.onEvent((event) => {
      if (event.method === 'Runtime.bindingCalled' && event.params?.name === HOST_BINDING) {
        void handleRpc(targetId, client, event.params.executionContextId, event.params.payload);
      }
    });

    try {
      await injectIntoClient(targetId, client);
    } catch (err) {
      clients.delete(targetId);
      client.close();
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
        signal: AbortSignal.timeout(4000)
      });
      if (!res.ok) return;
      const targets = await res.json();
      if (!Array.isArray(targets)) return;

      const hubTargets = targets.filter(isHubTarget);
      const liveIds = new Set(hubTargets.map((t) => t.id));

      for (const [id, client] of [...clients.entries()]) {
        if (!liveIds.has(id)) {
          clients.delete(id);
          client.close();
        }
      }

      const ver = currentVersion();
      const { buildHash } = readRendererBundle(ver);

      for (const target of hubTargets) {
        const existing = clients.get(target.id);
        if (!existing) {
          try {
            await attachTarget(target);
          } catch (err) {
            onLog(`Attach failed (${target.id}): ${err.message}`);
          }
        } else {
          // Health-check & automatic hot-reload when renderer.js or version changes
          try {
            const check = await existing.send('Runtime.evaluate', {
              expression: `Boolean(globalThis.__ptmodStickyBoard?.active && globalThis.__ptmodStickyBoard?.buildHash === ${JSON.stringify(buildHash)})`,
              returnByValue: true
            });
            if (!check?.result?.value) {
              await injectIntoClient(target.id, existing);
            }
          } catch {
            clients.delete(target.id);
            existing.close();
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
      const all = [...clients.values()];
      clients.clear();
      if (disposeUi) {
        await Promise.allSettled(
          all.map((c) => c.send('Runtime.evaluate', {
            expression: 'try { globalThis.__ptmodStickyBoard?.dispose?.(); } catch {}'
          }))
        );
      }
      for (const c of all) c.close();
    },
    getClientCount() {
      return clients.size;
    }
  };
}
