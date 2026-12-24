import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  createTargetSession,
  defaultReadBundle,
  HOST_BINDING,
  isAllowedHubUrl,
  isHubTarget,
  isLoopbackUrl,
  isLoopbackWsUrl,
  parseRemoteWindowTitle,
  resolveWindowScope
} from '../lib/cdp-host.mjs';
import { createBoardStore, createScopedBoardStoreManager } from '../lib/store.mjs';

function createMockCdpClient({
  href = 'http://127.0.0.1:5387/c/conv-1',
  mainFrameId = 'FRAME_MAIN',
  sshKind = '',
  sshHost = '',
  title = 'Antigravity'
} = {}) {
  const listeners = new Set();
  const calls = [];
  let closed = false;
  let currentHref = href;
  let mountedHash = '';
  let mountedScope = '';
  let mountedSessionId = '';
  let onEvaluateHook = null;

  const client = {
    get calls() { return calls; },
    get closed() { return closed; },
    setHref(nextHref) { currentHref = nextHref; },
    setOnEvaluate(fn) { onEvaluateHook = fn; },
    emit(method, params = {}) {
      for (const fn of [...listeners]) fn({ method, params });
    },
    onEvent(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    async send(method, params = {}) {
      calls.push({ method, params });
      if (method === 'Page.getFrameTree') {
        return { frameTree: { frame: { id: mainFrameId, url: currentHref } } };
      }
      if (method === 'Runtime.enable') {
        client.emit('Runtime.executionContextCreated', {
          context: {
            id: 10,
            uniqueId: 'uid-main-1',
            origin: new URL(currentHref).origin,
            auxData: { isDefault: true, frameId: mainFrameId }
          }
        });
        return {};
      }
      if (method === 'Runtime.evaluate') {
        if (onEvaluateHook) {
          const custom = await onEvaluateHook(params);
          if (custom !== undefined) return custom;
        }
        const expr = String(params.expression || '');
        if (expr.includes('location?.href')) {
          return { result: { value: currentHref } };
        }
        if (expr.includes('globalThis.sshRemote')) {
          return { result: { value: { kind: sshKind, host: sshHost, title } } };
        }
        if (expr.includes('__ptmodStickyBoard?.active')) {
          return {
            result: {
              value: Boolean(
                mountedHash
                && expr.includes(mountedHash)
                && (!mountedScope || expr.includes(mountedScope))
                && (!mountedSessionId || expr.includes(mountedSessionId))
              )
            }
          };
        }
        if (expr.includes('__ptmodStickyBoardBoot')) {
          const m = /"buildHash":"([^"]+)"/.exec(expr);
          if (m) mountedHash = m[1];
          const sm = /"scopeKey":"([^"]+)"/.exec(expr);
          if (sm) mountedScope = sm[1];
          const sid = /"sessionId":"([^"]+)"/.exec(expr);
          if (sid) mountedSessionId = sid[1];
          return { result: { value: true } };
        }
        return { result: { value: undefined } };
      }
      return {};
    },
    close() {
      closed = true;
    }
  };
  return client;
}

function flushMicrotasks() {
  return new Promise((r) => setTimeout(r, 15));
}

test('URL & WebSocket target validators enforce loopback, matching port, page path, and reject auth routes', () => {
  assert.equal(isLoopbackUrl('http://127.0.0.1:5387/c/abc'), true);
  assert.equal(isLoopbackUrl('https://example.com/c/abc'), false);

  assert.equal(isLoopbackWsUrl('ws://127.0.0.1:9222/devtools/page/ABC123', 9222), true);
  assert.equal(isLoopbackWsUrl('ws://127.0.0.1:9222/devtools/page/ABC123', 9333), false);
  assert.equal(isLoopbackWsUrl('ws://evil.example:9222/devtools/page/ABC123', 9222), false);
  assert.equal(isLoopbackWsUrl('ws://127.0.0.1:9222/devtools/browser/ABC123', 9222), false);
  assert.equal(isLoopbackWsUrl('wss://127.0.0.1:9222/devtools/page/ABC123', 9222), false);

  assert.equal(isAllowedHubUrl('http://127.0.0.1:5387/c/abc', 'http://127.0.0.1:5387'), true);
  assert.equal(isAllowedHubUrl('http://127.0.0.1:5387/login', 'http://127.0.0.1:5387'), false);
  assert.equal(isAllowedHubUrl('http://127.0.0.1:5387/onboarding', 'http://127.0.0.1:5387'), false);
  assert.equal(isAllowedHubUrl('http://127.0.0.1:9999/c/abc', 'http://127.0.0.1:5387'), false);

  assert.equal(isHubTarget({
    type: 'page',
    title: 'Antigravity',
    url: 'http://127.0.0.1:5387/c/test-123',
    webSocketDebuggerUrl: 'ws://127.0.0.1:9222/devtools/page/1'
  }, 9222), true);
  assert.equal(isHubTarget({
    type: 'page',
    title: 'Antigravity',
    url: 'http://127.0.0.1:5387/login',
    webSocketDebuggerUrl: 'ws://127.0.0.1:9222/devtools/page/2'
  }, 9222), false);
  assert.equal(isHubTarget({
    type: 'page',
    title: 'Antigravity',
    url: 'https://evil.example/c/test-123',
    webSocketDebuggerUrl: 'ws://127.0.0.1:9222/devtools/page/3'
  }, 9222), false);
});

