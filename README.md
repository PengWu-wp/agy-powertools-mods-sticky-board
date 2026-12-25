# Sticky Board (`agy-powertools-mods-sticky-board`)

**简体中文** | [English](./README_EN.md) | [Agent 自动安装指南](./docs/INSTALL_AGENT.md)

**一个更好的 Antigravity Pin 对话工具**——用来管理你正在并行运行的对话，大幅降低在长侧栏里反复翻找与切换对话的开销。

Sticky Board 把对话真正做成**可展示实时状态、可一键跳转的彩色便利贴**，直接贴在 Antigravity 界面里的 2D 便签板上，并在左侧栏 `Powertools` 与 `Pinned` 之间常驻一块可拖高的实时微缩状态雷达（Minimap）。

> 作为 [Agy Powertools](https://github.com/WhiteBr1ck/agy-powertools) 社区伴生插件设计，零 npm 依赖、零修改客户端文件、即装即用。

<p align="center">
  <img src="./docs/images/sticky-board.png" alt="Sticky Board 2D 便签白板预览" width="100%" />
</p>
<p align="center">
  <img src="./docs/images/sidebar-minimap.png" alt="左侧栏微缩状态雷达与悬停预览" width="100%" />
</p>

---

## 快速安装

> **环境前提**：已安装 [Agy Powertools](https://github.com/WhiteBr1ck/agy-powertools)（开启本机 `DevToolsActivePort`）及 Node.js `>= 22`（或客户端自带 `agy-node`），不需要 `npm install` 或管理员权限。

### 方式一：发给 Antigravity 自动安装（推荐）

把下面这段话直接发给你的 Antigravity（或 Codex / Claude Code）：

> 请帮我安装 Sticky Board（Antigravity 2D 便签看板）：https://github.com/PengWu-wp/agy-powertools-mods-sticky-board 。先阅读 README.md 和 docs/INSTALL_AGENT.md，使用项目提供的统一安装脚本安装，不需要 npm install。保留其他插件、账户设置和聊天记录，不要强制退出当前客户端。安装后核对版本与 Sidecar 挂载日志并告诉我结果。

完整规范与校验步骤见 [Agent 自动安装指南](./docs/INSTALL_AGENT.md)。

### 方式二：命令行安装

克隆仓库或下载 ZIP 解压后，在项目根目录运行：

```sh
# macOS / Linux
sh ./install.sh
```

```powershell
# Windows (PowerShell)
powershell -NoProfile -ExecutionPolicy Bypass -File .\install.ps1
```

安装完成后 Antigravity 通常会在 **2~3 秒内自动拉起 Sidecar** 并在左侧栏出现「便签板」微缩图；如未立即出现，在 Customizations 中确认启用或在当前任务结束后重启客户端即可。

### 卸载

```sh
# macOS / Linux（默认保留 board.json 便签数据；加 --purge-data 一并删除）
sh ~/.gemini/config/plugins/agy-powertools-mods-sticky-board/uninstall.sh
```

```powershell
# Windows PowerShell（加 -PurgeData 一并删除便签数据）
powershell -NoProfile -ExecutionPolicy Bypass -File "$env:USERPROFILE\.gemini\config\plugins\agy-powertools-mods-sticky-board\uninstall.ps1"
```

---

## 可交互演示游乐场（免安装试玩）

- **在线试玩**（开启 GitHub Pages 后）：https://pengwu-wp.github.io/agy-powertools-mods-sticky-board/demo/
- **本地试玩**：直接用浏览器打开仓库中的 [demo/index.html](./demo/index.html)

你可以直接在假页面里：
- 自由新建同项目 / 跨项目模拟对话并贴上画板，体验**同项目自动同色、跨项目自动分色**
- 手动切换 **处理中 / 等待选择 / 已完成 / 草稿 / 归档** 状态，观察左侧微缩图角标与白板归档撤销实时联动
- 实测侧栏直接拖拽对话进微缩图精准落位、缩略图拖高、紧凑/展开两档卡片、自由拖拽、点击一键跳转、卡片内直接 Fork 分支 / 同步改名 / 归档与撤销、深浅主题与中英切换

---

## 核心特性

- **左侧栏可调高微缩图雷达（Minimap）**：
  - 挂载在左侧栏 `Powertools` 下方、`Pinned` 上方，支持底边**自由拖拽高度**（`64px–260px`，双击恢复默认）与一键折叠。
  - 等比例实时呈现大白板上每张便签的颜色与 2D 空间坐标。
  - **四态独立角标，一眼分辨状态**：
    - **蓝色旋转加载环（`↻`）+ 扫光**：AI 正在处理中
    - **琥珀橙色问号（`?`）+ 呼吸脉冲**：需要用户做选择 / 等待审批
    - **翡翠绿色对勾（`✓`）**：已完成输出、等待查看（点进去后自动消掉）
    - **靛蓝色铅笔（`✎`）**：输入框里有未发送的草稿（切走后继续保留提醒，悬停可预览草稿前几十字）
    - **高对比白色描边**：当前所在对话
  - 悬停预览完整标题、Project 和备注；**普通点击**放大便签板，**`⌘/Ctrl + 点击`** 直接跳转。
  - **直接拖拽贴入（侧栏翻几页也能拖）**：直接从左侧栏把任意对话拖进微缩图即可按松手位置精准落位（已贴入的对话拖放可快速搬家）；侧栏滚到深处、微缩图滚出视口上方时，拖拽对话会自动在侧栏顶部滑出吸顶悬浮接收条，往上一甩即可贴入；展开 2D 白板后右侧「添加对话」抽屉同样支持直接拖放落位。
- **2D 交互便签白板（点击微缩图或按 `Alt+B` 呼出）**：
  - **同项目自动同色，跨项目自动分色**：贴入同 Project 的对话默认继承该项目主色，新项目自动分配尚未被占用的颜色（也可随时手动改色）。
  - **两档卡片尺寸**：支持 **展开卡片 / 紧凑卡片** 一键切换，并行几十个任务也不拥挤。
  - **自由拖拽、框选批量操作、自定义分区与智能整理（支持撤销）**：画布空白处按住左键拖拽即可**框选多张便签**（支持 `Shift/⌘/Ctrl` 加减选），整组等距联动拖动不挤变形，底部悬浮条支持**批量改色、批量打/清标签与新建自定义标签**；支持 **自由点阵 / 三栏引导 / 四象限** 底图与双击分区重命名；点「整理」提供 4 种布局策略，所有整理与批量移动/改色/打标签均支持 `⌘Z`/`Ctrl+Z` 多步撤销。
  - **备注、自定义标签与随手贴**：支持行内短备注、4 个内置状态标记（`🔥 紧急` / `⚠️ 阻塞` / `👀 待看` / `✅ 完成`）以及**自定义标签**（支持直接输入文字或表情、快捷选择预设 Emoji，最多 16 个自定义标签、单标签限 10 字防误粘贴溢出；缩略图展示首表情或标签文字，删除标签时自动清空已绑定的卡片），双击画布空白处还可放一张纯文字随手贴。
  - **卡片内直接 Fork 分支与原生重命名**：悬停对话便签即可一键 Fork 出新分支对话（自动追加 `fork` / `fork 2` 后缀，在原卡片旁错位贴出并复用颜色、标签与 Project，备注保持清爽留空，底部提供一键跳转提示）；点击卡片 `✏️` 可直接同步修改 Antigravity 原对话标题与本地备注。
  - **卡片内直接归档（Archive）与 5.5 秒撤销**：悬停对话便签即可一键归档原 Antigravity 对话并自动移出便签板，底部弹出 5.5 秒「撤销」提示支持原位恢复；对运行中 / 待选择 / 有草稿的对话自动启用二段防误触确认；若原对话在左侧栏被手动归档，卡片自动标灰并支持一键恢复。
  - **统一管理本机与 SSH 远端对话（兼顾老版独立窗口隔离）**：完美适配新版 Antigravity 统一窗口，本机与各 SSH 远端对话可在同一张便签板上直接拖拽贴入、实时监测状态、`⌘/Ctrl+点击` 一键跳转、Fork 与归档；远端便签左上角带**按 SSH 主机自动分色的迷你 `>_` 终端角标**，悬停展示完整 `SSH · <host>`，白板卡片与搜索抽屉同步标识主机来源；升级后若检测到旧版 `scopes/` 下的历史 SSH 便签，自动弹出一次性无损迁移条，提供 **空位填充 / 微缩留边 / 按主机分 Tab 手动拖入小板** 3 种迁入方式（支持 `⌘Z` 撤销且保留原文件），同时完全向后兼容老版独立 SSH / WSL 窗口分板隔离。
  - **内置安全检查更新与零重启一键热升级**：每 6 小时自动轻量检查 GitHub 最新版本（遇 API 限流自动回退网页重定向，断网静默不扰民），白板底栏亦支持随时手动点「检查更新」；发现新版时微缩图亮起 `↑ 新版` 徽标、白板底栏展示更新条，支持**跳过此版本**或**一键更新**（强制 SHA-256 校验 + 白名单文件原子替换，Sidecar 自动重启热重载，全程无需重启 Antigravity、不碰个人便签数据）。
  - **深浅主题与中英双语自动跟随**：自动感知 Antigravity 深色 / 浅色主题（含 Tailwind `oklch` / 透明背景与系统主题切换），并同步界面语言，也可在底栏手动切换 `中文 / EN`。

---

## 运行范围与安全披露

1. **零客户端二进制修改**：不修改 `app.asar`、不修改 Antigravity 安装目录文件、不修改 `agy-powertools/` 任何文件。
2. **最小化网络访问与强制 SHA-256 校验**：
   - 正常运行时仅连接本机回环 `127.0.0.1` 的 `http://127.0.0.1:<port>/json/list`（`redirect: 'error'`）与经严格校验的 `ws://<loopback>:<port>/devtools/page/<id>` 接入 Antigravity（复用 Powertools 开启的 `DevToolsActivePort`），并在页面导航或执行上下文变更时立即 fail-closed 挂起直至重新校验主帧与同源性。
   - **唯一外网用途为版本更新**：仅连接 GitHub 官方发布域名（`https://api.github.com/repos/PengWu-wp/agy-powertools-mods-sticky-board/releases/latest`、`https://github.com/PengWu-wp/agy-powertools-mods-sticky-board/releases/...` 及 `https://*.githubusercontent.com`），绝不静默下载或执行代码；仅在用户主动点击「一键更新」时下载发布包，并强制校验 `SHA-256`、文件白名单与版本清单后原子写入插件目录。
3. **零凭据读取**：不读取 OAuth Token、Refresh Token 或操作系统钥匙串，主动排除登录/引导路由。
4. **私有本地数据隔离与防损坏保护**：仅读写 `~/.gemini/antigravity/plugin_data/agy-powertools-mods-sticky-board/`（本地窗口为 `board.json`，SSH/WSL 远端窗口按主机隔离存放于 `scopes/`，更新检查缓存与跳过版本存放于 `update-check.json`；全部原子写入、拒绝符号链接、文件损坏时进入只读保护不静默覆写）。
5. **安全 DOM 渲染**：不使用 `innerHTML` / `outerHTML` / `insertAdjacentHTML` / `eval`，所有样式与挂载节点均隔离在 `data-agy-ext-root="agy-powertools-mods-sticky-board"` 与 `.ptmod-sb-*` 命名空间。

> 注：Windows PowerShell 安装脚本按 Antigravity 与 Powertools 路径约定编写，尚未在物理 Windows 机器上实测，欢迎提交 Issue / PR 反馈。

## License

[MIT](./LICENSE)
