import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const RENDERER_PATH = join(dirname(fileURLToPath(import.meta.url)), '..', 'lib', 'renderer.js');

function createFakeDom() {
  class FakeClassList {
    constructor(el) { this.el = el; }
    _set() {
      return new Set(String(this.el.className || '').split(/\s+/).filter(Boolean));
    }
    _save(set) {
      this.el.className = [...set].join(' ');
    }
    add(...cls) {
      const s = this._set();
      for (const c of cls) if (c) s.add(c);
      this._save(s);
    }
    remove(...cls) {
      const s = this._set();
      for (const c of cls) s.delete(c);
      this._save(s);
    }
    contains(c) { return this._set().has(c); }
    toggle(c, force) {
      const s = this._set();
      const on = force === undefined ? !s.has(c) : Boolean(force);
      if (on) s.add(c); else s.delete(c);
      this._save(s);
      return on;
    }
  }

  class FakeElement {
    constructor(tagName) {
      this.tagName = String(tagName || 'DIV').toUpperCase();
      this.nodeType = 1;
      this.children = [];
      this.childNodes = this.children;
      this.parentElement = null;
      this.parentNode = null;
      this.attributes = new Map();
      this.style = {};
      this.dataset = new Proxy({}, {
        get: (_, prop) => this.attributes.get(`data-${String(prop).replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`)}`),
        set: (_, prop, val) => {
          this.attributes.set(`data-${String(prop).replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`)}`, String(val));
          return true;
        }
      });
      this.className = '';
      this.classList = new FakeClassList(this);
      this.listeners = new Map();
      this._textContent = '';
      this.value = '';
      this.disabled = false;
    }
    get childElementCount() { return this.children.length; }
    get isConnected() {
      let cur = this;
      while (cur.parentElement) cur = cur.parentElement;
      return cur === doc.documentElement;
    }
    get nextSibling() {
      if (!this.parentElement) return null;
      const idx = this.parentElement.children.indexOf(this);
      return idx >= 0 && idx + 1 < this.parentElement.children.length ? this.parentElement.children[idx + 1] : null;
    }
    get textContent() {
      if (this.children.length === 0) return this._textContent;
      return this._textContent + this.children.map((c) => c.textContent).join('');
    }
    set textContent(val) {
      for (const ch of this.children) { ch.parentElement = null; ch.parentNode = null; }
      this.children.length = 0;
      this._textContent = String(val ?? '');
    }
    setAttribute(k, v) {
      if (k === 'class') this.className = String(v);
      else if (k === 'title') this.title = String(v);
      else this.attributes.set(k, String(v));
    }
    getAttribute(k) {
      if (k === 'class') return this.className;
      if (k === 'title') return this.title ?? null;
      return this.attributes.has(k) ? this.attributes.get(k) : null;
    }
    removeAttribute(k) { this.attributes.delete(k); }
    appendChild(child) {
      if (!child) return child;
      if (child.parentElement) child.remove();
      child.parentElement = this;
      child.parentNode = this;
      this.children.push(child);
      return child;
    }
    insertBefore(child, ref) {
      if (!ref) return this.appendChild(child);
      if (child.parentElement) child.remove();
      const idx = this.children.indexOf(ref);
      child.parentElement = this;
      child.parentNode = this;
      if (idx === -1) this.children.push(child);
      else this.children.splice(idx, 0, child);
      return child;
    }
    remove() {
      if (!this.parentElement) return;
      const idx = this.parentElement.children.indexOf(this);
      if (idx >= 0) this.parentElement.children.splice(idx, 1);
      this.parentElement = null;
      this.parentNode = null;
    }
    contains(node) {
      let cur = node;
      while (cur) {
        if (cur === this) return true;
        cur = cur.parentElement;
      }
      return false;
    }
    addEventListener(type, fn) {
      if (!this.listeners.has(type)) this.listeners.set(type, new Set());
      this.listeners.get(type).add(fn);
    }
    removeEventListener(type, fn) {
      this.listeners.get(type)?.delete(fn);
    }
    dispatchClick() {
      const fns = this.listeners.get('click');
      if (!fns) return;
      const ev = { stopPropagation() {}, preventDefault() {}, target: this, currentTarget: this };
      for (const fn of [...fns]) fn(ev);
    }
    focus() { doc.activeElement = this; }
    select() {}
    getBoundingClientRect() { return { left: 10, top: 10, right: 250, bottom: 160, width: 240, height: 150 }; }
    matches(sel) {
      return sel.split(',').some((raw) => {
        const s = raw.trim();
        if (!s) return false;
        if (s.startsWith('.')) return this.classList.contains(s.slice(1));
        const attrMatch = /^\[([a-zA-Z0-9_-]+)(?:="([^"]*)")?\]$/.exec(s);
        if (attrMatch) {
          const val = this.getAttribute(attrMatch[1]);
          return attrMatch[2] === undefined ? val !== null : val === attrMatch[2];
        }
        return this.tagName.toLowerCase() === s.toLowerCase();
      });
    }
    closest(sel) {
      let cur = this;
      while (cur) {
        if (cur.matches?.(sel)) return cur;
        cur = cur.parentElement;
      }
      return null;
    }
    querySelectorAll(sel) {
      const out = [];
      const walk = (node) => {
        for (const ch of node.children) {
          if (ch.nodeType === 1) {
            if (ch.matches(sel)) out.push(ch);
            walk(ch);
          }
        }
      };
      walk(this);
      return out;
    }
    querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
  }

  const doc = {
    documentElement: null,
    head: null,
    body: null,
    activeElement: null,
    title: 'Project 0 - Antigravity',
    createElement: (tag) => new FakeElement(tag),
    createElementNS: (_ns, tag) => new FakeElement(tag),
    createTextNode: (text) => {
      const t = new FakeElement('#text');
      t.nodeType = 3;
      t._textContent = String(text ?? '');
      return t;
    },
    addEventListener() {},
    removeEventListener() {},
    querySelectorAll: (sel) => doc.documentElement.querySelectorAll(sel),
    querySelector: (sel) => doc.documentElement.querySelector(sel)
  };
  doc.documentElement = new FakeElement('html');
  doc.documentElement.lang = 'zh-CN';
  doc.head = doc.documentElement.appendChild(new FakeElement('head'));
  doc.body = doc.documentElement.appendChild(new FakeElement('body'));

  const sidebar = doc.body.appendChild(new FakeElement('div'));
  const ptMgmt = sidebar.appendChild(new FakeElement('div'));
  ptMgmt.setAttribute('data-agy-powertools-root', 'management');

  return { doc, FakeElement };
}