test('createTargetSession accepts verified main-frame RPCs and rejects subframe, non-default, missing-context, and empty-uniqueId calls', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ptmod-cdp-1-'));
  try {
    const store = createBoardStore(dir);
    const client = createMockCdpClient();
    const session = createTargetSession({
      targetId: 't1',
      expectedOrigin: 'http://127.0.0.1:5387',
      client,
      store,
      readBundle: () => ({ rendererCode: '/* ok */', buildHash: 'hash1' })
    });

    assert.equal(await session.start(), true);
    assert.equal(session.isVerified(), true);

    // Add a subframe context, an isolated world context, and a context with empty uniqueId
    client.emit('Runtime.executionContextCreated', {
      context: { id: 20, uniqueId: 'uid-sub', origin: 'http://127.0.0.1:5387', auxData: { isDefault: true, frameId: 'FRAME_SUB' } }
    });
    client.emit('Runtime.executionContextCreated', {
      context: { id: 21, uniqueId: 'uid-iso', origin: 'http://127.0.0.1:5387', auxData: { isDefault: false, frameId: 'FRAME_MAIN' } }
    });
    client.emit('Runtime.executionContextCreated', {
      context: { id: 22, uniqueId: '', origin: 'http://127.0.0.1:5387', auxData: { isDefault: true, frameId: 'FRAME_MAIN' } }
    });

    const savePayload = (convId) => JSON.stringify({
      id: `req-${convId}`,
      method: 'board.save',
      params: { state: { notes: [{ conversationId: convId, title: convId }] } }
    });

    // All untrusted contexts must be rejected
    client.emit('Runtime.bindingCalled', { name: HOST_BINDING, executionContextId: 20, payload: savePayload('from-sub') });
    client.emit('Runtime.bindingCalled', { name: HOST_BINDING, executionContextId: 21, payload: savePayload('from-iso') });
    client.emit('Runtime.bindingCalled', { name: HOST_BINDING, executionContextId: 22, payload: savePayload('from-empty-uid') });
    client.emit('Runtime.bindingCalled', { name: HOST_BINDING, payload: savePayload('from-missing-ctx') });
    await flushMicrotasks();
    assert.equal(store.get().notes.length, 0);

    // Verified main-frame default context (id: 10) must succeed
    client.emit('Runtime.bindingCalled', { name: HOST_BINDING, executionContextId: 10, payload: savePayload('from-main') });
    await flushMicrotasks();
    assert.equal(store.get().notes.length, 1);
    assert.equal(store.get().notes[0].conversationId, 'from-main');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('createTargetSession suspends fail-closed during navigation and context teardown, then recovers after re-verification', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ptmod-cdp-2-'));
  try {
    const store = createBoardStore(dir);
    const client = createMockCdpClient();
    const session = createTargetSession({
      targetId: 't2',
      expectedOrigin: 'http://127.0.0.1:5387',
      client,
      store,
      readBundle: () => ({ rendererCode: '/* ok */', buildHash: 'hash2' })
    });

    assert.equal(await session.start(), true);
    assert.equal(session.isVerified(), true);

    // Navigation begins -> IMMEDIATELY suspended (fail-closed)
    client.emit('Page.frameStartedNavigating', { frameId: 'FRAME_MAIN' });
    assert.equal(session.isVerified(), false);
    assert.equal(await session.pushState(store.get()), false);

    // RPC arriving during slow navigation window must be rejected
    client.emit('Runtime.bindingCalled', {
      name: HOST_BINDING,
      executionContextId: 10,
      payload: JSON.stringify({ id: 'r1', method: 'board.save', params: { state: { notes: [{ conversationId: 'nav-race' }] } } })
    });
    await flushMicrotasks();
    assert.equal(store.get().notes.length, 0);

    // Contexts cleared & recreated on new route -> re-verified once stopped loading
    client.emit('Runtime.executionContextsCleared', {});
    assert.equal(session.isVerified(), false);
    client.setHref('http://127.0.0.1:5387/c/conv-2');
    client.emit('Runtime.executionContextCreated', {
      context: { id: 11, uniqueId: 'uid-main-2', origin: 'http://127.0.0.1:5387', auxData: { isDefault: true, frameId: 'FRAME_MAIN' } }
    });
    client.emit('Page.frameStoppedLoading', { frameId: 'FRAME_MAIN' });
    await flushMicrotasks();

    assert.equal(session.isVerified(), true);
    assert.equal(session.getVerifiedContext().contextId, 11);

    // Old contextId 10 is rejected; new verified contextId 11 succeeds
    client.emit('Runtime.bindingCalled', {
      name: HOST_BINDING,
      executionContextId: 10,
      payload: JSON.stringify({ id: 'r-old', method: 'board.save', params: { state: { notes: [{ conversationId: 'old-ctx' }] } } })
    });
    client.emit('Runtime.bindingCalled', {
      name: HOST_BINDING,
      executionContextId: 11,
      payload: JSON.stringify({ id: 'r-new', method: 'board.save', params: { state: { notes: [{ conversationId: 'new-ctx' }] } } })
    });
    await flushMicrotasks();
    assert.equal(store.get().notes.length, 1);
    assert.equal(store.get().notes[0].conversationId, 'new-ctx');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('createTargetSession revokes binding and disconnects on cross-port or auth-route navigation', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ptmod-cdp-3-'));
  try {
    const store = createBoardStore(dir);
    const client = createMockCdpClient();
    let revokedReason = '';
    const session = createTargetSession({
      targetId: 't3',
      expectedOrigin: 'http://127.0.0.1:5387',
      client,
      store,
      readBundle: () => ({ rendererCode: '/* ok */', buildHash: 'hash3' }),
      onRevoke: (_id, reason) => { revokedReason = reason; }
    });

    assert.equal(await session.start(), true);

    // Navigate SPA to /login -> must revoke binding and close socket immediately
    client.setHref('http://127.0.0.1:5387/login');
    client.emit('Page.navigatedWithinDocument', { frameId: 'FRAME_MAIN', url: 'http://127.0.0.1:5387/login' });
    await flushMicrotasks();

    assert.equal(session.isVerified(), false);
    assert.equal(client.closed, true);
    assert.match(revokedReason, /Disallowed SPA navigation/);
    assert.equal(client.calls.some((c) => c.method === 'Runtime.removeBinding' && c.params?.name === HOST_BINDING), true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('createTargetSession aborts cleanly if context is destroyed mid-injection and blocks RPCs after stop()', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ptmod-cdp-4-'));
  try {
    const store = createBoardStore(dir);
    const client = createMockCdpClient();

    // Destroy context while injection Runtime.evaluate is in flight
    client.setOnEvaluate(async (params) => {
      if (String(params.expression || '').includes('__ptmodStickyBoardBoot')) {
        client.emit('Runtime.executionContextDestroyed', { executionContextId: 10, executionContextUniqueId: 'uid-main-1' });
        return { result: { value: true } };
      }
      return undefined;
    });

    const session = createTargetSession({
      targetId: 't4',
      expectedOrigin: 'http://127.0.0.1:5387',
      client,
      store,
      readBundle: () => ({ rendererCode: '/* ok */', buildHash: 'hash4' })
    });

    assert.equal(await session.start(), false);
    assert.equal(session.isVerified(), false);

    // Recover with a new clean context, then test stop() race
    client.setOnEvaluate(null);
    client.emit('Runtime.executionContextCreated', {
      context: { id: 12, uniqueId: 'uid-main-12', origin: 'http://127.0.0.1:5387', auxData: { isDefault: true, frameId: 'FRAME_MAIN' } }
    });
    await flushMicrotasks();
    assert.equal(session.isVerified(), true);

    await session.stop({ disposeUi: true });
    assert.equal(session.isVerified(), false);
    client.emit('Runtime.bindingCalled', {
      name: HOST_BINDING,
      executionContextId: 12,
      payload: JSON.stringify({ id: 'after-stop', method: 'board.save', params: { state: { notes: [{ conversationId: 'should-ignore' }] } } })
    });
    await flushMicrotasks();
    assert.equal(store.get().notes.length, 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('parseRemoteWindowTitle and createTargetSession isolate SSH windows from local board state', async () => {
  assert.deepEqual(parseRemoteWindowTitle('Antigravity (SSH: dev-box-01)'), {
    kind: 'ssh',
    host: 'dev-box-01',
    scopeKey: 'ssh:dev-box-01',
    label: 'SSH · dev-box-01'
  });
  assert.deepEqual(parseRemoteWindowTitle('(2) Chat - Antigravity [WSL: Ubuntu]'), {
    kind: 'wsl',
    host: 'Ubuntu',
    scopeKey: 'wsl:Ubuntu',
    label: 'WSL · Ubuntu'
  });
  assert.equal(resolveWindowScope({ kind: 'ssh', host: 'gpu-node' }, 'Antigravity').scopeKey, 'ssh:gpu-node');

  const dir = mkdtempSync(join(tmpdir(), 'ptmod-cdp-ssh-'));
  try {
    const storeManager = createScopedBoardStoreManager(dir);
    storeManager.forScope('local').save({ notes: [{ conversationId: 'local-only', title: 'Local' }] });

    const broadcasts = [];
    const sshClient = createMockCdpClient({
      href: 'http://127.0.0.1:5387/c/remote-1',
      sshKind: 'ssh',
      sshHost: 'gpu-node',
      title: 'Antigravity (SSH: gpu-node)'
    });
    const sshSession = createTargetSession({
      targetId: 't-ssh',
      expectedOrigin: 'http://127.0.0.1:5387',
      initialTitle: 'Antigravity (SSH: gpu-node)',
      client: sshClient,
      storeManager,
      readBundle: () => ({ rendererCode: '/* ok */', buildHash: 'hash-ssh' }),
      onBroadcast: (state, tid, scopeKey) => broadcasts.push({ tid, scopeKey, count: state.notes.length })
    });

    assert.equal(await sshSession.start(), true);
    assert.equal(sshSession.getScope().scopeKey, 'ssh:gpu-node');

    // Boot payload injected into SSH window must NOT contain local notes
    const bootEval = sshClient.calls.find((c) => c.method === 'Runtime.evaluate' && String(c.params?.expression || '').includes('__ptmodStickyBoardBoot'));
    assert.equal(String(bootEval.params.expression).includes('local-only'), false);

    // Saving in SSH window writes only to ssh:gpu-node scope, leaving local untouched
    sshClient.emit('Runtime.bindingCalled', {
      name: HOST_BINDING,
      executionContextId: 10,
      payload: JSON.stringify({
        id: 'ssh-save',
        method: 'board.save',
        params: { state: { notes: [{ conversationId: 'remote-1', title: 'Remote Task' }] } }
      })
    });
    await flushMicrotasks();

    assert.equal(storeManager.forScope('local').reload().notes[0].conversationId, 'local-only');
    assert.equal(storeManager.forScope('ssh:gpu-node').reload().notes[0].conversationId, 'remote-1');
    assert.equal(broadcasts[0].scopeKey, 'ssh:gpu-node');

    // Unified local target accepts rc~ remote conversation URLs and receives legacyScopes in boot payload
    assert.equal(isHubTarget({
      type: 'page',
      title: 'Workspace',
      url: 'http://127.0.0.1:5387/c/rc~aaaaaaaa-v2~11111111-2222-3333-4444-555555555555',
      webSocketDebuggerUrl: 'ws://127.0.0.1:9222/devtools/page/9'
    }, 9222), true);

    const localClient = createMockCdpClient({
      href: 'http://127.0.0.1:5387/c/rc~aaaaaaaa-v2~11111111-2222-3333-4444-555555555555',
      title: 'Antigravity'
    });
    const localSession = createTargetSession({
      targetId: 't-local-unified',
      expectedOrigin: 'http://127.0.0.1:5387',
      initialTitle: 'Antigravity',
      client: localClient,
      storeManager,
      readBundle: () => ({ rendererCode: '/* ok */', buildHash: 'hash-local' })
    });
    assert.equal(await localSession.start(), true);
    const localBootEval = localClient.calls.find((c) => c.method === 'Runtime.evaluate' && String(c.params?.expression || '').includes('__ptmodStickyBoardBoot'));
    assert.equal(String(localBootEval.params.expression).includes('gpu-node'), true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('defaultReadBundle caches unchanged renderer file by stat and invalidates when version changes', () => {
  const first = defaultReadBundle('0.3.3');
  const second = defaultReadBundle('0.3.3');
  assert.equal(first.buildHash, second.buildHash);
  assert.equal(first.rendererCode, second.rendererCode);
  assert.equal(first.buildHash.length, 12);

  const bumped = defaultReadBundle('0.3.4');
  assert.notEqual(bumped.buildHash, first.buildHash);
});

test('re-attaching a new CDP session after stop(disposeUi:false) always calls Runtime.addBinding and re-injects even when executionContextCreated races start()', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ptmod-cdp-rebind-'));
  try {
    const store = createBoardStore(dir);
    // Simulate persistent browser page state surviving across CDP WebSocket reconnects
    let pageMountedHash = '';
    let pageMountedScope = '';
    let pageMountedSessionId = '';

    const makeClient = () => {
      const c = createMockCdpClient();
      c.setOnEvaluate(async (params) => {
        const expr = String(params.expression || '');
        if (expr.includes('__ptmodStickyBoard?.active')) {
          return {
            result: {
              value: Boolean(
                pageMountedHash
                && expr.includes(pageMountedHash)
                && expr.includes(pageMountedScope)
                && pageMountedSessionId
                && expr.includes(pageMountedSessionId)
              )
            }
          };
        }
        if (expr.includes('__ptmodStickyBoardBoot')) {
          const m = /"buildHash":"([^"]+)"/.exec(expr);
          if (m) pageMountedHash = m[1];
          const sm = /"scopeKey":"([^"]+)"/.exec(expr);
          if (sm) pageMountedScope = sm[1];
          const sid = /"sessionId":"([^"]+)"/.exec(expr);
          if (sid) pageMountedSessionId = sid[1];
          return { result: { value: true } };
        }
        return undefined;
      });
      return c;
    };

    // Session 1 attaches and mounts
    const client1 = makeClient();
    const session1 = createTargetSession({
      targetId: 't-rebind',
      expectedOrigin: 'http://127.0.0.1:5387',
      client: client1,
      store,
      readBundle: () => ({ rendererCode: '/* ok */', buildHash: 'same-hash' })
    });
    assert.equal(await session1.start(), true);
    const firstSessionId = pageMountedSessionId;
    assert.ok(firstSessionId);

    // Session 1 stops with disposeUi: false (leaves UI in page, removes binding, closes socket)
    await session1.stop({ disposeUi: false });

    // Session 2 connects to the SAME page where same-hash renderer is still active
    const client2 = makeClient();
    const session2 = createTargetSession({
      targetId: 't-rebind',
      expectedOrigin: 'http://127.0.0.1:5387',
      client: client2,
      store,
      readBundle: () => ({ rendererCode: '/* ok */', buildHash: 'same-hash' })
    });
    assert.equal(await session2.start(), true);

    // Must have re-added Runtime.addBinding and re-injected with a NEW sessionId!
    assert.equal(client2.calls.some((c) => c.method === 'Runtime.addBinding' && c.params?.name === HOST_BINDING), true);
    assert.ok(pageMountedSessionId && pageMountedSessionId !== firstSessionId);

    // Saving via Session 2 must persist to disk
    client2.emit('Runtime.bindingCalled', {
      name: HOST_BINDING,
      executionContextId: 10,
      payload: JSON.stringify({ id: 'save-after-rebind', method: 'board.save', params: { state: { notes: [{ conversationId: 'ci-pipe', title: 'CI' }] } } })
    });
    await flushMicrotasks();
    assert.equal(store.reload().notes.length, 1);
    assert.equal(store.reload().notes[0].conversationId, 'ci-pipe');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
