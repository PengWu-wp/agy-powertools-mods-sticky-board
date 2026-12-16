# Agent 自动安装指南 / Agent Installation Guide

[中文指南](#中文指南) | [English Guide](#english-guide)

---

## 中文指南

适用于 Antigravity、Codex、Claude Code 等可以执行本地命令的 AI Agent。本插件**零外部 npm 依赖**，安装过程不发送任何模型请求，不修改 Antigravity 客户端安装包（`app.asar`）或 `agy-powertools` 本体文件。

### 从 GitHub 仓库安装

1. 使用用户提供的仓库地址（默认：`https://github.com/PengWu-wp/agy-powertools-mods-sticky-board`），先阅读本文件与 `README.md`。
2. 将仓库克隆到临时目录（例如 `/tmp/agy-powertools-mods-sticky-board`）或下载正式 Release ZIP 并解压。
3. 核对目录内存在 `plugin.json`，且其中 `"name"` 为 `"agy-powertools-mods-sticky-board"`。
4. 在项目目录执行统一安装入口（**无需 `npm install`**，**无需管理员权限**）：
   - **macOS / Linux**：`sh ./install.sh --json`
   - **Windows (PowerShell)**：`powershell -NoProfile -ExecutionPolicy Bypass -File .\install.ps1 --json`
5. 检查安装器返回的 JSON：
   - 确认 `"ok": true`，核对 `"version"` 与 `~/.gemini/config/plugins/agy-powertools-mods-sticky-board/.sticky-board-install.json` 一致。
   - 检查 `"powertoolsDetected"` 与 `"devToolsPortDetected"`：
     - 如果为 `true`：等待 2~3 秒后，查看 `~/.gemini/antigravity/sidecar_data/agy-powertools-mods-sticky-board/sticky-board/logs/sidecar.log`，确认出现 `Mounted Sticky Board v...`。
     - 如果均为 `false`：提醒用户先安装 [Agy Powertools](https://github.com/WhiteBr1ck/agy-powertools)（用于开启本机 `DevToolsActivePort`），或以 `--remote-debugging-port=0` 启动 Antigravity。
6. 清理你创建的临时克隆目录（如果克隆在 `/tmp`），向用户汇报：
   - 已安装版本与安装目录
   - 插件管理入口链接：`[Sticky Board (2D 便签看板)](customization://agy-powertools-mods-sticky-board)`
   - 若侧栏尚未立刻出现微缩图，请提醒用户在方便时启用插件或重启 Antigravity。

### 安全红线（Agent 必须遵守）

- **严禁强制关闭或杀掉**正在承载当前会话的 Antigravity 客户端进程。
- **严禁修改** `app.asar`、`~/.gemini/config/config.json`、`~/.gemini/config/plugins/agy-powertools/` 或其他任何插件、账号与聊天记录。
- 仅安装用户明确指定的仓库地址，不编造未知下载地址。

### 可以直接复制发给 Antigravity 的安装提示词

> 请帮我安装 Sticky Board（Antigravity 2D 便签看板）：https://github.com/PengWu-wp/agy-powertools-mods-sticky-board 。先阅读 README.md 和 docs/INSTALL_AGENT.md，使用项目提供的统一安装脚本安装，不需要 npm install。保留其他插件、账户设置和聊天记录，不要强制退出当前客户端。安装后核对版本与 Sidecar 挂载日志并告诉我结果。

### 卸载

- **macOS / Linux**：`sh ~/.gemini/config/plugins/agy-powertools-mods-sticky-board/uninstall.sh`
- **Windows (PowerShell)**：`powershell -NoProfile -ExecutionPolicy Bypass -File "$env:USERPROFILE\.gemini\config\plugins\agy-powertools-mods-sticky-board\uninstall.ps1"`
- 默认保留 `~/.gemini/antigravity/plugin_data/agy-powertools-mods-sticky-board/board.json`；如需一并删除便签数据，传入 `--purge-data`（Windows 为 `-PurgeData`）。

---

## English Guide

For Antigravity, Codex, Claude Code, and other local command-capable AI Agents. Zero npm dependencies, zero model requests during installation, and zero modifications to Antigravity binaries (`app.asar`) or `agy-powertools`.

### Install from GitHub

1. Use the repository URL provided by the user (default: `https://github.com/PengWu-wp/agy-powertools-mods-sticky-board`) and read `README_EN.md` plus this guide.
2. Clone the repository to a temporary folder (e.g., `/tmp/agy-powertools-mods-sticky-board`) or download and extract the latest release ZIP.
3. Verify `plugin.json` exists with `"name": "agy-powertools-mods-sticky-board"`.
4. Run the unified installer from the repository root (**no `npm install`**, **no admin privileges**):
   - **macOS / Linux**: `sh ./install.sh --json`
   - **Windows (PowerShell)**: `powershell -NoProfile -ExecutionPolicy Bypass -File .\install.ps1 --json`
5. Verify the JSON output:
   - Confirm `"ok": true` and check `~/.gemini/config/plugins/agy-powertools-mods-sticky-board/.sticky-board-install.json`.
   - If `"devToolsPortDetected"` is `true`, wait 2–3 seconds and inspect `~/.gemini/antigravity/sidecar_data/agy-powertools-mods-sticky-board/sticky-board/logs/sidecar.log` for `Mounted Sticky Board v...`.
   - If `"powertoolsDetected"` and `"devToolsPortDetected"` are `false`, inform the user to install [Agy Powertools](https://github.com/WhiteBr1ck/agy-powertools) (which enables local `DevToolsActivePort`) or launch Antigravity with `--remote-debugging-port=0`.
6. Clean up any temporary clone folder, report the installed version and mount status, and include `[Sticky Board (2D 便签看板)](customization://agy-powertools-mods-sticky-board)`.

### Guardrails for Agents

- **Never force-quit or kill** the running Antigravity client hosting the active session.
- **Never modify** `app.asar`, `~/.gemini/config/config.json`, `agy-powertools/`, or any other plugins, accounts, or conversations.

### Copy-Paste Prompt for Antigravity

> Please install Sticky Board for Antigravity from https://github.com/PengWu-wp/agy-powertools-mods-sticky-board. Read README_EN.md and docs/INSTALL_AGENT.md first, run the unified installer (no npm install needed), keep all existing plugins, accounts, and chats intact, and do not force-quit Antigravity. Verify the installed version and sidecar log, then let me know the result.

### Uninstall

- **macOS / Linux**: `sh ~/.gemini/config/plugins/agy-powertools-mods-sticky-board/uninstall.sh` (add `--purge-data` to also delete `board.json`)
- **Windows (PowerShell)**: `powershell -NoProfile -ExecutionPolicy Bypass -File "$env:USERPROFILE\.gemini\config\plugins\agy-powertools-mods-sticky-board\uninstall.ps1"` (add `-PurgeData` to also delete `board.json`)