test('renderer.js boots cleanly, renders built-in & custom tags on minimap & overlay, supports create/delete, and disposes cleanly', () => {
  const { doc } = createFakeDom();
  const rpcCalls = [];
  const intervals = new Set();
  const timeouts = new Set();

  const sandbox = {
    document: doc,
    window: null,
    navigator: { language: 'zh-CN' },
    location: { href: 'http://127.0.0.1:42000/c/conv-1', pathname: '/c/conv-1' },
    localStorage: { getItem: () => null, setItem() {} },
    MutationObserver: class { observe() {} disconnect() {} },
    getComputedStyle: () => ({ backgroundColor: 'rgb(18, 20, 24)', color: 'rgb(240, 242, 246)' }),
    setInterval: (fn) => { const id = Symbol('iv'); intervals.add(id); return id; },
    clearInterval: (id) => { intervals.delete(id); },
    setTimeout: (fn) => { const id = Symbol('to'); timeouts.add(id); return id; },
    clearTimeout: (id) => { timeouts.delete(id); },
    requestAnimationFrame: (fn) => { fn(); return 1; },
    cancelAnimationFrame() {},
    CSS: { escape: (s) => s },
    Intl,
    URL,
    Date,
    Math,
    JSON,
    Object,
    Array,
    Map,
    Set,
    RegExp,
    Error,
    Promise,
    Number,
    String,
    Boolean,
    console,
    __ptmodStickyBoardHost: (payload) => {
      const msg = JSON.parse(payload);
      rpcCalls.push(msg);
      if (msg.method === 'board.load') {
        sandbox.__ptmodStickyBoard?.receive(msg.id, { ok: true, state: sandbox.__ptmodStickyBoardBoot.initialState });
      } else if (msg.method === 'board.listLegacyScopes') {
        sandbox.__ptmodStickyBoard?.receive(msg.id, { ok: true, scopes: [] });
      } else if (msg.method === 'board.save') {
        sandbox.__ptmodStickyBoard?.receive(msg.id, { ok: true, state: msg.params.state });
      }
    },
    __ptmodStickyBoardBoot: {
      version: '0.3.3',
      buildHash: 'test-smoke-1',
      bindingName: '__ptmodStickyBoardHost',
      scope: { scopeKey: 'local', kind: 'local', host: '', label: '' },
      initialState: {
        version: 1,
        updatedAtMs: 1700000000000,
        ui: {
          minimapCollapsed: false,
          minimapHeight: 108,
          cardSize: 'normal',
          backgroundMode: 'dots',
          language: 'zh',
          customTags: [
            { id: 'custom:emoji_1', emoji: '', label: '🚀 发布' },
            { id: 'custom:eng_1', emoji: '', label: 'WIP' },
            { id: 'custom:zh_1', emoji: '', label: '重' }
          ]
        },
        notes: [
          { id: 'conv:conv-1', kind: 'conversation', conversationId: 'conv-1', title: 'Chat 1', color: 'amber', tag: 'urgent', x: 0.2, y: 0.3, zIndex: 1 },
          { id: 'conv:conv-2', kind: 'conversation', conversationId: 'conv-2', title: 'Chat 2', color: 'sky', tag: 'custom:emoji_1', x: 0.5, y: 0.3, zIndex: 2 },
          { id: 'conv:rc~loc1~conv-3', kind: 'conversation', conversationId: 'rc~loc1~conv-3', title: 'Remote Chat', color: 'violet', tag: 'custom:eng_1', remoteKind: 'ssh', remoteLocationId: 'rc~loc1', remoteHost: 'dev-box-01', x: 0.8, y: 0.3, zIndex: 3 },
          { id: 'conv:conv-4', kind: 'conversation', conversationId: 'conv-4', title: 'Chat 4', color: 'emerald', tag: 'custom:zh_1', x: 0.5, y: 0.7, zIndex: 4 }
        ]
      }
    }
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  sandbox.addEventListener = () => {};
  sandbox.removeEventListener = () => {};
  sandbox.matchMedia = () => ({ matches: true, addEventListener() {}, removeEventListener() {} });

  const code = readFileSync(RENDERER_PATH, 'utf8');
  vm.runInNewContext(code, sandbox, { filename: 'renderer.js' });

  // Verify boot succeeded and host binding is guarded against stale closures
  assert.ok(sandbox.__ptmodStickyBoard?.active);
  assert.equal(Boolean(sandbox.__ptmodStickyBoardHost.__ptmodGuard), true);

  // Verify minimap rendered all 4 notes with expected tag glyphs + SSH badge
  const miniNotes = doc.querySelectorAll('.ptmod-sb-mini-note');
  assert.equal(miniNotes.length, 4);
  const glyphs = miniNotes.map((n) => n.querySelector('.ptmod-sb-mini-tag-center')?.textContent);
  assert.deepEqual(glyphs, ['🔥', '🚀', 'WIP', '重']);
  assert.equal(miniNotes[2].classList.contains('has-remote'), true);
  assert.equal(miniNotes[2].querySelector('.ptmod-sb-mini-remote')?.dataset.remoteKind, 'SSH');
  assert.ok(miniNotes[2].querySelector('.ptmod-sb-mini-remote')?.querySelector('svg'));

  // Open 2D overlay and verify tag picker + custom tag creator + deletion work without throwing
  sandbox.__ptmodStickyBoard.open();
  const overlay = doc.querySelector('[data-testid="ptmod-sticky-board-overlay"]');
  assert.ok(overlay);

  const cards = overlay.querySelectorAll('.ptmod-sb-card');
  assert.equal(cards.length, 4);

  // Open tag menu on first card, click "+ 自定义标签", submit a new tag, then delete a custom tag
  const tagBtn = cards[0].querySelectorAll('.ptmod-sb-icon-btn').find((b) => /标签|tag/i.test(b.title || ''));
  assert.ok(tagBtn);
  tagBtn.dispatchClick();

  const addBtn = overlay.querySelector('.ptmod-sb-tag-add-btn');
  assert.ok(addBtn);
  assert.ok(overlay.querySelector('.ptmod-sb-tag-scroll'));
  addBtn.dispatchClick();

  const labelInput = overlay.querySelector('.ptmod-sb-tag-label-input');
  assert.ok(labelInput);
  labelInput.value = 'TEST';
  const saveBtn = overlay.querySelector('.ptmod-sb-tag-creator-actions')?.querySelector('.primary');
  assert.ok(saveBtn);
  saveBtn.dispatchClick();

  // First note should now show TEST on minimap
  const updatedGlyphs = doc.querySelectorAll('.ptmod-sb-mini-note').map((n) => n.querySelector('.ptmod-sb-mini-tag-center')?.textContent);
  assert.equal(updatedGlyphs[0], 'TEST');

  // Reopen tag menu and delete the custom tag; card should clear back to no tag
  const cardsAfter = overlay.querySelectorAll('.ptmod-sb-card');
  const tagBtnAfter = cardsAfter[0].querySelectorAll('.ptmod-sb-icon-btn').find((b) => /标签|tag/i.test(b.title || ''));
  tagBtnAfter.dispatchClick();
  const delBtns = overlay.querySelectorAll('.ptmod-sb-tag-del');
  assert.equal(delBtns.length, 4);
  delBtns[3].dispatchClick();
  assert.equal(doc.querySelectorAll('.ptmod-sb-mini-note')[0].querySelector('.ptmod-sb-mini-tag-center'), null);

  // Verify clean dispose removes all DOM nodes and clears poll interval
  sandbox.__ptmodStickyBoard.dispose();
  assert.equal(sandbox.__ptmodStickyBoard.active, false);
  assert.equal(doc.querySelectorAll('[data-ptmod-sticky-board]').length, 0);
  assert.equal(intervals.size, 0);
});
