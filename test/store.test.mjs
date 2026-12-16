import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createBoardStore, sanitizeBoardState } from '../lib/store.mjs';
import { isHubTarget, isLoopbackUrl } from '../lib/cdp-host.mjs';

test('sanitizeBoardState clamps coords/height, validates v0.2 UI fields, and deduplicates conversations', () => {
  const clean = sanitizeBoardState({
    ui: {
      minimapCollapsed: 1,
      minimapHeight: 999,
      backgroundMode: 'invalid-bg',
      cardSize: 'compact',
      language: 'en',
      customLabels: {
        lane0: '  Mainline  ',
        badKey: 'should drop'
      }
    },
    notes: [
      { id: 'conv:a', conversationId: 'a', projectName: 'Project 0', color: 'sky', tag: 'blocked', x: -0.5, y: 2.3, memo: 'sample memo' },
      { id: 'conv:a-dup', conversationId: 'a', color: 'rose', x: 0.5, y: 0.5 },
      { id: 'memo:1', kind: 'memo', title: 'Idea', color: 'not-a-color', tag: 'nope', x: 0.33, y: 0.77 },
      { id: 'bad-empty-conv', kind: 'conversation', conversationId: '   ' }
    ]
  });

  assert.equal(clean.ui.minimapCollapsed, true);
  assert.equal(clean.ui.minimapHeight, 260);
  assert.equal(clean.ui.backgroundMode, 'dots');
  assert.equal(clean.ui.cardSize, 'compact');
  assert.equal(clean.ui.language, 'en');
  assert.deepEqual(clean.ui.customLabels, { lane0: 'Mainline' });
  assert.equal(clean.notes.length, 2);
  assert.equal(clean.notes[0].x, 0.02);
  assert.equal(clean.notes[0].y, 0.98);
  assert.equal(clean.notes[0].color, 'sky');
  assert.equal(clean.notes[0].tag, 'blocked');
  assert.equal(clean.notes[1].kind, 'memo');
  assert.equal(clean.notes[1].color, 'amber');
  assert.equal(clean.notes[1].tag, '');
});

test('createBoardStore persists and reloads v0.2 settings atomically', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ptmod-sb-test-'));
  try {
    const store = createBoardStore(dir);
    assert.deepEqual(store.get().notes, []);
    assert.equal(store.get().ui.minimapHeight, 108);
    assert.equal(store.get().ui.cardSize, 'normal');

    const saved = store.save({
      ui: {
        minimapCollapsed: false,
        minimapHeight: 164,
        backgroundMode: 'lanes',
        cardSize: 'compact',
        language: 'zh',
        customLabels: { lane0: 'Project 0 Lane' }
      },
      notes: [
        { conversationId: 'c1', title: 'Conversation 0', projectName: 'Project 0', color: 'amber', x: 0.25, y: 0.4, memo: 'sample note' }
      ]
    });
    assert.equal(existsSync(store.filePath), true);
    assert.equal(saved.notes.length, 1);

    const store2 = createBoardStore(dir);
    assert.equal(store2.get().ui.minimapHeight, 164);
    assert.equal(store2.get().ui.cardSize, 'compact');
    assert.equal(store2.get().ui.customLabels.lane0, 'Project 0 Lane');
    assert.equal(store2.get().notes[0].conversationId, 'c1');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('isLoopbackUrl and isHubTarget only accept local Antigravity pages', () => {
  assert.equal(isLoopbackUrl(new URL('http://127.0.0.1:5387/c/abc')), true);
  assert.equal(isLoopbackUrl(new URL('https://example.com/c/abc')), false);
  assert.equal(isHubTarget({
    type: 'page',
    title: 'Antigravity',
    url: 'http://127.0.0.1:5387/c/test-123',
    webSocketDebuggerUrl: 'ws://127.0.0.1:9222/devtools/page/1'
  }), true);
  assert.equal(isHubTarget({
    type: 'page',
    title: 'Antigravity',
    url: 'https://evil.example/c/test-123',
    webSocketDebuggerUrl: 'ws://127.0.0.1:9222/devtools/page/2'
  }), false);
});
