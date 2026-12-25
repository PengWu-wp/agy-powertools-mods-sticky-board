# Sticky Board (`agy-powertools-mods-sticky-board`)

[简体中文](./README.md) | **English** | [Agent Install Guide](./docs/INSTALL_AGENT.md)

**A better way to pin Antigravity conversations** — built to manage your active parallel chats and slash the overhead of hunting and switching across long sidebars.

Sticky Board turns conversations into **live-status, one-click sticky notes** pinned directly onto a 2D board inside Antigravity, with a resizable real-time minimap docked cleanly between `Powertools` and `Pinned`.

> Built as a zero-dependency companion mod for [Agy Powertools](https://github.com/WhiteBr1ck/agy-powertools).

<p align="center">
  <img src="./docs/images/sticky-board.png" alt="Sticky Board 2D conversation sticky-note board" width="100%" />
</p>
<p align="center">
  <img src="./docs/images/sidebar-minimap.png" alt="Sidebar minimap radar with live status glyphs and draft hover preview" width="100%" />
</p>

---

## Quick Install

> **Prerequisites**: [Agy Powertools](https://github.com/WhiteBr1ck/agy-powertools) installed (provides local `DevToolsActivePort`) and Node.js `>= 22`. No `npm install` or admin privileges required.

### Option 1: Let Antigravity Install It Automatically (Recommended)

Send this prompt directly to Antigravity (or Codex / Claude Code):

> Please install Sticky Board for Antigravity from https://github.com/PengWu-wp/agy-powertools-mods-sticky-board. Read README_EN.md and docs/INSTALL_AGENT.md first, run the unified installer (no npm install needed), keep all existing plugins, accounts, and chats intact, and do not force-quit Antigravity. Verify the installed version and sidecar log, then let me know the result.

See [docs/INSTALL_AGENT.md](./docs/INSTALL_AGENT.md) for the exact agent playbook.

### Option 2: Command Line

Clone the repo or download the ZIP, then run from the project directory:

```sh
# macOS / Linux
sh ./install.sh
```

```powershell
# Windows (PowerShell)
powershell -NoProfile -ExecutionPolicy Bypass -File .\install.ps1
```

Antigravity typically starts the sidecar automatically within **2–3 seconds**. If the minimap doesn't appear right away, verify it's enabled under **Customizations** or restart Antigravity once your current task finishes.

### Uninstall

```sh
# macOS / Linux (keeps board.json by default; pass --purge-data to remove data too)
sh ~/.gemini/config/plugins/agy-powertools-mods-sticky-board/uninstall.sh
```

```powershell
# Windows PowerShell (pass -PurgeData to remove board.json too)
powershell -NoProfile -ExecutionPolicy Bypass -File "$env:USERPROFILE\.gemini\config\plugins\agy-powertools-mods-sticky-board\uninstall.ps1"
```

---

## Interactive Playground (Try Without Installing)

- **Online Demo** (when GitHub Pages is enabled): https://pengwu-wp.github.io/agy-powertools-mods-sticky-board/demo/
- **Local Demo**: open [demo/index.html](./demo/index.html) directly in any browser

Try dragging mock sidebar chats directly onto the minimap, creating conversations across projects, triggering **Running / Needs Input / Done / Draft / Archived** live statuses, forking/renaming/archiving notes directly on the board with one-click Undo, resizing the minimap, toggling compact cards, and testing one-click jump.

---

## Features

- **Resizable Sidebar Minimap**:
  - Mounts between `Powertools` and `Pinned`; drag the bottom edge to resize (`64px–260px`, double-click to reset) or collapse.
  - Mirrors every sticky note's exact color and `(x, y)` coordinates in real time.
  - **Unmistakable 4-state status glyphs**:
    - **Blue spinning ring (`↻`) + shimmer**: AI is actively processing
    - **Amber pulsing `?` badge**: Waiting for your choice or approval
    - **Emerald `✓` checkmark badge**: Finished & ready to review (clears automatically once opened)
    - **Indigo pencil (`✎`) badge**: Unsent draft sitting in the composer (persists across chat switches with hover & card preview)
    - **White outline**: Currently active conversation
  - Hover any mini block for a preview tooltip; **click** to expand the board, **`⌘/Ctrl + click`** to jump straight to that chat.
  - **Drag-to-Pin Anywhere**: Drag any conversation directly from the Antigravity sidebar onto the minimap to pin (or reposition) it at the exact dropped `(x, y)` spot; when scrolled deep down the sidebar with the minimap off-screen, a floating drop dock automatically slides in at the top of the sidebar; the right-hand "Add Chat" drawer on the expanded 2D board also supports direct drag-and-drop placement.
- **2D Interactive Sticky Board (click minimap or press `Alt+B`)**:
  - **Smart Project Coloring**: Same-project chats automatically share a color; cross-project chats automatically pick an unused color.
  - **Compact & Expanded Card Modes**: Toggle between full and compact cards with one click.
  - **Marquee Multi-Select, Batch Actions, Custom Guides & Smart Tidy (with Undo)**: Drag on empty canvas space to **marquee-select multiple cards** (or `Shift/⌘/Ctrl+Click` to toggle), move the entire group rigidly without squishing against canvas edges, and use the floating selection bar to **batch-recolor, batch-tag/clear, or create a custom tag for the whole group**; switch between **Dot Grid / 3 Lanes / Quadrants** with double-click guide renaming, or run 4 **Smart Tidy** layouts—all backed by multi-step `⌘Z`/`Ctrl+Z` undo.
  - **One-Click Jump, Memos, Custom Tags & Quick Notes**: Click any chat card to jump immediately; add inline memos, built-in tags (`🔥 Urgent`, `⚠️ Blocked`, `👀 Review`, `✅ Done`), or **custom tags** (type text or emoji directly or pick a preset emoji, up to 16 custom tags capped at 10 chars each; minimap renders the leading emoji or text cleanly inside the tile, and deleting a custom tag automatically clears cards using it); double-click empty canvas space to drop standalone text notes.
  - **Direct Fork & Native Rename**: Hover any chat card to fork the underlying conversation right onto the board (automatically suffixed with `fork` / `fork 2`, placed neatly beside the source card inheriting its color, tag, and project with a clean empty memo, plus a one-click jump toast); click `✏️` on any chat card to rename the real Antigravity conversation title alongside its local memo.
  - **Direct Conversation Archive & 5.5s Undo**: Archive Antigravity conversations straight from a sticky card's hover pill (automatically removing the note from the board) with a 5.5-second **Undo** toast that restores both the chat and the note in place; active (`Running` / `Needs Input`) or drafted chats require a two-step confirmation; externally archived chats are visually flagged and restorable with one click.
  - **Unified Local + SSH Workspace (with Legacy Window Compatibility)**: Seamlessly supports Antigravity's unified window where local and SSH remote conversations live side-by-side—drag-to-pin, live status tracking, `⌘/Ctrl+Click` jump, fork, and archive work natively across hosts; remote mini-notes show a **compact top-left `>_` terminal badge color-coded per host**, hover tooltips display the full `SSH · <host>`, and board cards & search support host filtering. On upgrade, any legacy per-host `scopes/` notes trigger a non-destructive one-time migration banner with 3 choices (**Fill Open Gaps / Make Room on Right / Drag from Tabbed Mini Tray**, all `⌘Z`-undoable while keeping legacy files intact), while older standalone SSH/WSL windows remain fully isolated and compatible.
  - **Safe Built-In Auto-Updater (Zero Client Restart)**: Periodically checks GitHub Releases every 6 hours (with automatic web-redirect fallback on API rate limits and silent failure when offline), plus a manual **Check** button in the board footer. When a newer release is available, shows a subtle `↑ New` pill on the minimap and an update bar inside the board supporting **Skip version** or **Update Now** (strict GitHub HTTPS allowlist + mandatory SHA-256 verification + allowlisted atomic install + automatic sidecar hot-restart without closing Antigravity or touching board data).
  - **Auto Light/Dark Theme & Bilingual UI (EN / 中文)**: Automatically follows Antigravity's Light/Dark theme (with full `rgb`/`oklch`/`srgb` luminance probing and live switching) and language, with a footer `EN / 中文` toggle.

---

## Runtime Scope & Security Disclosure

1. **Zero binary patching**: Never modifies `app.asar`, Antigravity installation files, or any files inside `agy-powertools/`.
2. **Minimal, Transparent Network Scope & Mandatory SHA-256 Verification**:
   - Runtime UI integration connects exclusively to loopback `http://127.0.0.1:<port>/json/list` (`redirect: 'error'`) and verified `ws://<loopback>:<port>/devtools/page/<id>` via Antigravity's local `DevToolsActivePort`, suspending fail-closed on navigation or execution context teardown until main-frame default context and origin are re-verified.
   - **External network calls are strictly limited to GitHub Releases updates**: contacts only `https://api.github.com/repos/PengWu-wp/agy-powertools-mods-sticky-board/releases/latest`, `https://github.com/PengWu-wp/agy-powertools-mods-sticky-board/releases/...`, and `https://*.githubusercontent.com`. Never silently downloads or executes remote code; downloads occur only when the user explicitly clicks **Update Now** and require matching `SHA-256` checksums, manifest identity checks, and strict file-path allowlisting before atomic installation.
3. **Zero credential access**: Never reads OAuth tokens, refresh tokens, or OS keyrings, and explicitly refuses auth/onboarding routes.
4. **Isolated local storage with symlink & corruption protection**: Persists state only under `~/.gemini/antigravity/plugin_data/agy-powertools-mods-sticky-board/` (`board.json` for local windows, per-host files under `scopes/` for SSH/WSL, and `update-check.json` for update check cache & skipped version) using atomic writes, rejecting symlinks and preserving corrupted files read-only without silent overwrite.
5. **Safe DOM rendering**: Zero `innerHTML`, `outerHTML`, `insertAdjacentHTML`, or `eval`; all styles and mounted roots are isolated under `data-agy-ext-root="agy-powertools-mods-sticky-board"` and `.ptmod-sb-*`.

> Note: Windows PowerShell scripts follow standard Antigravity/Powertools paths and have not yet been verified on a physical Windows machine—issues and PRs are welcome.

## License

[MIT](./LICENSE)
