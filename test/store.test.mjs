import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createBoardStore, createScopedBoardStoreManager, MAX_BOARD_BYTES, resolveScopedBoardPath, sanitizeBoardState } from '../lib/store.mjs';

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
    assert.equal(store.isCorrupted(), false);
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
    assert.equal(store2.isCorrupted(), false);
    assert.equal(store2.get().ui.minimapHeight, 164);
    assert.equal(store2.get().ui.cardSize, 'compact');
    assert.equal(store2.get().ui.customLabels.lane0, 'Project 0 Lane');
    assert.equal(store2.get().notes[0].conversationId, 'c1');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('createBoardStore preserves corrupt board.json untouched on disk (read-only protection)', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ptmod-sb-corrupt-'));
  try {
    const rawCorrupt = '{"version": 1, "notes": [BROKEN_JSON';
    writeFileSync(join(dir, 'board.json'), rawCorrupt, 'utf8');

    const store = createBoardStore(dir);
    assert.equal(store.isCorrupted(), true);
    assert.throws(() => store.save({ notes: [] }), /Read-only protection active/);
    // Original corrupt content must remain completely untouched for manual recovery
    assert.equal(readFileSync(join(dir, 'board.json'), 'utf8'), rawCorrupt);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('createBoardStore rejects symlinked board.json and symlinked dataDir', () => {
  const base = mkdtempSync(join(tmpdir(), 'ptmod-sb-sym-'));
  try {
    const decoy = join(base, 'decoy.json');
    writeFileSync(decoy, '{"version":1,"notes":[]}', 'utf8');

    // Symlinked board.json
    const dir1 = join(base, 'd1');
    const storeSetup = createBoardStore(dir1);
    storeSetup.save({ notes: [] });
    rmSync(join(dir1, 'board.json'));
    symlinkSync(decoy, join(dir1, 'board.json'));

    const s1 = createBoardStore(dir1);
    assert.equal(s1.isCorrupted(), true);
    assert.match(s1.getLastError(), /symlink/i);
    assert.throws(() => s1.save({ notes: [] }));

    // Symlinked data directory
    const realDir = join(base, 'real');
    createBoardStore(realDir).save({ notes: [] });
    const symDir = join(base, 'sym-dir');
    symlinkSync(realDir, symDir);
    const s2 = createBoardStore(symDir);
    assert.equal(s2.isCorrupted(), true);
    assert.match(s2.getLastError(), /symlink/i);
    assert.throws(() => s2.save({ notes: [] }));
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test('createBoardStore rejects oversized board.json without overwriting it', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ptmod-sb-big-'));
  try {
    const huge = '{"x":"' + 'a'.repeat(MAX_BOARD_BYTES + 1024) + '"}';
    writeFileSync(join(dir, 'board.json'), huge, 'utf8');

    const store = createBoardStore(dir);
    assert.equal(store.isCorrupted(), true);
    assert.match(store.getLastError(), /exceeds/i);
    assert.throws(() => store.save({ notes: [] }));
    assert.equal(readFileSync(join(dir, 'board.json'), 'utf8').length, huge.length);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('createScopedBoardStoreManager isolates local, SSH, and WSL scopes safely without path traversal', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ptmod-sb-scopes-'));
  try {
    const mgr = createScopedBoardStoreManager(dir);
    const localStore = mgr.forScope('local');
    const sshA = mgr.forScope('ssh:dev-host-a');
    const sshB = mgr.forScope('ssh:../../etc/passwd');

    assert.equal(localStore.filePath, join(dir, 'board.json'));
    assert.match(sshA.filePath, /scopes\/ssh-dev-host-a-[0-9a-f]{12}\.json$/);
    assert.equal(resolveScopedBoardPath(dir, 'ssh:../../etc/passwd').startsWith(join(dir, 'scopes')), true);

    localStore.save({ notes: [{ conversationId: 'local-1', title: 'Local Chat' }] });
    sshA.save({ notes: [{ conversationId: 'remote-1', title: 'Remote Chat A' }] });
    sshB.save({ notes: [{ conversationId: 'remote-2', title: 'Remote Chat B' }] });

    assert.equal(mgr.forScope('local').reload().notes[0].conversationId, 'local-1');
    assert.equal(mgr.forScope('ssh:dev-host-a').reload().notes[0].conversationId, 'remote-1');
    assert.equal(mgr.forScope('ssh:../../etc/passwd').reload().notes[0].conversationId, 'remote-2');

    // listLegacyScopes returns non-empty remote scopes with preserved host metadata
    const legacy = mgr.listLegacyScopes();
    assert.equal(legacy.length, 2);
    const devScope = legacy.find((s) => s.host === 'dev-host-a');
    assert.ok(devScope);
    assert.equal(devScope.kind, 'ssh');
    assert.equal(devScope.noteCount, 1);
    assert.equal(devScope.notes[0].conversationId, 'remote-1');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('sanitizeBoardState preserves rc~ remote IDs, remote host metadata, and migration flags', () => {
  const rcId = 'rc~aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee-v2~11111111-2222-3333-4444-555555555555';
  const clean = sanitizeBoardState({
    ui: {
      unifiedSshNoticeSeen: true,
      migratedLegacyScopes: ['ssh-dev-host-a-abcdef123456.json', '../evil.json', 'ssh-dev-host-a-abcdef123456.json']
    },
    notes: [
      {
        conversationId: rcId,
        title: 'Remote Task',
        projectName: 'Project 1',
        remoteKind: 'ssh',
        remoteLocationId: 'rc~aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee-v2',
        remoteHost: 'dev-host-a'
      }
    ]
  });
  assert.equal(clean.ui.unifiedSshNoticeSeen, true);
  assert.deepEqual(clean.ui.migratedLegacyScopes, ['ssh-dev-host-a-abcdef123456.json']);
  assert.equal(clean.notes.length, 1);
  assert.equal(clean.notes[0].conversationId, rcId);
  assert.equal(clean.notes[0].remoteKind, 'ssh');
  assert.equal(clean.notes[0].remoteLocationId, 'rc~aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee-v2');
  assert.equal(clean.notes[0].remoteHost, 'dev-host-a');
});

test('sanitizeBoardState validates customTags, preserves active references, and clears deleted custom tags', () => {
  const clean = sanitizeBoardState({
    ui: {
      customTags: [
        { id: 'custom:bug_1', emoji: '🐛', label: 'Bug Fix' },
        { id: 'custom:bug_1', emoji: '🔥', label: 'Dup should drop' },
        { id: 'custom:noemoji', emoji: '', label: '待部署环境超过十个字符需要被安全截断测试' },
        { id: 'bad-id', emoji: '🚀', label: 'Invalid id' },
        { id: 'custom:empty', emoji: '🧪', label: '   ' }
      ]
    },
    notes: [
      { conversationId: 'c1', tag: 'urgent' },
      { conversationId: 'c2', tag: 'custom:bug_1' },
      { conversationId: 'c3', tag: 'custom:noemoji' },
      { conversationId: 'c4', tag: 'custom:deleted_tag' }
    ]
  });

  assert.equal(clean.ui.customTags.length, 2);
  assert.deepEqual(clean.ui.customTags[0], { id: 'custom:bug_1', emoji: '🐛', label: 'Bug Fix' });
  assert.equal(clean.ui.customTags[1].id, 'custom:noemoji');
  assert.equal(clean.ui.customTags[1].emoji, '');
  assert.equal(Array.from(clean.ui.customTags[1].label).length, 10);

  assert.equal(clean.notes[0].tag, 'urgent');
  assert.equal(clean.notes[1].tag, 'custom:bug_1');
  assert.equal(clean.notes[2].tag, 'custom:noemoji');
  assert.equal(clean.notes[3].tag, '');
});
