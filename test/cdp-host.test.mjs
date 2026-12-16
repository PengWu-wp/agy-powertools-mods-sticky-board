import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  createTargetSession,
  HOST_BINDING,
  isAllowedHubUrl,
  isHubTarget,
  isLoopbackUrl,
  isLoopbackWsUrl
} from '../lib/cdp-host.mjs';
import { createBoardStore } from '../lib/store.mjs';

function createMockCdpClient({ href = 'http://127.0.0.1:5387/c/conv-1', mainFrameId = 'FRAME_MAIN' } = {}) {
  const listeners = new Set();
  const calls = [];
  let closed = false;
  let currentHref = href;
  let mountedHash = '';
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
        if (expr.includes('__ptmodStickyBoard?.active')) {
          return { result: { value: Boolean(mountedHash && expr.includes(mountedHash)) } };
        }
        if (expr.includes('__ptmodStickyBoardBoot')) {
          const m = /"buildHash":"([^"]+)"/.exec(expr);
          if (m) mountedHash = m[1];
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
