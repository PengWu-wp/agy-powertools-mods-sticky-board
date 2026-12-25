(() => {
  'use strict';

  const boot = globalThis.__ptmodStickyBoardBoot || {};
  const VERSION = String(boot.version || '0.3.6');
  const BUILD_HASH = String(boot.buildHash || VERSION);
  const SESSION_ID = String(boot.sessionId || '');
  const BINDING_NAME = String(boot.bindingName || '__ptmodStickyBoardHost');
  const SCOPE = boot.scope && typeof boot.scope === 'object'
    ? {
        scopeKey: String(boot.scope.scopeKey || 'local'),
        kind: String(boot.scope.kind || 'local'),
        host: String(boot.scope.host || ''),
        label: String(boot.scope.label || '')
      }
    : { scopeKey: 'local', kind: 'local', host: '', label: '' };

  // Detect if user had the 2D board open right before hot-reload (e.g., clicked Update Now inside board)
  const wasOverlayOpenBeforeHotReload = Boolean(document.querySelector('[data-testid="ptmod-sticky-board-overlay"]'));

  // Preserve any unsaved local edits from a previous instance whose CDP session briefly dropped
  let adoptedUnsavedState = null;
  try {
    const prevPending = globalThis.__ptmodStickyBoard?.getPendingState?.();
    if (
      prevPending
      && prevPending.scopeKey === SCOPE.scopeKey
      && prevPending.state
      && (prevPending.updatedAtMs || 0) > (boot.initialState?.updatedAtMs || 0)
    ) {
      adoptedUnsavedState = prevPending.state;
    }
  } catch {}

  // Cleanly dispose any previous instance on hot reload and sweep any orphaned nodes
  try {
    globalThis.__ptmodStickyBoard?.dispose?.();
  } catch {}
  try {
    document.querySelectorAll('[data-ptmod-sticky-board]').forEach((node) => node.remove());
  } catch {}

  const COLORS = [
    { id: 'amber',   zh: '暖黄', en: 'Amber',   dot: '#F59E0B' },
    { id: 'sky',     zh: '晴空', en: 'Sky',     dot: '#0EA5E9' },
    { id: 'violet',  zh: '薰衣草', en: 'Violet', dot: '#8B5CF6' },
    { id: 'emerald', zh: '薄荷', en: 'Emerald', dot: '#10B981' },
    { id: 'rose',    zh: '珊瑚', en: 'Rose',    dot: '#F43F5E' },
    { id: 'slate',   zh: '石板', en: 'Slate',   dot: '#94A3B8' }
  ];

  const TAGS = [
    { id: '',        emoji: '',   zh: '无标签',  en: 'No tag',   shortZh: '',       shortEn: '' },
    { id: 'urgent',  emoji: '🔥', zh: '🔥 紧急', en: '🔥 Urgent', shortZh: '🔥 紧急', shortEn: '🔥 Urgent' },
    { id: 'blocked', emoji: '⚠️', zh: '⚠️ 阻塞', en: '⚠️ Blocked', shortZh: '⚠️ 阻塞', shortEn: '⚠️ Blocked' },
    { id: 'review',  emoji: '👀', zh: '👀 待看', en: '👀 Review', shortZh: '👀 待看', shortEn: '👀 Review' },
    { id: 'done',    emoji: '✅', zh: '✅ 完成', en: '✅ Done',   shortZh: '✅ 完成', shortEn: '✅ Done' }
  ];
  const MAX_CUSTOM_TAGS = 16;
  const MAX_CUSTOM_TAG_LEN = 10;
  const CUSTOM_TAG_ID_RE = /^custom:[a-zA-Z0-9_-]{1,32}$/;
  const PRESET_TAG_EMOJIS = ['🐛', '🧪', '🚀', '⏳', '💡', '📝', '🔒', '⭐', '📦', '🎯'];

  const BG_MODES = [
    { id: 'dots',      zh: '自由点阵', en: 'Dot Grid' },
    { id: 'lanes',     zh: '三栏引导', en: '3 Lanes' },
    { id: 'quadrants', zh: '四象限',   en: 'Quadrants' }
  ];

  // Deterministic high-contrast color palette for distinct SSH / remote hosts
  const REMOTE_HOST_PALETTE = [
    { bg: '#0891B2', fg: '#ffffff', softDark: 'rgba(6, 182, 212, 0.22)', textDark: '#22D3EE', softLight: 'rgba(8, 145, 178, 0.14)', textLight: '#0E7490' },
    { bg: '#7C3AED', fg: '#ffffff', softDark: 'rgba(139, 92, 246, 0.24)', textDark: '#C4B5FD', softLight: 'rgba(124, 58, 237, 0.14)', textLight: '#6D28D9' },
    { bg: '#DB2777', fg: '#ffffff', softDark: 'rgba(236, 72, 153, 0.22)', textDark: '#F472B6', softLight: 'rgba(219, 39, 119, 0.13)', textLight: '#BE185D' },
    { bg: '#EA580C', fg: '#ffffff', softDark: 'rgba(249, 115, 22, 0.22)', textDark: '#FB923C', softLight: 'rgba(234, 88, 12, 0.14)', textLight: '#C2410C' },
    { bg: '#0D9488', fg: '#ffffff', softDark: 'rgba(20, 184, 166, 0.22)', textDark: '#2DD4BF', softLight: 'rgba(13, 148, 136, 0.14)', textLight: '#0F766E' },
    { bg: '#4F46E5', fg: '#ffffff', softDark: 'rgba(99, 102, 241, 0.24)', textDark: '#A5B4FC', softLight: 'rgba(79, 70, 229, 0.14)', textLight: '#4338CA' }
  ];

  function remoteHostPalette(key = '') {
    const str = String(key || '').trim().toLowerCase();
    let hash = 2166136261;
    for (let i = 0; i < str.length; i++) {
      hash ^= str.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
    return REMOTE_HOST_PALETTE[Math.abs(hash) % REMOTE_HOST_PALETTE.length];
  }

  function parseRemotePrefix(id = '') {
    const m = /^rc~([^~]+)~(.+)$/.exec(String(id || '').trim());
    if (!m) return null;
    return { locationId: `rc~${m[1]}`, rawId: m[2] };
  }

  function formatRemoteKindLabel(kind = '') {
    if (kind === 'wsl') return 'WSL';
    if (kind === 'ssh') return 'SSH';
    if (kind === 'remote') return 'REMOTE';
    return '';
  }

  const I18N = {
    zh: {
      boardShort: '便签板',
      boardTitle: 'Sticky Board',
      openBoardTip: '点击打开 2D 便签板 (Alt+B)',
      pinCurrent: '贴入当前对话',
      pinnedCurrent: '当前已贴入',
      pinCurrentMiniTip: '把当前对话贴上便签板（同项目自动同色）',
      pinnedCurrentMiniTip: '当前对话已在便签板（点击定位）',
      collapseTip: '收起缩略图',
      expandTip: '展开缩略图',
      resizeTip: '上下拖拽调整缩略图高度（双击恢复默认）',
      miniClickTip: '点击放大便签板',
      miniEmpty1: '拖动侧栏对话到此处贴入',
      miniEmpty2: '或点右上 + 贴入当前对话 · 点此展开',
      tipHintConv: '点击放大便签板 · ⌘/Ctrl点击直跳',
      tipHintMemo: '点击放大便签板编辑',
      statusWaiting: '待选择',
      statusRunning: '处理中',
      statusDone: '已完成',
      statusDraft: '草稿',
      statusCurrent: '当前对话',
      statusIdle: '空闲',
      statusArchived: '已归档',
      statusMemo: '便签',
      waitingCountTip: (n) => `${n} 个等待选择/审批`,
      runningCountTip: (n) => `${n} 个 AI 处理中`,
      doneCountTip: (n) => `${n} 个已完成待查看`,
      draftCountTip: (n) => `${n} 个有未发送草稿`,
      draftPrefix: '草稿',
      draftAttachmentOnly: '[待发送附件]',
      filterAll: '全部',
      filterRunning: '处理中',
      filterWaiting: '待选择',
      filterDone: '已完成',
      filterDraft: '草稿',
      addConv: '添加对话',
      addMemo: '随手贴',
      addMemoTip: '放置一张纯文字随手便签（或双击画布空白处）',
      bgModeTip: '切换底图参考线',
      sizeNormal: '展开卡片',
      sizeCompact: '紧凑卡片',
      sizeToggleTip: '切换便签紧凑 / 展开两档尺寸',
      tidy: '整理',
      tidyTip: '选择智能整理方式（支持撤销 / ⌘Z）',
      tidyByProject: '按 Project 分组',
      tidyByProjectDesc: '同项目成列聚类，组内按状态与活跃排序',
      tidyByRecent: '按最近活跃时间',
      tidyByRecentDesc: '最近有新消息的对话排在最前',
      tidyByStatus: '按实时状态优先',
      tidyByStatusDesc: '待选择 / 处理中 / 已完成 / 草稿优先置前',
      tidyKeepZones: '就近对齐（保留分区）',
      tidyKeepZonesDesc: '保持当前三栏 / 四象限归属，仅拉齐间距',
      tidyUndoMenu: '撤销上次整理',
      tidyDoneToast: (label) => `已按「${label}」整理`,
      tidyUnchangedToast: '当前布局已经很整齐啦',
      tidyRestoredToast: '已恢复整理前布局',
      closeTip: '关闭 (Esc)',
      colorTip: '更换便签颜色',
      tagTip: '选择标签',
      editTip: '编辑备注',
      editChatTip: '编辑对话标题与备注',
      forkTip: '分支出新对话并贴上便签板（默认后缀 fork）',
      archiveTip: '归档原对话（同时移出便签板）',
      archiveConfirm: '确认归档?',
      archiveConfirmTip: '对话仍在运行/待选择或有未发草稿，再点一次确认归档',
      restoreTip: '恢复此已归档对话',
      removeTip: '仅从便签板撕下（不影响原对话）',
      chatTitlePlaceholder: '对话标题（同步修改 Antigravity 原名称）',
      memoTitlePlaceholder: '便签标题...',
      memoBodyPlaceholder: '写一句备注（卡点、下一步、结果...）',
      archivedToast: (title) => `已归档「${title}」`,
      restoredToast: (title) => `已恢复「${title}」`,
      forkedToast: (title) => `已分支出「${title}」`,
      renamedToast: (title) => `已重命名为「${title}」`,
      archiveFailed: (err) => `归档失败：${err}`,
      restoreFailed: (err) => `恢复失败：${err}`,
      forkFailed: (err) => `分支失败：${err}`,
      renameFailed: (err) => `重命名失败：${err}`,
      jumpNow: '立即跳转',
      dropHereMini: '松开贴入此处',
      dropFloatHint: '松开贴入 Sticky Board 便签板',
      droppedPinned: (title) => `已贴入「${title}」`,
      droppedMoved: (title) => `已调整位置「${title}」`,
      pickerDragTip: '点击贴入，或直接拖到画布指定位置',
      undo: '撤销',
      undoing: '恢复中...',
      defaultMemoTitle: '随手便签',
      cancel: '取消',
      save: '保存',
      localMemo: '本地便签',
      clickJump: '点击跳转',
      clickEdit: '点击编辑',
      searchPlaceholder: '搜索对话标题或 Project...',
      importPinned: '导入已 Pinned',
      importRunning: '导入进行中',
      noMatch: '没有匹配的对话',
      emptyTitle: '你的 2D 对话便签板还是空的',
      emptyDesc: '直接拖动左侧栏对话到缩略图，或点右上角 + 把跨 Project 并行对话贴到这里：同项目自动同色，收起后一眼看清处理中 / 待选择 / 已完成 / 草稿。',
      emptyPick: '从所有 Project 选择...',
      footerHint: '拖动便签自由摆放 · 点击对话一键跳转 · 双击分区标题或空白处可编辑',
      guideEditHint: '双击自定义分区名称',
      lane0: '🚀 进行中 / 主线',
      lane1: '👀 待确认 / 阻塞',
      lane2: '📌 稍后 / 备忘',
      quad0: '🔥 重要且紧急',
      quad1: '🎯 重要不紧急',
      quad2: '⚡ 顺手跟进',
      quad3: '🧊 挂起 / 备查',
      justNow: '刚刚',
      minsAgo: (m) => `${m}m前`,
      hoursAgo: (h) => `${h}h前`,
      daysAgo: (d) => `${d}d前`,
      langSwitchTip: '切换界面语言 (中文 / English)',
      updateMiniTip: (v) => `发现新版本 v${v} · 点击打开白板查看更新`,
      updateMiniPill: '新版',
      updateAvailableTitle: (v) => `发现新版本 v${v}`,
      updateNow: '一键更新',
      updateSkip: '跳过此版本',
      updateReleaseNotes: '发布页',
      updateCheckBtn: '检查更新',
      updateCheckTip: '手动检查 GitHub 最新版本',
      updateChecking: '检查中...',
      updateUpToDate: (v) => `当前已是最新版本 (v${v})`,
      updateCheckFailed: (err) => `检查更新失败：${err}`,
      updatePhaseDownloading: '下载更新包...',
      updatePhaseVerifying: 'SHA-256 校验中...',
      updatePhaseInstalling: '原子安装中...',
      updatePhaseRestarting: '更新完成，热重载中...',
      updateFailed: (err) => `更新失败：${err}`,
      updateSkippedToast: (v) => `已跳过 v${v}（之后可在底栏手动检查更新）`,
      updateCompletedToast: (v) => `已热更新至 Sticky Board v${v}`,
      migMiniPill: 'SSH迁移',
      migMiniTip: (n) => `新版已统一管理 SSH 对话：发现 ${n} 条旧 SSH 便签可迁入当前板，点击打开`,
      migBannerTag: '统一 SSH 工作区',
      migBannerTitle: ({ count, hosts }) => `新版已将本机与 SSH 远端对话统一在同一窗口 · 发现来自 ${hosts} 的 ${count} 条旧 SSH 便签，是否迁移到当前便签板？`,
      migBannerInfoOnly: '新版已支持在同一 Sticky Board 里同时管理本机与各 SSH 远端对话（左上角带 SSH 主机角标，悬停查看完整主机名）。',
      migGotIt: '知道了',
      migFillBtn: '空位填充',
      migFillTip: '保持当前本地便签位置不动，自动将 SSH 便签填入空白间隙（支持 ⌘Z 撤销）',
      migReserveBtn: '微缩留边',
      migReserveTip: '将当前便签轻微左移腾出右侧独立区，按原顺序放入 SSH 便签（支持 ⌘Z 撤销）',
      migTrayBtn: '手动拖入小板',
      migTrayTip: '在右侧展开待迁移 SSH 小板，按主机分 Tab 逐张拖到画布指定位置',
      migLaterBtn: '暂不迁移',
      migFooterReopen: (n) => `迁移旧 SSH (${n})`,
      migTrayTitle: '待迁移 SSH 便签',
      migTrayHint: '拖动画布卡片直接放到主白板指定位置，或点 + 填入空位',
      migTrayFillRest: '余下空位填充',
      migTrayDoneHost: '该主机便签已全部迁移',
      migTrayAllDone: '所有历史 SSH 便签已迁移完成',
      migTrayOffline: '离线缓存（重连后自动同步）',
      migDoneToast: ({ count, mode }) => `已迁入 ${count} 条 SSH 便签（${mode}）`,
      migSingleToast: (title) => `已迁入 SSH 便签「${title}」`,
      migUndoneToast: '已撤销上次迁移与布局调整',
      migSkippedToast: '已隐藏迁移提示（原 SSH 便签文件已保留，可在底栏随时重新打开）',
      customTagsHeader: '自定义标签',
      customTagAdd: '+ 自定义标签',
      customTagLimit: `最多 ${MAX_CUSTOM_TAGS} 个自定义标签`,
      customTagEmojiPh: '表情',
      customTagEmojiTip: '可选：点击快捷插入表情，或在下方直接输入表情/文字',
      customTagLabelPh: '输入标签（最多 10 字，如 🐛 / 重 / WIP）',
      customTagHint: '最多 10 字；缩略图展示首表情或标签文字（推荐 1 个表情、1 个汉字或 3 个英文字母，效果最佳）',
      customTagSave: '添加',
      customTagDeleteTip: '删除此标签（并清空正在使用它的卡片标签）',
      customTagDeletedToast: (n) => n > 0 ? `已删除标签并清空 ${n} 张卡片` : '已删除自定义标签',
      customTagCreatedToast: (label) => `已添加标签「${label}」`,
      saveFailedRetry: '便签保存失败（与本地服务断开），正在自动重试…',
      multiSelectPill: (n) => `已选 ${n} 张`,
      multiSelectDragHint: '拖动任意一张可一起移动',
      multiSelectColor: '改色',
      multiSelectTag: '标签',
      multiSelectClear: '取消选择',
      batchColorToast: (n) => `已为 ${n} 张便签批量改色（⌘Z 可撤销）`,
      batchTagToast: (n) => `已为 ${n} 张便签批量更新标签（⌘Z 可撤销）`,
      batchTagClearedToast: (n) => `已清空 ${n} 张便签的标签（⌘Z 可撤销）`,
      batchUndoneToast: '已撤销上次批量操作'
    },
    en: {
      boardShort: 'Sticky Board',
      boardTitle: 'Sticky Board',
      openBoardTip: 'Open 2D Sticky Board (Alt+B)',
      pinCurrent: 'Pin Current',
      pinnedCurrent: 'Pinned',
      pinCurrentMiniTip: 'Pin current conversation (auto-colored by project)',
      pinnedCurrentMiniTip: 'Already on board (click to locate)',
      collapseTip: 'Collapse minimap',
      expandTip: 'Expand minimap',
      resizeTip: 'Drag to resize minimap height (double-click to reset)',
      miniClickTip: 'Click to expand board',
      miniEmpty1: 'Drag any sidebar chat here to pin',
      miniEmpty2: 'Or click + above for current · Click to open',
      tipHintConv: 'Click to expand · ⌘/Ctrl+click to jump',
      tipHintMemo: 'Click to expand & edit',
      statusWaiting: 'Needs Input',
      statusRunning: 'Running',
      statusDone: 'Done',
      statusDraft: 'Draft',
      statusCurrent: 'Current',
      statusIdle: 'Idle',
      statusArchived: 'Archived',
      statusMemo: 'Note',
      waitingCountTip: (n) => `${n} awaiting choice / approval`,
      runningCountTip: (n) => `${n} running`,
      doneCountTip: (n) => `${n} finished & unread`,
      draftCountTip: (n) => `${n} with unsent draft`,
      draftPrefix: 'Draft',
      draftAttachmentOnly: '[Pending attachment]',
      filterAll: 'All',
      filterRunning: 'Running',
      filterWaiting: 'Needs Input',
      filterDone: 'Done',
      filterDraft: 'Draft',
      addConv: 'Add Chat',
      addMemo: 'Quick Note',
      addMemoTip: 'Drop a standalone text sticky note (or double-click canvas)',
      bgModeTip: 'Cycle canvas guide overlay',
      sizeNormal: 'Expanded',
      sizeCompact: 'Compact',
      sizeToggleTip: 'Toggle compact / expanded sticky cards',
      tidy: 'Tidy',
      tidyTip: 'Choose a smart tidy layout (undoable / ⌘Z)',
      tidyByProject: 'Group by Project',
      tidyByProjectDesc: 'Cluster same-project chats, sorted by urgency & recency',
      tidyByRecent: 'Sort by Recent Activity',
      tidyByRecentDesc: 'Most recently active conversations first',
      tidyByStatus: 'Sort by Live Status',
      tidyByStatusDesc: 'Needs Input / Running / Done / Draft surfaced first',
      tidyKeepZones: 'Snap in Current Zones',
      tidyKeepZonesDesc: 'Keep your lanes / quadrants, only align spacing',
      tidyUndoMenu: 'Undo last tidy',
      tidyDoneToast: (label) => `Tidied: ${label}`,
      tidyUnchangedToast: 'Layout is already tidy',
      tidyRestoredToast: 'Restored layout before tidy',
      closeTip: 'Close (Esc)',
      colorTip: 'Change sticky color',
      tagTip: 'Set tag',
      editTip: 'Edit memo',
      editChatTip: 'Edit chat title & memo',
      forkTip: 'Fork conversation onto board (adds "fork" suffix)',
      archiveTip: 'Archive conversation (and remove from board)',
      archiveConfirm: 'Archive?',
      archiveConfirmTip: 'Chat is active or has a draft — click again to archive',
      restoreTip: 'Restore archived conversation',
      removeTip: 'Remove from board only (keeps chat)',
      chatTitlePlaceholder: 'Chat title (renames original Antigravity chat)',
      memoTitlePlaceholder: 'Note title...',
      memoBodyPlaceholder: 'Add a short reminder (blocker, next step, outcome...)',
      archivedToast: (title) => `Archived "${title}"`,
      restoredToast: (title) => `Restored "${title}"`,
      forkedToast: (title) => `Forked "${title}"`,
      renamedToast: (title) => `Renamed to "${title}"`,
      archiveFailed: (err) => `Archive failed: ${err}`,
      restoreFailed: (err) => `Restore failed: ${err}`,
      forkFailed: (err) => `Fork failed: ${err}`,
      renameFailed: (err) => `Rename failed: ${err}`,
      jumpNow: 'Jump',
      dropHereMini: 'Drop to pin here',
      dropFloatHint: 'Drop here to pin onto Sticky Board',
      droppedPinned: (title) => `Pinned "${title}"`,
      droppedMoved: (title) => `Moved "${title}"`,
      pickerDragTip: 'Click to pin, or drag onto the board canvas',
      undo: 'Undo',
      undoing: 'Restoring...',
      defaultMemoTitle: 'Quick Note',
      cancel: 'Cancel',
      save: 'Save',
      localMemo: 'Local note',
      clickJump: 'Jump',
      clickEdit: 'Edit',
      searchPlaceholder: 'Search chat title or project...',
      importPinned: 'Import Pinned',
      importRunning: 'Import Active',
      noMatch: 'No matching conversations',
      emptyTitle: 'Your 2D Sticky Board is empty',
      emptyDesc: 'Drag conversations from the sidebar onto the minimap, or hit + to pin the current chat: same-project chats share a color automatically and show Running / Needs Input / Done / Draft at a glance.',
      emptyPick: 'Browse all Projects...',
      footerHint: 'Drag notes freely · Click a chat note to jump · Double-click labels or canvas',
      guideEditHint: 'Double-click to rename',
      lane0: '🚀 Active / Mainline',
      lane1: '👀 Review / Blocked',
      lane2: '📌 Later / Notes',
      quad0: '🔥 Urgent & Important',
      quad1: '🎯 Important',
      quad2: '⚡ Quick Follow-up',
      quad3: '🧊 Parked / Reference',
      justNow: 'just now',
      minsAgo: (m) => `${m}m ago`,
      hoursAgo: (h) => `${h}h ago`,
      daysAgo: (d) => `${d}d ago`,
      langSwitchTip: 'Switch language (中文 / English)',
      updateMiniTip: (v) => `New version v${v} available — click to open board & update`,
      updateMiniPill: 'New',
      updateAvailableTitle: (v) => `New version v${v} available`,
      updateNow: 'Update Now',
      updateSkip: 'Skip version',
      updateReleaseNotes: 'Release',
      updateCheckBtn: 'Check',
      updateCheckTip: 'Check GitHub for the latest release',
      updateChecking: 'Checking...',
      updateUpToDate: (v) => `Already on the latest version (v${v})`,
      updateCheckFailed: (err) => `Update check failed: ${err}`,
      updatePhaseDownloading: 'Downloading bundle...',
      updatePhaseVerifying: 'Verifying SHA-256...',
      updatePhaseInstalling: 'Installing files...',
      updatePhaseRestarting: 'Updated — hot reloading...',
      updateFailed: (err) => `Update failed: ${err}`,
      updateSkippedToast: (v) => `Skipped v${v} (you can still check manually in footer)`,
      updateCompletedToast: (v) => `Updated to Sticky Board v${v}`,
      migMiniPill: 'SSH',
      migMiniTip: (n) => `Unified SSH workspace: ${n} legacy SSH note(s) ready to migrate — click to open`,
      migBannerTag: 'Unified SSH',
      migBannerTitle: ({ count, hosts }) => `Local & SSH chats now live in one Sticky Board · Found ${count} legacy SSH note(s) from ${hosts}. Migrate to this board?`,
      migBannerInfoOnly: 'Local & SSH remote conversations now live together in one Sticky Board (color-coded SSH corner badges + full host on hover).',
      migGotIt: 'Got it',
      migFillBtn: 'Fill Open Gaps',
      migFillTip: 'Keep existing notes untouched and place SSH notes into open gaps (⌘Z undoable)',
      migReserveBtn: 'Make Room on Right',
      migReserveTip: 'Gently shift existing notes left and place SSH notes in a clean right strip (⌘Z undoable)',
      migTrayBtn: 'Drag from Mini Tray',
      migTrayTip: 'Open a tabbed SSH mini-tray on the right and drag each note onto your exact spot',
      migLaterBtn: 'Not now',
      migFooterReopen: (n) => `Migrate SSH (${n})`,
      migTrayTitle: 'Legacy SSH Notes',
      migTrayHint: 'Drag any card onto the main board, or click + to place in an open gap',
      migTrayFillRest: 'Fill Remaining',
      migTrayDoneHost: 'All notes from this host migrated',
      migTrayAllDone: 'All legacy SSH notes migrated',
      migTrayOffline: 'Offline cache (auto-links when host reconnects)',
      migDoneToast: ({ count, mode }) => `Migrated ${count} SSH note(s) (${mode})`,
      migSingleToast: (title) => `Migrated SSH note "${title}"`,
      migUndoneToast: 'Reverted previous migration & layout',
      migSkippedToast: 'Migration banner hidden (legacy SSH files kept intact; reopen anytime from footer)',
      customTagsHeader: 'Custom Tags',
      customTagAdd: '+ Custom Tag',
      customTagLimit: `Max ${MAX_CUSTOM_TAGS} custom tags`,
      customTagEmojiPh: '😀',
      customTagEmojiTip: 'Optional: click to prepend an emoji, or type emoji/text directly below',
      customTagLabelPh: 'Tag name (max 10, e.g. 🐛 / WIP / P0)',
      customTagHint: 'Max 10 chars; minimap shows 1st emoji or tag text (best with 1 emoji, 1 CJK char, or up to 3 letters)',
      customTagSave: 'Add',
      customTagDeleteTip: 'Delete tag (clears it from cards using this tag)',
      customTagDeletedToast: (n) => n > 0 ? `Deleted tag & cleared ${n} card(s)` : 'Deleted custom tag',
      customTagCreatedToast: (label) => `Added tag "${label}"`,
      saveFailedRetry: 'Failed to save board (disconnected from host), retrying…',
      multiSelectPill: (n) => `${n} selected`,
      multiSelectDragHint: 'Drag any selected card to move together',
      multiSelectColor: 'Color',
      multiSelectTag: 'Tag',
      multiSelectClear: 'Clear selection',
      batchColorToast: (n) => `Updated color for ${n} note(s) (⌘Z to undo)`,
      batchTagToast: (n) => `Updated tag for ${n} note(s) (⌘Z to undo)`,
      batchTagClearedToast: (n) => `Cleared tags on ${n} note(s) (⌘Z to undo)`,
      batchUndoneToast: 'Reverted last batch change'
    }
  };

  const SVG_NS = 'http://www.w3.org/2000/svg';

  let disposed = false;
  let boardState = normalizeState(boot.initialState);
  let updateState = boot.initialUpdateState && typeof boot.initialUpdateState === 'object'
    ? boot.initialUpdateState
    : null;
  let shownUpgradeNotice = false;
  let liveSnapshot = { currentId: '', byId: {}, archivedById: {}, projects: [], allList: [], rawUuidToLiveId: new Map() };
  let legacyScopes = Array.isArray(boot.legacyScopes) ? boot.legacyScopes : [];
  let isOverlayOpen = false;
  let isPickerOpen = false;
  let isMigrationTrayOpen = false;
  let activeMigrationScopeFile = '';
  let migrationNoticeDismissedThisSession = false;
  let activeFilter = 'all'; // 'all' | 'running' | 'waiting' | 'done' | 'draft'
  let pickerQuery = '';
  let editingNoteId = '';
  let editingGuideKey = '';
  let colorMenuNoteId = '';
  let tagMenuNoteId = '';
  let addingCustomTag = false;
  let draftCustomTagEmoji = '';
  let draftCustomTagLabel = '';
  let isTidyMenuOpen = false;
  const tidyUndoStack = []; // Array<{ positions, addedIds?, prevMigratedScopes?, prevNoticeSeen?, label? }>
  const locationHostMap = new Map(); // locationId (e.g. rc~...) -> { kind: 'ssh'|'wsl', host: string }
  let confirmArchiveNoteId = '';
  let confirmArchiveTimer = null;
  const archivingNoteIds = new Set();
  const forkingNoteIds = new Set();
  const optimisticArchived = new Map(); // convId -> { archived: boolean, atMs: number }
  const optimisticTitles = new Map(); // convId -> { title: string, atMs: number, fromAutoFork?: boolean }
  let toastState = null; // { id, kind: 'archive-undo' | 'fork-jump' | 'info' | 'error', message, undoNote, jumpNote, undoPending }
  let toastTimer = null;
  let toastSeq = 0;
  let highlightNoteId = '';
  let draggingState = null;
  const selectedNoteIds = new Set();
  let batchMenuMode = ''; // '' | 'color' | 'tag'
  let batchAddingCustomTag = false;
  let batchDraftCustomTagLabel = '';
  let marqueeState = null;
  let cancelActiveMarquee = null;
  let suppressCanvasClickUntilMs = 0;
  let resizingMinimap = false;
  let activeConvDrag = null; // { convId, title, projectName, fromPicker, mode: 'html5' | 'pointer' }
  let pendingPtrDrag = null; // { info, startX, startY, started }
  let suppressClickUntilMs = 0;
  let floatDropFlashTimer = null;
  let miniDropFlashTimer = null;

  // Track status transitions and unsent composer drafts across conversation switches
  const prevStatusById = new Map();
  const activeRunMetaById = new Map(); // convId -> { firstActiveAtMs, initialUpdatedAtMs, initialStepCount }
  const sessionFinishedIds = new Set();
  const draftByConvId = new Map(); // convId -> { preview, hasAttachments, updatedAtMs }
  let lastRouteConvId = '';
  let lastRouteChangeAtMs = 0;
  let lastCachePruneAtMs = 0;

  // Host RPC bridge
  let rpcSeq = 0;
  const rpcPending = new Map();
  let saveDebounceTimer = null;
  let saveRetryTimer = null;
  let saveFailToastAtMs = 0;
  let lastConfirmedSaveAtMs = Number(boot.initialState?.updatedAtMs || 0);

  function resolveLang() {
    const pref = boardState?.ui?.language;
    if (pref === 'zh' || pref === 'en') return pref;
    const mockLang = globalThis.__ptmodStickyBoardMock?.getLanguage?.();
    if (mockLang) return String(mockLang).toLowerCase().startsWith('zh') ? 'zh' : 'en';
    const ptLang = globalThis.__agyPowertools?.settings?.language;
    if (ptLang) return String(ptLang).toLowerCase().startsWith('zh') ? 'zh' : 'en';
    const docLang = document.documentElement?.lang || navigator.language || 'zh-CN';
    return String(docLang).toLowerCase().startsWith('zh') ? 'zh' : 'en';
  }

  function t(key, arg) {
    const lang = resolveLang();
    const pack = I18N[lang] || I18N.zh;
    const val = pack[key] ?? I18N.zh[key] ?? key;
    return typeof val === 'function' ? val(arg) : val;
  }

  // Capture the real host CDP binding privately and guard globalThis[BINDING_NAME]
  // so any orphaned closures from an earlier crashed boot can never send stale RPCs.
  const currentHostBinding = globalThis[BINDING_NAME];
  if (typeof currentHostBinding === 'function' && !currentHostBinding.__ptmodGuard) {
    globalThis.__ptmodStickyBoardNativeHost = currentHostBinding;
  }
  const activeHostBinding = typeof globalThis.__ptmodStickyBoardNativeHost === 'function'
    ? globalThis.__ptmodStickyBoardNativeHost
    : (typeof currentHostBinding === 'function' && !currentHostBinding.__ptmodGuard ? currentHostBinding : null);
  if (activeHostBinding && currentHostBinding === activeHostBinding) {
    const guard = function ptmodHostGuard() {};
    guard.__ptmodGuard = true;
    globalThis[BINDING_NAME] = guard;
  }

  function sendHostRpc(method, params = {}, { timeoutMs = 6000 } = {}) {
    const fn = activeHostBinding;
    if (typeof fn !== 'function') {
      try {
        if (method === 'board.save' && params?.state) {
          localStorage.setItem('ptmod-sticky-board-demo-v2', JSON.stringify(params.state));
          return Promise.resolve({ ok: true, state: params.state });
        }
        if (method === 'board.load') {
          if (globalThis.__ptmodStickyBoardMock?.disableStorage) {
            return Promise.resolve({ ok: true, state: boardState });
          }
          const raw = localStorage.getItem('ptmod-sticky-board-demo-v2');
          return Promise.resolve({ ok: true, state: raw ? JSON.parse(raw) : boardState });
        }
        if (method.startsWith('update.') && typeof globalThis.__ptmodStickyBoardMock?.handleUpdateRpc === 'function') {
          return Promise.resolve(globalThis.__ptmodStickyBoardMock.handleUpdateRpc(method, params));
        }
      } catch {}
      return Promise.resolve({ ok: false, offline: true });
    }
    return new Promise((resolve) => {
      const id = `sb_${Date.now()}_${++rpcSeq}`;
      const timer = setTimeout(() => {
        rpcPending.delete(id);
        resolve({ ok: false, error: 'timeout' });
      }, timeoutMs);
      rpcPending.set(id, { resolve, timer });
      try {
        fn(JSON.stringify({ id, method, params }));
      } catch (err) {
        clearTimeout(timer);
        rpcPending.delete(id);
        resolve({ ok: false, error: String(err?.message || err) });
      }
    });
  }

  function receiveHostReply(id, reply) {
    const entry = rpcPending.get(id);
    if (!entry) return;
    clearTimeout(entry.timer);
    rpcPending.delete(id);
    entry.resolve(reply);
  }

  function clamp(num, min, max, fallback) {
    if (!Number.isFinite(num)) return fallback;
    return Math.max(min, Math.min(max, Math.round(num * 10000) / 10000));
  }

  function sliceCodePoints(value, maxChars) {
    return Array.from(String(value || '')).slice(0, maxChars).join('');
  }

  function firstGraphemeRaw(value) {
    const clean = String(value || '').trim();
    if (!clean) return '';
    try {
      if (typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function') {
        const seg = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
        for (const item of seg.segment(clean)) {
          if (item.segment) return item.segment;
        }
      }
    } catch {}
    return Array.from(clean)[0] || '';
  }

  function isEmojiGrapheme(grapheme) {
    if (!grapheme) return false;
    try {
      return /\p{Extended_Pictographic}/u.test(grapheme)
        || /^\p{Regional_Indicator}{2}$/u.test(grapheme)
        || /\uFE0F?\u20E3/u.test(grapheme);
    } catch {
      return /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u.test(grapheme);
    }
  }

  function sanitizeCustomTagsClient(raw) {
    if (!Array.isArray(raw)) return [];
    const out = [];
    const seen = new Set();
    for (const item of raw) {
      if (!item || typeof item !== 'object') continue;
      const id = typeof item.id === 'string' ? item.id.trim() : '';
      if (!CUSTOM_TAG_ID_RE.test(id) || seen.has(id)) continue;
      const label = sliceCodePoints(String(item.label || '').replace(/\r?\n/g, ' ').trim(), MAX_CUSTOM_TAG_LEN).trim();
      if (!label) continue;
      const emoji = sliceCodePoints(String(item.emoji || '').replace(/\s+/g, '').trim(), 4);
      seen.add(id);
      out.push({ id, emoji, label });
      if (out.length >= MAX_CUSTOM_TAGS) break;
    }
    return out;
  }

  function isValidTagId(tagId, customTagIds = null) {
    const id = typeof tagId === 'string' ? tagId.trim() : '';
    if (!id) return true;
    if (TAGS.some((tg) => tg.id === id)) return true;
    if (!CUSTOM_TAG_ID_RE.test(id)) return false;
    if (customTagIds) return customTagIds.has(id);
    return (boardState?.ui?.customTags || []).some((tg) => tg.id === id);
  }

  function resolveTagDisplay(tagId, lang = resolveLang()) {
    const id = typeof tagId === 'string' ? tagId.trim() : '';
    if (!id) return null;
    const builtin = TAGS.find((tg) => tg.id === id);
    if (builtin && builtin.id) {
      const display = lang === 'en' ? builtin.shortEn : builtin.shortZh;
      return {
        id: builtin.id,
        emoji: builtin.emoji,
        label: display,
        display,
        miniGlyph: builtin.emoji,
        isTextFallback: false,
        isCustom: false
      };
    }
    const custom = (boardState?.ui?.customTags || []).find((tg) => tg.id === id);
    if (!custom) return null;
    const hasExplicitEmoji = Boolean(custom.emoji);
    const display = hasExplicitEmoji ? `${custom.emoji} ${custom.label}` : custom.label;
    if (hasExplicitEmoji) {
      return {
        id: custom.id,
        emoji: custom.emoji,
        label: custom.label,
        display,
        miniGlyph: firstGraphemeRaw(custom.emoji),
        isTextFallback: false,
        isCustom: true
      };
    }
    const g0 = firstGraphemeRaw(custom.label);
    if (isEmojiGrapheme(g0)) {
      return {
        id: custom.id,
        emoji: g0,
        label: custom.label,
        display,
        miniGlyph: g0,
        isTextFallback: false,
        isCustom: true
      };
    }
    // No forced truncation for text tags (total length is capped at MAX_CUSTOM_TAG_LEN; minimap clips safely inside tile)
    return {
      id: custom.id,
      emoji: '',
      label: custom.label,
      display,
      miniGlyph: custom.label,
      isTextFallback: true,
      isCustom: true
    };
  }

  function createCustomTagForNote(note, emojiRaw, labelRaw, extraNotes = null) {
    const existingList = boardState.ui.customTags || [];
    if (existingList.length >= MAX_CUSTOM_TAGS) return null;
    const label = sliceCodePoints(String(labelRaw || '').replace(/\r?\n/g, ' ').trim(), MAX_CUSTOM_TAG_LEN).trim();
    if (!label) return null;
    const emoji = sliceCodePoints(String(emojiRaw || '').replace(/\s+/g, '').trim(), 4);
    const id = `custom:${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
    const tagObj = { id, emoji, label };
    if (!Array.isArray(boardState.ui.customTags)) boardState.ui.customTags = [];
    boardState.ui.customTags.push(tagObj);
    const targets = Array.isArray(extraNotes) && extraNotes.length > 0 ? extraNotes : (note ? [note] : []);
    if (targets.length > 1) {
      tidyUndoStack.push({
        kind: 'batch',
        positions: targets.map((n) => ({ id: n.id, tag: n.tag || '' }))
      });
      if (tidyUndoStack.length > 10) tidyUndoStack.shift();
    }
    for (const targetNote of targets) {
      if (targetNote) targetNote.tag = id;
    }
    addingCustomTag = false;
    draftCustomTagEmoji = '';
    draftCustomTagLabel = '';
    tagMenuNoteId = '';
    batchMenuMode = '';
    batchAddingCustomTag = false;
    batchDraftCustomTagLabel = '';
    persistState({ immediate: true });
    showToast({ kind: 'info', message: t('customTagCreatedToast', emoji ? `${emoji} ${label}` : label), durationMs: 2200 });
    renderAll();
    return tagObj;
  }

  function applyBatchColor(colorId) {
    const targets = boardState.notes.filter((n) => selectedNoteIds.has(n.id));
    if (!targets.length || !COLORS.some((c) => c.id === colorId)) return;
    const changed = targets.some((n) => n.color !== colorId);
    batchMenuMode = '';
    batchAddingCustomTag = false;
    if (!changed) {
      renderOverlay();
      return;
    }
    tidyUndoStack.push({
      kind: 'batch',
      positions: targets.map((n) => ({ id: n.id, color: n.color }))
    });
    if (tidyUndoStack.length > 10) tidyUndoStack.shift();
    for (const n of targets) n.color = colorId;
    persistState({ immediate: true });
    showToast({ kind: 'info', message: t('batchColorToast', targets.length), durationMs: 2600 });
    renderAll();
  }

  function applyBatchTag(tagId) {
    const targets = boardState.notes.filter((n) => selectedNoteIds.has(n.id));
    if (!targets.length || !isValidTagId(tagId)) return;
    const cleanId = String(tagId || '').trim();
    const changed = targets.some((n) => (n.tag || '') !== cleanId);
    batchMenuMode = '';
    batchAddingCustomTag = false;
    batchDraftCustomTagLabel = '';
    if (!changed) {
      renderOverlay();
      return;
    }
    tidyUndoStack.push({
      kind: 'batch',
      positions: targets.map((n) => ({ id: n.id, tag: n.tag || '' }))
    });
    if (tidyUndoStack.length > 10) tidyUndoStack.shift();
    for (const n of targets) n.tag = cleanId;
    persistState({ immediate: true });
    showToast({
      kind: 'info',
      message: cleanId ? t('batchTagToast', targets.length) : t('batchTagClearedToast', targets.length),
      durationMs: 2600
    });
    renderAll();
  }

  function deleteCustomTag(tagId) {
    const list = Array.isArray(boardState.ui.customTags) ? boardState.ui.customTags : [];
    const idx = list.findIndex((tg) => tg.id === tagId);
    if (idx === -1) return 0;
    list.splice(idx, 1);
    let clearedCount = 0;
    for (const n of boardState.notes) {
      if (n.tag === tagId) {
        n.tag = '';
        clearedCount++;
      }
    }
    persistState({ immediate: true });
    showToast({ kind: 'info', message: t('customTagDeletedToast', clearedCount), durationMs: 2400 });
    renderAll();
    return clearedCount;
  }

  function normalizeState(raw) {
    const obj = raw && typeof raw === 'object' ? raw : {};
    const ui = obj.ui && typeof obj.ui === 'object' ? obj.ui : {};
    const customLabels = ui.customLabels && typeof ui.customLabels === 'object' ? { ...ui.customLabels } : {};
    const customTags = sanitizeCustomTagsClient(ui.customTags);
    const customTagIds = new Set(customTags.map((tg) => tg.id));
    const notes = Array.isArray(obj.notes) ? obj.notes.filter(Boolean).map((n, i) => ({
      id: String(n.id || (n.conversationId ? `conv:${n.conversationId}` : `memo:${Date.now()}_${i}`)),
      kind: n.kind === 'memo' ? 'memo' : 'conversation',
      conversationId: n.kind === 'memo' ? '' : String(n.conversationId || ''),
      title: String(n.title || ''),
      projectName: String(n.projectName || ''),
      memo: String(n.memo || ''),
      color: COLORS.some((c) => c.id === n.color) ? n.color : 'amber',
      tag: isValidTagId(n.tag, customTagIds) ? String(n.tag || '').trim() : '',
      ...(n.kind !== 'memo' && (n.remoteKind === 'ssh' || n.remoteKind === 'wsl' || n.remoteKind === 'remote') ? { remoteKind: n.remoteKind } : {}),
      ...(n.kind !== 'memo' && n.remoteLocationId ? { remoteLocationId: String(n.remoteLocationId).trim() } : {}),
      ...(n.kind !== 'memo' && n.remoteHost ? { remoteHost: String(n.remoteHost).trim() } : {}),
      x: clamp(Number(n.x), 0.02, 0.98, 0.14 + (i % 4) * 0.22),
      y: clamp(Number(n.y), 0.02, 0.98, 0.18 + Math.floor(i / 4) * 0.28),
      zIndex: Number.isFinite(Number(n.zIndex)) ? Number(n.zIndex) : i + 1,
      createdAtMs: Number(n.createdAtMs) || Date.now(),
      lastSeenAtMs: Number(n.lastSeenAtMs) || 0
    })) : [];
    const heightNum = Number(ui.minimapHeight);
    const migratedLegacyScopes = Array.isArray(ui.migratedLegacyScopes)
      ? [...new Set(ui.migratedLegacyScopes.filter((s) => typeof s === 'string' && s.trim()).map((s) => s.trim()))]
      : [];
    return {
      version: 1,
      updatedAtMs: Number(obj.updatedAtMs) || Date.now(),
      ui: {
        minimapCollapsed: Boolean(ui.minimapCollapsed),
        minimapHeight: Number.isFinite(heightNum) ? Math.max(64, Math.min(260, Math.round(heightNum))) : 108,
        backgroundMode: BG_MODES.some((m) => m.id === ui.backgroundMode) ? ui.backgroundMode : 'dots',
        cardSize: ui.cardSize === 'compact' ? 'compact' : 'normal',
        language: ui.language === 'zh' || ui.language === 'en' ? ui.language : 'auto',
        customLabels,
        customTags,
        unifiedSshNoticeSeen: Boolean(ui.unifiedSshNoticeSeen),
        migratedLegacyScopes
      },
      notes
    };
  }

  function persistState({ immediate = false } = {}) {
    boardState.updatedAtMs = Date.now();
    const targetUpdatedAt = boardState.updatedAtMs;
    const doSave = () => {
      saveDebounceTimer = null;
      void sendHostRpc('board.save', { state: boardState }).then((res) => {
        if (disposed) return;
        if (res?.ok) {
          if (targetUpdatedAt > lastConfirmedSaveAtMs) lastConfirmedSaveAtMs = targetUpdatedAt;
          if (saveRetryTimer) {
            clearTimeout(saveRetryTimer);
            saveRetryTimer = null;
          }
          return;
        }
        if (res?.offline) return;
        if (!saveRetryTimer) {
          saveRetryTimer = setTimeout(() => {
            saveRetryTimer = null;
            if (!disposed && boardState.updatedAtMs > lastConfirmedSaveAtMs) {
              persistState({ immediate: true });
            }
          }, 2500);
        }
        const now = Date.now();
        if (now - saveFailToastAtMs > 15_000) {
          saveFailToastAtMs = now;
          showToast({ kind: 'error', message: t('saveFailedRetry'), durationMs: 4200 });
        }
      });
    };
    if (saveDebounceTimer) clearTimeout(saveDebounceTimer);
    if (immediate) doSave();
    else saveDebounceTimer = setTimeout(doSave, 180);
  }

  // ---- Safe DOM builders (zero innerHTML / eval) ----

  function el(tag, attrs, ...children) {
    const node = document.createElement(tag);
    if (attrs && typeof attrs === 'object') {
      for (const [k, v] of Object.entries(attrs)) {
        if (v == null || v === false) continue;
        if (k === 'className') node.className = String(v);
        else if (k === 'text') node.textContent = String(v);
        else if (k === 'style' && typeof v === 'object') Object.assign(node.style, v);
        else if (k === 'dataset' && typeof v === 'object') {
          for (const [dk, dv] of Object.entries(v)) {
            if (dv != null) node.dataset[dk] = String(dv);
          }
        } else if (k.startsWith('on') && typeof v === 'function') {
          node.addEventListener(k.slice(2).toLowerCase(), v);
        } else if (k === 'draggable' && typeof v === 'boolean') {
          node.setAttribute('draggable', v ? 'true' : 'false');
        } else if (v === true) {
          node.setAttribute(k, '');
        } else {
          node.setAttribute(k, String(v));
        }
      }
    }
    for (const child of children.flat()) {
      if (child == null || child === false) continue;
      if (typeof child === 'string' || typeof child === 'number') {
        node.appendChild(document.createTextNode(String(child)));
      } else {
        node.appendChild(child);
      }
    }
    return node;
  }

  function svgIcon(name, size = 14) {
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('width', String(size));
    svg.setAttribute('height', String(size));
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '2.1');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    svg.setAttribute('aria-hidden', 'true');

    const add = (tag, attrs) => {
      const n = document.createElementNS(SVG_NS, tag);
      for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, String(v));
      svg.appendChild(n);
    };

    if (name === 'board') {
      add('rect', { x: 3, y: 3, width: 7, height: 7, rx: 1.5 });
      add('rect', { x: 14, y: 3, width: 7, height: 7, rx: 1.5 });
      add('rect', { x: 14, y: 14, width: 7, height: 7, rx: 1.5 });
      add('rect', { x: 3, y: 14, width: 7, height: 7, rx: 1.5 });
    } else if (name === 'plus') {
      add('path', { d: 'M12 5v14' });
      add('path', { d: 'M5 12h14' });
    } else if (name === 'pin') {
      add('path', { d: 'M12 17v5' });
      add('path', { d: 'M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z' });
    } else if (name === 'check') {
      svg.setAttribute('stroke-width', '2.8');
      add('path', { d: 'M20 6 9 17l-5-5' });
    } else if (name === 'question') {
      svg.setAttribute('stroke-width', '2.6');
      add('path', { d: 'M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3' });
      add('path', { d: 'M12 17h.01' });
    } else if (name === 'spinner') {
      svg.setAttribute('stroke-width', '2.7');
      add('path', { d: 'M21 12a9 9 0 1 1-6.219-8.56' });
    } else if (name === 'chevron-down') {
      add('path', { d: 'm6 9 6 6 6-6' });
    } else if (name === 'chevron-right') {
      add('path', { d: 'm9 18 6-6-6-6' });
    } else if (name === 'close') {
      add('path', { d: 'M18 6 6 18' });
      add('path', { d: 'm6 6 12 12' });
    } else if (name === 'palette') {
      add('circle', { cx: 13.5, cy: 6.5, r: 1 });
      add('circle', { cx: 17.5, cy: 10.5, r: 1 });
      add('circle', { cx: 8.5, cy: 7.5, r: 1 });
      add('circle', { cx: 6.5, cy: 12.5, r: 1 });
      add('path', { d: 'M12 2C6.5 2 2 6.5 2 12s4.5 10 10 10c.93 0 1.65-.75 1.65-1.69 0-.44-.18-.84-.44-1.12-.29-.29-.44-.65-.44-1.13a1.64 1.64 0 0 1 1.67-1.67h2c3.05 0 5.56-2.5 5.56-5.55C22 6.01 17.46 2 12 2Z' });
    } else if (name === 'edit') {
      add('path', { d: 'M12 20h9' });
      add('path', { d: 'M16.5 3.5a2.12 2.12 0 1 1 3 3L7 19l-4 1 1-4Z' });
    } else if (name === 'pencil') {
      svg.setAttribute('stroke-width', '2.4');
      add('path', { d: 'M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z' });
    } else if (name === 'tag') {
      add('path', { d: 'M12 2H2v10l9.29 9.29c.94.94 2.48.94 3.42 0l6.58-6.58c.94-.94.94-2.48 0-3.42L12 2Z' });
      add('path', { d: 'M7 7h.01' });
    } else if (name === 'grid') {
      add('rect', { x: 3, y: 3, width: 18, height: 18, rx: 2 });
      add('path', { d: 'M3 12h18' });
      add('path', { d: 'M12 3v18' });
    } else if (name === 'density') {
      add('rect', { x: 3, y: 4, width: 18, height: 6, rx: 1.5 });
      add('rect', { x: 3, y: 14, width: 18, height: 6, rx: 1.5 });
    } else if (name === 'arrow-up-right') {
      add('path', { d: 'M7 7h10v10' });
      add('path', { d: 'M7 17 17 7' });
    } else if (name === 'note') {
      add('path', { d: 'M16 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V8Z' });
      add('path', { d: 'M15 3v4a2 2 0 0 0 2 2h4' });
    } else if (name === 'sparkles') {
      add('path', { d: 'M9.937 15.5A2 2 0 0 0 8.5 14.063l-6.135-1.582a.5.5 0 0 1 0-.962L8.5 9.936A2 2 0 0 0 9.937 8.5l1.582-6.135a.5.5 0 0 1 .963 0L14.063 8.5A2 2 0 0 0 15.5 9.937l6.135 1.581a.5.5 0 0 1 0 .964L15.5 14.063a2 2 0 0 0-1.437 1.437l-1.582 6.135a.5.5 0 0 1-.963 0z' });
    } else if (name === 'search') {
      add('circle', { cx: 11, cy: 11, r: 8 });
      add('path', { d: 'm21 21-4.3-4.3' });
    } else if (name === 'globe') {
      add('circle', { cx: 12, cy: 12, r: 9 });
      add('path', { d: 'M3.6 9h16.8' });
      add('path', { d: 'M3.6 15h16.8' });
      add('path', { d: 'M12 3a14.5 14.5 0 0 0 0 18' });
      add('path', { d: 'M12 3a14.5 14.5 0 0 1 0 18' });
    } else if (name === 'archive') {
      add('rect', { width: 20, height: 5, x: 2, y: 3, rx: 1 });
      add('path', { d: 'M4 8v11a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8' });
      add('path', { d: 'M10 12h4' });
    } else if (name === 'archive-restore') {
      add('rect', { width: 20, height: 5, x: 2, y: 3, rx: 1 });
      add('path', { d: 'M4 8v11a2 2 0 0 0 2 2h2' });
      add('path', { d: 'M20 8v11a2 2 0 0 1-2 2h-2' });
      add('path', { d: 'm9 15 3-3 3 3' });
      add('path', { d: 'M12 12v9' });
    } else if (name === 'undo') {
      add('path', { d: 'M9 14 4 9l5-5' });
      add('path', { d: 'M4 9h10.5a5.5 5.5 0 0 1 5.5 5.5a5.5 5.5 0 0 1-5.5 5.5H11' });
    } else if (name === 'git-fork') {
      add('circle', { cx: 12, cy: 18, r: 3 });
      add('circle', { cx: 6, cy: 6, r: 3 });
      add('circle', { cx: 18, cy: 6, r: 3 });
      add('path', { d: 'M18 9v2c0 .6-.4 1-1 1H7c-.6 0-1-.4-1-1V9' });
      add('path', { d: 'M12 12v3' });
    } else if (name === 'arrow-up') {
      add('path', { d: 'm5 12 7-7 7 7' });
      add('path', { d: 'M12 19V5' });
    } else if (name === 'refresh') {
      add('path', { d: 'M21 12a9 9 0 1 1-2.64-6.36' });
      add('path', { d: 'M21 3v6h-6' });
    } else if (name === 'terminal') {
      add('polyline', { points: '4 17 10 11 4 5' });
      add('line', { x1: 12, y1: 19, x2: 20, y2: 19 });
    } else if (name === 'server') {
      add('rect', { x: 2, y: 3, width: 20, height: 8, rx: 2 });
      add('rect', { x: 2, y: 13, width: 20, height: 8, rx: 2 });
      add('line', { x1: 6, y1: 7, x2: 6.01, y2: 7 });
      add('line', { x1: 6, y1: 17, x2: 6.01, y2: 17 });
    }
    return svg;
  }

  // ---- Antigravity Host Data & Navigation Adapter ----

  function getFiber(element) {
    if (!element) return null;
    const key = Object.keys(element).find((k) => k.startsWith('__reactFiber$'));
    return key ? element[key] : null;
  }

  function getProviders(element) {
    const out = [];
    for (let node = getFiber(element); node; node = node.return) {
      if (node.tag === 10 && node.memoizedProps?.value !== undefined) {
        out.push(node.memoizedProps.value);
      }
    }
    return out;
  }

  function getPageAnchor() {
    return document.querySelector('[aria-label="Message input"],[data-agy-original-aria-label="Message input"]')
      || document.querySelector('[data-testid="sidebar-navigation-items"]')
      || document.querySelector('a[href="/customizations"]')
      || document.querySelector('#root')?.firstElementChild
      || document.body?.firstElementChild;
  }

  function getRouter() {
    if (globalThis.__ptmodStickyBoardMock?.navigate) {
      return { navigate: ({ to }) => globalThis.__ptmodStickyBoardMock.navigate(to) };
    }
    try {
      const r = globalThis.__agyNativeAdapter?.router?.();
      if (typeof r?.navigate === 'function') return r;
    } catch {}
    try {
      const list = getProviders(getPageAnchor());
      return list.find((v) => typeof v?.navigate === 'function' && typeof v?.buildRouteTree === 'function') || null;
    } catch {
      return null;
    }
  }

  function getStore() {
    try {
      const s = globalThis.__agyNativeAdapter?.store?.();
      if (s?.getState) return s;
    } catch {}
    try {
      const list = getProviders(getPageAnchor());
      return list.map((v) => v?.store).find((s) => s?.getState && s?.dispatch) || null;
    } catch {
      return null;
    }
  }

  function getCurrentConversationId() {
    if (globalThis.__ptmodStickyBoardMock?.getCurrentId) {
      return String(globalThis.__ptmodStickyBoardMock.getCurrentId() || '');
    }
    const m = /^\/c\/([^/?#]+)/.exec(String(globalThis.location?.pathname || ''));
    if (!m) return '';
    try { return decodeURIComponent(m[1]); } catch { return m[1]; }
  }

  function scanSidebarLocations() {
    try {
      const headers = document.querySelectorAll('[data-testid="project-header"][data-location-id]');
      for (const btn of headers) {
        const locId = String(btn.getAttribute('data-location-id') || '').trim();
        if (!locId || locId === 'local') continue;
        const icon = String(btn.getAttribute('data-project-icon') || '').trim().toLowerCase();
        const kind = icon.includes('wsl') ? 'wsl' : 'ssh';
        const projLabel = String(btn.getAttribute('data-project-label') || '').trim();
        const aria = String(btn.getAttribute('aria-label') || '').trim();
        let host = '';
        if (aria && projLabel && aria.startsWith(`${projLabel},`)) {
          host = aria.slice(projLabel.length + 1).trim();
        } else if (aria && aria.includes(',')) {
          host = aria.slice(aria.lastIndexOf(',') + 1).trim();
        }
        if (!host) {
          const text = String(btn.textContent || '').trim();
          const dotIdx = text.indexOf('·');
          if (dotIdx !== -1) host = text.slice(dotIdx + 1).trim();
        }
        if (!host) {
          try {
            let fiber = getFiber(btn);
            for (let d = 0; fiber && d < 6; fiber = fiber.child || fiber.return, d++) {
              const ml = fiber.memoizedProps?.machineLabel;
              if (typeof ml === 'string' && ml.trim() && !/^this computer$/i.test(ml.trim())) {
                host = ml.trim();
                break;
              }
            }
          } catch {}
        }
        if (host && !/^this computer$/i.test(host)) {
          locationHostMap.set(locId, { kind, host });
        } else if (!locationHostMap.has(locId)) {
          locationHostMap.set(locId, { kind, host: locId.replace(/^rc~/, '').slice(0, 16) });
        }
      }
    } catch {}
  }

  function resolveRemoteMeta(convId = '', projectId = '', fallback = null) {
    const parsed = parseRemotePrefix(convId) || parseRemotePrefix(projectId);
    if (parsed) {
      const cached = locationHostMap.get(parsed.locationId);
      const kind = cached?.kind || fallback?.remoteKind || 'ssh';
      const host = cached?.host || fallback?.remoteHost || parsed.locationId.replace(/^rc~/, '').slice(0, 16);
      return { remoteKind: kind, remoteLocationId: parsed.locationId, remoteHost: host, rawUuid: parsed.rawId };
    }
    if (fallback?.remoteKind || fallback?.remoteHost) {
      return {
        remoteKind: fallback.remoteKind || 'ssh',
        remoteLocationId: fallback.remoteLocationId || '',
        remoteHost: fallback.remoteHost || '',
        rawUuid: String(convId || '')
      };
    }
    return { remoteKind: '', remoteLocationId: '', remoteHost: '', rawUuid: String(convId || '') };
  }

  function getConversationService() {
    try {
      const svc = globalThis.__agyNativeAdapter?.service?.();
      if (typeof svc?.updateConversationAnnotations === 'function') return svc;
    } catch {}
    try {
      const list = getProviders(getPageAnchor());
      const direct = list.find((v) => typeof v?.updateConversationAnnotations === 'function');
      if (direct) return direct;
      const nested = list.find((v) => typeof v?.core?.conversationService?.updateConversationAnnotations === 'function');
      if (nested) return nested.core.conversationService;
    } catch {}
    return null;
  }

  async function setConversationArchivedHost(convId, archived) {
    if (!convId || typeof convId !== 'string') {
      return { ok: false, error: 'Invalid conversationId' };
    }
    const nextArchived = Boolean(archived);
    if (typeof globalThis.__ptmodStickyBoardMock?.setConversationArchived === 'function') {
      try {
        const res = await globalThis.__ptmodStickyBoardMock.setConversationArchived(convId, nextArchived);
        return res && typeof res === 'object' ? res : { ok: true };
      } catch (err) {
        return { ok: false, error: String(err?.message || err) };
      }
    }
    const adapter = globalThis.__agyNativeAdapter;
    if (adapter?.active && typeof adapter.setConversationArchived === 'function') {
      try {
        const res = await adapter.setConversationArchived(convId, nextArchived);
        if (res && res.ok !== false) return { ok: true };
        if (res?.error && !/unavailable/i.test(String(res.error))) {
          return { ok: false, error: String(res.error) };
        }
      } catch (err) {
        return { ok: false, error: String(err?.message || err) };
      }
    }
    const svc = getConversationService();
    if (typeof svc?.updateConversationAnnotations !== 'function') {
      return { ok: false, error: 'Conversation archive service unavailable' };
    }
    try {
      let annotations = { archived: nextArchived };
      try {
        const bindings = globalThis.__agyNativeBindings;
        const annSchemas = globalThis.YF || bindings?.YF || bindings?.bindings?.YF;
        const schema = annSchemas?.ConversationAnnotationsSchema;
        const createMsg = globalThis.Wb || bindings?.Wb || bindings?.bindings?.Wb;
        if (schema && typeof createMsg === 'function') {
          annotations = createMsg(schema, annotations);
        }
      } catch {}
      await svc.updateConversationAnnotations([convId], annotations, true);
      return { ok: true };
    } catch (err) {
      return { ok: false, error: String(err?.message || err) };
    }
  }

  async function renameConversationHost(convId, newTitle) {
    const title = String(newTitle ?? '').trim();
    if (!convId || typeof convId !== 'string') {
      return { ok: false, error: 'Invalid conversationId' };
    }
    if (!title) {
      return { ok: false, error: 'Title cannot be empty' };
    }
    if (typeof globalThis.__ptmodStickyBoardMock?.renameConversation === 'function') {
      try {
        const res = await globalThis.__ptmodStickyBoardMock.renameConversation(convId, title);
        return res && typeof res === 'object' ? { ...res, title } : { ok: true, title };
      } catch (err) {
        return { ok: false, error: String(err?.message || err) };
      }
    }
    const adapter = globalThis.__agyNativeAdapter;
    if (adapter?.active && typeof adapter.renameConversation === 'function') {
      try {
        const res = await adapter.renameConversation(convId, title);
        if (res && res.ok !== false) return { ok: true, title };
        if (res?.error && !/unavailable/i.test(String(res.error))) {
          return { ok: false, error: String(res.error) };
        }
      } catch (err) {
        return { ok: false, error: String(err?.message || err) };
      }
    }
    const svc = getConversationService();
    if (typeof svc?.updateConversationAnnotations !== 'function') {
      return { ok: false, error: 'Conversation rename service unavailable' };
    }
    try {
      let annotations = { title };
      try {
        const bindings = globalThis.__agyNativeBindings;
        const annSchemas = globalThis.YF || bindings?.YF || bindings?.bindings?.YF;
        const schema = annSchemas?.ConversationAnnotationsSchema;
        const createMsg = globalThis.Wb || bindings?.Wb || bindings?.bindings?.Wb;
        if (schema && typeof createMsg === 'function') {
          annotations = createMsg(schema, annotations);
        }
      } catch {}
      await svc.updateConversationAnnotations([convId], annotations, true);
      return { ok: true, title };
    } catch (err) {
      return { ok: false, error: String(err?.message || err) };
    }
  }

  function buildForkTitle(sourceTitle = '') {
    const taken = new Set();
    for (const item of Object.values(liveSnapshot.byId || {})) {
      if (item?.title) taken.add(String(item.title).trim());
    }
    for (const item of Object.values(liveSnapshot.archivedById || {})) {
      if (item?.title) taken.add(String(item.title).trim());
    }
    for (const n of boardState.notes || []) {
      if (n?.title) taken.add(String(n.title).trim());
    }
    const cleaned = String(sourceTitle || '').trim().replace(/\s+fork(?:\s+\d+)?$/i, '').trim();
    const base = cleaned || 'Fork';
    const first = cleaned ? `${base} fork` : 'Fork';
    if (!taken.has(first)) return first;
    let idx = 2;
    while (taken.has(cleaned ? `${base} fork ${idx}` : `Fork ${idx}`)) idx++;
    return cleaned ? `${base} fork ${idx}` : `Fork ${idx}`;
  }

  async function forkConversationHost(convId, sourceTitle = '') {
    if (!convId || typeof convId !== 'string') {
      return { ok: false, error: 'Invalid conversationId' };
    }
    const forkTitle = buildForkTitle(sourceTitle);

    if (typeof globalThis.__ptmodStickyBoardMock?.forkConversation === 'function') {
      try {
        const res = await globalThis.__ptmodStickyBoardMock.forkConversation(convId, { title: forkTitle });
        if (!res || res.ok === false || !res.conversationId) {
          return { ok: false, error: String(res?.error || 'Fork failed') };
        }
        return { ok: true, conversationId: String(res.conversationId), title: String(res.title || forkTitle) };
      } catch (err) {
        return { ok: false, error: String(err?.message || err) };
      }
    }

    let newId = '';
    const adapter = globalThis.__agyNativeAdapter;
    if (adapter?.active && typeof adapter.fork === 'function') {
      try {
        const res = await adapter.fork(convId, -1, {
          exact: false,
          autoRename: false,
          allowSideQuestionFallback: true
        });
        if (res?.conversationId) {
          newId = String(res.conversationId);
        } else {
          return { ok: false, error: 'Antigravity returned no forked conversation' };
        }
      } catch (err) {
        const msg = String(err?.message || err);
        if (!/unavailable/i.test(msg)) {
          return { ok: false, error: msg };
        }
      }
    }

    if (!newId) {
      const svc = getConversationService();
      if (typeof svc?.forkConversation !== 'function') {
        return { ok: false, error: 'Conversation fork service unavailable' };
      }
      try {
        let response;
        try {
          response = await svc.forkConversation({
            sourceCascadeId: convId,
            forkAtStepIndex: -1,
            targetForkWorkspace: 1
          });
        } catch (err) {
          const msg = String(err?.message || err);
          if (!/invoked subagents/i.test(msg) || typeof svc.startCascade !== 'function') {
            throw err;
          }
          const sqId = typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
            ? crypto.randomUUID()
            : `${Date.now().toString(16)}-${Math.random().toString(16).slice(2, 10)}`;
          let baseTrajectoryIdentifier = { identifier: { case: 'cascadeId', value: convId } };
          try {
            const bindings = globalThis.__agyNativeBindings;
            const idSchemas = globalThis.I || bindings?.I || bindings?.bindings?.I;
            const schema = idSchemas?.BaseTrajectoryIdentifierSchema;
            const createMsg = globalThis.Wb || bindings?.Wb || bindings?.bindings?.Wb;
            if (schema && typeof createMsg === 'function') {
              baseTrajectoryIdentifier = createMsg(schema, baseTrajectoryIdentifier);
            }
          } catch {}
          let started = false;
          try {
            await svc.startCascade({
              cascadeId: sqId,
              trajectoryType: 22,
              source: 1,
              baseTrajectoryIdentifier
            });
            started = true;
            response = await svc.forkConversation({
              sourceCascadeId: sqId,
              forkAtStepIndex: -1,
              targetForkWorkspace: 1
            });
          } finally {
            if (started && typeof svc.deleteCascadeTrajectory === 'function') {
              try { await svc.deleteCascadeTrajectory(sqId); } catch {}
            }
          }
        }
        if (!response?.newCascadeId) {
          return { ok: false, error: 'Antigravity returned no forked conversation' };
        }
        newId = String(response.newCascadeId);
      } catch (err) {
        return { ok: false, error: String(err?.message || err) };
      }
    }

    optimisticTitles.set(newId, { title: forkTitle, atMs: Date.now(), fromAutoFork: true });
    try { await renameConversationHost(newId, forkTitle); } catch {}
    setTimeout(() => {
      if (disposed) return;
      const curOpt = optimisticTitles.get(newId);
      if (curOpt && curOpt.fromAutoFork && curOpt.title === forkTitle) {
        void renameConversationHost(newId, forkTitle);
      }
    }, 550);

    return { ok: true, conversationId: newId, title: forkTitle };
  }

  function navigateToConversation(convId) {
    if (!convId) return false;
    lastRouteConvId = convId;
    lastRouteChangeAtMs = Date.now();
    try {
      const r = getRouter();
      if (typeof r?.navigate === 'function') {
        void r.navigate({ to: `/c/${convId}` });
        return true;
      }
    } catch {}
    try {
      const safeId = typeof CSS !== 'undefined' && CSS.escape ? CSS.escape(convId) : convId.replace(/["\\]/g, '\\$&');
      const link = document.querySelector(`a[href="/c/${safeId}"]`);
      if (link) {
        link.click();
        return true;
      }
    } catch {}
    return false;
  }

  function isTerminalReason(reason) {
    return reason === 2 || reason === 1 || reason === 3 || reason === 6 || reason === 11;
  }

  function summarySignalsWaiting(summary) {
    if (!summary || typeof summary !== 'object') return false;
    if (Array.isArray(summary.waitingSteps) && summary.waitingSteps.length > 0) return true;
    if (Number(summary.waitingStepCount || 0) > 0) return true;
    if (summary.hasWaitingSteps || summary.waitingForUser || summary.needsUserInput || summary.pendingUserAction) return true;
    return false;
  }

  function summarySignalsRunning(summary) {
    if (!summary || typeof summary !== 'object' || summary.killed) return false;
    const st = Number(summary.status || 0);
    const term = summary.latestExecutorTerminationReason ?? summary.terminationReason;
    if (st === 2 || st === 3 || st === 4) return true;
    if (summary.hasRunningSubagents || summary.hasActiveChildren) return true;
    if (st === 1 && !isTerminalReason(term) && Boolean(summary.notFullyIdle)) return true;
    return false;
  }

  function readSidebarDomStatusHints(summaries = {}) {
    const hints = new Map();
    try {
      // Only trust explicit semantic state markers (avoid generic .animate-spin route-loading spinners)
      const rows = document.querySelectorAll('[data-agy-sb-running="true"], [data-agy-sb-state="waiting"]');
      for (const row of rows) {
        if (row.closest?.('[data-ptmod-sticky-board]')) continue;
        let cid = row.getAttribute?.('data-cascade-id') || row.getAttribute?.('data-conversation-id') || '';
        if (!cid) {
          const href = row.getAttribute?.('href') || row.querySelector?.('a[href^="/c/"]')?.getAttribute?.('href') || '';
          const m = /^\/c\/([^/?#]+)/.exec(href);
          if (m) cid = m[1];
        }
        if (!cid) continue;
        const sbState = row.getAttribute?.('data-agy-sb-state') || '';
        if (sbState === 'waiting') {
          hints.set(cid, 'waiting');
        } else if (row.getAttribute?.('data-agy-sb-running') === 'true' && hints.get(cid) !== 'waiting') {
          // Cross-check against Redux summary when available so stale DOM beams don't linger
          const s = summaries?.[cid];
          const clearlyIdle = s && Number(s.status || 0) === 1 && !s.notFullyIdle && !summarySignalsWaiting(s) && !s.hasRunningSubagents && !s.hasActiveChildren;
          if (!clearlyIdle) hints.set(cid, 'running');
        }
      }
    } catch {}
    return hints;
  }

  function readLiveSnapshot() {
    if (globalThis.__ptmodStickyBoardMock?.getSnapshot) {
      const snap = globalThis.__ptmodStickyBoardMock.getSnapshot();
      const rawUuidToLiveId = new Map();
      for (const id of Object.keys(snap?.byId || {})) {
        const parsed = parseRemotePrefix(id);
        if (parsed?.rawId) rawUuidToLiveId.set(parsed.rawId, id);
      }
      return { ...snap, rawUuidToLiveId };
    }

    scanSidebarLocations();

    const currentId = getCurrentConversationId();
    const byId = {};
    const archivedById = {};
    const projectBuckets = new Map();
    const adapter = globalThis.__agyNativeAdapter;
    const reduxState = getStore()?.getState?.() || null;
    const summaries = reduxState?.trajectorySummaries?.summaries || {};

    // 1. Base directory: merge Powertools adapter AND direct Redux summaries
    // (ensures SSH/remote windows work cleanly even if Powertools adapter is partial)
    if (adapter?.active && typeof adapter.conversationDirectory === 'function') {
      try {
        const dir = adapter.conversationDirectory() || {};
        for (const [id, entry] of Object.entries(dir.byId || {})) {
          if (!entry) continue;
          if (entry.archived) {
            archivedById[id] = {
              id,
              title: String(entry.title || id),
              projectId: String(entry.projectId || ''),
              projectName: String(entry.projectName || ''),
              updatedAtMs: Number(entry.updatedAtMs) || 0
            };
            continue;
          }
          byId[id] = {
            id,
            title: String(entry.title || id),
            projectId: String(entry.projectId || ''),
            projectName: String(entry.projectName || ''),
            archived: false,
            pinned: Boolean(entry.pinned),
            updatedAtMs: Number(entry.updatedAtMs) || 0,
            stepCount: Number(summaries?.[id]?.stepCount || 0),
            status: 'idle',
            markedAsUnread: false,
            manualUnread: Boolean(summaries?.[id]?.annotations?.markedAsUnread)
          };
        }
        for (const p of dir.projects || []) {
          projectBuckets.set(p.id || p.label, {
            id: p.id || p.label,
            label: p.label,
            conversationIds: Array.isArray(p.conversationIds) ? p.conversationIds.filter((cid) => Boolean(byId[cid])) : [],
            updatedAtMs: Number(p.updatedAtMs) || 0
          });
        }
      } catch {}
    }

    if (summaries && typeof summaries === 'object') {
      try {
        const projectsMap = reduxState?.projects?.projects || reduxState?.workspaces?.workspaces || {};
        for (const [id, summary] of Object.entries(summaries)) {
          if (byId[id] || !summary || summary.killed) continue;
          const meta = summary.trajectoryMetadata || {};
          if (summary.parentConversationId || meta.parentConversationId || Number(summary.nestingDepth || meta.nestingDepth || 0) > 0) continue;
          const title = String(summary.annotations?.title || summary.summary || summary.title || id).trim();
          const projectId = String(meta.projectId || summary.projectId || '').trim();
          const proj = projectId ? projectsMap[projectId] : null;
          const projectName = String(proj?.name || proj?.displayName || proj?.title || '').trim();
          const sec = Number(summary.lastModifiedTime?.seconds || meta.createdAt?.seconds || summary.createdTime?.seconds || 0);
          const updatedAtMs = sec > 0 ? sec * 1000 : 0;

          if (summary.annotations?.archived) {
            if (!archivedById[id]) {
              archivedById[id] = { id, title, projectId, projectName, updatedAtMs };
            }
            continue;
          }

          byId[id] = {
            id,
            title,
            projectId,
            projectName,
            archived: false,
            pinned: Boolean(summary.annotations?.pinned),
            updatedAtMs,
            stepCount: Number(summary.stepCount || 0),
            status: 'idle',
            markedAsUnread: Boolean(summary.annotations?.markedAsUnread),
            manualUnread: Boolean(summary.annotations?.markedAsUnread)
          };

          const pKey = projectId || (projectName ? `name:${projectName}` : '');
          if (pKey && projectName) {
            let bucket = projectBuckets.get(pKey);
            if (!bucket) {
              bucket = { id: pKey, label: projectName, conversationIds: [], updatedAtMs: 0 };
              projectBuckets.set(pKey, bucket);
            }
            bucket.conversationIds.push(id);
            if (updatedAtMs > bucket.updatedAtMs) bucket.updatedAtMs = updatedAtMs;
          }
        }
      } catch {}
    }

    const promoteStatus = (id, nextStatus) => {
      const target = byId[id];
      if (!target) return;
      const weight = { idle: 0, unread: 1, running: 2, waiting: 3 };
      if ((weight[nextStatus] ?? 0) > (weight[target.status] ?? 0)) {
        target.status = nextStatus;
      }
    };

    // 2. Unread / finished signals (lowest active priority; running/waiting always override it)
    if (adapter?.active && typeof adapter.unreadConversations === 'function') {
      try {
        const unreadList = adapter.unreadConversations(currentId, document.hasFocus?.() ?? true) || [];
        for (const item of unreadList) {
          if (!item?.id) continue;
          if (!byId[item.id]) {
            byId[item.id] = {
              id: item.id,
              title: String(item.title || item.id),
              projectId: String(item.projectId || ''),
              projectName: String(item.projectName || ''),
              archived: false,
              pinned: Boolean(item.pinned),
              updatedAtMs: Number(item.updatedAtMs) || 0,
              stepCount: Number(item.stepCount || 0),
              status: 'unread',
              markedAsUnread: true,
              manualUnread: Boolean(item.markedAsUnread)
            };
          } else {
            promoteStatus(item.id, 'unread');
            byId[item.id].markedAsUnread = true;
            if (item.markedAsUnread) byId[item.id].manualUnread = true;
            if (item.updatedAtMs > byId[item.id].updatedAtMs) byId[item.id].updatedAtMs = item.updatedAtMs;
            if (item.stepCount > (byId[item.id].stepCount || 0)) byId[item.id].stepCount = item.stepCount;
          }
        }
      } catch {}
    }

    // 3. Direct Redux summaries check (always runs, even alongside Powertools adapter)
    const localViewed = reduxState?.conversation?.localLastViewedTimes || {};
    for (const [id, summary] of Object.entries(summaries || {})) {
      if (!byId[id] || !summary || summary.killed) continue;
      const rawAv = Number(summary.annotations?.lastUserViewTime?.seconds || 0);
      const rawLv = Number(localViewed[id] || 0);
      const avMs = rawAv > 0 ? (rawAv > 1e12 ? rawAv : rawAv * 1000) : 0;
      const lvMs = rawLv > 0 ? (rawLv > 1e12 ? rawLv : rawLv * 1000) : 0;
      const viewedMs = Math.max(avMs, lvMs);
      if (viewedMs > (byId[id].lastViewedAtMs || 0)) {
        byId[id].lastViewedAtMs = viewedMs;
      }
      if (summarySignalsWaiting(summary)) {
        promoteStatus(id, 'waiting');
      } else if (summarySignalsRunning(summary)) {
        promoteStatus(id, 'running');
      } else {
        const mod = Number(summary.lastModifiedTime?.seconds || 0);
        const modMs = mod > 0 ? (mod > 1e12 ? mod : mod * 1000) : 0;
        if (summary.annotations?.markedAsUnread || (modMs > 0 && viewedMs > 0 && modMs > viewedMs && id !== currentId)) {
          promoteStatus(id, 'unread');
        }
      }
    }

    // 4. Powertools adapter live running / waiting (includes active subagents & executionState step.status === 9)
    if (adapter?.active) {
      try {
        if (typeof adapter.runningConversations === 'function') {
          for (const item of adapter.runningConversations() || []) {
            if (!item?.id) continue;
            if (!byId[item.id]) {
              byId[item.id] = {
                id: item.id,
                title: String(item.title || item.id),
                projectId: String(item.projectId || ''),
                projectName: String(item.projectName || ''),
                archived: false,
                pinned: Boolean(item.pinned),
                updatedAtMs: Number(item.updatedAtMs) || 0,
                status: item.status === 'waiting' ? 'waiting' : 'running',
                markedAsUnread: false
              };
            } else {
              promoteStatus(item.id, item.status === 'waiting' ? 'waiting' : 'running');
              if (item.updatedAtMs > byId[item.id].updatedAtMs) byId[item.id].updatedAtMs = item.updatedAtMs;
            }
          }
        }
        if (currentId && typeof adapter.executionState === 'function') {
          const justSwitched = Date.now() - lastRouteChangeAtMs < 450;
          const curSummary = summaries?.[currentId];
          const summaryClearlyIdle = Boolean(
            curSummary
            && Number(curSummary.status || 0) === 1
            && !curSummary.notFullyIdle
            && !summarySignalsWaiting(curSummary)
            && !curSummary.hasRunningSubagents
            && !curSummary.hasActiveChildren
          );
          // Skip transient executionState hydration frames right after switching into an idle chat
          if (!(justSwitched && summaryClearlyIdle)) {
            const exec = adapter.executionState(currentId);
            if (exec?.live?.waiting) promoteStatus(currentId, 'waiting');
            else if (exec && (exec.status === 2 || exec.status === 3 || exec.status === 4 || exec.activeSubagents?.length)) {
              promoteStatus(currentId, 'running');
            }
          }
        }
      } catch {}
    }

    // 5. Native sidebar DOM status cross-check (strict semantic attributes only)
    const domHints = readSidebarDomStatusHints(summaries);
    for (const [id, st] of domHints) {
      if (byId[id]) promoteStatus(id, st);
    }

    // Annotate remote SSH/WSL metadata and build rawUuid -> rc~... index for seamless legacy migration
    const rawUuidToLiveId = new Map();
    for (const [id, entry] of Object.entries(byId)) {
      const rMeta = resolveRemoteMeta(id, entry.projectId);
      entry.remoteKind = rMeta.remoteKind;
      entry.remoteLocationId = rMeta.remoteLocationId;
      entry.remoteHost = rMeta.remoteHost;
      if (rMeta.remoteLocationId && rMeta.rawUuid) {
        rawUuidToLiveId.set(rMeta.rawUuid, id);
      }
    }
    for (const [id, entry] of Object.entries(archivedById)) {
      const rMeta = resolveRemoteMeta(id, entry.projectId);
      entry.remoteKind = rMeta.remoteKind;
      entry.remoteLocationId = rMeta.remoteLocationId;
      entry.remoteHost = rMeta.remoteHost;
      if (rMeta.remoteLocationId && rMeta.rawUuid && !rawUuidToLiveId.has(rMeta.rawUuid)) {
        rawUuidToLiveId.set(rMeta.rawUuid, id);
      }
    }

    const rank = (s) => (s === 'waiting' ? 0 : s === 'running' ? 1 : s === 'unread' ? 2 : 3);
    const allList = Object.values(byId).sort((a, b) => {
      const r = rank(a.status) - rank(b.status);
      if (r !== 0) return r;
      if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
      return (b.updatedAtMs || 0) - (a.updatedAtMs || 0);
    });
    const projects = [...projectBuckets.values()].sort((a, b) => (b.updatedAtMs - a.updatedAtMs) || a.label.localeCompare(b.label));

    return { currentId, byId, archivedById, projects, allList, rawUuidToLiveId };
  }

  function parseColorLuminance(colorStr) {
    const raw = String(colorStr || '').trim();
    if (!raw || raw === 'transparent') return null;

    let m = /^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:\s*[,/]\s*([\d.]+)(%?))?\s*\)$/i.exec(raw);
    if (m) {
      let alpha = 1;
      if (m[4] !== undefined) {
        alpha = Number(m[4]);
        if (m[5] === '%') alpha /= 100;
      }
      if (!Number.isFinite(alpha) || alpha < 0.1) return null;
      return (0.299 * Number(m[1]) + 0.587 * Number(m[2]) + 0.114 * Number(m[3])) / 255;
    }

    m = /^okl(?:ch|ab)\(\s*([\d.]+)(%?)[^/)]*(?:\/\s*([\d.]+)(%?))?\s*\)$/i.exec(raw);
    if (m) {
      let alpha = 1;
      if (m[3] !== undefined) {
        alpha = Number(m[3]);
        if (m[4] === '%') alpha /= 100;
      }
      if (!Number.isFinite(alpha) || alpha < 0.1) return null;
      let l = Number(m[1]);
      if (m[2] === '%') l /= 100;
      return Number.isFinite(l) ? l : null;
    }

    m = /^color\(\s*srgb\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)(?:\s*\/\s*([\d.]+)(%?))?\s*\)$/i.exec(raw);
    if (m) {
      let alpha = 1;
      if (m[4] !== undefined) {
        alpha = Number(m[4]);
        if (m[5] === '%') alpha /= 100;
      }
      if (!Number.isFinite(alpha) || alpha < 0.1) return null;
      return 0.299 * Number(m[1]) + 0.587 * Number(m[2]) + 0.114 * Number(m[3]);
    }

    return null;
  }

  function isDarkTheme() {
    const html = document.documentElement;
    const body = document.body;
    if (html?.classList?.contains('dark') || body?.classList?.contains('dark')) return true;
    if (html?.classList?.contains('light') || body?.classList?.contains('light')) return false;
    if (html?.dataset?.theme === 'dark' || body?.dataset?.theme === 'dark' || body?.dataset?.agyTheme === 'dark') return true;
    if (html?.dataset?.theme === 'light' || body?.dataset?.theme === 'light' || body?.dataset?.agyTheme === 'light') return false;

    const probes = [
      typeof sidebarMount !== 'undefined' ? sidebarMount?.parentElement : null,
      document.querySelector('[data-testid="sidebar-navigation-items"]')?.closest?.('aside, nav, [role="navigation"], .bg-sidebar'),
      document.querySelector('#root')?.firstElementChild,
      body,
      html
    ];
    for (const node of probes) {
      if (!node || node.nodeType !== 1) continue;
      try {
        const lum = parseColorLuminance(getComputedStyle(node).backgroundColor);
        if (lum !== null) return lum < 0.5;
      } catch {}
    }

    try {
      const cs = String(getComputedStyle(html).colorScheme || '').trim().toLowerCase();
      if (cs === 'light') return false;
      if (cs === 'dark') return true;
    } catch {}

    return window.matchMedia?.('(prefers-color-scheme: dark)')?.matches ?? true;
  }

  function formatRelTime(ms) {
    if (!ms || !Number.isFinite(ms)) return '';
    const diffSec = Math.max(0, Math.floor((Date.now() - ms) / 1000));
    if (diffSec < 45) return t('justNow');
    if (diffSec < 3600) return t('minsAgo', Math.floor(diffSec / 60));
    if (diffSec < 86400) return t('hoursAgo', Math.floor(diffSec / 3600));
    return t('daysAgo', Math.floor(diffSec / 86400));
  }

  function findMainComposerElement() {
    try {
      const candidates = document.querySelectorAll(
        '[data-testid="conversation-view"] [data-testid="agent-input-box"], [data-testid="agent-input-box"], [aria-label="Message input"], [data-agy-original-aria-label="Message input"]'
      );
      for (const elNode of candidates) {
        if (!elNode || !elNode.isConnected) continue;
        if (elNode.closest?.('[data-ptmod-sticky-board], [data-testid="side-question-tab-conversation"], [hidden], [aria-hidden="true"]')) continue;
        return elNode;
      }
    } catch {}
    return null;
  }

  function cleanDraftText(raw) {
    if (typeof raw !== 'string') return '';
    return raw.replace(/[\u200B\u200C\u200D\uFEFF\u00A0]/g, ' ').replace(/\s+/g, ' ').trim();
  }

  function sampleActiveComposerDraft(currentId) {
    if (globalThis.__ptmodStickyBoardMock?.getDrafts) {
      try {
        const mockDrafts = globalThis.__ptmodStickyBoardMock.getDrafts() || {};
        draftByConvId.clear();
        for (const [cid, val] of Object.entries(mockDrafts)) {
          if (!val) continue;
          const preview = typeof val === 'string' ? cleanDraftText(val) : cleanDraftText(val.preview || '');
          const hasAttachments = Boolean(typeof val === 'object' && val.hasAttachments);
          if (preview || hasAttachments) {
            draftByConvId.set(cid, { preview: preview.slice(0, 80), hasAttachments, updatedAtMs: Date.now() });
          }
        }
      } catch {}
      return;
    }

    if (currentId !== lastRouteConvId) {
      lastRouteConvId = currentId;
      lastRouteChangeAtMs = Date.now();
    }
    // Wait for React + Lexical composer to finish switching conversations before reading drafts
    if (Date.now() - lastRouteChangeAtMs < 400) return;

    const composerEl = findMainComposerElement();
    if (!composerEl) return;

    const adapter = globalThis.__agyNativeAdapter;
    let ownerId = '';
    try {
      ownerId = String(adapter?.composerCascadeId?.(composerEl) || '').trim();
    } catch {}
    if (!ownerId) {
      if (!currentId) return;
      ownerId = currentId;
    }

    let text = '';
    let hasAttachments = false;
    try {
      if (adapter?.active && typeof adapter.readComposerDraft === 'function') {
        const draftObj = adapter.readComposerDraft(composerEl);
        if (typeof draftObj?.text === 'string') text = cleanDraftText(draftObj.text);
      } else {
        const ce = composerEl.matches?.('[contenteditable="true"]')
          ? composerEl
          : composerEl.querySelector?.('[contenteditable="true"]');
        if (ce) text = cleanDraftText(ce.innerText ?? ce.textContent ?? '');
      }
    } catch {}

    try {
      if (adapter?.active && typeof adapter.composerAttachments === 'function') {
        const list = adapter.composerAttachments(composerEl);
        hasAttachments = Array.isArray(list) && list.length > 0;
      }
    } catch {}

    if (text || hasAttachments) {
      draftByConvId.set(ownerId, {
        preview: text.slice(0, 80),
        hasAttachments,
        updatedAtMs: Date.now()
      });
    } else {
      draftByConvId.delete(ownerId);
    }
  }

  function resolveNoteLiveStatus(note) {
    if (note.kind === 'memo') {
      return {
        status: 'memo',
        hasDraft: false,
        draftPreview: '',
        isCurrent: false,
        title: note.title || t('defaultMemoTitle'),
        projectName: note.projectName || '',
        remoteKind: '',
        remoteLocationId: '',
        remoteHost: '',
        resolvedConvId: '',
        updatedAtMs: note.createdAtMs || 0,
        exists: true
      };
    }
    const mappedId = !liveSnapshot.byId[note.conversationId]
      && !liveSnapshot.archivedById?.[note.conversationId]
      && !String(note.conversationId || '').includes('~')
      ? (liveSnapshot.rawUuidToLiveId?.get(note.conversationId) || '')
      : '';
    const resolvedConvId = mappedId || note.conversationId;
    const live = liveSnapshot.byId[resolvedConvId];
    const optTitle = optimisticTitles.get(resolvedConvId) || optimisticTitles.get(note.conversationId);
    if (optTitle && (Date.now() - optTitle.atMs > 6500 || (live?.title && live.title === optTitle.title))) {
      optimisticTitles.delete(resolvedConvId);
      optimisticTitles.delete(note.conversationId);
    }
    const activeOptTitle = optimisticTitles.get(resolvedConvId) || optimisticTitles.get(note.conversationId);
    const optArch = optimisticArchived.get(resolvedConvId) || optimisticArchived.get(note.conversationId);
    if (optArch && (Date.now() - optArch.atMs > 4500 || (optArch.archived === false && Boolean(live)))) {
      optimisticArchived.delete(resolvedConvId);
      optimisticArchived.delete(note.conversationId);
    }
    const activeOpt = optimisticArchived.get(resolvedConvId) || optimisticArchived.get(note.conversationId);
    const archivedInfo = !live ? liveSnapshot.archivedById?.[resolvedConvId] : null;
    const isArchived = activeOpt
      ? Boolean(activeOpt.archived)
      : Boolean(!live && archivedInfo);
    const isCurrent = Boolean(liveSnapshot.currentId && liveSnapshot.currentId === resolvedConvId);
    const title = activeOptTitle?.title || live?.title || archivedInfo?.title || note.title || resolvedConvId.slice(0, 12);
    const projectName = live?.projectName || archivedInfo?.projectName || note.projectName || '';
    const updatedAtMs = live?.updatedAtMs || archivedInfo?.updatedAtMs || 0;
    const rMeta = resolveRemoteMeta(resolvedConvId, live?.projectId || archivedInfo?.projectId || '', note);
    const remoteKind = live?.remoteKind || archivedInfo?.remoteKind || rMeta.remoteKind || '';
    const remoteLocationId = live?.remoteLocationId || archivedInfo?.remoteLocationId || rMeta.remoteLocationId || '';
    const remoteHost = live?.remoteHost || archivedInfo?.remoteHost || rMeta.remoteHost || '';
    const draftInfo = draftByConvId.get(resolvedConvId) || draftByConvId.get(note.conversationId) || null;
    const hasDraft = Boolean(!isArchived && draftInfo && (draftInfo.preview || draftInfo.hasAttachments));
    const draftPreview = hasDraft ? (draftInfo.preview || t('draftAttachmentOnly')) : '';

    // Strict priority: archived (external) | waiting > running > done (completed & unread) > draft (unsent composer input) > idle
    // Take max(note.lastSeenAtMs, live.lastViewedAtMs) so:
    // - rapid switches via Sticky Board don't resurrect stale unread before Antigravity persists lastUserViewTime
    // - chats viewed natively in Antigravity / other windows / restarts don't falsely flash Done against stale note.lastSeenAtMs
    const seenAt = Math.max(Number(note.lastSeenAtMs || 0), Number(live?.lastViewedAtMs || 0));
    const hasUnseenUpdate = updatedAtMs > 0
      ? (seenAt === 0 || updatedAtMs > seenAt + 1500)
      : true;
    const isUnseenUnread = Boolean(
      live?.status === 'unread'
      && (live?.manualUnread || hasUnseenUpdate)
    );

    let status = 'idle';
    if (isArchived) {
      status = 'archived';
    } else if (live?.status === 'waiting') {
      status = 'waiting';
    } else if (live?.status === 'running') {
      status = 'running';
    } else if (!isCurrent && (
      isUnseenUnread
      || sessionFinishedIds.has(resolvedConvId)
      || (updatedAtMs > 0 && seenAt > 0 && updatedAtMs > seenAt + 2500)
    )) {
      status = 'done';
    } else if (hasDraft) {
      status = 'draft';
    }

    return {
      status,
      isArchived,
      hasDraft,
      draftPreview,
      isCurrent,
      title,
      projectName,
      remoteKind,
      remoteLocationId,
      remoteHost,
      resolvedConvId,
      updatedAtMs,
      exists: Boolean(live || archivedInfo)
    };
  }

  // ---- Smart Project-Consistent Coloring ----

  function projectColorKey(projectName = '', remoteKey = '') {
    const p = String(projectName || '').trim().toLowerCase();
    if (!p) return '';
    const r = String(remoteKey || '').trim().toLowerCase();
    return r ? `${r}::${p}` : p;
  }

  function pickColorForProject(projectName = '', remoteKey = '') {
    const key = projectColorKey(projectName, remoteKey);
    const convNotes = boardState.notes.filter((n) => n.kind === 'conversation');

    if (key) {
      // 1. Same project (within same host/local scope) already on the board -> inherit its dominant color
      const sameProject = convNotes.filter((n) => projectColorKey(n.projectName, n.remoteLocationId || n.remoteHost) === key);
      if (sameProject.length > 0) {
        const freq = new Map();
        for (const n of sameProject) freq.set(n.color, (freq.get(n.color) || 0) + 1);
        let bestColor = sameProject[sameProject.length - 1].color;
        let bestCount = -1;
        for (const n of sameProject) {
          const c = freq.get(n.color) || 0;
          if (c > bestCount) {
            bestCount = c;
            bestColor = n.color;
          }
        }
        return bestColor;
      }

      // 2. New project -> pick a color NOT yet used by other projects
      const colorToProjects = new Map(COLORS.map((c) => [c.id, new Set()]));
      const colorTotal = new Map(COLORS.map((c) => [c.id, 0]));
      for (const n of convNotes) {
        if (!colorToProjects.has(n.color)) continue;
        const pk = projectColorKey(n.projectName, n.remoteLocationId || n.remoteHost) || n.id;
        colorToProjects.get(n.color).add(pk);
        colorTotal.set(n.color, (colorTotal.get(n.color) || 0) + 1);
      }
      let best = COLORS[0].id;
      let minProj = Infinity;
      let minNotes = Infinity;
      for (const c of COLORS) {
        const pc = colorToProjects.get(c.id).size;
        const nc = colorTotal.get(c.id);
        if (pc < minProj || (pc === minProj && nc < minNotes)) {
          minProj = pc;
          minNotes = nc;
          best = c.id;
        }
      }
      return best;
    }

    // Fallback for project-less / memo notes: least-used color overall
    const counts = new Map(COLORS.map((c) => [c.id, 0]));
    for (const n of boardState.notes) {
      if (counts.has(n.color)) counts.set(n.color, counts.get(n.color) + 1);
    }
    let best = COLORS[0].id;
    let min = Infinity;
    for (const c of COLORS) {
      const cnt = counts.get(c.id);
      if (cnt < min) { min = cnt; best = c.id; }
    }
    return best;
  }

  function findFreeSlot() {
    const notes = boardState.notes;
    const cols = 4;
    const rows = 3;
    let best = { x: 0.14, y: 0.18, minDist: -1 };
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const cx = 0.14 + c * 0.24;
        const cy = 0.20 + r * 0.30;
        let minDist = Infinity;
        for (const n of notes) {
          const d = Math.hypot((n.x - cx) * 1.4, n.y - cy);
          if (d < minDist) minDist = d;
        }
        if (minDist > best.minDist) {
          best = { x: cx, y: cy, minDist };
        }
      }
    }
    if (best.minDist < 0.08) {
      return {
        x: clamp(best.x + (Math.random() - 0.5) * 0.08, 0.08, 0.90, 0.5),
        y: clamp(best.y + (Math.random() - 0.5) * 0.08, 0.10, 0.88, 0.5)
      };
    }
    return { x: best.x, y: best.y };
  }

  function nextZIndex() {
    let maxZ = 1;
    for (const n of boardState.notes) {
      if (n.zIndex > maxZ) maxZ = n.zIndex;
    }
    return maxZ + 1;
  }

  function addConversationNote(convId, opts = {}) {
    if (!convId) return null;
    const hasCoords = Number.isFinite(opts.x) && Number.isFinite(opts.y);
    const targetX = hasCoords ? clamp(opts.x, 0.08, 0.92, 0.5) : null;
    const targetY = hasCoords ? clamp(opts.y, 0.10, 0.90, 0.5) : null;
    const existing = boardState.notes.find((n) => n.kind === 'conversation' && n.conversationId === convId);
    if (existing) {
      if (hasCoords) {
        existing.x = targetX;
        existing.y = targetY;
      }
      existing.zIndex = nextZIndex();
      highlightNoteId = existing.id;
      setTimeout(() => {
        if (highlightNoteId === existing.id) highlightNoteId = '';
      }, 2200);
      persistState({ immediate: hasCoords });
      renderAll();
      return { note: existing, moved: hasCoords, existed: true };
    }
    const live = liveSnapshot.byId[convId];
    const projName = live?.projectName || opts.projectName || '';
    const rMeta = resolveRemoteMeta(convId, live?.projectId || '', opts);
    const remoteKind = live?.remoteKind || rMeta.remoteKind || '';
    const remoteLocationId = live?.remoteLocationId || rMeta.remoteLocationId || '';
    const remoteHost = live?.remoteHost || rMeta.remoteHost || '';
    const slot = hasCoords ? { x: targetX, y: targetY } : findFreeSlot();
    const now = Date.now();
    const note = {
      id: `conv:${convId}`,
      kind: 'conversation',
      conversationId: convId,
      title: live?.title || opts.title || convId,
      projectName: projName,
      memo: typeof opts.memo === 'string' ? opts.memo : '',
      color: opts.color || pickColorForProject(projName, remoteLocationId || remoteHost),
      tag: opts.tag && isValidTagId(opts.tag) ? opts.tag : '',
      ...(remoteKind ? { remoteKind } : {}),
      ...(remoteLocationId ? { remoteLocationId } : {}),
      ...(remoteHost ? { remoteHost } : {}),
      x: slot.x,
      y: slot.y,
      zIndex: nextZIndex(),
      createdAtMs: now,
      lastSeenAtMs: Math.max(now, live?.updatedAtMs || 0)
    };
    boardState.notes.push(note);
    highlightNoteId = note.id;
    setTimeout(() => {
      if (highlightNoteId === note.id) highlightNoteId = '';
    }, 2200);
    persistState({ immediate: true });
    renderAll();
    return { note, moved: false, existed: false };
  }

  function addConversationNotesBatch(convIds) {
    let added = 0;
    for (const convId of convIds || []) {
      if (!convId) continue;
      if (boardState.notes.some((n) => n.kind === 'conversation' && n.conversationId === convId)) continue;
      const live = liveSnapshot.byId[convId];
      const projName = live?.projectName || '';
      const rMeta = resolveRemoteMeta(convId, live?.projectId || '');
      const remoteKind = live?.remoteKind || rMeta.remoteKind || '';
      const remoteLocationId = live?.remoteLocationId || rMeta.remoteLocationId || '';
      const remoteHost = live?.remoteHost || rMeta.remoteHost || '';
      const slot = findFreeSlot();
      const now = Date.now();
      boardState.notes.push({
        id: `conv:${convId}`,
        kind: 'conversation',
        conversationId: convId,
        title: live?.title || convId,
        projectName: projName,
        memo: '',
        color: pickColorForProject(projName, remoteLocationId || remoteHost),
        tag: '',
        ...(remoteKind ? { remoteKind } : {}),
        ...(remoteLocationId ? { remoteLocationId } : {}),
        ...(remoteHost ? { remoteHost } : {}),
        x: slot.x,
        y: slot.y,
        zIndex: nextZIndex(),
        createdAtMs: now,
        lastSeenAtMs: Math.max(now, live?.updatedAtMs || 0)
      });
      added++;
    }
    if (added > 0) {
      persistState({ immediate: true });
      renderAll();
    }
    return added;
  }

  function addMemoNote(coords = null) {
    const slot = coords || findFreeSlot();
    const now = Date.now();
    const note = {
      id: `memo:${now}_${Math.random().toString(36).slice(2, 7)}`,
      kind: 'memo',
      conversationId: '',
      title: t('defaultMemoTitle'),
      projectName: '',
      memo: '',
      color: pickColorForProject(''),
      tag: '',
      x: slot.x,
      y: slot.y,
      zIndex: nextZIndex(),
      createdAtMs: now,
      lastSeenAtMs: now
    };
    boardState.notes.push(note);
    editingNoteId = note.id;
    highlightNoteId = note.id;
    persistState({ immediate: true });
    renderAll();
    return note;
  }

  function removeNote(noteId) {
    const idx = boardState.notes.findIndex((n) => n.id === noteId);
    if (idx === -1) return;
    boardState.notes.splice(idx, 1);
    if (editingNoteId === noteId) editingNoteId = '';
    if (colorMenuNoteId === noteId) colorMenuNoteId = '';
    if (tagMenuNoteId === noteId) tagMenuNoteId = '';
    if (confirmArchiveNoteId === noteId) clearConfirmArchive();
    persistState({ immediate: true });
    renderAll();
  }

  function clearConfirmArchive() {
    if (confirmArchiveTimer) {
      clearTimeout(confirmArchiveTimer);
      confirmArchiveTimer = null;
    }
    confirmArchiveNoteId = '';
  }

  function armConfirmArchive(noteId) {
    clearConfirmArchive();
    confirmArchiveNoteId = noteId;
    colorMenuNoteId = '';
    tagMenuNoteId = '';
    confirmArchiveTimer = setTimeout(() => {
      confirmArchiveTimer = null;
      if (confirmArchiveNoteId === noteId) {
        confirmArchiveNoteId = '';
        if (isOverlayOpen) renderOverlay();
      }
    }, 3500);
    if (isOverlayOpen) renderOverlay();
  }

  function clearToast() {
    if (toastTimer) {
      clearTimeout(toastTimer);
      toastTimer = null;
    }
    toastState = null;
  }

  function showToast({ kind = 'info', message = '', undoNote = null, jumpNote = null, durationMs = 3200 } = {}) {
    clearToast();
    const id = ++toastSeq;
    toastState = { id, kind, message, undoNote, jumpNote, undoPending: false };
    if (durationMs > 0) {
      toastTimer = setTimeout(() => {
        toastTimer = null;
        if (toastState?.id === id) {
          toastState = null;
          if (isOverlayOpen) renderOverlay();
        }
      }, durationMs);
    }
    if (isOverlayOpen) renderOverlay();
  }

  function findNearbyForkSlot(sourceNote) {
    const baseDx = sourceNote.x > 0.78 ? -0.07 : 0.07;
    const baseDy = sourceNote.y > 0.74 ? -0.09 : 0.09;
    for (let step = 1; step <= 4; step++) {
      const cx = clamp(sourceNote.x + baseDx * step, 0.08, 0.92, 0.5);
      const cy = clamp(sourceNote.y + baseDy * step, 0.10, 0.90, 0.5);
      const crowded = boardState.notes.some((n) => Math.hypot((n.x - cx) * 1.4, n.y - cy) < 0.055);
      if (!crowded) return { x: cx, y: cy };
    }
    return findFreeSlot();
  }

  async function forkNoteConversation(note, info) {
    if (!note || note.kind !== 'conversation' || !note.conversationId) return;
    if (forkingNoteIds.has(note.id) || archivingNoteIds.has(note.id)) return;
    clearConfirmArchive();
    colorMenuNoteId = '';
    tagMenuNoteId = '';
    forkingNoteIds.add(note.id);
    if (isOverlayOpen) renderOverlay();

    const sourceTitle = info?.title || note.title || note.conversationId.slice(0, 12);
    const res = await forkConversationHost(note.conversationId, sourceTitle);
    forkingNoteIds.delete(note.id);
    if (disposed) return;

    if (!res?.ok || !res.conversationId) {
      showToast({
        kind: 'error',
        message: t('forkFailed', res?.error || 'Unknown error'),
        durationMs: 4200
      });
      renderAll();
      return;
    }

    const newConvId = res.conversationId;
    const newTitle = res.title || buildForkTitle(sourceTitle);
    const existing = boardState.notes.find((n) => n.kind === 'conversation' && n.conversationId === newConvId);
    let targetNote = existing;
    if (!targetNote) {
      const slot = findNearbyForkSlot(note);
      const now = Date.now();
      const fMeta = resolveRemoteMeta(newConvId, '', info?.remoteKind ? info : note);
      targetNote = {
        id: `conv:${newConvId}`,
        kind: 'conversation',
        conversationId: newConvId,
        title: newTitle,
        projectName: info?.projectName || note.projectName || '',
        memo: '',
        color: note.color,
        tag: note.tag || '',
        ...(fMeta.remoteKind ? { remoteKind: fMeta.remoteKind } : {}),
        ...(fMeta.remoteLocationId ? { remoteLocationId: fMeta.remoteLocationId } : {}),
        ...(fMeta.remoteHost ? { remoteHost: fMeta.remoteHost } : {}),
        x: slot.x,
        y: slot.y,
        zIndex: nextZIndex(),
        createdAtMs: now,
        lastSeenAtMs: now
      };
      boardState.notes.push(targetNote);
      persistState({ immediate: true });
    }

    highlightNoteId = targetNote.id;
    setTimeout(() => {
      if (highlightNoteId === targetNote.id) highlightNoteId = '';
    }, 2400);

    showToast({
      kind: 'fork-jump',
      message: t('forkedToast', newTitle.slice(0, 36)),
      jumpNote: targetNote,
      durationMs: 6000
    });
    renderAll();
    setTimeout(() => { if (!disposed) refreshLiveState(); }, 350);
    setTimeout(() => { if (!disposed) refreshLiveState(); }, 1100);
  }

  async function renameNoteConversation(note, origTitle, nextTitle) {
    if (!note || note.kind !== 'conversation' || !note.conversationId) return;
    const trimmed = String(nextTitle || '').trim();
    if (!trimmed || trimmed === origTitle) return;

    note.title = trimmed;
    optimisticTitles.set(note.conversationId, { title: trimmed, atMs: Date.now(), fromAutoFork: false });
    persistState({ immediate: true });
    renderAll();

    const res = await renameConversationHost(note.conversationId, trimmed);
    if (disposed) return;

    if (!res?.ok) {
      optimisticTitles.delete(note.conversationId);
      note.title = origTitle;
      persistState({ immediate: true });
      showToast({
        kind: 'error',
        message: t('renameFailed', res?.error || 'Unknown error'),
        durationMs: 4200
      });
      renderAll();
      return;
    }

    showToast({
      kind: 'info',
      message: t('renamedToast', trimmed.slice(0, 36)),
      durationMs: 2400
    });
    setTimeout(() => { if (!disposed) refreshLiveState(); }, 300);
  }

  async function archiveNoteConversation(note, info) {
    if (!note || note.kind !== 'conversation' || !note.conversationId) return;
    if (archivingNoteIds.has(note.id)) return;
    clearConfirmArchive();
    colorMenuNoteId = '';
    tagMenuNoteId = '';
    archivingNoteIds.add(note.id);
    if (isOverlayOpen) renderOverlay();

    const savedNote = { ...note, title: info?.title || note.title, projectName: info?.projectName || note.projectName };
    const displayTitle = (savedNote.title || note.conversationId.slice(0, 12)).slice(0, 36);
    const res = await setConversationArchivedHost(note.conversationId, true);
    archivingNoteIds.delete(note.id);
    if (disposed) return;

    if (!res?.ok) {
      showToast({
        kind: 'error',
        message: t('archiveFailed', res?.error || 'Unknown error'),
        durationMs: 4200
      });
      renderAll();
      return;
    }

    optimisticArchived.set(note.conversationId, { archived: true, atMs: Date.now() });
    sessionFinishedIds.delete(note.conversationId);
    activeRunMetaById.delete(note.conversationId);
    draftByConvId.delete(note.conversationId);

    const idx = boardState.notes.findIndex((n) => n.id === note.id);
    if (idx !== -1) {
      boardState.notes.splice(idx, 1);
      if (editingNoteId === note.id) editingNoteId = '';
      persistState({ immediate: true });
    }

    showToast({
      kind: 'archive-undo',
      message: t('archivedToast', displayTitle),
      undoNote: savedNote,
      durationMs: 5500
    });
    renderAll();
    setTimeout(() => { if (!disposed) refreshLiveState(); }, 260);
    setTimeout(() => { if (!disposed) refreshLiveState(); }, 900);
  }

  async function undoArchivedNote() {
    const active = toastState;
    if (!active || active.kind !== 'archive-undo' || !active.undoNote || active.undoPending) return;
    const saved = active.undoNote;
    const toastId = active.id;
    active.undoPending = true;
    if (toastTimer) {
      clearTimeout(toastTimer);
      toastTimer = null;
    }
    if (isOverlayOpen) renderOverlay();

    const res = await setConversationArchivedHost(saved.conversationId, false);
    if (disposed) return;

    if (!res?.ok) {
      if (toastState?.id === toastId) toastState.undoPending = false;
      showToast({
        kind: 'error',
        message: t('restoreFailed', res?.error || 'Unknown error'),
        durationMs: 4200
      });
      return;
    }

    optimisticArchived.set(saved.conversationId, { archived: false, atMs: Date.now() });
    if (!boardState.notes.some((n) => n.id === saved.id)) {
      boardState.notes.push({ ...saved, zIndex: nextZIndex() });
      highlightNoteId = saved.id;
      persistState({ immediate: true });
      setTimeout(() => {
        if (highlightNoteId === saved.id) highlightNoteId = '';
      }, 2200);
    }

    const displayTitle = (saved.title || saved.conversationId.slice(0, 12)).slice(0, 36);
    showToast({
      kind: 'info',
      message: t('restoredToast', displayTitle),
      durationMs: 2400
    });
    renderAll();
    setTimeout(() => { if (!disposed) refreshLiveState(); }, 260);
  }

  async function restoreArchivedNote(note, info) {
    if (!note || note.kind !== 'conversation' || !note.conversationId) return;
    if (archivingNoteIds.has(note.id)) return;
    archivingNoteIds.add(note.id);
    if (isOverlayOpen) renderOverlay();

    const displayTitle = (info?.title || note.title || note.conversationId.slice(0, 12)).slice(0, 36);
    const res = await setConversationArchivedHost(note.conversationId, false);
    archivingNoteIds.delete(note.id);
    if (disposed) return;

    if (!res?.ok) {
      showToast({
        kind: 'error',
        message: t('restoreFailed', res?.error || 'Unknown error'),
        durationMs: 4200
      });
      renderAll();
      return;
    }

    optimisticArchived.set(note.conversationId, { archived: false, atMs: Date.now() });
    highlightNoteId = note.id;
    setTimeout(() => {
      if (highlightNoteId === note.id) highlightNoteId = '';
    }, 1800);
    showToast({
      kind: 'info',
      message: t('restoredToast', displayTitle),
      durationMs: 2400
    });
    renderAll();
    setTimeout(() => { if (!disposed) refreshLiveState(); }, 260);
  }

  function tidyStatusRank(info) {
    if (!info) return 5;
    if (info.status === 'waiting') return 0;
    if (info.status === 'running') return 1;
    if (info.status === 'done') return 2;
    if (info.status === 'draft') return 3;
    if (info.isCurrent) return 3.5;
    if (info.status === 'idle') return 4;
    if (info.status === 'memo') return 5;
    return 6; // archived
  }

  function layoutNotesInBox(items, { xMin = 0.12, xMax = 0.88, yMin = 0.18, yMax = 0.86, maxCols = 4, isCompact = false } = {}) {
    const count = items.length;
    if (!count) return;
    const width = Math.max(0.05, xMax - xMin);
    const cols = Math.min(maxCols, Math.max(1, count <= 2 ? count : (width < 0.28 ? (count > (isCompact ? 5 : 4) ? 2 : 1) : (width < 0.48 ? Math.min(2, count) : (isCompact ? (count <= 3 ? count : count <= 8 ? 4 : 5) : (count <= 6 ? 3 : 4))))));
    const rows = Math.ceil(count / cols);
    const spanX = cols === 1 ? 0 : (xMax - xMin) / (cols - 1);
    const maxStepY = isCompact ? 0.22 : 0.28;
    const spanY = rows === 1 ? 0 : Math.min(maxStepY, (yMax - yMin) / Math.max(1, rows - 1));
    const startY = rows === 1 ? clamp((yMin + yMax) * 0.45, yMin, yMax, yMin) : yMin;
    items.forEach((n, idx) => {
      const c = idx % cols;
      const r = Math.floor(idx / cols);
      const x = cols === 1 ? (xMin + xMax) / 2 : xMin + c * spanX;
      const y = rows === 1 ? startY : startY + r * spanY;
      n.x = clamp(x, 0.08, 0.92, 0.5);
      n.y = clamp(y, 0.12, 0.88, 0.5);
    });
  }

  function tidyNotes(mode = 'project') {
    const count = boardState.notes.length;
    isTidyMenuOpen = false;
    if (count < 2) {
      if (isOverlayOpen) renderOverlay();
      return;
    }

    const beforeSnapshot = boardState.notes.map((n) => ({
      id: n.id,
      x: n.x,
      y: n.y,
      zIndex: n.zIndex
    }));

    const isCompact = boardState.ui.cardSize === 'compact';
    const bgMode = boardState.ui.backgroundMode || 'dots';
    const infoById = new Map(boardState.notes.map((n) => [n.id, resolveNoteLiveStatus(n)]));
    const recencyOf = (n) => {
      const info = infoById.get(n.id);
      return Number(info?.updatedAtMs || n.createdAtMs || 0);
    };
    const cmpStatusThenRecent = (a, b) => {
      const ra = tidyStatusRank(infoById.get(a.id));
      const rb = tidyStatusRank(infoById.get(b.id));
      if (ra !== rb) return ra - rb;
      const dt = recencyOf(b) - recencyOf(a);
      if (dt !== 0) return dt;
      return String(infoById.get(a.id)?.title || '').localeCompare(String(infoById.get(b.id)?.title || ''));
    };

    let modeLabel = t('tidyByProject');

    if (mode === 'project') {
      modeLabel = t('tidyByProject');
      const groups = new Map();
      for (const n of boardState.notes) {
        const info = infoById.get(n.id);
        const key = n.kind === 'memo'
          ? '__memo__'
          : (String(info?.projectName || n.projectName || '').trim().toLowerCase() || '__other__');
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(n);
      }
      const groupList = [...groups.entries()].map(([key, list]) => {
        list.sort(cmpStatusThenRecent);
        const topUrgency = Math.min(...list.map((n) => tidyStatusRank(infoById.get(n.id))));
        const maxRecent = Math.max(...list.map(recencyOf));
        const kindRank = key === '__memo__' ? 2 : (key === '__other__' ? 1 : 0);
        return { key, list, topUrgency, maxRecent, kindRank };
      }).sort((a, b) => {
        if (a.kindRank !== b.kindRank) return a.kindRank - b.kindRank;
        if (a.maxRecent !== b.maxRecent) return b.maxRecent - a.maxRecent;
        return a.topUrgency - b.topUrgency;
      });

      const maxPerCol = isCompact ? 6 : 5;
      const useColumns = groupList.length >= 2 && groupList.length <= 4 && groupList.every((g) => g.list.length <= maxPerCol);
      if (useColumns) {
        const colPad = groupList.length === 2 ? 0.25 : (groupList.length === 3 ? 0.17 : 0.13);
        const colSpan = (1 - colPad * 2) / (groupList.length - 1);
        groupList.forEach((g, colIdx) => {
          const cx = colPad + colIdx * colSpan;
          const rows = g.list.length;
          const maxStep = isCompact ? 0.19 : 0.24;
          const spanY = rows <= 1 ? 0 : Math.min(maxStep, (0.86 - 0.19) / (rows - 1));
          const startY = rows === 1 ? 0.34 : 0.19;
          g.list.forEach((n, rowIdx) => {
            n.x = clamp(cx, 0.08, 0.92, 0.5);
            n.y = clamp(startY + rowIdx * spanY, 0.12, 0.88, 0.5);
          });
        });
      } else {
        const flat = groupList.flatMap((g) => g.list);
        layoutNotesInBox(flat, {
          xMin: isCompact ? 0.11 : 0.14,
          xMax: isCompact ? 0.89 : 0.86,
          yMin: isCompact ? 0.16 : 0.18,
          yMax: 0.86,
          maxCols: isCompact ? 5 : 4,
          isCompact
        });
      }
    } else if (mode === 'recent') {
      modeLabel = t('tidyByRecent');
      const ordered = [...boardState.notes].sort((a, b) => {
        const dt = recencyOf(b) - recencyOf(a);
        if (dt !== 0) return dt;
        return cmpStatusThenRecent(a, b);
      });
      layoutNotesInBox(ordered, {
        xMin: isCompact ? 0.11 : 0.14,
        xMax: isCompact ? 0.89 : 0.86,
        yMin: isCompact ? 0.16 : 0.18,
        yMax: 0.86,
        maxCols: isCompact ? 5 : 4,
        isCompact
      });
    } else if (mode === 'status') {
      modeLabel = t('tidyByStatus');
      if (bgMode === 'lanes') {
        const lanes = [[], [], []];
        for (const n of boardState.notes) {
          const info = infoById.get(n.id);
          if (info?.status === 'running' || info?.isCurrent) lanes[0].push(n);
          else if (info?.status === 'waiting' || info?.status === 'done') lanes[1].push(n);
          else lanes[2].push(n);
        }
        const laneBoxes = [
          { xMin: 0.10, xMax: 0.24 },
          { xMin: 0.43, xMax: 0.57 },
          { xMin: 0.76, xMax: 0.90 }
        ];
        lanes.forEach((list, idx) => {
          list.sort(cmpStatusThenRecent);
          layoutNotesInBox(list, { ...laneBoxes[idx], yMin: 0.20, yMax: 0.86, maxCols: 2, isCompact });
        });
      } else {
        const ordered = [...boardState.notes].sort(cmpStatusThenRecent);
        layoutNotesInBox(ordered, {
          xMin: isCompact ? 0.11 : 0.14,
          xMax: isCompact ? 0.89 : 0.86,
          yMin: isCompact ? 0.16 : 0.18,
          yMax: 0.86,
          maxCols: isCompact ? 5 : 4,
          isCompact
        });
      }
    } else {
      modeLabel = t('tidyKeepZones');
      const cmpSpatial = (a, b) => {
        const rowA = Math.round(a.y * 5);
        const rowB = Math.round(b.y * 5);
        if (rowA !== rowB) return rowA - rowB;
        return a.x - b.x;
      };
      if (bgMode === 'lanes') {
        const lanes = [[], [], []];
        for (const n of boardState.notes) {
          const idx = n.x < 1 / 3 ? 0 : (n.x < 2 / 3 ? 1 : 2);
          lanes[idx].push(n);
        }
        const laneBoxes = [
          { xMin: 0.10, xMax: 0.24 },
          { xMin: 0.43, xMax: 0.57 },
          { xMin: 0.76, xMax: 0.90 }
        ];
        lanes.forEach((list, idx) => {
          list.sort(cmpSpatial);
          layoutNotesInBox(list, { ...laneBoxes[idx], yMin: 0.20, yMax: 0.86, maxCols: 2, isCompact });
        });
      } else if (bgMode === 'quadrants') {
        const quads = [[], [], [], []];
        for (const n of boardState.notes) {
          const q = (n.y >= 0.5 ? 2 : 0) + (n.x >= 0.5 ? 1 : 0);
          quads[q].push(n);
        }
        const quadBoxes = [
          { xMin: 0.11, xMax: 0.41, yMin: 0.19, yMax: 0.43 },
          { xMin: 0.59, xMax: 0.89, yMin: 0.19, yMax: 0.43 },
          { xMin: 0.11, xMax: 0.41, yMin: 0.63, yMax: 0.87 },
          { xMin: 0.59, xMax: 0.89, yMin: 0.63, yMax: 0.87 }
        ];
        quads.forEach((list, idx) => {
          list.sort(cmpSpatial);
          layoutNotesInBox(list, { ...quadBoxes[idx], maxCols: 2, isCompact });
        });
      } else {
        const ordered = [...boardState.notes].sort(cmpSpatial);
        layoutNotesInBox(ordered, {
          xMin: isCompact ? 0.11 : 0.14,
          xMax: isCompact ? 0.89 : 0.86,
          yMin: isCompact ? 0.16 : 0.18,
          yMax: 0.86,
          maxCols: isCompact ? 5 : 4,
          isCompact
        });
      }
    }

    const beforeById = new Map(beforeSnapshot.map((s) => [s.id, s]));
    const changed = boardState.notes.some((n) => {
      const prev = beforeById.get(n.id);
      return prev && (Math.abs(n.x - prev.x) > 0.002 || Math.abs(n.y - prev.y) > 0.002);
    });

    if (!changed) {
      showToast({ kind: 'info', message: t('tidyUnchangedToast'), durationMs: 2200 });
      renderAll();
      return;
    }

    tidyUndoStack.push({
      kind: 'tidy',
      positions: beforeSnapshot
    });
    if (tidyUndoStack.length > 10) tidyUndoStack.shift();
    persistState({ immediate: true });
    showToast({
      kind: 'tidy-undo',
      message: t('tidyDoneToast', modeLabel),
      durationMs: 8000
    });
    renderAll();
  }

  function undoTidyLayout() {
    if (!tidyUndoStack.length) return false;
    const entry = tidyUndoStack.pop();
    const positions = Array.isArray(entry) ? entry : (entry?.positions || []);
    const addedIds = Array.isArray(entry?.addedIds) ? new Set(entry.addedIds) : null;
    let restored = false;

    if (addedIds && addedIds.size > 0) {
      const beforeLen = boardState.notes.length;
      boardState.notes = boardState.notes.filter((n) => !addedIds.has(n.id));
      if (boardState.notes.length !== beforeLen) restored = true;
    }

    const byId = new Map(positions.map((item) => [item.id, item]));
    for (const n of boardState.notes) {
      const prev = byId.get(n.id);
      if (!prev) continue;
      if (typeof prev.x === 'number') n.x = prev.x;
      if (typeof prev.y === 'number') n.y = prev.y;
      if (typeof prev.color === 'string' && COLORS.some((c) => c.id === prev.color)) n.color = prev.color;
      if (typeof prev.tag === 'string' && isValidTagId(prev.tag)) n.tag = prev.tag;
      if (Number.isFinite(prev.zIndex)) n.zIndex = prev.zIndex;
      restored = true;
    }

    if (Array.isArray(entry?.prevMigratedScopes)) {
      boardState.ui.migratedLegacyScopes = [...entry.prevMigratedScopes];
      restored = true;
    }
    if (typeof entry?.prevNoticeSeen === 'boolean') {
      boardState.ui.unifiedSshNoticeSeen = entry.prevNoticeSeen;
      migrationNoticeDismissedThisSession = false;
      restored = true;
    }

    isTidyMenuOpen = false;
    if (restored) {
      persistState({ immediate: true });
      showToast({
        kind: 'info',
        message: entry?.kind === 'migration'
          ? t('migUndoneToast')
          : entry?.kind === 'batch'
            ? t('batchUndoneToast')
            : t('tidyRestoredToast'),
        durationMs: 2600
      });
      renderAll();
    }
    return restored;
  }

  // ---- Unified SSH Legacy Scope Migration (Fill Gaps / Reserve Right / Drag Tray) ----

  function findBestOpenSlot(notes = boardState.notes) {
    const cols = 6;
    const rows = 4;
    let best = { x: 0.14, y: 0.18, minDist: -1 };
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const cx = 0.11 + c * ((0.89 - 0.11) / (cols - 1));
        const cy = 0.15 + r * ((0.86 - 0.15) / (rows - 1));
        let minDist = Infinity;
        for (const n of notes) {
          const d = Math.hypot((n.x - cx) * 1.35, n.y - cy);
          if (d < minDist) minDist = d;
        }
        if (minDist > best.minDist) {
          best = { x: cx, y: cy, minDist };
        }
      }
    }
    if (best.minDist < 0.065) {
      return {
        x: clamp(best.x + (Math.random() - 0.5) * 0.06, 0.08, 0.92, 0.5),
        y: clamp(best.y + (Math.random() - 0.5) * 0.06, 0.12, 0.88, 0.5)
      };
    }
    return { x: clamp(best.x, 0.08, 0.92, 0.5), y: clamp(best.y, 0.12, 0.88, 0.5) };
  }

  function isLegacyNoteAlreadyOnBoard(legNote) {
    if (!legNote) return true;
    if (legNote.kind === 'memo') {
      return boardState.notes.some((n) => n.id === legNote.id);
    }
    const rawId = parseRemotePrefix(legNote.conversationId)?.rawId || legNote.conversationId;
    const mappedId = liveSnapshot.rawUuidToLiveId?.get(rawId) || '';
    return boardState.notes.some((n) => {
      if (n.kind !== 'conversation') return false;
      if (n.conversationId === legNote.conversationId) return true;
      if (mappedId && n.conversationId === mappedId) return true;
      const existingRaw = parseRemotePrefix(n.conversationId)?.rawId || n.conversationId;
      return Boolean(rawId && existingRaw === rawId);
    });
  }

  function resolveLegacyCandidate(scope, legNote) {
    if (legNote.kind === 'memo') {
      return {
        legacyNote: legNote,
        resolvedConvId: '',
        remoteKind: '',
        remoteLocationId: '',
        remoteHost: scope.host || '',
        title: legNote.title || t('defaultMemoTitle'),
        projectName: legNote.projectName || '',
        status: 'memo',
        isOnline: true
      };
    }
    const rawId = parseRemotePrefix(legNote.conversationId)?.rawId || legNote.conversationId;
    const mappedId = liveSnapshot.byId[legNote.conversationId]
      ? legNote.conversationId
      : (liveSnapshot.rawUuidToLiveId?.get(rawId) || '');
    const resolvedConvId = mappedId || legNote.conversationId;
    const live = liveSnapshot.byId[resolvedConvId] || null;
    const arch = !live ? (liveSnapshot.archivedById?.[resolvedConvId] || null) : null;
    const parsed = parseRemotePrefix(resolvedConvId);
    const locId = live?.remoteLocationId || arch?.remoteLocationId || parsed?.locationId || '';
    const liveHost = live?.remoteHost || arch?.remoteHost || (locId ? locationHostMap.get(locId)?.host : '') || '';
    return {
      legacyNote: legNote,
      resolvedConvId,
      remoteKind: live?.remoteKind || arch?.remoteKind || scope.kind || 'ssh',
      remoteLocationId: locId,
      remoteHost: liveHost || scope.host || '',
      title: live?.title || arch?.title || legNote.title || rawId.slice(0, 12),
      projectName: live?.projectName || arch?.projectName || legNote.projectName || '',
      status: live?.status || (arch ? 'archived' : 'idle'),
      isOnline: Boolean(live || arch)
    };
  }

  function getPendingLegacyScopes({ includeDismissed = false } = {}) {
    if (SCOPE.kind !== 'local' || !Array.isArray(legacyScopes) || !legacyScopes.length) return [];
    const dismissedSet = new Set(boardState.ui.migratedLegacyScopes || []);
    const out = [];
    for (const sc of legacyScopes) {
      if (!sc || !sc.fileName || !Array.isArray(sc.notes) || !sc.notes.length) continue;
      if (!includeDismissed && dismissedSet.has(sc.fileName)) continue;
      const remaining = [];
      for (const n of sc.notes) {
        if (isLegacyNoteAlreadyOnBoard(n)) continue;
        remaining.push(resolveLegacyCandidate(sc, n));
      }
      if (!remaining.length) continue;
      const displayHost = remaining.find((r) => r.remoteLocationId && r.remoteHost)?.remoteHost || sc.host;
      const hostColorKey = remaining.find((r) => r.remoteLocationId)?.remoteLocationId || sc.host || sc.fileName;
      out.push({
        ...sc,
        displayHost,
        hostColorKey,
        remaining
      });
    }
    return out;
  }

  function buildBoardNoteFromLegacy(scope, cand, coords) {
    const leg = cand.legacyNote;
    const now = Date.now();
    if (leg.kind === 'memo') {
      return {
        id: leg.id || `memo:${now}_${Math.random().toString(36).slice(2, 6)}`,
        kind: 'memo',
        conversationId: '',
        title: cand.title,
        projectName: cand.projectName,
        memo: leg.memo || '',
        color: COLORS.some((c) => c.id === leg.color) ? leg.color : 'amber',
        tag: isValidTagId(leg.tag) ? leg.tag : '',
        x: clamp(coords.x, 0.08, 0.92, 0.5),
        y: clamp(coords.y, 0.12, 0.88, 0.5),
        zIndex: nextZIndex(),
        createdAtMs: leg.createdAtMs || now,
        lastSeenAtMs: leg.lastSeenAtMs || now
      };
    }
    return {
      id: `conv:${cand.resolvedConvId}`,
      kind: 'conversation',
      conversationId: cand.resolvedConvId,
      title: cand.title,
      projectName: cand.projectName,
      memo: leg.memo || '',
      color: COLORS.some((c) => c.id === leg.color) ? leg.color : pickColorForProject(cand.projectName, cand.remoteLocationId || cand.remoteHost),
      tag: isValidTagId(leg.tag) ? leg.tag : '',
      remoteKind: cand.remoteKind || scope.kind || 'ssh',
      ...(cand.remoteLocationId ? { remoteLocationId: cand.remoteLocationId } : {}),
      ...(cand.remoteHost ? { remoteHost: cand.remoteHost } : {}),
      x: clamp(coords.x, 0.08, 0.92, 0.5),
      y: clamp(coords.y, 0.12, 0.88, 0.5),
      zIndex: nextZIndex(),
      createdAtMs: leg.createdAtMs || now,
      lastSeenAtMs: Math.max(leg.lastSeenAtMs || 0, liveSnapshot.byId[cand.resolvedConvId]?.updatedAtMs || 0)
    };
  }

  function migrateLegacyScopes(mode = 'fill', { onlyScopeFile = '' } = {}) {
    const allPending = getPendingLegacyScopes({ includeDismissed: Boolean(onlyScopeFile) });
    const targets = onlyScopeFile ? allPending.filter((s) => s.fileName === onlyScopeFile) : allPending;
    if (!targets.length) {
      renderAll();
      return 0;
    }

    const beforePositions = boardState.notes.map((n) => ({ id: n.id, x: n.x, y: n.y, zIndex: n.zIndex }));
    const prevMigratedScopes = [...(boardState.ui.migratedLegacyScopes || [])];
    const prevNoticeSeen = Boolean(boardState.ui.unifiedSshNoticeSeen);
    const addedIds = [];

    const flatItems = [];
    for (const sc of targets) {
      const sorted = [...sc.remaining].sort((a, b) => (a.legacyNote.y - b.legacyNote.y) || (a.legacyNote.x - b.legacyNote.x));
      for (const cand of sorted) flatItems.push({ scope: sc, cand });
    }

    if (mode === 'reserve-right') {
      // Gently compress existing notes into [0.07 .. 0.72], opening a clean dedicated right-hand strip for SSH notes
      for (const n of boardState.notes) {
        const norm = (clamp(n.x, 0.06, 0.94, 0.5) - 0.06) / 0.88;
        n.x = clamp(0.07 + norm * 0.65, 0.07, 0.72, 0.4);
      }
      const total = flatItems.length;
      const cols = total > 5 ? 2 : 1;
      const rows = Math.ceil(total / cols);
      const xStart = cols === 1 ? 0.85 : 0.79;
      const xStep = cols === 1 ? 0 : 0.115;
      const maxStepY = boardState.ui.cardSize === 'compact' ? 0.17 : 0.22;
      const spanY = rows <= 1 ? 0 : Math.min(maxStepY, (0.86 - 0.18) / (rows - 1));
      const startY = rows <= 1 ? 0.36 : 0.18;

      flatItems.forEach(({ scope, cand }, idx) => {
        const col = Math.floor(idx / rows);
        const row = idx % rows;
        const coords = {
          x: clamp(xStart + col * xStep, 0.76, 0.92, 0.85),
          y: clamp(startY + row * spanY, 0.14, 0.88, 0.5)
        };
        const created = buildBoardNoteFromLegacy(scope, cand, coords);
        boardState.notes.push(created);
        addedIds.push(created.id);
      });
    } else {
      // Auto Fill Open Gaps: keep every existing note untouched and place each SSH note into the roomiest open slot
      for (const { scope, cand } of flatItems) {
        const slot = findBestOpenSlot(boardState.notes);
        const created = buildBoardNoteFromLegacy(scope, cand, slot);
        boardState.notes.push(created);
        addedIds.push(created.id);
      }
    }

    const nextMigrated = new Set(boardState.ui.migratedLegacyScopes || []);
    for (const sc of targets) nextMigrated.add(sc.fileName);
    boardState.ui.migratedLegacyScopes = [...nextMigrated];
    boardState.ui.unifiedSshNoticeSeen = true;

    if (addedIds.length > 0) {
      highlightNoteId = addedIds[0];
      setTimeout(() => {
        if (highlightNoteId === addedIds[0]) highlightNoteId = '';
      }, 2400);
      tidyUndoStack.push({
        kind: 'migration',
        positions: beforePositions,
        addedIds,
        prevMigratedScopes,
        prevNoticeSeen
      });
      if (tidyUndoStack.length > 10) tidyUndoStack.shift();
    }

    const stillPending = getPendingLegacyScopes();
    if (!stillPending.length) isMigrationTrayOpen = false;
    else if (isMigrationTrayOpen && !stillPending.some((s) => s.fileName === activeMigrationScopeFile)) {
      activeMigrationScopeFile = stillPending[0].fileName;
    }

    persistState({ immediate: true });
    showToast({
      kind: 'tidy-undo',
      message: t('migDoneToast', {
        count: addedIds.length,
        mode: mode === 'reserve-right' ? t('migReserveBtn') : t('migFillBtn')
      }),
      durationMs: 8500
    });
    renderAll();
    return addedIds.length;
  }

  function migrateSingleLegacyNote(scopeFileName, legacyNoteId, coords = null) {
    const allPending = getPendingLegacyScopes({ includeDismissed: true });
    const scope = allPending.find((s) => s.fileName === scopeFileName);
    if (!scope) return null;
    const cand = scope.remaining.find((r) => r.legacyNote.id === legacyNoteId);
    if (!cand) return null;

    const beforePositions = boardState.notes.map((n) => ({ id: n.id, x: n.x, y: n.y, zIndex: n.zIndex }));
    const prevMigratedScopes = [...(boardState.ui.migratedLegacyScopes || [])];
    const prevNoticeSeen = Boolean(boardState.ui.unifiedSshNoticeSeen);

    const slot = coords && Number.isFinite(coords.x) && Number.isFinite(coords.y)
      ? coords
      : findBestOpenSlot(boardState.notes);
    const created = buildBoardNoteFromLegacy(scope, cand, slot);
    boardState.notes.push(created);

    // If this was the last remaining note in this host tab, mark scope migrated automatically
    const remainingAfter = scope.remaining.filter((r) => r.legacyNote.id !== legacyNoteId);
    if (remainingAfter.length === 0) {
      const nextSet = new Set(boardState.ui.migratedLegacyScopes || []);
      nextSet.add(scope.fileName);
      boardState.ui.migratedLegacyScopes = [...nextSet];
      boardState.ui.unifiedSshNoticeSeen = true;
    }

    tidyUndoStack.push({
      kind: 'migration',
      positions: beforePositions,
      addedIds: [created.id],
      prevMigratedScopes,
      prevNoticeSeen
    });
    if (tidyUndoStack.length > 10) tidyUndoStack.shift();

    highlightNoteId = created.id;
    setTimeout(() => {
      if (highlightNoteId === created.id) highlightNoteId = '';
    }, 2200);

    const stillPending = getPendingLegacyScopes({ includeDismissed: false });
    if (!stillPending.length && remainingAfter.length === 0) {
      isMigrationTrayOpen = false;
      showToast({ kind: 'tidy-undo', message: t('migTrayAllDone'), durationMs: 6500 });
    } else {
      if (remainingAfter.length === 0 && stillPending.length) {
        activeMigrationScopeFile = stillPending[0].fileName;
      }
      showToast({
        kind: 'tidy-undo',
        message: t('migSingleToast', (created.title || '').slice(0, 32)),
        durationMs: 5500
      });
    }

    persistState({ immediate: true });
    renderAll();
    return created;
  }

  function dismissUnifiedSshNotice({ markScopesDismissed = false } = {}) {
    const pending = getPendingLegacyScopes();
    boardState.ui.unifiedSshNoticeSeen = true;
    migrationNoticeDismissedThisSession = true;
    if (markScopesDismissed && pending.length > 0) {
      const nextSet = new Set(boardState.ui.migratedLegacyScopes || []);
      for (const sc of pending) nextSet.add(sc.fileName);
      boardState.ui.migratedLegacyScopes = [...nextSet];
    }
    isMigrationTrayOpen = false;
    persistState({ immediate: true });
    if (markScopesDismissed && pending.length > 0) {
      showToast({ kind: 'info', message: t('migSkippedToast'), durationMs: 4200 });
    }
    renderAll();
  }

  function openMigrationTray(scopeFile = '') {
    const pending = getPendingLegacyScopes({ includeDismissed: true });
    if (!pending.length) return;
    isPickerOpen = false;
    isTidyMenuOpen = false;
    isMigrationTrayOpen = true;
    activeMigrationScopeFile = (scopeFile && pending.some((s) => s.fileName === scopeFile))
      ? scopeFile
      : (pending.some((s) => s.fileName === activeMigrationScopeFile) ? activeMigrationScopeFile : pending[0].fileName);
    renderOverlay();
  }

  function markNoteSeen(note) {
    if (!note || note.kind !== 'conversation') return;
    const live = liveSnapshot.byId[note.conversationId];
    const seenAt = Math.max(Date.now(), live?.updatedAtMs || 0);
    sessionFinishedIds.delete(note.conversationId);
    if (seenAt > (note.lastSeenAtMs || 0)) {
      note.lastSeenAtMs = seenAt;
      persistState();
    }
  }

  function hasVisibleUpdate() {
    if (!updateState || updateState.status !== 'available' || !updateState.version) return false;
    if (updateState.dismissedVersion && updateState.dismissedVersion === updateState.version) return false;
    return true;
  }

  function extractUpdateSummaryLine(rawNotes) {
    const lines = String(rawNotes || '').replace(/\r\n?/g, '\n').split('\n');
    for (const line of lines) {
      const clean = line.replace(/^[\s#>*\-•]+/, '').replace(/\*\*/g, '').replace(/`/g, '').trim();
      if (!clean || /^highlights$/i.test(clean)) continue;
      return clean.slice(0, 88);
    }
    return '';
  }

  function formatInstallPhase(phase) {
    if (phase === 'downloading') return t('updatePhaseDownloading');
    if (phase === 'verifying') return t('updatePhaseVerifying');
    if (phase === 'installing') return t('updatePhaseInstalling');
    if (phase === 'restarting') return t('updatePhaseRestarting');
    return t('updatePhaseDownloading');
  }

  async function triggerUpdateCheck({ force = true } = {}) {
    if (updateState?.checking || updateState?.installing) return;
    updateState = { ...(updateState || {}), checking: true, error: '' };
    if (isOverlayOpen) renderOverlay();
    const res = await sendHostRpc('update.check', { force }, { timeoutMs: 18_000 });
    if (disposed) return;
    if (res?.ok && res.state) {
      updateState = res.state;
      if (force) {
        if (updateState.error) {
          showToast({ kind: 'error', message: t('updateCheckFailed', updateState.error), durationMs: 3800 });
        } else if (updateState.status !== 'available') {
          showToast({ kind: 'info', message: t('updateUpToDate', updateState.currentVersion || VERSION), durationMs: 2600 });
        }
      }
      renderAll();
    } else {
      updateState = { ...(updateState || {}), checking: false };
      if (force) {
        const msg = res?.offline ? 'Offline / Demo mode' : (res?.error || 'Unknown error');
        showToast({ kind: 'error', message: t('updateCheckFailed', msg), durationMs: 3800 });
      }
      renderAll();
    }
  }

  async function triggerUpdateDismiss(version) {
    const ver = String(version || updateState?.version || '').trim();
    if (!ver) return;
    updateState = { ...(updateState || {}), dismissedVersion: ver };
    renderAll();
    const res = await sendHostRpc('update.dismiss', { version: ver });
    if (disposed) return;
    if (res?.ok && res.state) updateState = res.state;
    showToast({ kind: 'info', message: t('updateSkippedToast', ver), durationMs: 2800 });
    renderAll();
  }

  async function triggerUpdateInstall() {
    if (updateState?.installing) return;
    updateState = { ...(updateState || {}), installing: true, installPhase: 'downloading', error: '' };
    renderAll();
    const res = await sendHostRpc('update.install', {}, { timeoutMs: 32_000 });
    if (disposed) return;
    if (res?.state) updateState = res.state;
    if (!res?.ok) {
      updateState = { ...(updateState || {}), installing: false, installPhase: '' };
      showToast({ kind: 'error', message: t('updateFailed', res?.error || 'Unknown error'), durationMs: 4500 });
      renderAll();
    } else {
      updateState = { ...(updateState || {}), installing: true, installPhase: 'restarting' };
      renderAll();
    }
  }

  // ---- CSS Injection (Strictly Namespaced .ptmod-sb-*) ----

  const STYLES = `
    [data-ptmod-sticky-board] {
      --sb-surface: var(--sidebar, rgba(24, 24, 27, 0.72));
      --sb-card-bg: var(--card, #18181b);
      --sb-border: var(--border, rgba(255, 255, 255, 0.10));
      --sb-fg: var(--foreground, #f4f4f5);
      --sb-muted: var(--muted-foreground, #a1a1aa);
      --sb-accent: var(--primary, #3b82f6);
      --sb-dot: rgba(255, 255, 255, 0.11);
      --sb-shadow: 0 10px 30px rgba(0, 0, 0, 0.42);
      --sb-overlay-bg: rgba(9, 10, 14, 0.64);
      --sb-board-bg: rgba(18, 19, 24, 0.96);
      --sb-hover: rgba(255, 255, 255, 0.07);
      --sb-input-bg: rgba(255, 255, 255, 0.05);
      --sb-amber-bg: rgba(245, 158, 11, 0.16);
      --sb-amber-bd: rgba(245, 158, 11, 0.48);
      --sb-amber-bar: #F59E0B;
      --sb-amber-mini: #D97706;
      --sb-rose-bg: rgba(244, 63, 94, 0.16);
      --sb-rose-bd: rgba(244, 63, 94, 0.48);
      --sb-rose-bar: #F43F5E;
      --sb-rose-mini: #E11D48;
      --sb-emerald-bg: rgba(16, 185, 129, 0.16);
      --sb-emerald-bd: rgba(16, 185, 129, 0.48);
      --sb-emerald-bar: #10B981;
      --sb-emerald-mini: #059669;
      --sb-sky-bg: rgba(14, 165, 233, 0.16);
      --sb-sky-bd: rgba(14, 165, 233, 0.48);
      --sb-sky-bar: #0EA5E9;
      --sb-sky-mini: #0284C7;
      --sb-violet-bg: rgba(139, 92, 246, 0.17);
      --sb-violet-bd: rgba(139, 92, 246, 0.50);
      --sb-violet-bar: #8B5CF6;
      --sb-violet-mini: #7C3AED;
      --sb-slate-bg: rgba(148, 163, 184, 0.14);
      --sb-slate-bd: rgba(148, 163, 184, 0.42);
      --sb-slate-bar: #94A3B8;
      --sb-slate-mini: #64748B;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif;
      box-sizing: border-box;
    }
    [data-ptmod-sticky-board][data-theme="light"] {
      --sb-surface: rgba(244, 245, 247, 0.92);
      --sb-card-bg: #ffffff;
      --sb-border: rgba(15, 23, 42, 0.12);
      --sb-fg: #0f172a;
      --sb-muted: #64748b;
      --sb-dot: rgba(15, 23, 42, 0.12);
      --sb-shadow: 0 12px 32px rgba(15, 23, 42, 0.16);
      --sb-overlay-bg: rgba(15, 23, 42, 0.38);
      --sb-board-bg: rgba(250, 250, 252, 0.98);
      --sb-hover: rgba(15, 23, 42, 0.06);
      --sb-input-bg: rgba(15, 23, 42, 0.04);
      --sb-amber-bg: #FEF3C7;
      --sb-amber-bd: rgba(217, 119, 6, 0.42);
      --sb-amber-mini: #F59E0B;
      --sb-rose-bg: #FFE4E6;
      --sb-rose-bd: rgba(225, 29, 72, 0.36);
      --sb-rose-mini: #F43F5E;
      --sb-emerald-bg: #D1FAE5;
      --sb-emerald-bd: rgba(5, 150, 105, 0.38);
      --sb-emerald-mini: #10B981;
      --sb-sky-bg: #E0F2FE;
      --sb-sky-bd: rgba(2, 132, 199, 0.38);
      --sb-sky-mini: #0EA5E9;
      --sb-violet-bg: #EDE9FE;
      --sb-violet-bd: rgba(124, 58, 237, 0.38);
      --sb-violet-mini: #8B5CF6;
      --sb-slate-bg: #F1F5F9;
      --sb-slate-bd: rgba(100, 116, 139, 0.38);
      --sb-slate-mini: #94A3B8;
    }
    [data-ptmod-sticky-board] *,
    [data-ptmod-sticky-board] *::before,
    [data-ptmod-sticky-board] *::after {
      box-sizing: border-box;
    }

    @keyframes ptmod-sb-spin {
      from { transform: rotate(0deg); }
      to { transform: rotate(360deg); }
    }
    @keyframes ptmod-sb-pulse-ring {
      0% { transform: scale(0.95); opacity: 0.9; }
      75% { transform: scale(1.7); opacity: 0; }
      100% { transform: scale(1.7); opacity: 0; }
    }
    @keyframes ptmod-sb-shimmer {
      0% { transform: translateX(-110%); }
      100% { transform: translateX(190%); }
    }
    @keyframes ptmod-sb-zoom-in {
      0% { opacity: 0; transform: scale(0.94) translateY(8px); }
      100% { opacity: 1; transform: scale(1) translateY(0); }
    }
    @keyframes ptmod-sb-highlight {
      0% { box-shadow: 0 0 0 0 rgba(59, 130, 246, 0.75); }
      70% { box-shadow: 0 0 0 12px rgba(59, 130, 246, 0); }
      100% { box-shadow: 0 0 0 0 rgba(59, 130, 246, 0); }
    }

    .ptmod-sb-spin {
      animation: ptmod-sb-spin 0.9s linear infinite;
    }

    /* ---- Sidebar Minimap Widget ---- */
    .ptmod-sb-sidebar-root {
      display: block;
      width: 100%;
      flex-shrink: 0;
      padding: 4px 8px 6px;
      user-select: none;
    }
    .ptmod-sb-sidebar-root:empty {
      display: none;
      padding: 0;
    }
    .ptmod-sb-mini-shell {
      border: 1px solid var(--sb-border);
      background: var(--sb-surface);
      border-radius: 10px;
      overflow: hidden;
      transition: border-color 140ms ease, box-shadow 140ms ease;
    }
    .ptmod-sb-mini-shell:hover {
      border-color: rgba(125, 165, 255, 0.34);
    }
    .ptmod-sb-mini-shell.has-draft {
      border-color: rgba(129, 140, 248, 0.45);
    }
    .ptmod-sb-mini-shell.has-running {
      border-color: rgba(59, 130, 246, 0.45);
    }
    .ptmod-sb-mini-shell.has-done {
      border-color: rgba(16, 185, 129, 0.45);
    }
    .ptmod-sb-mini-shell.has-waiting {
      border-color: rgba(245, 158, 11, 0.62);
    }
    .ptmod-sb-mini-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 4px;
      height: 28px;
      padding: 0 7px;
      border-bottom: 1px solid transparent;
      font-size: 11.5px;
      color: var(--sb-fg);
    }
    .ptmod-sb-mini-shell:not(.is-collapsed) .ptmod-sb-mini-head {
      border-bottom-color: var(--sb-border);
    }
    .ptmod-sb-mini-title-btn {
      display: inline-flex;
      align-items: center;
      gap: 5px;
      background: transparent;
      border: 0;
      padding: 2px 3px;
      color: var(--sb-fg);
      font-size: 11.5px;
      font-weight: 500;
      cursor: pointer;
      border-radius: 5px;
      min-width: 0;
      white-space: nowrap;
    }
    .ptmod-sb-mini-title-btn:hover {
      background: var(--sb-hover);
    }
    .ptmod-sb-mini-count {
      font-size: 10px;
      color: var(--sb-muted);
      font-variant-numeric: tabular-nums;
    }
    .ptmod-sb-scope-pill {
      display: inline-flex;
      align-items: center;
      padding: 1px 6px;
      border-radius: 999px;
      font-size: 10px;
      font-weight: 600;
      background: rgba(56, 189, 248, 0.16);
      color: #38BDF8;
      max-width: 150px;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    [data-ptmod-sticky-board][data-theme="light"] .ptmod-sb-scope-pill {
      background: rgba(2, 132, 199, 0.12);
      color: #0369A1;
    }
    .ptmod-sb-mini-badges {
      display: inline-flex;
      align-items: center;
      gap: 3px;
      margin-left: auto;
      margin-right: 2px;
    }
    .ptmod-sb-stat-chip {
      display: inline-flex;
      align-items: center;
      gap: 2.5px;
      padding: 1px 5px;
      border-radius: 999px;
      font-size: 10px;
      font-weight: 600;
      font-variant-numeric: tabular-nums;
      line-height: 1.3;
    }
    .ptmod-sb-stat-chip.waiting { background: rgba(245, 158, 11, 0.22); color: #F59E0B; }
    .ptmod-sb-stat-chip.running { background: rgba(59, 130, 246, 0.20); color: #60A5FA; }
    .ptmod-sb-stat-chip.done    { background: rgba(16, 185, 129, 0.20); color: #10B981; }
    .ptmod-sb-stat-chip.draft   { background: rgba(129, 140, 248, 0.22); color: #818CF8; }
    [data-ptmod-sticky-board][data-theme="light"] .ptmod-sb-stat-chip.waiting { color: #B45309; }
    [data-ptmod-sticky-board][data-theme="light"] .ptmod-sb-stat-chip.running { color: #1D4ED8; }
    [data-ptmod-sticky-board][data-theme="light"] .ptmod-sb-stat-chip.done    { color: #047857; }
    [data-ptmod-sticky-board][data-theme="light"] .ptmod-sb-stat-chip.draft   { color: #4338CA; }

    .ptmod-sb-icon-btn {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 20px;
      height: 20px;
      border: 0;
      border-radius: 5px;
      background: transparent;
      color: var(--sb-muted);
      cursor: pointer;
      padding: 0;
      transition: background 120ms ease, color 120ms ease;
    }
    .ptmod-sb-icon-btn:hover {
      background: var(--sb-hover);
      color: var(--sb-fg);
    }
    .ptmod-sb-icon-btn.is-pinned {
      color: #10B981;
    }

    .ptmod-sb-mini-canvas {
      position: relative;
      width: 100%;
      cursor: zoom-in;
      overflow: hidden;
      background-image: radial-gradient(var(--sb-dot) 1px, transparent 1px);
      background-size: 10px 10px;
      background-position: 4px 4px;
    }
    .ptmod-sb-mini-canvas.bg-lanes::before,
    .ptmod-sb-mini-canvas.bg-lanes::after {
      content: "";
      position: absolute;
      top: 6px;
      bottom: 6px;
      width: 1px;
      background: var(--sb-border);
      pointer-events: none;
    }
    .ptmod-sb-mini-canvas.bg-lanes::before { left: 33.33%; }
    .ptmod-sb-mini-canvas.bg-lanes::after { left: 66.66%; }
    .ptmod-sb-mini-canvas.bg-quadrants::before {
      content: "";
      position: absolute;
      top: 6px; bottom: 6px; left: 50%;
      width: 1px;
      background: var(--sb-border);
      pointer-events: none;
    }
    .ptmod-sb-mini-canvas.bg-quadrants::after {
      content: "";
      position: absolute;
      left: 6px; right: 6px; top: 50%;
      height: 1px;
      background: var(--sb-border);
      pointer-events: none;
    }
    .ptmod-sb-mini-empty {
      position: absolute;
      inset: 0;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      gap: 4px;
      color: var(--sb-muted);
      font-size: 11px;
      pointer-events: none;
      text-align: center;
      padding: 6px;
    }
    .ptmod-sb-mini-empty-sub {
      font-size: 10px;
      opacity: 0.72;
    }

    .ptmod-sb-resize-handle {
      height: 8px;
      width: 100%;
      cursor: ns-resize;
      display: flex;
      align-items: center;
      justify-content: center;
      border-top: 1px solid transparent;
      transition: background 120ms ease;
    }
    .ptmod-sb-resize-handle:hover,
    .ptmod-sb-resize-handle.is-resizing {
      background: var(--sb-hover);
      border-top-color: var(--sb-border);
    }
    .ptmod-sb-resize-pill {
      width: 28px;
      height: 2.5px;
      border-radius: 999px;
      background: var(--sb-border);
      transition: background 120ms ease, width 120ms ease;
    }
    .ptmod-sb-resize-handle:hover .ptmod-sb-resize-pill,
    .ptmod-sb-resize-handle.is-resizing .ptmod-sb-resize-pill {
      background: var(--sb-muted);
      width: 40px;
    }

    /* ---- Minimap Sticky Block + Distinct Status Glyphs ---- */
    .ptmod-sb-mini-note {
      position: absolute;
      width: 26px;
      height: 17px;
      transform: translate(-50%, -50%);
      border-radius: 3.5px;
      border: 1px solid rgba(255, 255, 255, 0.24);
      cursor: pointer;
      transition: transform 140ms ease, box-shadow 140ms ease;
      overflow: visible;
    }
    .ptmod-sb-mini-tag-center {
      position: absolute;
      inset: 0;
      display: flex;
      align-items: center;
      justify-content: center;
      font-size: 10px;
      line-height: 1;
      pointer-events: none;
      filter: drop-shadow(0 1px 1.5px rgba(0, 0, 0, 0.45));
    }
    .ptmod-sb-mini-note:hover {
      transform: translate(-50%, -50%) scale(1.26);
      z-index: 40 !important;
    }
    .ptmod-sb-mini-note[data-color="amber"]   { background: var(--sb-amber-mini); }
    .ptmod-sb-mini-note[data-color="rose"]    { background: var(--sb-rose-mini); }
    .ptmod-sb-mini-note[data-color="emerald"] { background: var(--sb-emerald-mini); }
    .ptmod-sb-mini-note[data-color="sky"]     { background: var(--sb-sky-mini); }
    .ptmod-sb-mini-note[data-color="violet"]  { background: var(--sb-violet-mini); }
    .ptmod-sb-mini-note[data-color="slate"]   { background: var(--sb-slate-mini); }

    .ptmod-sb-mini-note-lines {
      position: absolute;
      inset: 3px;
      display: flex;
      flex-direction: column;
      gap: 2.5px;
      overflow: hidden;
      pointer-events: none;
      border-radius: 2px;
    }
    .ptmod-sb-mini-note-line {
      height: 1.5px;
      border-radius: 1px;
      background: rgba(255, 255, 255, 0.52);
      width: 80%;
    }
    .ptmod-sb-mini-note-line.short { width: 48%; opacity: 0.72; }

    .ptmod-sb-mini-note.is-current {
      box-shadow: 0 0 0 1.5px #ffffff, 0 2px 6px rgba(0, 0, 0, 0.35);
    }
    [data-ptmod-sticky-board][data-theme="light"] .ptmod-sb-mini-note.is-current {
      box-shadow: 0 0 0 1.5px #0f172a, 0 2px 6px rgba(15, 23, 42, 0.22);
    }
    .ptmod-sb-mini-note.status-running {
      box-shadow: 0 0 0 1.5px #3B82F6, 0 0 8px rgba(59, 130, 246, 0.65);
    }
    .ptmod-sb-mini-note.status-running .ptmod-sb-mini-note-lines::after {
      content: "";
      position: absolute;
      inset: 0;
      width: 55%;
      background: linear-gradient(90deg, transparent, rgba(255, 255, 255, 0.85), transparent);
      animation: ptmod-sb-shimmer 1.3s linear infinite;
    }
    .ptmod-sb-mini-note.status-waiting {
      box-shadow: 0 0 0 1.5px #F59E0B, 0 0 9px rgba(245, 158, 11, 0.72);
    }
    .ptmod-sb-mini-note.status-done {
      box-shadow: 0 0 0 1.5px #10B981, 0 0 7px rgba(16, 185, 129, 0.55);
    }
    .ptmod-sb-mini-note.status-draft {
      box-shadow: 0 0 0 1.5px #818CF8, 0 0 7px rgba(129, 140, 248, 0.52);
    }
    .ptmod-sb-mini-note.status-archived {
      opacity: 0.48;
      filter: grayscale(0.65);
    }

    /* Crisp circular status badge on minimap corner:
       - running: blue spinning arc
       - waiting: amber '?' with breathing pulse
       - done: emerald '✓' checkmark (steady, clean) */
    .ptmod-sb-mini-glyph {
      position: absolute;
      top: -6px;
      right: -6px;
      width: 13px;
      height: 13px;
      border-radius: 999px;
      display: flex;
      align-items: center;
      justify-content: center;
      color: #ffffff;
      border: 1.5px solid var(--sb-card-bg);
      box-shadow: 0 1px 4px rgba(0, 0, 0, 0.4);
      pointer-events: none;
    }
    .ptmod-sb-mini-glyph.running {
      background: #2563EB;
    }
    .ptmod-sb-mini-glyph.waiting {
      background: #D97706;
      font-size: 9px;
      font-weight: 800;
      line-height: 1;
    }
    .ptmod-sb-mini-glyph.waiting::after {
      content: "";
      position: absolute;
      inset: -2px;
      border-radius: 999px;
      border: 1.5px solid #F59E0B;
      animation: ptmod-sb-pulse-ring 1.6s ease-out infinite;
    }
    .ptmod-sb-mini-glyph.done {
      background: #10B981;
    }
    .ptmod-sb-mini-glyph.draft {
      background: #6366F1;
    }
    /* Top-left miniature terminal (>_ ) corner badge on minimap blocks (color-coded per remote host) */
    .ptmod-sb-mini-note.has-remote > .ptmod-sb-mini-remote {
      position: absolute;
      top: -5.5px;
      left: -5px;
      width: 11px;
      height: 10px;
      padding: 0;
      border-radius: 3px;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      color: #ffffff;
      border: 1.2px solid var(--sb-card-bg);
      box-shadow: 0 1px 2.5px rgba(0, 0, 0, 0.38);
      pointer-events: none;
      z-index: 2;
    }
    .ptmod-sb-mini-note.has-remote > .ptmod-sb-mini-remote svg {
      width: 7px;
      height: 7px;
      stroke-width: 2.8;
      display: block;
    }
    .ptmod-sb-mini-note.has-remote > .ptmod-sb-mini-tag-center {
      padding-top: 1.5px;
    }
    .ptmod-sb-tip-remote {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      margin-top: 3px;
      margin-bottom: 3px;
      padding: 1.5px 6px;
      border-radius: 5px;
      font-size: 10.5px;
      font-weight: 600;
      line-height: 1.3;
      max-width: 100%;
      word-break: break-all;
    }
    .ptmod-sb-badge.remote {
      max-width: 126px;
      overflow: hidden;
      text-overflow: ellipsis;
      font-weight: 600;
    }
    .ptmod-sb-card.is-compact .ptmod-sb-badge.remote {
      max-width: 96px;
    }
    .ptmod-sb-mini-mig {
      display: inline-flex;
      align-items: center;
      gap: 2px;
      padding: 1px 5px;
      border-radius: 999px;
      border: 1px solid rgba(56, 189, 248, 0.48);
      background: rgba(56, 189, 248, 0.16);
      color: #38BDF8;
      font-size: 9.5px;
      font-weight: 700;
      line-height: 1.3;
      cursor: pointer;
      white-space: nowrap;
      flex-shrink: 0;
      transition: background 120ms ease, transform 120ms ease;
    }
    .ptmod-sb-mini-mig:hover {
      background: rgba(56, 189, 248, 0.28);
      transform: translateY(-0.5px);
    }
    [data-ptmod-sticky-board][data-theme="light"] .ptmod-sb-mini-mig {
      color: #0369A1;
      border-color: rgba(2, 132, 199, 0.45);
      background: rgba(14, 165, 233, 0.14);
    }
    /* ---- Unified SSH One-Time Banner & Tabbed Legacy Mini-Tray ---- */
    .ptmod-sb-mig-bar {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      padding: 8px 16px;
      border-bottom: 1px solid rgba(56, 189, 248, 0.30);
      background: linear-gradient(90deg, rgba(56, 189, 248, 0.11), rgba(99, 102, 241, 0.10));
      font-size: 12px;
      color: var(--sb-fg);
      flex-shrink: 0;
      flex-wrap: wrap;
    }
    [data-ptmod-sticky-board][data-theme="light"] .ptmod-sb-mig-bar {
      background: linear-gradient(90deg, rgba(14, 165, 233, 0.10), rgba(99, 102, 241, 0.08));
    }
    .ptmod-sb-mig-bar-left {
      display: flex;
      align-items: center;
      gap: 8px;
      min-width: 0;
      flex: 1;
    }
    .ptmod-sb-mig-tag {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      padding: 2px 7px;
      border-radius: 999px;
      font-size: 10.5px;
      font-weight: 700;
      background: rgba(56, 189, 248, 0.18);
      color: #38BDF8;
      border: 1px solid rgba(56, 189, 248, 0.38);
      white-space: nowrap;
      flex-shrink: 0;
    }
    [data-ptmod-sticky-board][data-theme="light"] .ptmod-sb-mig-tag {
      color: #0369A1;
      background: rgba(14, 165, 233, 0.14);
    }
    .ptmod-sb-mig-msg {
      font-size: 12px;
      line-height: 1.4;
      color: var(--sb-fg);
      min-width: 0;
    }
    .ptmod-sb-mig-actions {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      flex-shrink: 0;
      flex-wrap: wrap;
    }
    .ptmod-sb-mig-tray {
      width: 320px;
      flex-shrink: 0;
      border-left: 1px solid var(--sb-border);
      background: var(--sb-card-bg);
      display: flex;
      flex-direction: column;
      min-height: 0;
    }
    .ptmod-sb-mig-tray-head {
      padding: 10px 12px 8px;
      border-bottom: 1px solid var(--sb-border);
      display: flex;
      flex-direction: column;
      gap: 6px;
    }
    .ptmod-sb-mig-tray-top {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 6px;
    }
    .ptmod-sb-mig-tray-title {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      font-size: 12.5px;
      font-weight: 600;
      color: var(--sb-fg);
    }
    .ptmod-sb-mig-tray-hint {
      font-size: 11px;
      line-height: 1.38;
      color: var(--sb-muted);
    }
    .ptmod-sb-mig-tabs {
      display: flex;
      align-items: center;
      gap: 4px;
      padding: 6px 10px;
      border-bottom: 1px solid var(--sb-border);
      overflow-x: auto;
      flex-shrink: 0;
    }
    .ptmod-sb-mig-tab {
      display: inline-flex;
      align-items: center;
      gap: 5px;
      padding: 4px 8px;
      border-radius: 7px;
      border: 1px solid var(--sb-border);
      background: var(--sb-input-bg);
      color: var(--sb-muted);
      font-family: inherit;
      font-size: 11px;
      font-weight: 500;
      cursor: pointer;
      white-space: nowrap;
      max-width: 210px;
      transition: background 120ms ease, color 120ms ease, border-color 120ms ease;
    }
    .ptmod-sb-mig-tab:hover {
      background: var(--sb-hover);
      color: var(--sb-fg);
    }
    .ptmod-sb-mig-tab.is-active {
      border-color: rgba(56, 189, 248, 0.55);
      background: rgba(56, 189, 248, 0.14);
      color: var(--sb-fg);
      font-weight: 600;
    }
    .ptmod-sb-mig-tab-label {
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .ptmod-sb-mig-preview {
      position: relative;
      margin: 8px 10px 4px;
      height: 76px;
      border-radius: 9px;
      border: 1px solid var(--sb-border);
      background: var(--sb-surface);
      background-image: radial-gradient(var(--sb-dot) 1px, transparent 1px);
      background-size: 9px 9px;
      overflow: hidden;
      flex-shrink: 0;
    }
    .ptmod-sb-mig-preview-dot {
      position: absolute;
      width: 24px;
      height: 15px;
      transform: translate(-50%, -50%);
      border-radius: 3.5px;
      border: 1px solid rgba(255, 255, 255, 0.36);
      opacity: 0.94;
      pointer-events: auto;
      cursor: grab;
      user-select: none;
      transition: transform 110ms ease, box-shadow 110ms ease;
    }
    .ptmod-sb-mig-preview-dot:hover {
      transform: translate(-50%, -50%) scale(1.24);
      box-shadow: 0 2px 8px rgba(0, 0, 0, 0.42);
      z-index: 6;
    }
    .ptmod-sb-mig-preview-dot:active { cursor: grabbing; }
    .ptmod-sb-mig-list {
      flex: 1;
      overflow-y: auto;
      padding: 6px 10px 12px;
      display: flex;
      flex-direction: column;
      gap: 7px;
    }
    .ptmod-sb-mig-card {
      position: relative;
      display: flex;
      align-items: flex-start;
      justify-content: space-between;
      gap: 8px;
      padding: 8px 9px 8px 11px;
      border-radius: 9px;
      border: 1px solid var(--sb-border);
      background: var(--sb-input-bg);
      color: var(--sb-fg);
      cursor: grab;
      user-select: none;
      transition: background 120ms ease, border-color 120ms ease, transform 100ms ease;
      overflow: hidden;
    }
    .ptmod-sb-mig-card:hover {
      background: var(--sb-hover);
      border-color: rgba(56, 189, 248, 0.45);
      transform: translateY(-1px);
    }
    .ptmod-sb-mig-card:active { cursor: grabbing; }
    .ptmod-sb-mig-card-stripe {
      position: absolute;
      left: 0;
      top: 0;
      bottom: 0;
      width: 3.5px;
    }
    .ptmod-sb-mig-card-body {
      min-width: 0;
      flex: 1;
      display: flex;
      flex-direction: column;
      gap: 3px;
    }
    .ptmod-sb-mig-card-title {
      font-size: 12px;
      font-weight: 600;
      line-height: 1.35;
      color: var(--sb-fg);
      word-break: break-word;
    }
    .ptmod-sb-mig-card-meta {
      display: flex;
      align-items: center;
      gap: 5px;
      flex-wrap: wrap;
      font-size: 10.5px;
      color: var(--sb-muted);
    }
    .ptmod-sb-mig-card-memo {
      font-size: 10.5px;
      color: var(--sb-muted);
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .ptmod-sb-mig-tray-foot {
      padding: 8px 10px;
      border-top: 1px solid var(--sb-border);
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 6px;
      flex-shrink: 0;
    }

    /* ---- Floating Minimap Tooltip ---- */
    .ptmod-sb-tooltip {
      position: fixed;
      z-index: 99998;
      max-width: 268px;
      padding: 8px 10px;
      border-radius: 9px;
      border: 1px solid var(--sb-border);
      background: var(--sb-card-bg);
      color: var(--sb-fg);
      box-shadow: var(--sb-shadow);
      pointer-events: none;
      font-size: 12px;
      line-height: 1.38;
      display: none;
    }
    .ptmod-sb-tooltip.is-visible { display: block; }
    .ptmod-sb-tip-top {
      display: flex;
      align-items: center;
      gap: 6px;
      margin-bottom: 4px;
      font-size: 10.5px;
      color: var(--sb-muted);
    }
    .ptmod-sb-tip-title {
      font-weight: 600;
      color: var(--sb-fg);
      word-break: break-word;
    }
    .ptmod-sb-tip-memo {
      margin-top: 4px;
      font-size: 11px;
      color: var(--sb-muted);
      white-space: pre-wrap;
      word-break: break-word;
    }
    .ptmod-sb-tip-hint {
      margin-top: 5px;
      font-size: 10px;
      color: var(--sb-muted);
      opacity: 0.78;
    }

    /* ---- Expanded Full Board Overlay ---- */
    .ptmod-sb-overlay {
      position: fixed;
      inset: 0;
      z-index: 99990;
      background: var(--sb-overlay-bg);
      backdrop-filter: blur(8px);
      -webkit-backdrop-filter: blur(8px);
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 20px;
    }
    .ptmod-sb-modal {
      position: relative;
      width: min(1160px, 94vw);
      height: min(760px, 88vh);
      border-radius: 16px;
      border: 1px solid var(--sb-border);
      background: var(--sb-board-bg);
      color: var(--sb-fg);
      box-shadow: 0 24px 64px rgba(0, 0, 0, 0.52);
      display: flex;
      flex-direction: column;
      overflow: hidden;
      animation: ptmod-sb-zoom-in 190ms cubic-bezier(0.16, 1, 0.3, 1);
    }
    .ptmod-sb-toolbar {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      padding: 11px 16px;
      border-bottom: 1px solid var(--sb-border);
      flex-shrink: 0;
      flex-wrap: wrap;
    }
    .ptmod-sb-toolbar-left,
    .ptmod-sb-toolbar-right {
      display: flex;
      align-items: center;
      gap: 7px;
      flex-wrap: wrap;
    }
    .ptmod-sb-brand {
      display: inline-flex;
      align-items: center;
      gap: 7px;
      font-size: 14px;
      font-weight: 600;
      letter-spacing: -0.01em;
    }
    .ptmod-sb-kbd {
      font-size: 10.5px;
      padding: 1px 6px;
      border-radius: 5px;
      border: 1px solid var(--sb-border);
      color: var(--sb-muted);
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    }
    .ptmod-sb-pills {
      display: inline-flex;
      align-items: center;
      gap: 3px;
      padding: 2px;
      border-radius: 8px;
      background: var(--sb-input-bg);
      border: 1px solid var(--sb-border);
    }
    .ptmod-sb-pill {
      border: 0;
      background: transparent;
      color: var(--sb-muted);
      font-size: 11.5px;
      padding: 4px 8px;
      border-radius: 6px;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      gap: 4px;
      transition: background 120ms ease, color 120ms ease;
    }
    .ptmod-sb-pill:hover { color: var(--sb-fg); }
    .ptmod-sb-pill.is-active {
      background: var(--sb-card-bg);
      color: var(--sb-fg);
      box-shadow: 0 1px 3px rgba(0, 0, 0, 0.22);
      font-weight: 500;
    }
    .ptmod-sb-btn {
      display: inline-flex;
      align-items: center;
      gap: 5px;
      height: 30px;
      padding: 0 10px;
      border-radius: 8px;
      border: 1px solid var(--sb-border);
      background: var(--sb-input-bg);
      color: var(--sb-fg);
      font-size: 12px;
      font-weight: 500;
      cursor: pointer;
      transition: background 120ms ease, border-color 120ms ease, transform 80ms ease;
    }
    .ptmod-sb-btn:hover {
      background: var(--sb-hover);
      border-color: rgba(125, 165, 255, 0.35);
    }
    .ptmod-sb-btn:active { transform: scale(0.98); }
    .ptmod-sb-btn.primary {
      background: #2563EB;
      border-color: #3B82F6;
      color: #ffffff;
    }
    .ptmod-sb-btn.primary:hover { background: #1D4ED8; }
    .ptmod-sb-btn.is-active {
      border-color: #3B82F6;
      background: rgba(59, 130, 246, 0.16);
    }
    .ptmod-sb-btn:disabled {
      opacity: 0.45;
      cursor: default;
    }
    .ptmod-sb-tidy-wrap {
      position: relative;
      display: inline-flex;
    }
    .ptmod-sb-tidy-menu {
      position: absolute;
      top: calc(100% + 6px);
      right: 0;
      z-index: 100018;
      width: 244px;
      padding: 6px;
      border-radius: 11px;
      border: 1px solid var(--sb-border);
      background: var(--sb-card-bg);
      box-shadow: var(--sb-shadow);
      display: flex;
      flex-direction: column;
      gap: 2px;
    }
    .ptmod-sb-tidy-opt {
      display: flex;
      flex-direction: column;
      gap: 2px;
      width: 100%;
      border: 0;
      border-radius: 7px;
      background: transparent;
      color: var(--sb-fg);
      padding: 7px 9px;
      text-align: left;
      cursor: pointer;
      font-family: inherit;
      transition: background 100ms ease;
    }
    .ptmod-sb-tidy-opt:hover {
      background: var(--sb-hover);
    }
    .ptmod-sb-tidy-opt-title {
      font-size: 12px;
      font-weight: 600;
      line-height: 1.3;
    }
    .ptmod-sb-tidy-opt-desc {
      font-size: 10.5px;
      color: var(--sb-muted);
      line-height: 1.35;
    }
    .ptmod-sb-tidy-undo-opt {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      width: 100%;
      margin-top: 4px;
      padding: 7px 9px;
      border: 0;
      border-top: 1px solid var(--sb-border);
      border-radius: 0 0 7px 7px;
      background: transparent;
      color: #60A5FA;
      font-family: inherit;
      font-size: 11.5px;
      font-weight: 600;
      cursor: pointer;
      transition: background 100ms ease;
    }
    .ptmod-sb-tidy-undo-opt:hover {
      background: rgba(59, 130, 246, 0.14);
    }
    [data-ptmod-sticky-board][data-theme="light"] .ptmod-sb-tidy-undo-opt {
      color: #1D4ED8;
    }

    /* ---- Board Body & Guides ---- */
    .ptmod-sb-body {
      position: relative;
      flex: 1;
      display: flex;
      min-height: 0;
      overflow: hidden;
    }
    .ptmod-sb-canvas {
      position: relative;
      flex: 1;
      overflow: hidden;
      user-select: none;
      background-image: radial-gradient(var(--sb-dot) 1.2px, transparent 1.2px);
      background-size: 22px 22px;
    }
    .ptmod-sb-guides {
      position: absolute;
      inset: 0;
      pointer-events: none;
    }
    .ptmod-sb-lanes {
      display: grid;
      grid-template-columns: repeat(3, 1fr);
      height: 100%;
    }
    .ptmod-sb-lane {
      border-right: 1px dashed var(--sb-border);
      padding: 12px 16px;
    }
    .ptmod-sb-lane:last-child { border-right: 0; }
    .ptmod-sb-guide-label {
      display: inline-flex;
      align-items: center;
      font-size: 11px;
      font-weight: 600;
      letter-spacing: 0.03em;
      color: var(--sb-muted);
      opacity: 0.8;
      padding: 3px 9px;
      border-radius: 999px;
      background: var(--sb-input-bg);
      border: 1px solid var(--sb-border);
      pointer-events: auto;
      cursor: text;
      transition: opacity 120ms ease, border-color 120ms ease;
    }
    .ptmod-sb-guide-label:hover {
      opacity: 1;
      border-color: rgba(125, 165, 255, 0.4);
    }
    .ptmod-sb-guide-input {
      pointer-events: auto;
      height: 24px;
      width: 165px;
      padding: 0 8px;
      border-radius: 999px;
      border: 1px solid #3B82F6;
      background: var(--sb-card-bg);
      color: var(--sb-fg);
      font-size: 11.5px;
      outline: none;
    }
    .ptmod-sb-quadrants {
      display: grid;
      grid-template-columns: 1fr 1fr;
      grid-template-rows: 1fr 1fr;
      height: 100%;
    }
    .ptmod-sb-quad {
      padding: 12px 16px;
      border-right: 1px dashed var(--sb-border);
      border-bottom: 1px dashed var(--sb-border);
    }
    .ptmod-sb-quad:nth-child(2n) { border-right: 0; }
    .ptmod-sb-quad:nth-child(n+3) { border-bottom: 0; }

    .ptmod-sb-empty-board {
      position: absolute;
      inset: 0;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      gap: 12px;
      color: var(--sb-muted);
      text-align: center;
      padding: 24px;
    }
    .ptmod-sb-empty-actions {
      display: flex;
      gap: 8px;
      flex-wrap: wrap;
      justify-content: center;
    }

    /* ---- Sticky Note Cards (Normal & Compact) ---- */
    .ptmod-sb-card {
      position: absolute;
      width: 236px;
      transform: translate(-50%, -50%);
      border-radius: 12px;
      border: 1px solid var(--sb-border);
      box-shadow: 0 8px 22px rgba(0, 0, 0, 0.24);
      cursor: grab;
      transition: box-shadow 140ms ease, transform 140ms ease, opacity 140ms ease, width 140ms ease;
      display: flex;
      flex-direction: column;
      overflow: visible;
      backdrop-filter: blur(10px);
      -webkit-backdrop-filter: blur(10px);
    }
    .ptmod-sb-card.is-compact {
      width: 184px;
      border-radius: 10px;
    }
    .ptmod-sb-card:hover {
      box-shadow: 0 14px 30px rgba(0, 0, 0, 0.34);
    }
    .ptmod-sb-card.menu-open,
    .ptmod-sb-card.is-editing,
    .ptmod-sb-card.confirm-archive,
    .ptmod-sb-card.is-archiving,
    .ptmod-sb-card.is-forking {
      z-index: 100005 !important;
    }
    .ptmod-sb-card.status-archived {
      opacity: 0.72;
      border-style: dashed;
    }
    .ptmod-sb-card.status-archived:hover,
    .ptmod-sb-card.status-archived.menu-open {
      opacity: 1;
    }
    .ptmod-sb-card.is-dragging {
      cursor: grabbing;
      transform: translate(-50%, -50%) scale(1.03);
      box-shadow: 0 22px 46px rgba(0, 0, 0, 0.45);
      transition: none;
      z-index: 100006 !important;
    }
    .ptmod-sb-card.is-dimmed {
      opacity: 0.22;
      pointer-events: auto;
    }
    .ptmod-sb-card.is-highlighted {
      animation: ptmod-sb-highlight 1.1s ease-out 2;
    }
    .ptmod-sb-card.is-selected {
      box-shadow: 0 0 0 2px #3B82F6, 0 0 0 5px rgba(59, 130, 246, 0.22), 0 14px 32px rgba(0, 0, 0, 0.34);
    }
    [data-ptmod-sticky-board][data-theme="light"] .ptmod-sb-card.is-selected {
      box-shadow: 0 0 0 2px #2563EB, 0 0 0 5px rgba(37, 99, 235, 0.16), 0 12px 26px rgba(15, 23, 42, 0.16);
    }
    .ptmod-sb-marquee {
      position: absolute;
      border: 1.5px solid #3B82F6;
      background: rgba(59, 130, 246, 0.14);
      border-radius: 6px;
      pointer-events: none;
      z-index: 100007;
    }
    [data-ptmod-sticky-board][data-theme="light"] .ptmod-sb-marquee {
      border-color: #2563EB;
      background: rgba(37, 99, 235, 0.10);
    }
    .ptmod-sb-sel-pill {
      position: absolute;
      bottom: 14px;
      left: 50%;
      transform: translateX(-50%);
      z-index: 100008;
      display: inline-flex;
      align-items: center;
      gap: 6px;
      padding: 4px 7px 4px 11px;
      border-radius: 999px;
      border: 1px solid rgba(59, 130, 246, 0.48);
      background: var(--sb-card-bg);
      color: var(--sb-fg);
      font-size: 11.5px;
      font-weight: 500;
      box-shadow: var(--sb-shadow);
      white-space: nowrap;
    }
    .ptmod-sb-sel-pill.has-toast {
      bottom: 62px;
    }
    .ptmod-sb-sel-dot {
      width: 7px;
      height: 7px;
      border-radius: 999px;
      background: #3B82F6;
      flex-shrink: 0;
    }
    .ptmod-sb-sel-sep {
      width: 1px;
      height: 14px;
      background: var(--sb-border);
      margin: 0 2px;
      flex-shrink: 0;
    }
    .ptmod-sb-sel-btn {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      height: 24px;
      padding: 0 8px;
      border: 1px solid transparent;
      border-radius: 999px;
      background: transparent;
      color: var(--sb-fg);
      font-family: inherit;
      font-size: 11.5px;
      font-weight: 500;
      cursor: pointer;
      transition: background 100ms ease, border-color 100ms ease, color 100ms ease;
    }
    .ptmod-sb-sel-btn:hover {
      background: var(--sb-hover);
    }
    .ptmod-sb-sel-btn.is-active {
      background: rgba(59, 130, 246, 0.16);
      border-color: rgba(59, 130, 246, 0.42);
      color: #60A5FA;
    }
    [data-ptmod-sticky-board][data-theme="light"] .ptmod-sb-sel-btn.is-active {
      color: #2563EB;
    }
    .ptmod-sb-batch-pop {
      position: absolute;
      bottom: calc(100% + 8px);
      left: 50%;
      transform: translateX(-50%);
      z-index: 100009;
    }
    .ptmod-sb-batch-pop.ptmod-sb-color-pop {
      top: auto;
      right: auto;
    }
    .ptmod-sb-batch-pop.ptmod-sb-tag-pop {
      top: auto;
      right: auto;
      min-width: 156px;
      max-height: min(300px, calc(100vh - 200px));
    }
    .ptmod-sb-card[data-color="amber"]   { background: var(--sb-amber-bg);   border-color: var(--sb-amber-bd); }
    .ptmod-sb-card[data-color="rose"]    { background: var(--sb-rose-bg);    border-color: var(--sb-rose-bd); }
    .ptmod-sb-card[data-color="emerald"] { background: var(--sb-emerald-bg); border-color: var(--sb-emerald-bd); }
    .ptmod-sb-card[data-color="sky"]     { background: var(--sb-sky-bg);     border-color: var(--sb-sky-bd); }
    .ptmod-sb-card[data-color="violet"]  { background: var(--sb-violet-bg);  border-color: var(--sb-violet-bd); }
    .ptmod-sb-card[data-color="slate"]   { background: var(--sb-slate-bg);   border-color: var(--sb-slate-bd); }

    .ptmod-sb-card-bar {
      height: 4px;
      width: 100%;
      border-radius: 11px 11px 0 0;
      position: relative;
      overflow: hidden;
    }
    .ptmod-sb-card.is-compact .ptmod-sb-card-bar {
      height: 3px;
      border-radius: 9px 9px 0 0;
    }
    .ptmod-sb-card[data-color="amber"] .ptmod-sb-card-bar   { background: var(--sb-amber-bar); }
    .ptmod-sb-card[data-color="rose"] .ptmod-sb-card-bar    { background: var(--sb-rose-bar); }
    .ptmod-sb-card[data-color="emerald"] .ptmod-sb-card-bar { background: var(--sb-emerald-bar); }
    .ptmod-sb-card[data-color="sky"] .ptmod-sb-card-bar     { background: var(--sb-sky-bar); }
    .ptmod-sb-card[data-color="violet"] .ptmod-sb-card-bar  { background: var(--sb-violet-bar); }
    .ptmod-sb-card[data-color="slate"] .ptmod-sb-card-bar   { background: var(--sb-slate-bar); }

    .ptmod-sb-card.status-running .ptmod-sb-card-bar::after {
      content: "";
      position: absolute;
      inset: 0;
      width: 45%;
      background: linear-gradient(90deg, transparent, rgba(255, 255, 255, 0.92), transparent);
      animation: ptmod-sb-shimmer 1.4s linear infinite;
    }
    .ptmod-sb-card.status-running {
      box-shadow: 0 0 0 1.5px rgba(59, 130, 246, 0.65), 0 10px 26px rgba(59, 130, 246, 0.18);
    }
    .ptmod-sb-card.status-waiting {
      box-shadow: 0 0 0 1.5px rgba(245, 158, 11, 0.78), 0 10px 26px rgba(245, 158, 11, 0.24);
    }
    .ptmod-sb-card.status-done {
      box-shadow: 0 0 0 1.5px rgba(16, 185, 129, 0.72), 0 10px 24px rgba(16, 185, 129, 0.18);
    }
    .ptmod-sb-card.status-draft {
      box-shadow: 0 0 0 1.5px rgba(129, 140, 248, 0.72), 0 10px 24px rgba(99, 102, 241, 0.18);
    }
    .ptmod-sb-card.is-current {
      outline: 2px solid var(--sb-fg);
      outline-offset: 2px;
    }

    .ptmod-sb-card-inner {
      padding: 9px 11px 10px;
      display: flex;
      flex-direction: column;
      gap: 6px;
    }
    .ptmod-sb-card.is-compact .ptmod-sb-card-inner {
      padding: 6px 8px 7px;
      gap: 4px;
    }
    .ptmod-sb-card-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 4px;
      min-height: 20px;
    }
    .ptmod-sb-card.is-compact .ptmod-sb-card-head {
      min-height: 18px;
    }
    .ptmod-sb-card-meta {
      display: flex;
      align-items: center;
      gap: 4px;
      flex-wrap: wrap;
      min-width: 0;
    }
    .ptmod-sb-badge {
      display: inline-flex;
      align-items: center;
      gap: 3.5px;
      padding: 1.5px 6px;
      border-radius: 999px;
      font-size: 10.5px;
      font-weight: 600;
      line-height: 1.3;
      white-space: nowrap;
    }
    .ptmod-sb-card.is-compact .ptmod-sb-badge {
      padding: 1px 5px;
      font-size: 10px;
    }
    .ptmod-sb-badge.waiting { background: rgba(245, 158, 11, 0.24); color: #F59E0B; }
    .ptmod-sb-badge.running { background: rgba(59, 130, 246, 0.22); color: #60A5FA; }
    .ptmod-sb-badge.done    { background: rgba(16, 185, 129, 0.22); color: #10B981; }
    .ptmod-sb-badge.draft   { background: rgba(129, 140, 248, 0.22); color: #A5B4FC; }
    .ptmod-sb-badge.current { background: rgba(99, 102, 241, 0.22); color: #818CF8; }
    .ptmod-sb-badge.idle    { background: var(--sb-input-bg); color: var(--sb-muted); font-weight: 500; }
    .ptmod-sb-badge.archived { background: rgba(148, 163, 184, 0.22); color: var(--sb-muted); font-weight: 600; }
    .ptmod-sb-badge.memo    { background: var(--sb-input-bg); color: var(--sb-muted); font-weight: 500; }
    [data-ptmod-sticky-board][data-theme="light"] .ptmod-sb-badge.running { color: #1D4ED8; }
    [data-ptmod-sticky-board][data-theme="light"] .ptmod-sb-badge.waiting { color: #B45309; }
    [data-ptmod-sticky-board][data-theme="light"] .ptmod-sb-badge.done    { color: #047857; }
    [data-ptmod-sticky-board][data-theme="light"] .ptmod-sb-badge.draft   { color: #4338CA; }
    [data-ptmod-sticky-board][data-theme="light"] .ptmod-sb-badge.current { color: #4338CA; }
    .ptmod-sb-draft-preview {
      display: flex;
      align-items: center;
      gap: 4px;
      font-size: 11px;
      line-height: 1.35;
      color: #A5B4FC;
      padding: 3px 6px;
      border-radius: 6px;
      background: rgba(99, 102, 241, 0.14);
      overflow: hidden;
      white-space: nowrap;
      text-overflow: ellipsis;
    }
    [data-ptmod-sticky-board][data-theme="light"] .ptmod-sb-draft-preview {
      color: #4338CA;
      background: rgba(99, 102, 241, 0.10);
    }
    .ptmod-sb-badge.proj {
      background: var(--sb-input-bg);
      color: var(--sb-muted);
      font-weight: 500;
      max-width: 92px;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .ptmod-sb-badge.tag {
      background: rgba(255, 255, 255, 0.12);
      color: var(--sb-fg);
      font-weight: 500;
    }
    [data-ptmod-sticky-board][data-theme="light"] .ptmod-sb-badge.tag {
      background: rgba(15, 23, 42, 0.08);
    }

    .ptmod-sb-card-actions {
      position: absolute;
      top: 7px;
      right: 7px;
      z-index: 8;
      display: inline-flex;
      align-items: center;
      gap: 2px;
      padding: 2px 4px;
      border-radius: 8px;
      border: 1px solid var(--sb-border);
      background: var(--sb-card-bg);
      box-shadow: 0 4px 14px rgba(0, 0, 0, 0.28);
      opacity: 0;
      pointer-events: none;
      transform: translateY(-2px);
      transition: opacity 120ms ease, transform 120ms ease;
      flex-shrink: 0;
    }
    [data-ptmod-sticky-board][data-theme="light"] .ptmod-sb-card-actions {
      box-shadow: 0 4px 12px rgba(15, 23, 42, 0.14);
    }
    .ptmod-sb-card:hover .ptmod-sb-card-actions,
    .ptmod-sb-card.menu-open .ptmod-sb-card-actions,
    .ptmod-sb-card.confirm-archive .ptmod-sb-card-actions,
    .ptmod-sb-card.is-archiving .ptmod-sb-card-actions,
    .ptmod-sb-card.is-forking .ptmod-sb-card-actions {
      opacity: 1;
      pointer-events: auto;
      transform: translateY(0);
    }
    .ptmod-sb-card.is-editing .ptmod-sb-card-actions {
      display: none;
    }
    .ptmod-sb-action-sep {
      width: 1px;
      height: 12px;
      background: var(--sb-border);
      margin: 0 2px;
      flex-shrink: 0;
    }
    .ptmod-sb-icon-btn.is-fork:hover {
      background: rgba(59, 130, 246, 0.20);
      color: #60A5FA;
    }
    [data-ptmod-sticky-board][data-theme="light"] .ptmod-sb-icon-btn.is-fork:hover {
      color: #1D4ED8;
    }
    .ptmod-sb-icon-btn.is-archive:hover {
      background: rgba(245, 158, 11, 0.20);
      color: #F59E0B;
    }
    [data-ptmod-sticky-board][data-theme="light"] .ptmod-sb-icon-btn.is-archive:hover {
      color: #B45309;
    }
    .ptmod-sb-icon-btn.is-restore:hover {
      background: rgba(16, 185, 129, 0.20);
      color: #10B981;
    }
    [data-ptmod-sticky-board][data-theme="light"] .ptmod-sb-icon-btn.is-restore:hover {
      color: #047857;
    }
    .ptmod-sb-icon-btn.is-busy {
      opacity: 0.7;
      cursor: progress;
    }
    .ptmod-sb-archive-confirm-btn {
      display: inline-flex;
      align-items: center;
      gap: 3px;
      height: 20px;
      padding: 0 7px;
      border-radius: 5px;
      border: 1px solid rgba(245, 158, 11, 0.55);
      background: rgba(245, 158, 11, 0.22);
      color: #FBBF24;
      font-family: inherit;
      font-size: 10.5px;
      font-weight: 600;
      white-space: nowrap;
      cursor: pointer;
      transition: background 120ms ease, color 120ms ease;
    }
    .ptmod-sb-archive-confirm-btn:hover {
      background: rgba(239, 68, 68, 0.26);
      border-color: rgba(239, 68, 68, 0.65);
      color: #FCA5A5;
    }
    [data-ptmod-sticky-board][data-theme="light"] .ptmod-sb-archive-confirm-btn {
      color: #B45309;
    }
    [data-ptmod-sticky-board][data-theme="light"] .ptmod-sb-archive-confirm-btn:hover {
      color: #B91C1C;
    }
    .ptmod-sb-toast {
      position: absolute;
      left: 50%;
      bottom: 16px;
      transform: translateX(-50%);
      z-index: 100010;
      display: inline-flex;
      align-items: center;
      gap: 10px;
      max-width: min(460px, calc(100% - 32px));
      padding: 8px 12px;
      border-radius: 10px;
      border: 1px solid var(--sb-border);
      background: var(--sb-card-bg);
      color: var(--sb-fg);
      font-size: 12px;
      box-shadow: var(--sb-shadow);
      pointer-events: auto;
    }
    .ptmod-sb-toast.is-error {
      border-color: rgba(239, 68, 68, 0.5);
    }
    .ptmod-sb-toast-msg {
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      min-width: 0;
    }
    .ptmod-sb-toast-undo {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      height: 24px;
      padding: 0 9px;
      border-radius: 6px;
      border: 1px solid rgba(59, 130, 246, 0.45);
      background: rgba(59, 130, 246, 0.16);
      color: #60A5FA;
      font-family: inherit;
      font-size: 11.5px;
      font-weight: 600;
      cursor: pointer;
      white-space: nowrap;
      flex-shrink: 0;
      transition: background 120ms ease;
    }
    .ptmod-sb-toast-undo:hover:not(:disabled) {
      background: rgba(59, 130, 246, 0.28);
    }
    .ptmod-sb-toast-undo:disabled {
      opacity: 0.55;
      cursor: default;
    }
    [data-ptmod-sticky-board][data-theme="light"] .ptmod-sb-toast-undo {
      color: #1D4ED8;
    }

    .ptmod-sb-card-title {
      font-size: 13px;
      font-weight: 600;
      line-height: 1.35;
      color: var(--sb-fg);
      display: -webkit-box;
      -webkit-line-clamp: 2;
      -webkit-box-orient: vertical;
      overflow: hidden;
      word-break: break-word;
    }
    .ptmod-sb-card.is-compact .ptmod-sb-card-title {
      font-size: 12px;
      -webkit-line-clamp: 1;
    }
    .ptmod-sb-card-memo {
      font-size: 11.5px;
      line-height: 1.42;
      color: var(--sb-muted);
      white-space: pre-wrap;
      word-break: break-word;
      max-height: 62px;
      overflow: hidden;
      padding: 4px 6px;
      border-radius: 6px;
      background: rgba(0, 0, 0, 0.08);
    }
    .ptmod-sb-card.is-compact .ptmod-sb-card-memo {
      font-size: 10.5px;
      padding: 2px 5px;
      max-height: 22px;
      white-space: nowrap;
      text-overflow: ellipsis;
    }
    [data-ptmod-sticky-board][data-theme="light"] .ptmod-sb-card-memo {
      background: rgba(255, 255, 255, 0.55);
      color: #334155;
    }
    .ptmod-sb-card-editor {
      display: flex;
      flex-direction: column;
      gap: 5px;
    }
    .ptmod-sb-input,
    .ptmod-sb-textarea {
      width: 100%;
      border: 1px solid var(--sb-border);
      border-radius: 7px;
      background: var(--sb-card-bg);
      color: var(--sb-fg);
      font-family: inherit;
      font-size: 12px;
      padding: 5px 7px;
      outline: none;
    }
    .ptmod-sb-input:focus,
    .ptmod-sb-textarea:focus {
      border-color: #3B82F6;
    }
    .ptmod-sb-textarea {
      resize: none;
      min-height: 54px;
      line-height: 1.4;
    }

    .ptmod-sb-card-foot {
      display: flex;
      align-items: center;
      justify-content: space-between;
      font-size: 10.5px;
      color: var(--sb-muted);
      padding-top: 2px;
    }
    .ptmod-sb-jump-hint {
      display: inline-flex;
      align-items: center;
      gap: 2px;
      opacity: 0.65;
      transition: opacity 120ms ease, color 120ms ease;
    }
    .ptmod-sb-card:hover .ptmod-sb-jump-hint {
      opacity: 1;
      color: var(--sb-fg);
    }

    .ptmod-sb-color-pop {
      position: absolute;
      top: 34px;
      right: 7px;
      z-index: 50;
      display: flex;
      align-items: center;
      gap: 6px;
      padding: 6px 8px;
      border-radius: 999px;
      border: 1px solid var(--sb-border);
      background: var(--sb-card-bg);
      box-shadow: var(--sb-shadow);
    }
    .ptmod-sb-swatch {
      width: 16px;
      height: 16px;
      border-radius: 999px;
      border: 2px solid transparent;
      cursor: pointer;
      padding: 0;
      transition: transform 100ms ease;
    }
    .ptmod-sb-swatch:hover { transform: scale(1.18); }
    .ptmod-sb-swatch.is-selected {
      border-color: var(--sb-fg);
      transform: scale(1.15);
    }
    .ptmod-sb-tag-pop {
      position: absolute;
      top: 34px;
      right: 7px;
      z-index: 55;
      min-width: 124px;
      max-height: 300px;
      display: flex;
      flex-direction: column;
      gap: 2px;
      padding: 5px;
      border-radius: 10px;
      border: 1px solid var(--sb-border);
      background: var(--sb-card-bg);
      box-shadow: var(--sb-shadow);
    }
    .ptmod-sb-tag-pop.is-creating {
      max-height: 340px;
    }
    .ptmod-sb-tag-pop.open-up {
      top: auto;
      bottom: calc(100% - 26px);
    }
    .ptmod-sb-tag-pop.align-left {
      right: auto;
      left: 7px;
    }
    .ptmod-sb-tag-scroll {
      display: flex;
      flex-direction: column;
      gap: 2px;
      flex: 1 1 auto;
      min-height: 0;
      overflow-y: auto;
      overscroll-behavior: contain;
      scrollbar-width: thin;
      scrollbar-color: rgba(148, 163, 184, 0.35) transparent;
      padding-right: 1px;
    }
    .ptmod-sb-tag-scroll::-webkit-scrollbar {
      width: 4px;
    }
    .ptmod-sb-tag-scroll::-webkit-scrollbar-thumb {
      background: rgba(148, 163, 184, 0.35);
      border-radius: 999px;
    }
    .ptmod-sb-tag-pop > .ptmod-sb-tag-add-btn,
    .ptmod-sb-tag-pop > .ptmod-sb-tag-creator {
      flex-shrink: 0;
    }
    .ptmod-sb-tag-opt {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      width: 100%;
      border: 0;
      border-radius: 6px;
      background: transparent;
      color: var(--sb-fg);
      font-size: 11.5px;
      padding: 5px 8px;
      cursor: pointer;
      text-align: left;
      white-space: nowrap;
      transition: background 100ms ease;
    }
    .ptmod-sb-tag-opt:hover {
      background: var(--sb-hover);
    }
    .ptmod-sb-tag-opt.is-selected {
      background: rgba(59, 130, 246, 0.16);
      font-weight: 600;
    }
    .ptmod-sb-tag-opt.is-clear {
      color: var(--sb-muted);
      border-bottom: 1px solid var(--sb-border);
      border-radius: 6px 6px 2px 2px;
      margin-bottom: 2px;
      padding-bottom: 6px;
    }
    .ptmod-sb-tag-section-lbl {
      font-size: 9.5px;
      font-weight: 600;
      color: var(--sb-muted);
      padding: 5px 8px 2px;
      margin-top: 2px;
      border-top: 1px solid var(--sb-border);
      letter-spacing: 0.02em;
    }
    .ptmod-sb-tag-custom-row {
      display: flex;
      align-items: center;
      gap: 2px;
      width: 100%;
    }
    .ptmod-sb-tag-custom-row .ptmod-sb-tag-opt {
      flex: 1;
      min-width: 0;
    }
    .ptmod-sb-tag-custom-lbl {
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      min-width: 0;
    }
    .ptmod-sb-tag-del {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 20px;
      height: 20px;
      flex-shrink: 0;
      border: 0;
      border-radius: 5px;
      background: transparent;
      color: var(--sb-muted);
      cursor: pointer;
      opacity: 0.45;
      padding: 0;
      transition: opacity 100ms ease, background 100ms ease, color 100ms ease;
    }
    .ptmod-sb-tag-custom-row:hover .ptmod-sb-tag-del,
    .ptmod-sb-tag-del:focus-visible {
      opacity: 1;
    }
    .ptmod-sb-tag-del:hover {
      background: rgba(239, 68, 68, 0.18);
      color: #F87171;
    }
    .ptmod-sb-tag-add-btn {
      display: flex;
      align-items: center;
      justify-content: center;
      gap: 4px;
      width: 100%;
      margin-top: 3px;
      padding: 5px 8px;
      border: 1px dashed var(--sb-border);
      border-radius: 6px;
      background: transparent;
      color: var(--sb-muted);
      font-family: inherit;
      font-size: 11px;
      font-weight: 500;
      cursor: pointer;
      transition: background 100ms ease, color 100ms ease, border-color 100ms ease;
    }
    .ptmod-sb-tag-add-btn:hover:not(:disabled) {
      background: var(--sb-hover);
      color: var(--sb-fg);
      border-color: rgba(59, 130, 246, 0.5);
    }
    .ptmod-sb-tag-add-btn:disabled {
      opacity: 0.5;
      cursor: default;
    }
    .ptmod-sb-tag-creator {
      margin-top: 4px;
      padding: 6px;
      border-top: 1px solid var(--sb-border);
      display: flex;
      flex-direction: column;
      gap: 6px;
      min-width: 196px;
    }
    .ptmod-sb-tag-emoji-row {
      display: grid;
      grid-template-columns: repeat(5, 1fr);
      gap: 3px;
    }
    .ptmod-sb-tag-emoji-chip {
      height: 24px;
      border: 1px solid transparent;
      border-radius: 5px;
      background: var(--sb-input-bg);
      cursor: pointer;
      font-size: 13px;
      line-height: 1;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      padding: 0;
      transition: background 100ms ease, border-color 100ms ease, transform 80ms ease;
    }
    .ptmod-sb-tag-emoji-chip:hover {
      background: var(--sb-hover);
      transform: scale(1.08);
    }
    .ptmod-sb-tag-emoji-chip.is-selected {
      border-color: #3B82F6;
      background: rgba(59, 130, 246, 0.22);
    }
    .ptmod-sb-tag-creator-inputs {
      display: flex;
      align-items: center;
      gap: 4px;
    }
    .ptmod-sb-tag-emoji-input {
      width: 44px;
      height: 26px;
      flex-shrink: 0;
      text-align: center;
      font-size: 12px;
      padding: 0 3px;
    }
    .ptmod-sb-tag-label-input {
      flex: 1;
      min-width: 0;
      height: 26px;
      font-size: 11.5px;
      padding: 0 7px;
    }
    .ptmod-sb-tag-creator-hint {
      font-size: 10px;
      line-height: 1.38;
      color: var(--sb-muted);
      padding: 0 1px;
    }
    .ptmod-sb-tag-creator-actions {
      display: flex;
      justify-content: flex-end;
      gap: 4px;
    }
    .ptmod-sb-mini-note > .ptmod-sb-mini-tag-center.is-text-char {
      font-size: 9px;
      font-weight: 800;
      color: #ffffff;
      letter-spacing: -0.02em;
      line-height: 1;
      white-space: nowrap;
      overflow: hidden;
      justify-content: safe center;
      padding-left: 1px;
      padding-right: 1px;
      text-shadow: 0 1px 2px rgba(0, 0, 0, 0.52);
    }

    /* ---- Conversation Picker Side Drawer ---- */
    .ptmod-sb-picker {
      width: 312px;
      flex-shrink: 0;
      border-left: 1px solid var(--sb-border);
      background: var(--sb-card-bg);
      display: flex;
      flex-direction: column;
      min-height: 0;
    }
    .ptmod-sb-picker-head {
      padding: 10px 12px;
      border-bottom: 1px solid var(--sb-border);
      display: flex;
      flex-direction: column;
      gap: 8px;
    }
    .ptmod-sb-search-box {
      position: relative;
      display: flex;
      align-items: center;
    }
    .ptmod-sb-search-box svg {
      position: absolute;
      left: 9px;
      color: var(--sb-muted);
      pointer-events: none;
    }
    .ptmod-sb-search-input {
      width: 100%;
      height: 30px;
      padding: 0 10px 0 30px;
      border-radius: 8px;
      border: 1px solid var(--sb-border);
      background: var(--sb-input-bg);
      color: var(--sb-fg);
      font-size: 12px;
      outline: none;
    }
    .ptmod-sb-search-input:focus { border-color: #3B82F6; }
    .ptmod-sb-picker-quick {
      display: flex;
      gap: 6px;
    }
    .ptmod-sb-picker-quick .ptmod-sb-btn {
      flex: 1;
      justify-content: center;
      height: 26px;
      font-size: 11px;
      padding: 0 6px;
    }
    .ptmod-sb-picker-list {
      flex: 1;
      overflow-y: auto;
      padding: 6px 8px 12px;
      display: flex;
      flex-direction: column;
      gap: 3px;
    }
    .ptmod-sb-picker-item {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      width: 100%;
      text-align: left;
      padding: 7px 8px;
      border-radius: 8px;
      border: 1px solid transparent;
      background: transparent;
      color: var(--sb-fg);
      cursor: pointer;
      transition: background 100ms ease;
    }
    .ptmod-sb-picker-item:hover {
      background: var(--sb-hover);
    }
    .ptmod-sb-picker-item.is-pinned {
      opacity: 0.68;
    }
    .ptmod-sb-picker-info {
      min-width: 0;
      flex: 1;
      display: flex;
      flex-direction: column;
      gap: 2px;
    }
    .ptmod-sb-picker-title {
      font-size: 12px;
      font-weight: 500;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .ptmod-sb-picker-sub {
      display: flex;
      align-items: center;
      gap: 5px;
      font-size: 10.5px;
      color: var(--sb-muted);
    }

    .ptmod-sb-footer {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      padding: 7px 16px;
      border-top: 1px solid var(--sb-border);
      font-size: 11px;
      color: var(--sb-muted);
      flex-shrink: 0;
    }
    .ptmod-sb-footer-right {
      display: inline-flex;
      align-items: center;
      gap: 8px;
    }
    .ptmod-sb-lang-btn {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      border: 1px solid var(--sb-border);
      background: var(--sb-input-bg);
      color: var(--sb-muted);
      border-radius: 6px;
      padding: 2px 7px;
      font-size: 10.5px;
      cursor: pointer;
    }
    .ptmod-sb-lang-btn:hover {
      color: var(--sb-fg);
      background: var(--sb-hover);
    }

    /* ---- Update Notification Badge, Banner & Footer Check Button ---- */
    .ptmod-sb-mini-upd {
      display: inline-flex;
      align-items: center;
      gap: 2px;
      padding: 1px 5px;
      border-radius: 999px;
      border: 1px solid rgba(16, 185, 129, 0.45);
      background: rgba(16, 185, 129, 0.18);
      color: #34D399;
      font-size: 9.5px;
      font-weight: 700;
      line-height: 1.3;
      cursor: pointer;
      white-space: nowrap;
      flex-shrink: 0;
      transition: background 120ms ease, transform 120ms ease;
    }
    .ptmod-sb-mini-upd:hover {
      background: rgba(16, 185, 129, 0.30);
      transform: translateY(-0.5px);
    }
    [data-ptmod-sticky-board][data-theme="light"] .ptmod-sb-mini-upd {
      color: #047857;
      border-color: rgba(5, 150, 105, 0.45);
      background: rgba(16, 185, 129, 0.15);
    }
    .ptmod-sb-update-bar {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      padding: 7px 16px;
      border-top: 1px solid rgba(16, 185, 129, 0.32);
      background: rgba(16, 185, 129, 0.10);
      font-size: 12px;
      color: var(--sb-fg);
      flex-shrink: 0;
      flex-wrap: wrap;
    }
    [data-ptmod-sticky-board][data-theme="light"] .ptmod-sb-update-bar {
      background: rgba(16, 185, 129, 0.12);
    }
    .ptmod-sb-update-bar-left {
      display: flex;
      align-items: center;
      gap: 8px;
      min-width: 0;
      flex: 1;
    }
    .ptmod-sb-update-tag {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      font-weight: 600;
      color: #34D399;
      white-space: nowrap;
      flex-shrink: 0;
    }
    [data-ptmod-sticky-board][data-theme="light"] .ptmod-sb-update-tag {
      color: #047857;
    }
    .ptmod-sb-update-notes {
      font-size: 11.5px;
      color: var(--sb-muted);
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      min-width: 0;
    }
    .ptmod-sb-update-bar-actions {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      flex-shrink: 0;
    }
    .ptmod-sb-update-link {
      display: inline-flex;
      align-items: center;
      gap: 3px;
      height: 25px;
      padding: 0 8px;
      border-radius: 7px;
      border: 1px solid var(--sb-border);
      background: var(--sb-input-bg);
      color: var(--sb-fg);
      font-size: 11px;
      font-weight: 500;
      text-decoration: none;
      white-space: nowrap;
      transition: background 120ms ease;
    }
    .ptmod-sb-update-link:hover {
      background: var(--sb-hover);
    }
    .ptmod-sb-update-check-btn {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      border: 1px solid var(--sb-border);
      background: var(--sb-input-bg);
      color: var(--sb-muted);
      border-radius: 6px;
      padding: 2px 7px;
      font-family: inherit;
      font-size: 10.5px;
      cursor: pointer;
      white-space: nowrap;
      transition: background 120ms ease, color 120ms ease;
    }
    .ptmod-sb-update-check-btn:hover:not(:disabled) {
      color: var(--sb-fg);
      background: var(--sb-hover);
    }
    .ptmod-sb-update-check-btn:disabled {
      opacity: 0.65;
      cursor: default;
    }

    /* ---- Drag-to-Pin Affordances (Sidebar Minimap, Floating Dock & 2D Canvas) ---- */
    .ptmod-sb-mini-shell.is-drop-ready {
      border-color: rgba(59, 130, 246, 0.72) !important;
      box-shadow: 0 0 0 2px rgba(59, 130, 246, 0.22);
    }
    .ptmod-sb-mini-shell.is-drop-over {
      border-color: #3B82F6 !important;
      box-shadow: 0 0 0 2.5px rgba(59, 130, 246, 0.36);
      background: color-mix(in srgb, var(--sb-surface) 88%, rgba(59, 130, 246, 0.20));
    }
    .ptmod-sb-mini-shell.is-drop-success {
      border-color: #10B981 !important;
      box-shadow: 0 0 0 2.5px rgba(16, 185, 129, 0.32);
    }
    .ptmod-sb-mini-canvas.is-drop-over {
      outline: 1.5px dashed rgba(59, 130, 246, 0.78);
      outline-offset: -3px;
    }
    .ptmod-sb-mini-drop-preview {
      position: absolute;
      width: 26px;
      height: 17px;
      transform: translate(-50%, -50%);
      border-radius: 3.5px;
      border: 1.5px dashed #ffffff;
      opacity: 0.92;
      pointer-events: none;
      z-index: 45;
      box-shadow: 0 0 0 2px rgba(59, 130, 246, 0.45), 0 3px 10px rgba(0, 0, 0, 0.32);
    }
    .ptmod-sb-mini-drop-hint {
      position: absolute;
      left: 50%;
      top: 50%;
      transform: translate(-50%, -50%);
      padding: 2px 8px;
      border-radius: 999px;
      border: 1px solid rgba(59, 130, 246, 0.45);
      background: var(--sb-card-bg);
      color: var(--sb-fg);
      font-size: 10px;
      font-weight: 600;
      white-space: nowrap;
      pointer-events: none;
      z-index: 46;
      opacity: 0.92;
      box-shadow: 0 4px 12px rgba(0, 0, 0, 0.25);
    }
    .ptmod-sb-float-drop {
      position: fixed;
      top: 10px;
      left: 10px;
      width: 240px;
      z-index: 100025;
      display: flex;
      align-items: center;
      justify-content: center;
      gap: 7px;
      padding: 11px 12px;
      border-radius: 11px;
      border: 1.5px dashed rgba(59, 130, 246, 0.75);
      background: var(--sb-card-bg);
      color: var(--sb-fg);
      font-size: 12px;
      font-weight: 600;
      box-shadow: var(--sb-shadow);
      opacity: 0;
      pointer-events: none;
      transform: translateY(-10px);
      transition: opacity 140ms ease, transform 140ms ease, border-color 120ms ease, background 120ms ease;
    }
    .ptmod-sb-float-drop.is-visible {
      opacity: 1;
      pointer-events: auto;
      transform: translateY(0);
    }
    .ptmod-sb-float-drop.is-over {
      border-style: solid;
      border-color: #3B82F6;
      background: color-mix(in srgb, var(--sb-card-bg) 82%, rgba(59, 130, 246, 0.28));
      box-shadow: 0 0 0 3px rgba(59, 130, 246, 0.28), var(--sb-shadow);
    }
    .ptmod-sb-float-drop.is-done {
      border-style: solid;
      border-color: #10B981;
      color: #10B981;
      pointer-events: none;
    }
    [data-ptmod-sticky-board][data-theme="light"].ptmod-sb-float-drop.is-done {
      color: #047857;
    }
    .ptmod-sb-drag-ghost {
      position: fixed;
      z-index: 100030;
      display: inline-flex;
      align-items: center;
      gap: 6px;
      max-width: 220px;
      padding: 5px 10px;
      border-radius: 999px;
      border: 1px solid rgba(59, 130, 246, 0.6);
      background: var(--sb-card-bg);
      color: var(--sb-fg);
      font-size: 11.5px;
      font-weight: 600;
      box-shadow: var(--sb-shadow);
      pointer-events: none;
      opacity: 0;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .ptmod-sb-drag-ghost.is-visible {
      opacity: 0.96;
    }
    .ptmod-sb-picker-item[draggable="true"] {
      cursor: grab;
    }
    .ptmod-sb-picker-item[draggable="true"]:active {
      cursor: grabbing;
    }
    .ptmod-sb-canvas.is-drop-ready {
      box-shadow: inset 0 0 0 2px rgba(59, 130, 246, 0.32);
    }
    .ptmod-sb-canvas.is-drop-over {
      box-shadow: inset 0 0 0 2.5px rgba(59, 130, 246, 0.72);
    }
    .ptmod-sb-canvas-drop-preview {
      position: absolute;
      width: 196px;
      height: 76px;
      transform: translate(-50%, -50%);
      border-radius: 12px;
      border: 2px dashed rgba(59, 130, 246, 0.85);
      background: rgba(59, 130, 246, 0.14);
      pointer-events: none;
      z-index: 100004;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 0 12px;
      color: var(--sb-fg);
      font-size: 11.5px;
      font-weight: 600;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
  `;

  // ---- Persistent DOM Containers ----

  const styleEl = document.createElement('style');
  styleEl.dataset.ptmodStickyBoard = 'style';
  styleEl.textContent = STYLES;
  (document.head || document.documentElement)?.appendChild(styleEl);

  const sidebarMount = document.createElement('div');
  sidebarMount.dataset.ptmodStickyBoard = 'sidebar';
  sidebarMount.dataset.agyExtRoot = 'agy-powertools-mods-sticky-board';
  sidebarMount.setAttribute('data-testid', 'sidebar-ptmod-sticky-board');
  sidebarMount.className = 'ptmod-sb-sidebar-root';

  const tooltipEl = document.createElement('div');
  tooltipEl.dataset.ptmodStickyBoard = 'tooltip';
  tooltipEl.dataset.agyExtRoot = 'agy-powertools-mods-sticky-board';
  tooltipEl.className = 'ptmod-sb-tooltip';
  (document.body || document.documentElement)?.appendChild(tooltipEl);

  const floatDropEl = document.createElement('div');
  floatDropEl.dataset.ptmodStickyBoard = 'float-drop';
  floatDropEl.dataset.agyExtRoot = 'agy-powertools-mods-sticky-board';
  floatDropEl.className = 'ptmod-sb-float-drop';
  (document.body || document.documentElement)?.appendChild(floatDropEl);

  const dragGhostEl = document.createElement('div');
  dragGhostEl.dataset.ptmodStickyBoard = 'drag-ghost';
  dragGhostEl.dataset.agyExtRoot = 'agy-powertools-mods-sticky-board';
  dragGhostEl.className = 'ptmod-sb-drag-ghost';
  (document.body || document.documentElement)?.appendChild(dragGhostEl);

  let overlayEl = null;

  function applyThemeAttrs() {
    const theme = isDarkTheme() ? 'dark' : 'light';
    sidebarMount.dataset.theme = theme;
    tooltipEl.dataset.theme = theme;
    floatDropEl.dataset.theme = theme;
    dragGhostEl.dataset.theme = theme;
    if (overlayEl) overlayEl.dataset.theme = theme;
  }

  // ---- Mount Sidebar Minimap Right Between Powertools & Pinned ----

  function ensureSidebarMounted() {
    if (disposed) return;
    if (!styleEl.isConnected) (document.head || document.documentElement)?.appendChild(styleEl);
    if (document.body) {
      if (tooltipEl.parentElement !== document.body) document.body.appendChild(tooltipEl);
      if (floatDropEl.parentElement !== document.body) document.body.appendChild(floatDropEl);
      if (dragGhostEl.parentElement !== document.body) document.body.appendChild(dragGhostEl);
    }
    const ptRunning = document.querySelector('[data-agy-powertools-root="sidebar-running-group"]');
    const ptMgmt = document.querySelector('[data-agy-powertools-root="management"]');
    const navItems = document.querySelector('[data-testid="sidebar-navigation-items"]');
    const customLink = document.querySelector('a[href="/customizations"]');

    let targetParent = null;
    let targetBefore = null;

    if (ptRunning?.parentElement) {
      targetParent = ptRunning.parentElement;
      targetBefore = ptRunning.nextSibling;
    } else if (ptMgmt?.parentElement) {
      targetParent = ptMgmt.parentElement;
      targetBefore = ptMgmt.nextSibling;
    } else if (navItems) {
      targetParent = navItems;
      targetBefore = null;
    } else if (customLink?.parentElement) {
      targetParent = customLink.parentElement;
      targetBefore = customLink.nextSibling;
    }

    if (!targetParent) return;
    // Skip any empty stale sidebar containers so we never loop-reorder against detached/orphaned nodes
    while (
      targetBefore
      && targetBefore !== sidebarMount
      && targetBefore.dataset?.ptmodStickyBoard === 'sidebar'
      && targetBefore.childElementCount === 0
    ) {
      targetBefore = targetBefore.nextSibling;
    }
    if (sidebarMount.parentElement !== targetParent || (targetBefore && sidebarMount.nextSibling !== targetBefore && targetBefore !== sidebarMount)) {
      if (targetBefore === sidebarMount) return;
      targetParent.insertBefore(sidebarMount, targetBefore || null);
    }
  }

  // ---- Distinct Status Glyph Builders ----

  function buildStatusGlyph(status, size = 10) {
    if (status === 'running') {
      const icon = svgIcon('spinner', size);
      icon.classList.add('ptmod-sb-spin');
      return icon;
    }
    if (status === 'waiting') {
      return svgIcon('question', size);
    }
    if (status === 'done') {
      return svgIcon('check', size);
    }
    if (status === 'draft') {
      return svgIcon('pencil', size);
    }
    if (status === 'archived') {
      return svgIcon('archive', size);
    }
    return null;
  }

  function buildMiniGlyphBadge(status) {
    if (status === 'running') {
      const icon = svgIcon('spinner', 8);
      icon.classList.add('ptmod-sb-spin');
      return el('span', { className: 'ptmod-sb-mini-glyph running' }, icon);
    }
    if (status === 'waiting') {
      return el('span', { className: 'ptmod-sb-mini-glyph waiting', text: '?' });
    }
    if (status === 'done') {
      return el('span', { className: 'ptmod-sb-mini-glyph done' }, svgIcon('check', 8));
    }
    if (status === 'draft') {
      return el('span', { className: 'ptmod-sb-mini-glyph draft' }, svgIcon('pencil', 8));
    }
    return null;
  }

  function getStatusLabel(info) {
    if (info.status === 'archived') return t('statusArchived');
    if (info.status === 'waiting') return t('statusWaiting');
    if (info.status === 'running') return t('statusRunning');
    if (info.status === 'done') return t('statusDone');
    if (info.status === 'draft') return t('statusDraft');
    if (info.isCurrent) return t('statusCurrent');
    if (info.status === 'memo') return t('statusMemo');
    return t('statusIdle');
  }

  // ---- Tooltip Helpers ----

  function showTooltip(note, info, anchorEl) {
    if (!anchorEl || isOverlayOpen || resizingMinimap) return;
    tooltipEl.textContent = '';
    const lang = resolveLang();
    const colorDef = COLORS.find((c) => c.id === note.color) || COLORS[0];
    const tagShort = resolveTagDisplay(note.tag, lang)?.display || '';

    tooltipEl.appendChild(el('div', { className: 'ptmod-sb-tip-top' },
      el('span', {
        style: { width: '7px', height: '7px', borderRadius: '999px', background: colorDef.dot, display: 'inline-block' }
      }),
      buildStatusGlyph(info.status, 11),
      el('span', { text: getStatusLabel(info) }),
      info.projectName ? el('span', { text: `· ${info.projectName}` }) : null,
      tagShort ? el('span', { text: `· ${tagShort}` }) : null
    ));
    if (SCOPE.kind === 'local' && info.remoteKind) {
      const dark = isDarkTheme();
      const pal = remoteHostPalette(info.remoteLocationId || info.remoteHost);
      const kindLabel = formatRemoteKindLabel(info.remoteKind) || 'SSH';
      tooltipEl.appendChild(el('div', {
        className: 'ptmod-sb-tip-remote',
        style: {
          background: dark ? pal.softDark : pal.softLight,
          color: dark ? pal.textDark : pal.textLight
        }
      },
        svgIcon('terminal', 10),
        el('span', { text: info.remoteHost ? `${kindLabel} · ${info.remoteHost}` : kindLabel })
      ));
    }
    tooltipEl.appendChild(el('div', { className: 'ptmod-sb-tip-title', text: info.title }));
    if (info.hasDraft && info.draftPreview) {
      tooltipEl.appendChild(el('div', {
        className: 'ptmod-sb-draft-preview',
        style: { marginTop: '5px' }
      }, svgIcon('pencil', 10), el('span', { text: `${t('draftPrefix')}: ${info.draftPreview.slice(0, 48)}` })));
    }
    if (note.memo) {
      tooltipEl.appendChild(el('div', { className: 'ptmod-sb-tip-memo', text: note.memo.slice(0, 140) }));
    }
    tooltipEl.appendChild(el('div', {
      className: 'ptmod-sb-tip-hint',
      text: note.kind === 'conversation' ? t('tipHintConv') : t('tipHintMemo')
    }));

    const rect = anchorEl.getBoundingClientRect();
    const sidebarRect = sidebarMount.getBoundingClientRect();
    tooltipEl.classList.add('is-visible');
    const tipRect = tooltipEl.getBoundingClientRect();
    let left = Math.max(rect.right + 10, sidebarRect.right + 8);
    if (left + tipRect.width > window.innerWidth - 12) {
      left = Math.max(12, rect.left - tipRect.width - 10);
    }
    let top = rect.top - 8;
    if (top + tipRect.height > window.innerHeight - 12) {
      top = Math.max(12, window.innerHeight - tipRect.height - 12);
    }
    tooltipEl.style.left = `${Math.round(left)}px`;
    tooltipEl.style.top = `${Math.round(top)}px`;
  }

  function hideTooltip() {
    tooltipEl.classList.remove('is-visible');
  }

  // ---- Render Sidebar Minimap ----

  function renderMinimap() {
    applyThemeAttrs();
    const lang = resolveLang();
    const notes = boardState.notes;
    let runningCount = 0;
    let waitingCount = 0;
    let doneCount = 0;
    let draftCount = 0;

    const resolved = notes.map((note) => {
      const info = resolveNoteLiveStatus(note);
      if (info.status === 'running') runningCount++;
      else if (info.status === 'waiting') waitingCount++;
      else if (info.status === 'done') doneCount++;
      if (info.hasDraft) draftCount++;
      return { note, info };
    });

    const curId = liveSnapshot.currentId;
    const isCurPinned = Boolean(curId && notes.some((n) => n.kind === 'conversation' && n.conversationId === curId));
    const collapsed = Boolean(boardState.ui.minimapCollapsed);
    const minimapHeight = boardState.ui.minimapHeight || 108;

    const shellClasses = ['ptmod-sb-mini-shell'];
    if (collapsed) shellClasses.push('is-collapsed');
    if (waitingCount > 0) shellClasses.push('has-waiting');
    else if (runningCount > 0) shellClasses.push('has-running');
    else if (doneCount > 0) shellClasses.push('has-done');
    else if (draftCount > 0) shellClasses.push('has-draft');

    const badges = el('div', { className: 'ptmod-sb-mini-badges' },
      waitingCount > 0 ? el('span', { className: 'ptmod-sb-stat-chip waiting', title: t('waitingCountTip', waitingCount) },
        el('span', { text: '?' }), String(waitingCount)) : null,
      runningCount > 0 ? el('span', { className: 'ptmod-sb-stat-chip running', title: t('runningCountTip', runningCount) },
        buildStatusGlyph('running', 9), String(runningCount)) : null,
      doneCount > 0 ? el('span', { className: 'ptmod-sb-stat-chip done', title: t('doneCountTip', doneCount) },
        svgIcon('check', 9), String(doneCount)) : null,
      draftCount > 0 ? el('span', { className: 'ptmod-sb-stat-chip draft', title: t('draftCountTip', draftCount) },
        svgIcon('pencil', 9), String(draftCount)) : null
    );

    const pendingLegacy = getPendingLegacyScopes();
    const pendingLegacyTotal = pendingLegacy.reduce((acc, sc) => acc + sc.remaining.length, 0);

    const head = el('div', { className: 'ptmod-sb-mini-head' },
      el('button', {
        type: 'button',
        className: 'ptmod-sb-mini-title-btn',
        title: SCOPE.label ? `${t('openBoardTip')} (${SCOPE.label})` : t('openBoardTip'),
        onClick: () => openOverlay()
      },
        svgIcon('board', 13),
        el('span', { text: t('boardShort') }),
        SCOPE.kind !== 'local' ? el('span', { className: 'ptmod-sb-scope-pill', style: { padding: '0 4px', fontSize: '9.5px' }, title: SCOPE.label, text: SCOPE.kind.toUpperCase() }) : null,
        notes.length > 0 ? el('span', { className: 'ptmod-sb-mini-count', text: String(notes.length) }) : null
      ),
      badges,
      pendingLegacyTotal > 0 ? el('button', {
        type: 'button',
        className: 'ptmod-sb-mini-mig',
        title: t('migMiniTip', pendingLegacyTotal),
        onClick: (e) => {
          e.stopPropagation();
          openOverlay();
        }
      }, svgIcon('terminal', 9), el('span', { text: t('migMiniPill') })) : null,
      hasVisibleUpdate() ? el('button', {
        type: 'button',
        className: 'ptmod-sb-mini-upd',
        title: t('updateMiniTip', updateState.version),
        onClick: (e) => {
          e.stopPropagation();
          openOverlay();
        }
      }, svgIcon('arrow-up', 9), el('span', { text: t('updateMiniPill') })) : null,
      curId ? el('button', {
        type: 'button',
        className: `ptmod-sb-icon-btn${isCurPinned ? ' is-pinned' : ''}`,
        title: isCurPinned ? t('pinnedCurrentMiniTip') : t('pinCurrentMiniTip'),
        onClick: (e) => {
          e.stopPropagation();
          if (isCurPinned) {
            const existing = notes.find((n) => n.conversationId === curId);
            openOverlay(existing?.id || '');
          } else {
            addConversationNote(curId);
          }
        }
      }, svgIcon(isCurPinned ? 'check' : 'plus', 13)) : null,
      el('button', {
        type: 'button',
        className: 'ptmod-sb-icon-btn',
        title: collapsed ? t('expandTip') : t('collapseTip'),
        onClick: (e) => {
          e.stopPropagation();
          boardState.ui.minimapCollapsed = !collapsed;
          persistState({ immediate: true });
          renderMinimap();
        }
      }, svgIcon(collapsed ? 'chevron-right' : 'chevron-down', 13))
    );

    const children = [head];

    if (!collapsed) {
      const bgCls = boardState.ui.backgroundMode === 'lanes'
        ? ' bg-lanes'
        : boardState.ui.backgroundMode === 'quadrants'
          ? ' bg-quadrants'
          : '';
      const canvas = el('div', {
        className: `ptmod-sb-mini-canvas${bgCls}`,
        style: { height: `${minimapHeight}px` },
        title: t('miniClickTip'),
        onClick: () => openOverlay()
      });

      if (resolved.length === 0) {
        canvas.appendChild(el('div', { className: 'ptmod-sb-mini-empty' },
          el('span', { text: t('miniEmpty1') }),
          el('span', { className: 'ptmod-sb-mini-empty-sub', text: t('miniEmpty2') })
        ));
      } else {
        for (const { note, info } of resolved) {
          const cls = ['ptmod-sb-mini-note'];
          if (info.isCurrent) cls.push('is-current');
          if (info.status === 'running') cls.push('status-running');
          else if (info.status === 'waiting') cls.push('status-waiting');
          else if (info.status === 'done') cls.push('status-done');
          else if (info.status === 'draft') cls.push('status-draft');
          else if (info.status === 'archived') cls.push('status-archived');

          const tagDisp = resolveTagDisplay(note.tag, lang);
          const miniBody = tagDisp?.miniGlyph
            ? el('span', {
                className: `ptmod-sb-mini-tag-center${tagDisp.isTextFallback ? ' is-text-char' : ''}`,
                text: tagDisp.miniGlyph
              })
            : el('div', { className: 'ptmod-sb-mini-note-lines' },
                el('div', { className: 'ptmod-sb-mini-note-line' }),
                el('div', { className: 'ptmod-sb-mini-note-line short' })
              );

          const isRemoteMini = SCOPE.kind === 'local' && Boolean(info.remoteKind);
          if (isRemoteMini) cls.push('has-remote');
          const miniRemoteKind = formatRemoteKindLabel(info.remoteKind) || 'SSH';
          const miniRemoteBadge = isRemoteMini
            ? el('span', {
                className: 'ptmod-sb-mini-remote',
                dataset: { remoteKind: miniRemoteKind },
                style: { background: remoteHostPalette(info.remoteLocationId || info.remoteHost).bg }
              }, svgIcon('terminal', 7))
            : null;

          const block = el('div', {
            className: cls.join(' '),
            dataset: { color: note.color, noteId: note.id },
            style: {
              left: `${Math.round(note.x * 1000) / 10}%`,
              top: `${Math.round(note.y * 1000) / 10}%`,
              zIndex: String(Math.min(30, note.zIndex || 1))
            },
            onMouseEnter: (e) => showTooltip(note, info, e.currentTarget),
            onMouseLeave: () => hideTooltip(),
            onClick: (e) => {
              e.stopPropagation();
              hideTooltip();
              if ((e.metaKey || e.ctrlKey) && note.kind === 'conversation') {
                const targetConvId = info.resolvedConvId || note.conversationId;
                markNoteSeen(note);
                navigateToConversation(targetConvId);
                // Optimistically reflect currentId immediately for snappy focus ring feedback
                liveSnapshot = { ...liveSnapshot, currentId: targetConvId };
                renderAll();
              } else {
                openOverlay(note.id);
              }
            }
          },
            miniBody,
            miniRemoteBadge,
            buildMiniGlyphBadge(info.status)
          );
          canvas.appendChild(block);
        }
      }

      // Bottom drag handle to resize minimap height
      const handle = el('div', {
        className: 'ptmod-sb-resize-handle',
        title: t('resizeTip'),
        onDblClick: (e) => {
          e.stopPropagation();
          boardState.ui.minimapHeight = 108;
          persistState({ immediate: true });
          renderMinimap();
        }
      }, el('div', { className: 'ptmod-sb-resize-pill' }));

      handle.addEventListener('pointerdown', (e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        e.stopPropagation();
        hideTooltip();
        resizingMinimap = true;
        handle.classList.add('is-resizing');
        handle.setPointerCapture?.(e.pointerId);
        const startY = e.clientY;
        const startH = boardState.ui.minimapHeight || 108;

        const onMove = (ev) => {
          const nextH = Math.max(64, Math.min(260, Math.round(startH + (ev.clientY - startY))));
          boardState.ui.minimapHeight = nextH;
          canvas.style.height = `${nextH}px`;
        };
        const onUp = (ev) => {
          handle.removeEventListener('pointermove', onMove);
          handle.removeEventListener('pointerup', onUp);
          handle.removeEventListener('pointercancel', onUp);
          handle.releasePointerCapture?.(ev.pointerId);
          handle.classList.remove('is-resizing');
          resizingMinimap = false;
          persistState({ immediate: true });
        };
        handle.addEventListener('pointermove', onMove);
        handle.addEventListener('pointerup', onUp);
        handle.addEventListener('pointercancel', onUp);
      });

      children.push(canvas, handle);
    }

    sidebarMount.textContent = '';
    sidebarMount.appendChild(el('div', { className: shellClasses.join(' ') }, ...children));
  }

  // ---- Render Expanded 2D Sticky Board ----

  function openOverlay(focusNoteId = '') {
    hideTooltip();
    isOverlayOpen = true;
    highlightNoteId = focusNoteId || '';
    colorMenuNoteId = '';
    tagMenuNoteId = '';
    isTidyMenuOpen = false;
    editingGuideKey = '';
    clearConfirmArchive();
    refreshLiveState({ skipRender: true });
    if (!shownUpgradeNotice && updateState?.justUpgradedFrom) {
      shownUpgradeNotice = true;
      showToast({ kind: 'info', message: t('updateCompletedToast', VERSION), durationMs: 3600 });
    }
    renderOverlay();
    if (highlightNoteId) {
      setTimeout(() => {
        highlightNoteId = '';
      }, 2200);
    }
  }

  function closeOverlay() {
    isOverlayOpen = false;
    isPickerOpen = false;
    isMigrationTrayOpen = false;
    editingNoteId = '';
    editingGuideKey = '';
    colorMenuNoteId = '';
    tagMenuNoteId = '';
    isTidyMenuOpen = false;
    clearConfirmArchive();
    clearToast();
    if (typeof cancelActiveMarquee === 'function') {
      try { cancelActiveMarquee(); } catch {}
    }
    marqueeState = null;
    selectedNoteIds.clear();
    batchMenuMode = '';
    batchAddingCustomTag = false;
    batchDraftCustomTagLabel = '';
    draggingState = null;
    if (overlayEl) {
      overlayEl.remove();
      overlayEl = null;
    }
    renderMinimap();
  }

  function buildStickyCard(note, info, canvasEl) {
    const lang = resolveLang();
    const isEditing = editingNoteId === note.id;
    const isColorOpen = colorMenuNoteId === note.id;
    const isTagOpen = tagMenuNoteId === note.id;
    const isConfirmArchive = confirmArchiveNoteId === note.id;
    const isArchiving = archivingNoteIds.has(note.id);
    const isForking = forkingNoteIds.has(note.id);
    const isSelected = selectedNoteIds.has(note.id);
    const isCompact = boardState.ui.cardSize === 'compact' && !isEditing;
    const isFilteredOut = activeFilter === 'draft'
      ? !info.hasDraft
      : (activeFilter !== 'all' && info.status !== activeFilter);

    const cardCls = ['ptmod-sb-card'];
    if (isCompact) cardCls.push('is-compact');
    if (info.isCurrent) cardCls.push('is-current');
    if (info.status === 'running') cardCls.push('status-running');
    else if (info.status === 'waiting') cardCls.push('status-waiting');
    else if (info.status === 'done') cardCls.push('status-done');
    else if (info.status === 'draft') cardCls.push('status-draft');
    else if (info.status === 'archived') cardCls.push('status-archived');
    if (isFilteredOut) cardCls.push('is-dimmed');
    if (highlightNoteId === note.id) cardCls.push('is-highlighted');
    if (isSelected) cardCls.push('is-selected');
    if (isColorOpen || isTagOpen) cardCls.push('menu-open');
    if (isConfirmArchive) cardCls.push('confirm-archive');
    if (isArchiving) cardCls.push('is-archiving');
    if (isForking) cardCls.push('is-forking');
    if (isEditing) cardCls.push('is-editing');

    const statusBadgeClass = info.status === 'archived' ? 'archived'
      : info.status === 'waiting' ? 'waiting'
      : info.status === 'running' ? 'running'
      : info.status === 'done' ? 'done'
      : info.status === 'draft' ? 'draft'
      : info.isCurrent ? 'current'
      : info.status === 'memo' ? 'memo'
      : 'idle';

    const tagShort = resolveTagDisplay(note.tag, lang)?.display || '';

    const card = el('div', {
      className: cardCls.join(' '),
      dataset: { color: note.color, noteId: note.id },
      style: {
        left: `${Math.round(note.x * 1000) / 10}%`,
        top: `${Math.round(note.y * 1000) / 10}%`,
        zIndex: String(note.zIndex || 1)
      }
    });

    // Pointer drag (single or multi-selected group) vs click handling
    card.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      if (e.target.closest('button, input, textarea, .ptmod-sb-card-actions, .ptmod-sb-color-pop, .ptmod-sb-tag-pop')) return;
      if (isEditing) return;

      e.preventDefault();
      const rect = canvasEl.getBoundingClientRect();
      if (!rect.width || !rect.height) return;

      const isToggleMod = Boolean(e.shiftKey || e.metaKey || e.ctrlKey);
      const isGroupDrag = !isToggleMod && selectedNoteIds.has(note.id) && selectedNoteIds.size > 1;

      const cardElById = new Map();
      if (isGroupDrag) {
        for (const elNode of canvasEl.querySelectorAll('.ptmod-sb-card')) {
          if (elNode.dataset?.noteId) cardElById.set(elNode.dataset.noteId, elNode);
        }
      }

      const dragItems = isGroupDrag
        ? boardState.notes
            .filter((n) => selectedNoteIds.has(n.id))
            .sort((a, b) => (a.zIndex || 0) - (b.zIndex || 0))
            .map((n) => ({ note: n, el: cardElById.get(n.id) || null, origX: n.x, origY: n.y }))
        : [{ note, el: card, origX: note.x, origY: note.y }];

      let minOrigX = Infinity;
      let maxOrigX = -Infinity;
      let minOrigY = Infinity;
      let maxOrigY = -Infinity;
      for (const item of dragItems) {
        if (item.origX < minOrigX) minOrigX = item.origX;
        if (item.origX > maxOrigX) maxOrigX = item.origX;
        if (item.origY < minOrigY) minOrigY = item.origY;
        if (item.origY > maxOrigY) maxOrigY = item.origY;
      }
      const minDeltaX = 0.06 - minOrigX;
      const maxDeltaX = 0.94 - maxOrigX;
      const minDeltaY = 0.08 - minOrigY;
      const maxDeltaY = 0.92 - maxOrigY;

      if (!isToggleMod) {
        for (const item of dragItems) {
          item.note.zIndex = nextZIndex();
          if (item.el) item.el.style.zIndex = String(item.note.zIndex);
        }
      }

      const startX = e.clientX;
      const startY = e.clientY;
      let moved = false;

      card.setPointerCapture?.(e.pointerId);
      draggingState = { noteId: note.id, groupCount: dragItems.length };

      const onMove = (ev) => {
        const dx = ev.clientX - startX;
        const dy = ev.clientY - startY;
        if (!moved && Math.hypot(dx, dy) > 5) {
          moved = true;
          if (!isGroupDrag && !isToggleMod && selectedNoteIds.size > 0) {
            selectedNoteIds.clear();
            for (const selEl of canvasEl.querySelectorAll('.ptmod-sb-card.is-selected')) {
              selEl.classList.remove('is-selected');
            }
            canvasEl.querySelector('.ptmod-sb-sel-pill')?.remove();
          }
          for (const item of dragItems) item.el?.classList.add('is-dragging');
          if (colorMenuNoteId || tagMenuNoteId || confirmArchiveNoteId || batchMenuMode) {
            colorMenuNoteId = '';
            tagMenuNoteId = '';
            batchMenuMode = '';
            batchAddingCustomTag = false;
            clearConfirmArchive();
            canvasEl.querySelectorAll('.ptmod-sb-color-pop, .ptmod-sb-tag-pop').forEach((p) => p.remove());
          }
        }
        if (!moved) return;
        const deltaX = Math.max(minDeltaX, Math.min(maxDeltaX, dx / rect.width));
        const deltaY = Math.max(minDeltaY, Math.min(maxDeltaY, dy / rect.height));
        for (const item of dragItems) {
          const nextX = clamp(item.origX + deltaX, 0.06, 0.94, item.origX);
          const nextY = clamp(item.origY + deltaY, 0.08, 0.92, item.origY);
          item.note.x = nextX;
          item.note.y = nextY;
          if (item.el) {
            item.el.style.left = `${Math.round(nextX * 1000) / 10}%`;
            item.el.style.top = `${Math.round(nextY * 1000) / 10}%`;
          }
        }
      };

      const onUp = (ev) => {
        card.removeEventListener('pointermove', onMove);
        card.removeEventListener('pointerup', onUp);
        card.removeEventListener('pointercancel', onUp);
        card.releasePointerCapture?.(ev.pointerId);
        for (const item of dragItems) item.el?.classList.remove('is-dragging');
        draggingState = null;

        if (moved) {
          if (dragItems.length > 1) {
            tidyUndoStack.push({
              positions: dragItems.map((i) => ({ id: i.note.id, x: i.origX, y: i.origY })),
              label: 'group-move'
            });
            if (tidyUndoStack.length > 10) tidyUndoStack.shift();
          }
          persistState({ immediate: true });
          renderMinimap();
        } else if (isToggleMod) {
          if (selectedNoteIds.has(note.id)) selectedNoteIds.delete(note.id);
          else selectedNoteIds.add(note.id);
          renderOverlay();
        } else {
          selectedNoteIds.clear();
          if (note.kind === 'conversation') {
            markNoteSeen(note);
            navigateToConversation(info.resolvedConvId || note.conversationId);
            closeOverlay();
          } else {
            editingNoteId = note.id;
            renderOverlay();
          }
        }
      };

      card.addEventListener('pointermove', onMove);
      card.addEventListener('pointerup', onUp);
      card.addEventListener('pointercancel', onUp);
    });

    const bar = el('div', { className: 'ptmod-sb-card-bar' });

    const busySpinIcon = () => {
      const sp = svgIcon('spinner', 13);
      sp.classList.add('ptmod-sb-spin');
      return sp;
    };

    let archiveActionBtn = null;
    if (note.kind === 'conversation') {
      if (info.isArchived) {
        archiveActionBtn = el('button', {
          type: 'button',
          className: `ptmod-sb-icon-btn is-restore${isArchiving ? ' is-busy' : ''}`,
          title: t('restoreTip'),
          disabled: isArchiving,
          onClick: (e) => {
            e.stopPropagation();
            void restoreArchivedNote(note, info);
          }
        }, isArchiving ? busySpinIcon() : svgIcon('archive-restore', 13));
      } else if (isConfirmArchive) {
        archiveActionBtn = el('button', {
          type: 'button',
          className: 'ptmod-sb-archive-confirm-btn',
          title: t('archiveConfirmTip'),
          onClick: (e) => {
            e.stopPropagation();
            void archiveNoteConversation(note, info);
          }
        }, svgIcon('archive', 11), el('span', { text: t('archiveConfirm') }));
      } else {
        const needsConfirm = info.status === 'running' || info.status === 'waiting' || info.status === 'draft' || info.hasDraft;
        archiveActionBtn = el('button', {
          type: 'button',
          className: `ptmod-sb-icon-btn is-archive${isArchiving ? ' is-busy' : ''}`,
          title: t('archiveTip'),
          disabled: isArchiving,
          onClick: (e) => {
            e.stopPropagation();
            if (needsConfirm) {
              armConfirmArchive(note.id);
            } else {
              void archiveNoteConversation(note, info);
            }
          }
        }, isArchiving ? busySpinIcon() : svgIcon('archive', 13));
      }
    }

    const forkActionBtn = (note.kind === 'conversation' && !info.isArchived && !isConfirmArchive)
      ? el('button', {
          type: 'button',
          className: `ptmod-sb-icon-btn is-fork${isForking ? ' is-busy' : ''}`,
          title: t('forkTip'),
          disabled: isForking || isArchiving,
          onClick: (e) => {
            e.stopPropagation();
            void forkNoteConversation(note, info);
          }
        }, isForking ? busySpinIcon() : svgIcon('git-fork', 13))
      : null;

    const actions = el('div', { className: 'ptmod-sb-card-actions' },
      el('button', {
        type: 'button',
        className: 'ptmod-sb-icon-btn',
        title: t('colorTip'),
        onClick: (e) => {
          e.stopPropagation();
          tagMenuNoteId = '';
          clearConfirmArchive();
          colorMenuNoteId = isColorOpen ? '' : note.id;
          renderOverlay();
        }
      }, svgIcon('palette', 13)),
      el('button', {
        type: 'button',
        className: 'ptmod-sb-icon-btn',
        title: t('tagTip'),
        onClick: (e) => {
          e.stopPropagation();
          colorMenuNoteId = '';
          clearConfirmArchive();
          if (isTagOpen) {
            tagMenuNoteId = '';
            addingCustomTag = false;
            draftCustomTagEmoji = '';
            draftCustomTagLabel = '';
          } else {
            tagMenuNoteId = note.id;
            addingCustomTag = false;
          }
          renderOverlay();
        }
      }, svgIcon('tag', 13)),
      el('button', {
        type: 'button',
        className: 'ptmod-sb-icon-btn',
        title: note.kind === 'conversation' ? t('editChatTip') : t('editTip'),
        onClick: (e) => {
          e.stopPropagation();
          editingNoteId = isEditing ? '' : note.id;
          colorMenuNoteId = '';
          tagMenuNoteId = '';
          clearConfirmArchive();
          renderOverlay();
        }
      }, svgIcon('edit', 13)),
      el('span', { className: 'ptmod-sb-action-sep', 'aria-hidden': 'true' }),
      forkActionBtn,
      archiveActionBtn,
      el('button', {
        type: 'button',
        className: 'ptmod-sb-icon-btn',
        title: t('removeTip'),
        onClick: (e) => {
          e.stopPropagation();
          removeNote(note.id);
        }
      }, svgIcon('close', 13))
    );

    const statusBadge = el('span', { className: `ptmod-sb-badge ${statusBadgeClass}` },
      buildStatusGlyph(info.status, 11),
      el('span', { text: getStatusLabel(info) })
    );

    const secondaryDraftBadge = (info.hasDraft && info.status !== 'draft')
      ? el('span', { className: 'ptmod-sb-badge draft', title: `${t('draftPrefix')}: ${info.draftPreview}` }, svgIcon('pencil', 10))
      : null;

    const remoteCardBadge = (SCOPE.kind === 'local' && info.remoteKind)
      ? (() => {
          const dark = isDarkTheme();
          const pal = remoteHostPalette(info.remoteLocationId || info.remoteHost);
          const kindLabel = formatRemoteKindLabel(info.remoteKind) || 'SSH';
          const fullLabel = info.remoteHost ? `${kindLabel} · ${info.remoteHost}` : kindLabel;
          return el('span', {
            className: 'ptmod-sb-badge remote',
            title: fullLabel,
            style: {
              background: dark ? pal.softDark : pal.softLight,
              color: dark ? pal.textDark : pal.textLight
            }
          }, svgIcon('terminal', 9), el('span', { text: fullLabel }));
        })()
      : null;

    const head = el('div', { className: 'ptmod-sb-card-head' },
      el('div', { className: 'ptmod-sb-card-meta' },
        statusBadge,
        secondaryDraftBadge,
        remoteCardBadge,
        info.projectName ? el('span', { className: 'ptmod-sb-badge proj', title: info.projectName, text: info.projectName }) : null,
        (!isCompact && tagShort) ? el('span', { className: 'ptmod-sb-badge tag', text: tagShort }) : null
      )
    );

    const innerChildren = [head];

    if (isEditing) {
      const origConvTitle = String(info.title || note.title || '').trim();
      const titleInput = el('input', {
        type: 'text',
        className: 'ptmod-sb-input',
        value: note.kind === 'memo' ? note.title : origConvTitle,
        placeholder: note.kind === 'memo' ? t('memoTitlePlaceholder') : t('chatTitlePlaceholder')
      });
      const memoInput = el('textarea', {
        className: 'ptmod-sb-textarea',
        placeholder: t('memoBodyPlaceholder')
      });
      memoInput.value = note.memo || '';

      const commitEdit = () => {
        const nextTitle = titleInput.value.trim();
        note.memo = memoInput.value.trim();
        editingNoteId = '';
        if (note.kind === 'memo') {
          note.title = nextTitle || t('defaultMemoTitle');
          persistState({ immediate: true });
          renderAll();
        } else if (nextTitle && nextTitle !== origConvTitle) {
          void renameNoteConversation(note, origConvTitle, nextTitle);
        } else {
          persistState({ immediate: true });
          renderAll();
        }
      };

      memoInput.addEventListener('keydown', (e) => {
        e.stopPropagation();
        if (e.key === 'Escape') {
          editingNoteId = '';
          renderOverlay();
        } else if (e.key === 'Enter' && !e.shiftKey) {
          e.preventDefault();
          commitEdit();
        }
      });
      if (titleInput) {
        titleInput.addEventListener('keydown', (e) => {
          e.stopPropagation();
          if (e.key === 'Escape') {
            editingNoteId = '';
            renderOverlay();
          } else if (e.key === 'Enter') {
            e.preventDefault();
            commitEdit();
          }
        });
      }

      innerChildren.push(
        el('div', { className: 'ptmod-sb-card-editor' },
          titleInput,
          memoInput,
          el('div', { style: { display: 'flex', justifyContent: 'flex-end', gap: '6px' } },
            el('button', {
              type: 'button',
              className: 'ptmod-sb-btn',
              style: { height: '24px', fontSize: '11px', padding: '0 8px' },
              text: t('cancel'),
              onClick: (e) => { e.stopPropagation(); editingNoteId = ''; renderOverlay(); }
            }),
            el('button', {
              type: 'button',
              className: 'ptmod-sb-btn primary',
              style: { height: '24px', fontSize: '11px', padding: '0 9px' },
              text: t('save'),
              onClick: (e) => { e.stopPropagation(); commitEdit(); }
            })
          )
        )
      );
      setTimeout(() => (titleInput || memoInput).focus(), 0);
    } else {
      innerChildren.push(el('div', { className: 'ptmod-sb-card-title', title: info.title, text: info.title }));
      if (!isCompact && info.hasDraft && info.draftPreview) {
        innerChildren.push(el('div', {
          className: 'ptmod-sb-draft-preview',
          title: `${t('draftPrefix')}: ${info.draftPreview}`
        }, svgIcon('pencil', 10), el('span', { text: `${t('draftPrefix')}: ${info.draftPreview}` })));
      }
      if (note.memo) {
        innerChildren.push(el('div', {
          className: 'ptmod-sb-card-memo',
          title: note.memo,
          text: note.memo,
          onDblClick: (e) => {
            e.stopPropagation();
            editingNoteId = note.id;
            renderOverlay();
          }
        }));
      }
      if (!isCompact) {
        innerChildren.push(el('div', { className: 'ptmod-sb-card-foot' },
          el('span', { text: formatRelTime(info.updatedAtMs) || (note.kind === 'memo' ? t('localMemo') : '') }),
          note.kind === 'conversation'
            ? el('span', { className: 'ptmod-sb-jump-hint' }, el('span', { text: t('clickJump') }), svgIcon('arrow-up-right', 12))
            : el('span', { className: 'ptmod-sb-jump-hint', text: t('clickEdit') })
        ));
      } else if (tagShort) {
        innerChildren.push(el('div', { className: 'ptmod-sb-card-foot' },
          el('span', { text: tagShort }),
          el('span', { text: formatRelTime(info.updatedAtMs) })
        ));
      }
    }

    card.appendChild(bar);
    card.appendChild(actions);
    card.appendChild(el('div', { className: 'ptmod-sb-card-inner' }, ...innerChildren));

    if (isColorOpen) {
      const pop = el('div', { className: 'ptmod-sb-color-pop' },
        ...COLORS.map((c) => el('button', {
          type: 'button',
          className: `ptmod-sb-swatch${note.color === c.id ? ' is-selected' : ''}`,
          title: lang === 'en' ? c.en : c.zh,
          style: { background: c.dot },
          onClick: (e) => {
            e.stopPropagation();
            note.color = c.id;
            colorMenuNoteId = '';
            persistState({ immediate: true });
            renderAll();
          }
        }))
      );
      card.appendChild(pop);
    }

    if (isTagOpen) {
      const openUp = note.y > (addingCustomTag ? 0.5 : 0.58);
      const customTags = Array.isArray(boardState.ui.customTags) ? boardState.ui.customTags : [];
      const atLimit = customTags.length >= MAX_CUSTOM_TAGS;

      const builtinBtns = TAGS.map((tg) => {
        const isSelected = (note.tag || '') === tg.id;
        return el('button', {
          type: 'button',
          className: `ptmod-sb-tag-opt${isSelected ? ' is-selected' : ''}${tg.id === '' ? ' is-clear' : ''}`,
          onClick: (e) => {
            e.stopPropagation();
            note.tag = tg.id;
            tagMenuNoteId = '';
            addingCustomTag = false;
            persistState({ immediate: true });
            renderAll();
          }
        },
          el('span', { text: lang === 'en' ? tg.en : tg.zh }),
          isSelected ? svgIcon('check', 11) : null
        );
      });

      const customSection = customTags.length > 0
        ? [
            el('div', { className: 'ptmod-sb-tag-section-lbl', text: t('customTagsHeader') }),
            ...customTags.map((cg) => {
              const isSelected = (note.tag || '') === cg.id;
              const labelText = cg.emoji ? `${cg.emoji} ${cg.label}` : cg.label;
              return el('div', { className: 'ptmod-sb-tag-custom-row' },
                el('button', {
                  type: 'button',
                  className: `ptmod-sb-tag-opt${isSelected ? ' is-selected' : ''}`,
                  title: labelText,
                  onClick: (e) => {
                    e.stopPropagation();
                    note.tag = cg.id;
                    tagMenuNoteId = '';
                    addingCustomTag = false;
                    persistState({ immediate: true });
                    renderAll();
                  }
                },
                  el('span', { className: 'ptmod-sb-tag-custom-lbl', text: labelText }),
                  isSelected ? svgIcon('check', 11) : null
                ),
                el('button', {
                  type: 'button',
                  className: 'ptmod-sb-tag-del',
                  title: t('customTagDeleteTip'),
                  onClick: (e) => {
                    e.stopPropagation();
                    deleteCustomTag(cg.id);
                  }
                }, svgIcon('close', 11))
              );
            })
          ]
        : [];

      let creatorNode = null;
      if (addingCustomTag && !atLimit) {
        const labelInput = el('input', {
          type: 'text',
          className: 'ptmod-sb-input ptmod-sb-tag-label-input',
          value: draftCustomTagLabel,
          placeholder: t('customTagLabelPh'),
          maxLength: MAX_CUSTOM_TAG_LEN
        });
        const syncChipHighlight = () => {
          const lead = firstGraphemeRaw(labelInput.value);
          emojiChips.forEach((chip) => chip.classList.toggle('is-selected', Boolean(lead) && chip.textContent === lead));
        };
        const emojiChips = PRESET_TAG_EMOJIS.map((em) => el('button', {
          type: 'button',
          className: `ptmod-sb-tag-emoji-chip${firstGraphemeRaw(draftCustomTagLabel) === em ? ' is-selected' : ''}`,
          title: t('customTagEmojiTip'),
          text: em,
          onClick: (e) => {
            e.stopPropagation();
            const cur = labelInput.value.trimStart();
            const lead = firstGraphemeRaw(cur);
            if (lead === em) {
              // Clicking same leading emoji removes it
              labelInput.value = cur.slice(lead.length).trimStart();
            } else if (isEmojiGrapheme(lead)) {
              // Replace existing leading emoji with the newly picked one
              const rest = cur.slice(lead.length).trimStart();
              labelInput.value = rest ? `${em} ${rest}` : `${em} `;
            } else {
              labelInput.value = cur ? `${em} ${cur}` : `${em} `;
            }
            draftCustomTagLabel = labelInput.value;
            syncChipHighlight();
            labelInput.focus();
          }
        }));
        const submitCustom = () => {
          const val = labelInput.value.trim();
          if (!val) {
            labelInput.focus();
            return;
          }
          createCustomTagForNote(note, '', val);
        };
        labelInput.addEventListener('input', () => {
          draftCustomTagLabel = labelInput.value;
          syncChipHighlight();
        });
        const handleKey = (e) => {
          e.stopPropagation();
          if (e.key === 'Enter') {
            e.preventDefault();
            submitCustom();
          } else if (e.key === 'Escape') {
            addingCustomTag = false;
            draftCustomTagEmoji = '';
            draftCustomTagLabel = '';
            renderOverlay();
          }
        };
        labelInput.addEventListener('keydown', handleKey);

        creatorNode = el('div', {
          className: 'ptmod-sb-tag-creator',
          onClick: (e) => e.stopPropagation()
        },
          el('div', { className: 'ptmod-sb-tag-emoji-row' }, ...emojiChips),
          el('div', { className: 'ptmod-sb-tag-creator-inputs' }, labelInput),
          el('div', { className: 'ptmod-sb-tag-creator-hint', text: t('customTagHint') }),
          el('div', { className: 'ptmod-sb-tag-creator-actions' },
            el('button', {
              type: 'button',
              className: 'ptmod-sb-btn',
              style: { height: '24px', fontSize: '11px', padding: '0 8px' },
              text: t('cancel'),
              onClick: (e) => {
                e.stopPropagation();
                addingCustomTag = false;
                draftCustomTagEmoji = '';
                draftCustomTagLabel = '';
                renderOverlay();
              }
            }),
            el('button', {
              type: 'button',
              className: 'ptmod-sb-btn primary',
              style: { height: '24px', fontSize: '11px', padding: '0 9px' },
              text: t('customTagSave'),
              onClick: (e) => {
                e.stopPropagation();
                submitCustom();
              }
            })
          )
        );
        setTimeout(() => labelInput.focus(), 0);
      } else {
        creatorNode = el('button', {
          type: 'button',
          className: 'ptmod-sb-tag-add-btn',
          disabled: atLimit,
          title: atLimit ? t('customTagLimit') : t('customTagAdd'),
          text: atLimit ? t('customTagLimit') : t('customTagAdd'),
          onClick: (e) => {
            e.stopPropagation();
            addingCustomTag = true;
            draftCustomTagEmoji = '';
            draftCustomTagLabel = '';
            renderOverlay();
          }
        });
      }

      const tagScroll = el('div', {
        className: 'ptmod-sb-tag-scroll',
        onWheel: (e) => e.stopPropagation()
      },
        ...builtinBtns,
        ...customSection
      );

      const tagPop = el('div', {
        className: `ptmod-sb-tag-pop${openUp ? ' open-up' : ''}${addingCustomTag ? ' is-creating' : ''}`,
        onClick: (e) => e.stopPropagation()
      },
        tagScroll,
        creatorNode
      );
      card.appendChild(tagPop);

      // Clamp popover height & direction to stay strictly inside the board canvas
      requestAnimationFrame(() => {
        if (disposed || !tagPop.isConnected) return;
        const canvasBox = tagPop.closest?.('.ptmod-sb-canvas')?.getBoundingClientRect?.();
        const cardBox = card.getBoundingClientRect?.();
        if (!canvasBox || !cardBox || canvasBox.height <= 0) return;
        const spaceBelow = canvasBox.bottom - (cardBox.top + 34) - 8;
        const spaceAbove = (cardBox.top + 26) - canvasBox.top - 8;
        const minWanted = addingCustomTag ? 260 : 210;
        const preferUp = spaceBelow < minWanted && spaceAbove > spaceBelow;
        tagPop.classList.toggle('open-up', preferUp);
        const avail = Math.floor(preferUp ? spaceAbove : spaceBelow);
        const cap = addingCustomTag ? 340 : 300;
        if (avail > 0) {
          tagPop.style.maxHeight = `${Math.max(176, Math.min(cap, avail))}px`;
        }
        const popBox = tagPop.getBoundingClientRect?.();
        if (popBox && popBox.left < canvasBox.left + 8) {
          tagPop.classList.add('align-left');
        }
      });
    }

    return card;
  }

  function buildGuideLabel(key) {
    const labelText = boardState.ui.customLabels?.[key] || t(key);
    if (editingGuideKey === key) {
      const input = el('input', {
        type: 'text',
        className: 'ptmod-sb-guide-input',
        value: labelText
      });
      const commit = () => {
        const val = input.value.trim();
        if (!boardState.ui.customLabels) boardState.ui.customLabels = {};
        if (val && val !== t(key)) boardState.ui.customLabels[key] = val.slice(0, 40);
        else delete boardState.ui.customLabels[key];
        editingGuideKey = '';
        persistState({ immediate: true });
        renderOverlay();
      };
      input.addEventListener('keydown', (e) => {
        e.stopPropagation();
        if (e.key === 'Enter') { e.preventDefault(); commit(); }
        else if (e.key === 'Escape') { editingGuideKey = ''; renderOverlay(); }
      });
      input.addEventListener('blur', commit);
      input.addEventListener('click', (e) => e.stopPropagation());
      setTimeout(() => { input.focus(); input.select(); }, 0);
      return input;
    }
    return el('span', {
      className: 'ptmod-sb-guide-label',
      title: t('guideEditHint'),
      text: labelText,
      onDblClick: (e) => {
        e.stopPropagation();
        editingGuideKey = key;
        renderOverlay();
      }
    });
  }

  function buildPickerDrawer() {
    const searchInput = el('input', {
      type: 'text',
      className: 'ptmod-sb-search-input',
      value: pickerQuery,
      placeholder: t('searchPlaceholder')
    });
    const listEl = el('div', { className: 'ptmod-sb-picker-list' });

    function renderPickerListOnly() {
      const q2 = pickerQuery.trim().toLowerCase();
      const filtered = liveSnapshot.allList.filter((item) => {
        if (!q2) return true;
        return item.title.toLowerCase().includes(q2)
          || (item.projectName || '').toLowerCase().includes(q2)
          || (item.remoteHost || '').toLowerCase().includes(q2)
          || (item.remoteKind || '').toLowerCase().includes(q2);
      });
      const pinnedNow = new Set(boardState.notes.filter((n) => n.kind === 'conversation').map((n) => n.conversationId));
      listEl.textContent = '';

      if (!filtered.length) {
        listEl.appendChild(el('div', {
          style: { padding: '20px 10px', textAlign: 'center', fontSize: '12px', color: 'var(--sb-muted)' },
          text: t('noMatch')
        }));
        return;
      }

      for (const item of filtered.slice(0, 80)) {
        const isPinned = pinnedNow.has(item.id);
        const stGlyph = item.status === 'waiting'
          ? el('span', { style: { color: '#F59E0B', fontWeight: '700' }, text: '?' })
          : item.status === 'running'
            ? el('span', { style: { color: '#60A5FA', display: 'inline-flex' } }, buildStatusGlyph('running', 10))
            : item.status === 'unread'
              ? el('span', { style: { color: '#10B981', display: 'inline-flex' } }, svgIcon('check', 10))
              : null;

        const pickerBtn = el('button', {
          type: 'button',
          title: t('pickerDragTip'),
          dataset: { ptmodSbDragConv: item.id },
          className: `ptmod-sb-picker-item${isPinned ? ' is-pinned' : ''}`,
          style: { cursor: 'grab', userSelect: 'none' },
          onClick: () => {
            if (isPinned) {
              const existing = boardState.notes.find((n) => n.conversationId === item.id);
              if (existing) {
                highlightNoteId = existing.id;
                existing.zIndex = nextZIndex();
                renderOverlay();
              }
            } else {
              addConversationNote(item.id);
            }
          }
        },
          el('div', { className: 'ptmod-sb-picker-info' },
            el('div', { className: 'ptmod-sb-picker-title', text: item.title }),
            el('div', { className: 'ptmod-sb-picker-sub' },
              stGlyph,
              (SCOPE.kind === 'local' && item.remoteKind) ? (() => {
                const dark = isDarkTheme();
                const pal = remoteHostPalette(item.remoteLocationId || item.remoteHost);
                const kl = formatRemoteKindLabel(item.remoteKind) || 'SSH';
                return el('span', {
                  style: {
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '3px',
                    padding: '0 4px',
                    borderRadius: '4px',
                    fontSize: '9.5px',
                    fontWeight: '600',
                    background: dark ? pal.softDark : pal.softLight,
                    color: dark ? pal.textDark : pal.textLight,
                    maxWidth: '108px',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap'
                  },
                  title: item.remoteHost ? `${kl} · ${item.remoteHost}` : kl,
                  text: item.remoteHost ? `${kl} · ${item.remoteHost}` : kl
                });
              })() : null,
              item.projectName ? el('span', { text: item.projectName }) : null,
              item.pinned ? el('span', { text: '· Pinned' }) : null,
              item.updatedAtMs ? el('span', { text: `· ${formatRelTime(item.updatedAtMs)}` }) : null
            )
          ),
          svgIcon(isPinned ? 'check' : 'plus', 14)
        );
        attachOverlayDrawerDrag(pickerBtn, {
          convId: item.id,
          title: item.title,
          projectName: item.projectName || '',
          fromMigrationTray: false
        });
        listEl.appendChild(pickerBtn);
      }
    }

    searchInput.addEventListener('input', (e) => {
      pickerQuery = e.target.value;
      renderPickerListOnly();
    });
    searchInput.addEventListener('keydown', (e) => e.stopPropagation());
    renderPickerListOnly();

    const pinnedSet = new Set(boardState.notes.filter((n) => n.kind === 'conversation').map((n) => n.conversationId));

    return el('aside', { className: 'ptmod-sb-picker' },
      el('div', { className: 'ptmod-sb-picker-head' },
        el('div', { className: 'ptmod-sb-search-box' }, svgIcon('search', 13), searchInput),
        el('div', { className: 'ptmod-sb-picker-quick' },
          el('button', {
            type: 'button',
            className: 'ptmod-sb-btn',
            text: t('importPinned'),
            onClick: () => {
              const ids = liveSnapshot.allList.filter((i) => i.pinned && !pinnedSet.has(i.id)).slice(0, 12).map((i) => i.id);
              addConversationNotesBatch(ids);
            }
          }),
          el('button', {
            type: 'button',
            className: 'ptmod-sb-btn',
            text: t('importRunning'),
            onClick: () => {
              const ids = liveSnapshot.allList.filter((i) => (i.status === 'running' || i.status === 'waiting') && !pinnedSet.has(i.id)).slice(0, 12).map((i) => i.id);
              addConversationNotesBatch(ids);
            }
          })
        )
      ),
      listEl
    );
  }

  function renderOverlay() {
    if (!isOverlayOpen || disposed) return;
    const lang = resolveLang();

    if (!overlayEl) {
      overlayEl = el('div', {
        className: 'ptmod-sb-overlay',
        dataset: { ptmodStickyBoard: 'overlay', agyExtRoot: 'agy-powertools-mods-sticky-board', testid: 'ptmod-sticky-board-overlay' },
        onMouseDown: (e) => {
          if (e.target === overlayEl) closeOverlay();
        }
      });
      document.body.appendChild(overlayEl);
    }
    applyThemeAttrs();

    const resolved = boardState.notes.map((note) => ({ note, info: resolveNoteLiveStatus(note) }));
    const counts = {
      all: resolved.length,
      running: resolved.filter((r) => r.info.status === 'running').length,
      waiting: resolved.filter((r) => r.info.status === 'waiting').length,
      done: resolved.filter((r) => r.info.status === 'done').length,
      draft: resolved.filter((r) => r.info.hasDraft).length
    };

    const curId = liveSnapshot.currentId;
    const isCurPinned = Boolean(curId && boardState.notes.some((n) => n.conversationId === curId));

    const filterPills = el('div', { className: 'ptmod-sb-pills' },
      ...[
        { id: 'all', label: `${t('filterAll')} ${counts.all}` },
        { id: 'running', label: `${t('filterRunning')} ${counts.running}`, icon: 'running', color: '#60A5FA' },
        { id: 'waiting', label: `${t('filterWaiting')} ${counts.waiting}`, icon: 'waiting', color: '#F59E0B' },
        { id: 'done', label: `${t('filterDone')} ${counts.done}`, icon: 'done', color: '#10B981' },
        { id: 'draft', label: `${t('filterDraft')} ${counts.draft}`, icon: 'draft', color: '#818CF8' }
      ].map((f) => el('button', {
        type: 'button',
        className: `ptmod-sb-pill${activeFilter === f.id ? ' is-active' : ''}`,
        onClick: () => {
          activeFilter = f.id;
          renderOverlay();
        }
      },
        f.icon ? el('span', { style: { color: f.color, display: 'inline-flex', alignItems: 'center' } }, buildStatusGlyph(f.icon, 11)) : null,
        el('span', { text: f.label })
      ))
    );

    const curBgIdx = BG_MODES.findIndex((m) => m.id === boardState.ui.backgroundMode);
    const curBg = BG_MODES[curBgIdx >= 0 ? curBgIdx : 0];
    const isCompact = boardState.ui.cardSize === 'compact';

    const toolbar = el('div', { className: 'ptmod-sb-toolbar' },
      el('div', { className: 'ptmod-sb-toolbar-left' },
        el('div', { className: 'ptmod-sb-brand' },
          svgIcon('board', 16),
          el('span', { text: t('boardTitle') }),
          SCOPE.label ? el('span', { className: 'ptmod-sb-scope-pill', title: SCOPE.label, text: SCOPE.label }) : null,
          el('span', { className: 'ptmod-sb-kbd', text: 'Alt+B' })
        ),
        filterPills
      ),
      el('div', { className: 'ptmod-sb-toolbar-right' },
        curId ? el('button', {
          type: 'button',
          className: `ptmod-sb-btn${isCurPinned ? '' : ' primary'}`,
          disabled: isCurPinned,
          onClick: () => addConversationNote(curId)
        }, svgIcon(isCurPinned ? 'check' : 'pin', 13), el('span', { text: isCurPinned ? t('pinnedCurrent') : t('pinCurrent') })) : null,
        el('button', {
          type: 'button',
          className: `ptmod-sb-btn${isPickerOpen ? ' is-active' : ''}`,
          onClick: () => {
            isPickerOpen = !isPickerOpen;
            if (isPickerOpen) isMigrationTrayOpen = false;
            renderOverlay();
          }
        }, svgIcon('plus', 13), el('span', { text: t('addConv') })),
        el('button', {
          type: 'button',
          className: 'ptmod-sb-btn',
          title: t('addMemoTip'),
          onClick: () => addMemoNote()
        }, svgIcon('note', 13), el('span', { text: t('addMemo') })),
        el('button', {
          type: 'button',
          className: `ptmod-sb-btn${isCompact ? ' is-active' : ''}`,
          title: t('sizeToggleTip'),
          onClick: () => {
            boardState.ui.cardSize = isCompact ? 'normal' : 'compact';
            persistState({ immediate: true });
            renderOverlay();
          }
        }, svgIcon('density', 13), el('span', { text: isCompact ? t('sizeCompact') : t('sizeNormal') })),
        el('button', {
          type: 'button',
          className: 'ptmod-sb-btn',
          title: t('bgModeTip'),
          onClick: () => {
            const next = BG_MODES[(curBgIdx + 1) % BG_MODES.length];
            boardState.ui.backgroundMode = next.id;
            persistState({ immediate: true });
            renderAll();
          }
        }, svgIcon('grid', 13), el('span', { text: lang === 'en' ? curBg.en : curBg.zh })),
        boardState.notes.length > 1 ? el('div', { className: 'ptmod-sb-tidy-wrap' },
          el('button', {
            type: 'button',
            className: `ptmod-sb-btn${isTidyMenuOpen ? ' is-active' : ''}`,
            title: t('tidyTip'),
            onClick: (e) => {
              e.stopPropagation();
              colorMenuNoteId = '';
              tagMenuNoteId = '';
              clearConfirmArchive();
              isTidyMenuOpen = !isTidyMenuOpen;
              renderOverlay();
            }
          }, svgIcon('sparkles', 13), el('span', { text: t('tidy') }), svgIcon('chevron-down', 11)),
          isTidyMenuOpen ? el('div', {
            className: 'ptmod-sb-tidy-menu',
            onClick: (e) => e.stopPropagation()
          },
            ...[
              { id: 'project', title: t('tidyByProject'), desc: t('tidyByProjectDesc') },
              { id: 'recent', title: t('tidyByRecent'), desc: t('tidyByRecentDesc') },
              { id: 'status', title: t('tidyByStatus'), desc: t('tidyByStatusDesc') },
              { id: 'keep', title: t('tidyKeepZones'), desc: t('tidyKeepZonesDesc') }
            ].map((opt) => el('button', {
              type: 'button',
              className: 'ptmod-sb-tidy-opt',
              onClick: () => tidyNotes(opt.id)
            },
              el('span', { className: 'ptmod-sb-tidy-opt-title', text: opt.title }),
              el('span', { className: 'ptmod-sb-tidy-opt-desc', text: opt.desc })
            )),
            tidyUndoStack.length > 0 ? el('button', {
              type: 'button',
              className: 'ptmod-sb-tidy-undo-opt',
              onClick: () => undoTidyLayout()
            },
              el('span', { style: { display: 'inline-flex', alignItems: 'center', gap: '5px' } },
                svgIcon('undo', 12),
                el('span', { text: t('tidyUndoMenu') })
              ),
              el('span', { className: 'ptmod-sb-kbd', text: '⌘Z' })
            ) : null
          ) : null
        ) : null,
        el('button', {
          type: 'button',
          className: 'ptmod-sb-icon-btn',
          style: { width: '28px', height: '28px' },
          title: t('closeTip'),
          onClick: () => closeOverlay()
        }, svgIcon('close', 16))
      )
    );

    // Prune any deleted/archived note IDs from current multi-selection
    if (selectedNoteIds.size > 0) {
      const liveNoteIdSet = new Set(boardState.notes.map((n) => n.id));
      for (const id of selectedNoteIds) {
        if (!liveNoteIdSet.has(id)) selectedNoteIds.delete(id);
      }
      if (selectedNoteIds.size === 0) {
        batchMenuMode = '';
        batchAddingCustomTag = false;
      }
    }

    const canvas = el('div', {
      className: 'ptmod-sb-canvas',
      onClick: (e) => {
        if (Date.now() < suppressCanvasClickUntilMs) return;
        const hadSelection = e.target === canvas && selectedNoteIds.size > 0;
        if (hadSelection) selectedNoteIds.clear();
        if (hadSelection || batchMenuMode || colorMenuNoteId || tagMenuNoteId || confirmArchiveNoteId || isTidyMenuOpen) {
          batchMenuMode = '';
          batchAddingCustomTag = false;
          batchDraftCustomTagLabel = '';
          colorMenuNoteId = '';
          tagMenuNoteId = '';
          isTidyMenuOpen = false;
          clearConfirmArchive();
          renderOverlay();
        }
      },
      onDblClick: (e) => {
        if (e.target !== canvas) return;
        const rect = canvas.getBoundingClientRect();
        if (!rect.width || !rect.height) return;
        selectedNoteIds.clear();
        const x = clamp((e.clientX - rect.left) / rect.width, 0.08, 0.92, 0.5);
        const y = clamp((e.clientY - rect.top) / rect.height, 0.10, 0.90, 0.5);
        addMemoNote({ x, y });
      }
    });

    // Drag on empty canvas space to marquee-select multiple sticky cards
    canvas.addEventListener('pointerdown', (e) => {
      if (disposed || e.button !== 0 || e.target !== canvas) return;
      if (editingNoteId || editingGuideKey || draggingState || activeConvDrag) return;
      const canvasRect = canvas.getBoundingClientRect();
      if (!canvasRect.width || !canvasRect.height) return;

      const startX = e.clientX;
      const startY = e.clientY;
      const additive = Boolean(e.shiftKey || e.metaKey || e.ctrlKey);
      const baseSelected = additive ? new Set(selectedNoteIds) : new Set();
      let started = false;
      let marqueeEl = null;

      const cleanup = () => {
        if (cancelActiveMarquee === onCancel) cancelActiveMarquee = null;
        window.removeEventListener('pointermove', onMove, true);
        window.removeEventListener('pointerup', onUp, true);
        window.removeEventListener('pointercancel', onCancel, true);
        marqueeEl?.remove();
        marqueeEl = null;
        marqueeState = null;
      };

      const onCancel = () => {
        const wasStarted = started;
        cleanup();
        if (wasStarted && !disposed && isOverlayOpen) renderOverlay();
      };

      const onMove = (ev) => {
        const dx = ev.clientX - startX;
        const dy = ev.clientY - startY;
        if (!started) {
          if (Math.hypot(dx, dy) < 5) return;
          started = true;
          marqueeState = { active: true };
          try { window.getSelection?.()?.removeAllRanges?.(); } catch {}
          if (batchMenuMode || colorMenuNoteId || tagMenuNoteId || confirmArchiveNoteId || isTidyMenuOpen) {
            batchMenuMode = '';
            batchAddingCustomTag = false;
            colorMenuNoteId = '';
            tagMenuNoteId = '';
            isTidyMenuOpen = false;
            clearConfirmArchive();
            canvas.querySelectorAll('.ptmod-sb-color-pop, .ptmod-sb-tag-pop').forEach((p) => p.remove());
          }
          marqueeEl = el('div', { className: 'ptmod-sb-marquee' });
          canvas.appendChild(marqueeEl);
        }
        ev.preventDefault();
        const curX = Math.max(canvasRect.left, Math.min(canvasRect.right, ev.clientX));
        const curY = Math.max(canvasRect.top, Math.min(canvasRect.bottom, ev.clientY));
        const sx = Math.max(canvasRect.left, Math.min(canvasRect.right, startX));
        const sy = Math.max(canvasRect.top, Math.min(canvasRect.bottom, startY));
        const x1 = Math.min(sx, curX);
        const y1 = Math.min(sy, curY);
        const x2 = Math.max(sx, curX);
        const y2 = Math.max(sy, curY);

        marqueeEl.style.left = `${Math.round(x1 - canvasRect.left)}px`;
        marqueeEl.style.top = `${Math.round(y1 - canvasRect.top)}px`;
        marqueeEl.style.width = `${Math.round(x2 - x1)}px`;
        marqueeEl.style.height = `${Math.round(y2 - y1)}px`;

        const nextSel = new Set(baseSelected);
        for (const cardNode of canvas.querySelectorAll('.ptmod-sb-card')) {
          const nid = cardNode.dataset?.noteId;
          if (!nid || cardNode.classList.contains('is-dimmed')) continue;
          const cr = cardNode.getBoundingClientRect();
          const hit = cr.right >= x1 && cr.left <= x2 && cr.bottom >= y1 && cr.top <= y2;
          if (hit) {
            if (additive && baseSelected.has(nid)) nextSel.delete(nid);
            else nextSel.add(nid);
          }
          cardNode.classList.toggle('is-selected', nextSel.has(nid));
        }
        selectedNoteIds.clear();
        for (const id of nextSel) selectedNoteIds.add(id);
      };

      const onUp = () => {
        const wasStarted = started;
        cleanup();
        if (wasStarted) {
          suppressCanvasClickUntilMs = Date.now() + 260;
          if (!disposed && isOverlayOpen) renderOverlay();
        }
      };

      if (typeof cancelActiveMarquee === 'function') {
        try { cancelActiveMarquee(); } catch {}
      }
      cancelActiveMarquee = onCancel;
      window.addEventListener('pointermove', onMove, true);
      window.addEventListener('pointerup', onUp, true);
      window.addEventListener('pointercancel', onCancel, true);
    });

    canvas.addEventListener('dragover', (e) => {
      const isMigDrag = Boolean(activeConvDrag?.fromMigrationTray);
      const convId = activeConvDrag?.convId || extractConvIdFromDataTransfer(e.dataTransfer);
      if (!isMigDrag && !convId) return;
      e.preventDefault();
      e.stopPropagation();
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
      const rect = canvas.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const x = clamp((e.clientX - rect.left) / rect.width, 0.08, 0.92, 0.5);
      const y = clamp((e.clientY - rect.top) / rect.height, 0.10, 0.90, 0.5);
      canvas.classList.add('is-drop-over');
      updateCanvasDropPreview(canvas, x, y, activeConvDrag?.title || liveSnapshot.byId[convId]?.title || t('dropHereMini'));
    });

    canvas.addEventListener('dragleave', (e) => {
      if (e.relatedTarget && canvas.contains(e.relatedTarget)) return;
      canvas.classList.remove('is-drop-over');
      canvas.querySelector('.ptmod-sb-canvas-drop-preview')?.remove();
    });

    canvas.addEventListener('drop', (e) => {
      const dragMeta = activeConvDrag;
      if (dragMeta?.fromMigrationTray && dragMeta.migScopeFile && dragMeta.migNoteId) {
        e.preventDefault();
        e.stopPropagation();
        const rect = canvas.getBoundingClientRect();
        const coords = (rect.width && rect.height)
          ? {
              x: clamp((e.clientX - rect.left) / rect.width, 0.08, 0.92, 0.5),
              y: clamp((e.clientY - rect.top) / rect.height, 0.10, 0.90, 0.5)
            }
          : null;
        endConvDragUi();
        migrateSingleLegacyNote(dragMeta.migScopeFile, dragMeta.migNoteId, coords);
        return;
      }
      const convId = dragMeta?.convId || extractConvIdFromDataTransfer(e.dataTransfer);
      if (!convId) return;
      e.preventDefault();
      e.stopPropagation();
      const rect = canvas.getBoundingClientRect();
      const coords = (rect.width && rect.height)
        ? {
            x: clamp((e.clientX - rect.left) / rect.width, 0.08, 0.92, 0.5),
            y: clamp((e.clientY - rect.top) / rect.height, 0.10, 0.90, 0.5)
          }
        : null;
      endConvDragUi();
      completeConvDrop(convId, coords, dragMeta);
    });

    if (boardState.ui.backgroundMode === 'lanes') {
      canvas.appendChild(el('div', { className: 'ptmod-sb-guides' },
        el('div', { className: 'ptmod-sb-lanes' },
          el('div', { className: 'ptmod-sb-lane' }, buildGuideLabel('lane0')),
          el('div', { className: 'ptmod-sb-lane' }, buildGuideLabel('lane1')),
          el('div', { className: 'ptmod-sb-lane' }, buildGuideLabel('lane2'))
        )
      ));
    } else if (boardState.ui.backgroundMode === 'quadrants') {
      canvas.appendChild(el('div', { className: 'ptmod-sb-guides' },
        el('div', { className: 'ptmod-sb-quadrants' },
          el('div', { className: 'ptmod-sb-quad' }, buildGuideLabel('quad0')),
          el('div', { className: 'ptmod-sb-quad' }, buildGuideLabel('quad1')),
          el('div', { className: 'ptmod-sb-quad' }, buildGuideLabel('quad2')),
          el('div', { className: 'ptmod-sb-quad' }, buildGuideLabel('quad3'))
        )
      ));
    }

    if (resolved.length === 0) {
      canvas.appendChild(el('div', { className: 'ptmod-sb-empty-board' },
        svgIcon('board', 32),
        el('div', { style: { fontSize: '14px', fontWeight: '600', color: 'var(--sb-fg)' }, text: t('emptyTitle') }),
        el('div', { style: { fontSize: '12px', maxWidth: '410px', lineHeight: '1.55' }, text: t('emptyDesc') }),
        el('div', { className: 'ptmod-sb-empty-actions' },
          curId ? el('button', {
            type: 'button',
            className: 'ptmod-sb-btn primary',
            text: `+ ${t('pinCurrent')}`,
            onClick: () => addConversationNote(curId)
          }) : null,
          el('button', {
            type: 'button',
            className: 'ptmod-sb-btn',
            text: t('importPinned'),
            onClick: () => {
              const ids = liveSnapshot.allList.filter((i) => i.pinned).slice(0, 12).map((i) => i.id);
              addConversationNotesBatch(ids);
            }
          }),
          el('button', {
            type: 'button',
            className: 'ptmod-sb-btn',
            text: t('emptyPick'),
            onClick: () => { isPickerOpen = true; renderOverlay(); }
          })
        )
      ));
    } else {
      for (const { note, info } of resolved) {
        canvas.appendChild(buildStickyCard(note, info, canvas));
      }
    }

    if (selectedNoteIds.size > 0) {
      const selNotes = boardState.notes.filter((n) => selectedNoteIds.has(n.id));
      const sharedColor = selNotes.length > 0 && selNotes.every((n) => n.color === selNotes[0].color) ? selNotes[0].color : '';
      const sharedTag = selNotes.length > 0 && selNotes.every((n) => (n.tag || '') === (selNotes[0].tag || '')) ? (selNotes[0].tag || '') : null;

      let batchPop = null;
      if (batchMenuMode === 'color') {
        batchPop = el('div', {
          className: 'ptmod-sb-color-pop ptmod-sb-batch-pop',
          onClick: (e) => e.stopPropagation()
        },
          ...COLORS.map((c) => el('button', {
            type: 'button',
            className: `ptmod-sb-swatch${sharedColor === c.id ? ' is-selected' : ''}`,
            title: lang === 'en' ? c.en : c.zh,
            style: { background: c.dot },
            onClick: (e) => {
              e.stopPropagation();
              applyBatchColor(c.id);
            }
          }))
        );
      } else if (batchMenuMode === 'tag') {
        const customTags = Array.isArray(boardState.ui.customTags) ? boardState.ui.customTags : [];
        const atLimit = customTags.length >= MAX_CUSTOM_TAGS;
        const builtinBtns = TAGS.map((tg) => {
          const isSel = sharedTag === tg.id;
          return el('button', {
            type: 'button',
            className: `ptmod-sb-tag-opt${isSel ? ' is-selected' : ''}${tg.id === '' ? ' is-clear' : ''}`,
            onClick: (e) => {
              e.stopPropagation();
              applyBatchTag(tg.id);
            }
          },
            el('span', { text: lang === 'en' ? tg.en : tg.zh }),
            isSel ? svgIcon('check', 11) : null
          );
        });
        const customSection = customTags.length > 0
          ? [
              el('div', { className: 'ptmod-sb-tag-section-lbl', text: t('customTagsHeader') }),
              ...customTags.map((cg) => {
                const isSel = sharedTag === cg.id;
                const labelText = cg.emoji ? `${cg.emoji} ${cg.label}` : cg.label;
                return el('div', { className: 'ptmod-sb-tag-custom-row' },
                  el('button', {
                    type: 'button',
                    className: `ptmod-sb-tag-opt${isSel ? ' is-selected' : ''}`,
                    title: labelText,
                    onClick: (e) => {
                      e.stopPropagation();
                      applyBatchTag(cg.id);
                    }
                  },
                    el('span', { className: 'ptmod-sb-tag-custom-lbl', text: labelText }),
                    isSel ? svgIcon('check', 11) : null
                  ),
                  el('button', {
                    type: 'button',
                    className: 'ptmod-sb-tag-del',
                    title: t('customTagDeleteTip'),
                    onClick: (e) => {
                      e.stopPropagation();
                      deleteCustomTag(cg.id);
                    }
                  }, svgIcon('close', 11))
                );
              })
            ]
          : [];

        let batchCreatorNode = null;
        if (batchAddingCustomTag && !atLimit) {
          const labelInput = el('input', {
            type: 'text',
            className: 'ptmod-sb-input ptmod-sb-tag-label-input',
            value: batchDraftCustomTagLabel,
            placeholder: t('customTagLabelPh'),
            maxLength: MAX_CUSTOM_TAG_LEN
          });
          const syncChipHighlight = () => {
            const lead = firstGraphemeRaw(labelInput.value);
            emojiChips.forEach((chip) => chip.classList.toggle('is-selected', Boolean(lead) && chip.textContent === lead));
          };
          const emojiChips = PRESET_TAG_EMOJIS.map((em) => el('button', {
            type: 'button',
            className: `ptmod-sb-tag-emoji-chip${firstGraphemeRaw(batchDraftCustomTagLabel) === em ? ' is-selected' : ''}`,
            title: t('customTagEmojiTip'),
            text: em,
            onClick: (e) => {
              e.stopPropagation();
              const cur = labelInput.value.trimStart();
              const lead = firstGraphemeRaw(cur);
              if (lead === em) {
                labelInput.value = cur.slice(lead.length).trimStart();
              } else if (isEmojiGrapheme(lead)) {
                const rest = cur.slice(lead.length).trimStart();
                labelInput.value = rest ? `${em} ${rest}` : `${em} `;
              } else {
                labelInput.value = cur ? `${em} ${cur}` : `${em} `;
              }
              batchDraftCustomTagLabel = labelInput.value;
              syncChipHighlight();
              labelInput.focus();
            }
          }));
          const submitBatchCustom = () => {
            const val = labelInput.value.trim();
            if (!val) {
              labelInput.focus();
              return;
            }
            createCustomTagForNote(null, '', val, selNotes);
          };
          labelInput.addEventListener('input', () => {
            batchDraftCustomTagLabel = labelInput.value;
            syncChipHighlight();
          });
          labelInput.addEventListener('keydown', (e) => {
            e.stopPropagation();
            if (e.key === 'Enter') {
              e.preventDefault();
              submitBatchCustom();
            } else if (e.key === 'Escape') {
              batchAddingCustomTag = false;
              batchDraftCustomTagLabel = '';
              renderOverlay();
            }
          });
          batchCreatorNode = el('div', {
            className: 'ptmod-sb-tag-creator',
            onClick: (e) => e.stopPropagation()
          },
            el('div', { className: 'ptmod-sb-tag-emoji-row' }, ...emojiChips),
            el('div', { className: 'ptmod-sb-tag-creator-inputs' }, labelInput),
            el('div', { className: 'ptmod-sb-tag-creator-hint', text: t('customTagHint') }),
            el('div', { className: 'ptmod-sb-tag-creator-actions' },
              el('button', {
                type: 'button',
                className: 'ptmod-sb-btn',
                style: { height: '24px', fontSize: '11px', padding: '0 8px' },
                text: t('cancel'),
                onClick: (e) => {
                  e.stopPropagation();
                  batchAddingCustomTag = false;
                  batchDraftCustomTagLabel = '';
                  renderOverlay();
                }
              }),
              el('button', {
                type: 'button',
                className: 'ptmod-sb-btn primary',
                style: { height: '24px', fontSize: '11px', padding: '0 9px' },
                text: t('customTagSave'),
                onClick: (e) => {
                  e.stopPropagation();
                  submitBatchCustom();
                }
              })
            )
          );
          setTimeout(() => labelInput.focus(), 0);
        } else {
          batchCreatorNode = el('button', {
            type: 'button',
            className: 'ptmod-sb-tag-add-btn',
            disabled: atLimit,
            title: atLimit ? t('customTagLimit') : t('customTagAdd'),
            text: atLimit ? t('customTagLimit') : t('customTagAdd'),
            onClick: (e) => {
              e.stopPropagation();
              batchAddingCustomTag = true;
              batchDraftCustomTagLabel = '';
              renderOverlay();
            }
          });
        }

        batchPop = el('div', {
          className: `ptmod-sb-tag-pop ptmod-sb-batch-pop${batchAddingCustomTag ? ' is-creating' : ''}`,
          onClick: (e) => e.stopPropagation()
        },
          el('div', {
            className: 'ptmod-sb-tag-scroll',
            onWheel: (e) => e.stopPropagation()
          },
            ...builtinBtns,
            ...customSection
          ),
          batchCreatorNode
        );
      }

      canvas.appendChild(el('div', {
        className: `ptmod-sb-sel-pill${toastState ? ' has-toast' : ''}`,
        onClick: (e) => e.stopPropagation()
      },
        batchPop,
        el('span', { className: 'ptmod-sb-sel-dot' }),
        el('span', {
          title: t('multiSelectDragHint'),
          text: t('multiSelectPill', selectedNoteIds.size)
        }),
        el('span', { className: 'ptmod-sb-sel-sep' }),
        el('button', {
          type: 'button',
          className: `ptmod-sb-sel-btn${batchMenuMode === 'color' ? ' is-active' : ''}`,
          title: t('colorTip'),
          onClick: (e) => {
            e.stopPropagation();
            colorMenuNoteId = '';
            tagMenuNoteId = '';
            isTidyMenuOpen = false;
            batchAddingCustomTag = false;
            batchMenuMode = batchMenuMode === 'color' ? '' : 'color';
            renderOverlay();
          }
        }, svgIcon('palette', 12), el('span', { text: t('multiSelectColor') })),
        el('button', {
          type: 'button',
          className: `ptmod-sb-sel-btn${batchMenuMode === 'tag' ? ' is-active' : ''}`,
          title: t('tagTip'),
          onClick: (e) => {
            e.stopPropagation();
            colorMenuNoteId = '';
            tagMenuNoteId = '';
            isTidyMenuOpen = false;
            batchAddingCustomTag = false;
            batchMenuMode = batchMenuMode === 'tag' ? '' : 'tag';
            renderOverlay();
          }
        }, svgIcon('tag', 12), el('span', { text: t('multiSelectTag') })),
        el('span', { className: 'ptmod-sb-sel-sep' }),
        el('button', {
          type: 'button',
          className: 'ptmod-sb-icon-btn',
          style: { width: '20px', height: '20px' },
          title: t('multiSelectClear'),
          onClick: (e) => {
            e.stopPropagation();
            batchMenuMode = '';
            batchAddingCustomTag = false;
            selectedNoteIds.clear();
            renderOverlay();
          }
        }, svgIcon('close', 12))
      ));
    }

    if (toastState) {
      const toastIconName = toastState.kind === 'archive-undo'
        ? 'archive'
        : toastState.kind === 'tidy-undo'
          ? 'sparkles'
          : toastState.kind === 'fork-jump'
            ? 'git-fork'
            : toastState.kind === 'error'
              ? 'close'
              : 'check';
      const toastActionBtn = toastState.kind === 'archive-undo'
        ? el('button', {
            type: 'button',
            className: 'ptmod-sb-toast-undo',
            disabled: Boolean(toastState.undoPending),
            onClick: (e) => {
              e.stopPropagation();
              void undoArchivedNote();
            }
          }, svgIcon('undo', 12), el('span', { text: toastState.undoPending ? t('undoing') : t('undo') }))
        : toastState.kind === 'tidy-undo'
          ? el('button', {
              type: 'button',
              className: 'ptmod-sb-toast-undo',
              onClick: (e) => {
                e.stopPropagation();
                undoTidyLayout();
              }
            }, svgIcon('undo', 12), el('span', { text: t('undo') }))
          : (toastState.kind === 'fork-jump' && toastState.jumpNote)
            ? el('button', {
                type: 'button',
                className: 'ptmod-sb-toast-undo',
                onClick: (e) => {
                  e.stopPropagation();
                  const target = toastState.jumpNote;
                  clearToast();
                  markNoteSeen(target);
                  navigateToConversation(target.conversationId);
                  closeOverlay();
                }
              }, el('span', { text: t('jumpNow') }), svgIcon('arrow-up-right', 12))
            : null;
      const toast = el('div', {
        className: `ptmod-sb-toast${toastState.kind === 'error' ? ' is-error' : ''}`,
        onClick: (e) => e.stopPropagation()
      },
        svgIcon(toastIconName, 14),
        el('span', { className: 'ptmod-sb-toast-msg', text: toastState.message }),
        toastActionBtn,
        el('button', {
          type: 'button',
          className: 'ptmod-sb-icon-btn',
          title: t('closeTip'),
          onClick: (e) => {
            e.stopPropagation();
            clearToast();
            renderOverlay();
          }
        }, svgIcon('close', 12))
      );
      canvas.appendChild(toast);
    }

    function buildMigrationTray(pendingScopes) {
      if (!pendingScopes.length) return null;
      const activeScope = pendingScopes.find((s) => s.fileName === activeMigrationScopeFile) || pendingScopes[0];
      activeMigrationScopeFile = activeScope.fileName;
      const dark = isDarkTheme();

      const tabsEl = el('div', { className: 'ptmod-sb-mig-tabs' },
        ...pendingScopes.map((sc) => {
          const pal = remoteHostPalette(sc.hostColorKey);
          const isAct = sc.fileName === activeScope.fileName;
          return el('button', {
            type: 'button',
            className: `ptmod-sb-mig-tab${isAct ? ' is-active' : ''}`,
            title: `${formatRemoteKindLabel(sc.kind) || 'SSH'} · ${sc.displayHost}`,
            onClick: () => {
              activeMigrationScopeFile = sc.fileName;
              renderOverlay();
            }
          },
            el('span', { style: { width: '7px', height: '7px', borderRadius: '999px', background: pal.bg, flexShrink: '0' } }),
            el('span', { className: 'ptmod-sb-mig-tab-label', text: sc.displayHost }),
            el('span', { style: { fontSize: '10px', opacity: '0.75', flexShrink: '0' }, text: `(${sc.remaining.length})` })
          );
        })
      );

      // Miniature spatial preview of the legacy SSH board layout (each dot is also draggable!)
      const previewEl = el('div', { className: 'ptmod-sb-mig-preview' },
        ...activeScope.remaining.map((cand) => {
          const leg = cand.legacyNote;
          const cDef = COLORS.find((c) => c.id === leg.color) || COLORS[0];
          const dot = el('div', {
            className: 'ptmod-sb-mig-preview-dot',
            title: `${cand.title} — ${t('migTrayHint')}`,
            style: {
              left: `${Math.round(leg.x * 1000) / 10}%`,
              top: `${Math.round(leg.y * 1000) / 10}%`,
              background: cDef.dot
            }
          });
          attachOverlayDrawerDrag(dot, {
            convId: cand.resolvedConvId || '',
            title: cand.title,
            projectName: cand.projectName || '',
            fromMigrationTray: true,
            migScopeFile: activeScope.fileName,
            migNoteId: leg.id
          });
          return dot;
        })
      );

      const listEl = el('div', { className: 'ptmod-sb-mig-list' },
        ...activeScope.remaining.map((cand) => {
          const leg = cand.legacyNote;
          const cDef = COLORS.find((c) => c.id === leg.color) || COLORS[0];
          const pal = remoteHostPalette(activeScope.hostColorKey);
          const tagShort = resolveTagDisplay(leg.tag, lang)?.display || '';

          const cardEl = el('div', {
            className: 'ptmod-sb-mig-card',
            title: t('migTrayHint'),
            dataset: {
              ptmodSbMigScope: activeScope.fileName,
              ptmodSbMigNote: leg.id,
              ptmodSbMigTitle: cand.title
            }
          },
            el('div', { className: 'ptmod-sb-mig-card-stripe', style: { background: cDef.dot } }),
            el('div', { className: 'ptmod-sb-mig-card-body' },
              el('div', { className: 'ptmod-sb-mig-card-title', text: cand.title }),
              el('div', { className: 'ptmod-sb-mig-card-meta' },
                el('span', {
                  style: {
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '3px',
                    padding: '0 5px',
                    borderRadius: '4px',
                    fontSize: '9.5px',
                    fontWeight: '600',
                    background: dark ? pal.softDark : pal.softLight,
                    color: dark ? pal.textDark : pal.textLight
                  },
                  text: formatRemoteKindLabel(activeScope.kind) || 'SSH'
                }),
                cand.projectName ? el('span', { text: cand.projectName }) : null,
                tagShort ? el('span', { text: tagShort }) : null,
                !cand.isOnline ? el('span', { style: { opacity: '0.72' }, text: `· ${t('migTrayOffline')}` }) : null
              ),
              leg.memo ? el('div', { className: 'ptmod-sb-mig-card-memo', text: leg.memo }) : null
            ),
            el('button', {
              type: 'button',
              className: 'ptmod-sb-icon-btn',
              title: t('migFillBtn'),
              onClick: (e) => {
                e.stopPropagation();
                migrateSingleLegacyNote(activeScope.fileName, leg.id, null);
              }
            }, svgIcon('plus', 14))
          );
          attachOverlayDrawerDrag(cardEl, {
            convId: cand.resolvedConvId || '',
            title: cand.title,
            projectName: cand.projectName || '',
            fromMigrationTray: true,
            migScopeFile: activeScope.fileName,
            migNoteId: leg.id
          });
          return cardEl;
        })
      );

      return el('aside', { className: 'ptmod-sb-mig-tray' },
        el('div', { className: 'ptmod-sb-mig-tray-head' },
          el('div', { className: 'ptmod-sb-mig-tray-top' },
            el('span', { className: 'ptmod-sb-mig-tray-title' },
              svgIcon('terminal', 13),
              el('span', { text: t('migTrayTitle') })
            ),
            el('button', {
              type: 'button',
              className: 'ptmod-sb-icon-btn',
              title: t('closeTip'),
              onClick: () => {
                isMigrationTrayOpen = false;
                renderOverlay();
              }
            }, svgIcon('close', 14))
          ),
          el('div', { className: 'ptmod-sb-mig-tray-hint', text: t('migTrayHint') })
        ),
        tabsEl,
        previewEl,
        listEl,
        el('div', { className: 'ptmod-sb-mig-tray-foot' },
          el('button', {
            type: 'button',
            className: 'ptmod-sb-btn primary',
            style: { flex: '1', justifyContent: 'center', height: '27px', fontSize: '11.5px' },
            onClick: () => migrateLegacyScopes('fill', { onlyScopeFile: activeScope.fileName })
          }, svgIcon('sparkles', 12), el('span', { text: t('migTrayFillRest') })),
          el('button', {
            type: 'button',
            className: 'ptmod-sb-btn',
            style: { height: '27px', fontSize: '11.5px' },
            text: t('migReserveBtn'),
            title: t('migReserveTip'),
            onClick: () => migrateLegacyScopes('reserve-right', { onlyScopeFile: activeScope.fileName })
          })
        )
      );
    }

    const pendingMigScopes = getPendingLegacyScopes({ includeDismissed: false });
    const allRemainingMigScopes = getPendingLegacyScopes({ includeDismissed: true });
    const pendingMigCount = pendingMigScopes.reduce((acc, s) => acc + s.remaining.length, 0);
    const allRemainingMigCount = allRemainingMigScopes.reduce((acc, s) => acc + s.remaining.length, 0);

    let migrationBar = null;
    if (SCOPE.kind === 'local' && pendingMigScopes.length > 0) {
      const hostListText = pendingMigScopes.map((s) => s.displayHost).slice(0, 2).join(', ')
        + (pendingMigScopes.length > 2 ? ` +${pendingMigScopes.length - 2}` : '');
      migrationBar = el('div', { className: 'ptmod-sb-mig-bar' },
        el('div', { className: 'ptmod-sb-mig-bar-left' },
          el('span', { className: 'ptmod-sb-mig-tag' },
            svgIcon('terminal', 11),
            el('span', { text: t('migBannerTag') })
          ),
          el('span', { className: 'ptmod-sb-mig-msg', text: t('migBannerTitle', { count: pendingMigCount, hosts: hostListText }) })
        ),
        el('div', { className: 'ptmod-sb-mig-actions' },
          el('button', {
            type: 'button',
            className: 'ptmod-sb-btn primary',
            style: { height: '26px', fontSize: '11.5px', padding: '0 10px' },
            title: t('migFillTip'),
            onClick: () => migrateLegacyScopes('fill')
          }, svgIcon('sparkles', 11), el('span', { text: t('migFillBtn') })),
          el('button', {
            type: 'button',
            className: 'ptmod-sb-btn',
            style: { height: '26px', fontSize: '11.5px', padding: '0 9px' },
            title: t('migReserveTip'),
            text: t('migReserveBtn'),
            onClick: () => migrateLegacyScopes('reserve-right')
          }),
          el('button', {
            type: 'button',
            className: `ptmod-sb-btn${isMigrationTrayOpen ? ' is-active' : ''}`,
            style: { height: '26px', fontSize: '11.5px', padding: '0 9px' },
            title: t('migTrayTip'),
            text: t('migTrayBtn'),
            onClick: () => {
              if (isMigrationTrayOpen) {
                isMigrationTrayOpen = false;
                renderOverlay();
              } else {
                openMigrationTray();
              }
            }
          }),
          el('button', {
            type: 'button',
            className: 'ptmod-sb-btn',
            style: { height: '26px', fontSize: '11px', padding: '0 8px' },
            text: t('migLaterBtn'),
            onClick: () => dismissUnifiedSshNotice({ markScopesDismissed: true })
          })
        )
      );
    } else if (SCOPE.kind === 'local' && updateState?.justUpgradedFrom && !boardState.ui.unifiedSshNoticeSeen && !migrationNoticeDismissedThisSession) {
      migrationBar = el('div', { className: 'ptmod-sb-mig-bar' },
        el('div', { className: 'ptmod-sb-mig-bar-left' },
          el('span', { className: 'ptmod-sb-mig-tag' },
            svgIcon('terminal', 11),
            el('span', { text: t('migBannerTag') })
          ),
          el('span', { className: 'ptmod-sb-mig-msg', text: t('migBannerInfoOnly') })
        ),
        el('div', { className: 'ptmod-sb-mig-actions' },
          el('button', {
            type: 'button',
            className: 'ptmod-sb-btn primary',
            style: { height: '25px', fontSize: '11px', padding: '0 10px' },
            text: t('migGotIt'),
            onClick: () => dismissUnifiedSshNotice({ markScopesDismissed: false })
          })
        )
      );
    }

    const body = el('div', { className: 'ptmod-sb-body' },
      canvas,
      isPickerOpen ? buildPickerDrawer() : (isMigrationTrayOpen ? buildMigrationTray(allRemainingMigScopes) : null)
    );

    const showUpdateBar = hasVisibleUpdate() || Boolean(updateState?.installing);
    let updateBar = null;
    if (showUpdateBar) {
      const nextVer = updateState?.version || '';
      const isInstallingNow = Boolean(updateState?.installing);
      const summaryLine = extractUpdateSummaryLine(updateState?.notes);
      const spinEl = svgIcon('spinner', 12);
      spinEl.classList.add('ptmod-sb-spin');

      const barActions = isInstallingNow
        ? el('div', { className: 'ptmod-sb-update-bar-actions' },
            spinEl,
            el('span', { style: { fontSize: '11.5px', fontWeight: '600' }, text: formatInstallPhase(updateState.installPhase) })
          )
        : el('div', { className: 'ptmod-sb-update-bar-actions' },
            updateState.canInstall
              ? el('button', {
                  type: 'button',
                  className: 'ptmod-sb-btn primary',
                  style: { height: '25px', fontSize: '11px', padding: '0 10px' },
                  onClick: () => { void triggerUpdateInstall(); }
                }, svgIcon('arrow-up', 11), el('span', { text: t('updateNow') }))
              : null,
            updateState.releaseUrl
              ? el('a', {
                  className: 'ptmod-sb-update-link',
                  href: updateState.releaseUrl,
                  target: '_blank',
                  rel: 'noopener noreferrer'
                }, el('span', { text: t('updateReleaseNotes') }), svgIcon('arrow-up-right', 11))
              : null,
            el('button', {
              type: 'button',
              className: 'ptmod-sb-btn',
              style: { height: '25px', fontSize: '11px', padding: '0 8px' },
              text: t('updateSkip'),
              onClick: () => { void triggerUpdateDismiss(nextVer); }
            })
          );

      updateBar = el('div', { className: 'ptmod-sb-update-bar', title: updateState?.notes || '' },
        el('div', { className: 'ptmod-sb-update-bar-left' },
          el('span', { className: 'ptmod-sb-update-tag' },
            svgIcon('sparkles', 13),
            el('span', { text: t('updateAvailableTitle', nextVer) })
          ),
          summaryLine ? el('span', { className: 'ptmod-sb-update-notes', text: summaryLine }) : null
        ),
        barActions
      );
    }

    const isCheckingUpdate = Boolean(updateState?.checking);
    const refreshIcon = svgIcon('refresh', 11);
    if (isCheckingUpdate) refreshIcon.classList.add('ptmod-sb-spin');

    const footer = el('div', { className: 'ptmod-sb-footer' },
      el('span', { text: t('footerHint') }),
      el('div', { className: 'ptmod-sb-footer-right' },
        (SCOPE.kind === 'local' && !migrationBar && allRemainingMigCount > 0) ? el('button', {
          type: 'button',
          className: 'ptmod-sb-update-check-btn',
          title: t('migTrayTip'),
          onClick: () => openMigrationTray()
        }, svgIcon('terminal', 11), el('span', { text: t('migFooterReopen', allRemainingMigCount) })) : null,
        el('button', {
          type: 'button',
          className: 'ptmod-sb-update-check-btn',
          title: t('updateCheckTip'),
          disabled: isCheckingUpdate || Boolean(updateState?.installing),
          onClick: () => { void triggerUpdateCheck({ force: true }); }
        }, refreshIcon, el('span', { text: isCheckingUpdate ? t('updateChecking') : t('updateCheckBtn') })),
        el('button', {
          type: 'button',
          className: 'ptmod-sb-lang-btn',
          title: t('langSwitchTip'),
          onClick: () => {
            boardState.ui.language = lang === 'zh' ? 'en' : 'zh';
            persistState({ immediate: true });
            renderAll();
          }
        }, svgIcon('globe', 11), el('span', { text: lang === 'zh' ? '中文' : 'EN' })),
        el('span', { text: `Sticky Board v${VERSION}` })
      )
    );

    const modal = el('div', { className: 'ptmod-sb-modal' }, toolbar, migrationBar, body, updateBar, footer);
    overlayEl.textContent = '';
    overlayEl.appendChild(modal);
  }

  let lastRenderSig = '';

  function computeStatusSignature() {
    const parts = [
      liveSnapshot.currentId || '',
      resolveLang(),
      isDarkTheme() ? 'dark' : 'light',
      boardState.ui.cardSize,
      boardState.ui.backgroundMode,
      boardState.ui.minimapHeight,
      confirmArchiveNoteId,
      archivingNoteIds.size,
      forkingNoteIds.size,
      isTidyMenuOpen ? 1 : 0,
      tidyUndoStack.length,
      isMigrationTrayOpen ? 1 : 0,
      activeMigrationScopeFile,
      boardState.ui.unifiedSshNoticeSeen ? 1 : 0,
      (boardState.ui.migratedLegacyScopes || []).join(','),
      (boardState.ui.customTags || []).map((tg) => `${tg.id}:${tg.emoji}:${tg.label}`).join(','),
      getPendingLegacyScopes().reduce((a, s) => a + s.remaining.length, 0),
      toastState ? `${toastState.id}:${toastState.undoPending ? 1 : 0}` : '',
      updateState
        ? `${updateState.status}:${updateState.version}:${updateState.dismissedVersion}:${updateState.checking ? 1 : 0}:${updateState.installing ? 1 : 0}:${updateState.installPhase}`
        : ''
    ];
    for (const note of boardState.notes) {
      const info = resolveNoteLiveStatus(note);
      parts.push(`${note.id}:${info.status}:${info.hasDraft ? 1 : 0}:${info.draftPreview}:${info.isCurrent ? 1 : 0}:${info.title}:${info.remoteKind}:${info.remoteHost}:${note.color}:${note.tag}:${note.x}:${note.y}`);
    }
    return parts.join('|');
  }

  function renderAll({ fromPoll = false } = {}) {
    if (disposed || resizingMinimap || activeConvDrag || pendingPtrDrag?.started) return;
    ensureSidebarMounted();
    const sig = computeStatusSignature();
    if (fromPoll && sig === lastRenderSig) return;
    lastRenderSig = sig;
    renderMinimap();
    const activeEl = document.activeElement;
    const isTypingInOverlay = Boolean(overlayEl && activeEl && overlayEl.contains(activeEl) && /^(INPUT|TEXTAREA)$/.test(activeEl.tagName));
    if (isOverlayOpen && !draggingState && !marqueeState && !editingNoteId && !editingGuideKey && !isTypingInOverlay) {
      renderOverlay();
    }
  }

  // ---- Live State Sync Loop ----

  function refreshLiveState({ skipRender = false } = {}) {
    if (disposed) return;
    const next = readLiveSnapshot();
    sampleActiveComposerDraft(next.currentId);

    // Track route changes before status transitions
    if (next.currentId !== lastRouteConvId) {
      lastRouteConvId = next.currentId;
      lastRouteChangeAtMs = Date.now();
    }

    // Detect genuine active -> idle transitions on background conversations (mark as completed/done).
    // Guard against transient 1-frame route-switch flickers by requiring either >=1.5s active duration
    // OR an actual increase in stepCount / updatedAtMs while active.
    const nowMs = Date.now();
    for (const [id, item] of Object.entries(next.byId)) {
      const prev = prevStatusById.get(id);
      const isNowActive = item.status === 'running' || item.status === 'waiting';
      const wasActive = prev === 'running' || prev === 'waiting';

      if (isNowActive) {
        sessionFinishedIds.delete(id);
        if (!activeRunMetaById.has(id)) {
          activeRunMetaById.set(id, {
            firstActiveAtMs: nowMs,
            initialUpdatedAtMs: item.updatedAtMs || 0,
            initialStepCount: item.stepCount || 0
          });
        }
      } else if (wasActive) {
        const meta = activeRunMetaById.get(id);
        activeRunMetaById.delete(id);
        const activeDurationMs = meta ? (nowMs - meta.firstActiveAtMs) : 0;
        const didAdvance = Boolean(
          meta && (
            (item.stepCount || 0) > (meta.initialStepCount || 0)
            || (item.updatedAtMs || 0) > (meta.initialUpdatedAtMs || 0) + 1000
          )
        );
        if (id !== next.currentId && (activeDurationMs >= 1500 || didAdvance)) {
          sessionFinishedIds.add(id);
        }
      } else {
        activeRunMetaById.delete(id);
      }

      prevStatusById.set(id, item.status);
    }

    // Periodically prune stale/deleted conversation entries from in-memory tracking maps
    if (nowMs - lastCachePruneAtMs >= 30_000) {
      lastCachePruneAtMs = nowMs;
      const hasLiveEntries = Object.keys(next.byId).length > 0;
      if (hasLiveEntries) {
        for (const id of prevStatusById.keys()) {
          if (!next.byId[id]) prevStatusById.delete(id);
        }
        for (const id of activeRunMetaById.keys()) {
          if (!next.byId[id]) activeRunMetaById.delete(id);
        }
        for (const id of sessionFinishedIds) {
          if (!next.byId[id]) sessionFinishedIds.delete(id);
        }
      }
      for (const [id, entry] of optimisticTitles) {
        if (!entry || nowMs - (entry.atMs || 0) > 30_000) optimisticTitles.delete(id);
      }
      for (const [id, entry] of optimisticArchived) {
        if (!entry || nowMs - (entry.atMs || 0) > 30_000) optimisticArchived.delete(id);
      }
      if (locationHostMap.size > 64) {
        const activeLocs = new Set(boardState.notes.map((n) => n.remoteLocationId).filter(Boolean));
        for (const locId of locationHostMap.keys()) {
          if (!activeLocs.has(locId) && locationHostMap.size > 64) locationHostMap.delete(locId);
        }
      }
    }

    let dirty = false;
    for (const note of boardState.notes) {
      if (note.kind !== 'conversation') continue;
      let live = next.byId[note.conversationId];
      if (!live && !String(note.conversationId || '').includes('~')) {
        const mappedId = next.rawUuidToLiveId?.get(note.conversationId);
        if (mappedId && !boardState.notes.some((other) => other !== note && other.conversationId === mappedId)) {
          note.conversationId = mappedId;
          note.id = `conv:${mappedId}`;
          live = next.byId[mappedId];
          dirty = true;
        }
      }
      if (live) {
        const pendingTitle = optimisticTitles.get(note.conversationId);
        const titleLocked = Boolean(pendingTitle && Date.now() - pendingTitle.atMs <= 6500 && live.title !== pendingTitle.title);
        if (live.title && !titleLocked && live.title !== note.title) { note.title = live.title; dirty = true; }
        if (live.projectName && live.projectName !== note.projectName) { note.projectName = live.projectName; dirty = true; }
        if (live.remoteKind && live.remoteKind !== note.remoteKind) { note.remoteKind = live.remoteKind; dirty = true; }
        if (live.remoteLocationId && live.remoteLocationId !== note.remoteLocationId) { note.remoteLocationId = live.remoteLocationId; dirty = true; }
        if (live.remoteHost && live.remoteHost !== note.remoteHost) { note.remoteHost = live.remoteHost; dirty = true; }
        if (live.lastViewedAtMs && live.lastViewedAtMs > (note.lastSeenAtMs || 0) + 1000) {
          note.lastSeenAtMs = live.lastViewedAtMs;
          dirty = true;
        }
      }
      if (next.currentId && next.currentId === note.conversationId) {
        sessionFinishedIds.delete(note.conversationId);
        const liveUpdated = live?.updatedAtMs || 0;
        const prevSeen = note.lastSeenAtMs || 0;
        if (prevSeen === 0 || liveUpdated > prevSeen) {
          note.lastSeenAtMs = Math.max(Date.now(), liveUpdated);
          dirty = true;
        }
      }
    }

    liveSnapshot = next;
    if (dirty) persistState();
    if (!skipRender) renderAll({ fromPoll: true });
  }

  // ---- Drag Conversations Directly onto Minimap / Floating Dock / 2D Board ----

  function parseConvIdFromHref(href) {
    const raw = String(href || '').trim();
    const m = /(?:^|\/)c\/([a-zA-Z0-9][a-zA-Z0-9_~%-]{3,220})(?:[/?#\s]|$)/.exec(raw);
    if (!m) return '';
    try { return decodeURIComponent(m[1]); } catch { return m[1]; }
  }

  function extractConvIdFromDataTransfer(dt) {
    if (!dt) return '';
    try {
      const custom = dt.getData('application/x-ptmod-sb-conv');
      if (custom && /^[a-zA-Z0-9][a-zA-Z0-9_~%-]{3,220}$/.test(custom.trim())) {
        try { return decodeURIComponent(custom.trim()); } catch { return custom.trim(); }
      }
    } catch {}
    for (const type of ['text/uri-list', 'text/plain']) {
      try {
        const val = dt.getData(type);
        const cid = parseConvIdFromHref(val);
        if (cid) return cid;
      } catch {}
    }
    return '';
  }

  function extractConvDragInfo(target, { allowPicker = true } = {}) {
    if (!target || target.nodeType !== 1) return null;
    if (allowPicker) {
      const migCard = target.closest?.('.ptmod-sb-mig-card[data-ptmod-sb-mig-scope][data-ptmod-sb-mig-note]');
      if (migCard) {
        return {
          convId: '',
          title: migCard.getAttribute('data-ptmod-sb-mig-title') || '',
          projectName: '',
          fromPicker: true,
          fromMigrationTray: true,
          migScopeFile: migCard.getAttribute('data-ptmod-sb-mig-scope') || '',
          migNoteId: migCard.getAttribute('data-ptmod-sb-mig-note') || ''
        };
      }
    }
    const pickerItem = allowPicker ? target.closest?.('.ptmod-sb-picker-item[data-ptmod-sb-drag-conv]') : null;
    if (pickerItem) {
      const cid = pickerItem.getAttribute('data-ptmod-sb-drag-conv') || '';
      if (!cid) return null;
      const live = liveSnapshot.byId[cid];
      return {
        convId: cid,
        title: live?.title || pickerItem.querySelector?.('.ptmod-sb-picker-title')?.textContent?.trim() || cid.slice(0, 12),
        projectName: live?.projectName || '',
        fromPicker: true
      };
    }
    if (target.closest?.('[data-ptmod-sticky-board]')) return null;
    if (target.closest?.('[data-testid="conversation-view"], [data-markdown-root], [contenteditable="true"]')) return null;
    const directLink = target.closest?.('a[href^="/c/"]');
    const rowLink = !directLink
      ? target.closest?.('.agy-sidebar-row, [data-cascade-id], [data-conversation-id]')?.querySelector?.('a[href^="/c/"]')
      : null;
    const link = directLink || rowLink;
    const attrNode = target.closest?.('[data-cascade-id], [data-conversation-id]');
    const cid = parseConvIdFromHref(link?.getAttribute?.('href'))
      || attrNode?.getAttribute?.('data-cascade-id')
      || attrNode?.getAttribute?.('data-conversation-id')
      || '';
    if (!cid) return null;
    const live = liveSnapshot.byId[cid];
    const fallbackTitle = (link?.textContent || '').replace(/\s+/g, ' ').trim();
    return {
      convId: cid,
      title: live?.title || fallbackTitle || cid.slice(0, 12),
      projectName: live?.projectName || '',
      fromPicker: false
    };
  }

  function isMinimapVisibleInViewport() {
    const rect = sidebarMount.getBoundingClientRect();
    return rect.height >= 16 && rect.bottom >= 28 && rect.top <= window.innerHeight - 28;
  }

  function positionFloatDropDock() {
    const sidebarBox = sidebarMount.closest?.('aside, nav, [role="navigation"], .bg-sidebar')
      || document.querySelector('[data-testid="sidebar-navigation-items"]')?.closest?.('aside, nav, [role="navigation"], .bg-sidebar');
    const sRect = sidebarBox?.getBoundingClientRect?.();
    const left = sRect && sRect.width > 120 ? Math.max(8, Math.round(sRect.left + 8)) : 10;
    const width = sRect && sRect.width > 120 ? Math.max(180, Math.min(320, Math.round(sRect.width - 16))) : 244;
    floatDropEl.style.left = `${left}px`;
    floatDropEl.style.width = `${width}px`;
  }

  function showFloatDropDock(labelText, { done = false } = {}) {
    if (floatDropFlashTimer) {
      clearTimeout(floatDropFlashTimer);
      floatDropFlashTimer = null;
    }
    applyThemeAttrs();
    positionFloatDropDock();
    floatDropEl.textContent = '';
    floatDropEl.appendChild(svgIcon(done ? 'check' : 'pin', 14));
    floatDropEl.appendChild(el('span', {
      style: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
      text: labelText
    }));
    floatDropEl.classList.toggle('is-done', done);
    floatDropEl.classList.remove('is-over');
    floatDropEl.classList.add('is-visible');
  }

  function hideFloatDropDock() {
    if (floatDropFlashTimer) {
      clearTimeout(floatDropFlashTimer);
      floatDropFlashTimer = null;
    }
    floatDropEl.classList.remove('is-visible', 'is-over', 'is-done');
  }

  function updateMiniDropPreview(canvasEl, x, y, projName = '') {
    let preview = canvasEl.querySelector('.ptmod-sb-mini-drop-preview');
    if (!preview) {
      preview = el('div', { className: 'ptmod-sb-mini-drop-preview' });
      canvasEl.appendChild(preview);
    }
    const colorId = pickColorForProject(projName);
    const colorDef = COLORS.find((c) => c.id === colorId) || COLORS[0];
    preview.style.background = colorDef.dot;
    preview.style.left = `${Math.round(x * 1000) / 10}%`;
    preview.style.top = `${Math.round(y * 1000) / 10}%`;

    let hint = canvasEl.querySelector('.ptmod-sb-mini-drop-hint');
    if (!hint) {
      hint = el('div', { className: 'ptmod-sb-mini-drop-hint', text: t('dropHereMini') });
      canvasEl.appendChild(hint);
    }
  }

  function clearMiniDropPreview() {
    const shell = sidebarMount.querySelector('.ptmod-sb-mini-shell');
    const canvas = sidebarMount.querySelector('.ptmod-sb-mini-canvas');
    shell?.classList.remove('is-drop-over');
    canvas?.classList.remove('is-drop-over');
    canvas?.querySelector('.ptmod-sb-mini-drop-preview')?.remove();
    canvas?.querySelector('.ptmod-sb-mini-drop-hint')?.remove();
  }

  function updateCanvasDropPreview(canvasEl, x, y, titleText = '') {
    let preview = canvasEl.querySelector('.ptmod-sb-canvas-drop-preview');
    if (!preview) {
      preview = el('div', { className: 'ptmod-sb-canvas-drop-preview' });
      canvasEl.appendChild(preview);
    }
    preview.textContent = titleText || t('dropHereMini');
    preview.style.left = `${Math.round(x * 1000) / 10}%`;
    preview.style.top = `${Math.round(y * 1000) / 10}%`;
  }

  function beginConvDragUi(dragInfo) {
    hideTooltip();
    if (dragInfo.fromPicker) {
      const overlayCanvas = overlayEl?.querySelector('.ptmod-sb-canvas');
      overlayCanvas?.classList.add('is-drop-ready');
    } else {
      const shell = sidebarMount.querySelector('.ptmod-sb-mini-shell');
      shell?.classList.add('is-drop-ready');
      if (!isMinimapVisibleInViewport()) {
        showFloatDropDock(t('dropFloatHint'));
      }
    }
  }

  function endConvDragUi({ keepFloatFlash = false } = {}) {
    activeConvDrag = null;
    dragGhostEl.classList.remove('is-visible');
    sidebarMount.querySelector('.ptmod-sb-mini-shell')?.classList.remove('is-drop-ready', 'is-drop-over');
    clearMiniDropPreview();
    if (!keepFloatFlash) hideFloatDropDock();
    const overlayCanvas = overlayEl?.querySelector('.ptmod-sb-canvas');
    if (overlayCanvas) {
      overlayCanvas.classList.remove('is-drop-ready', 'is-drop-over');
      overlayCanvas.querySelector('.ptmod-sb-canvas-drop-preview')?.remove();
    }
  }

  function flashMinimapSuccess() {
    if (miniDropFlashTimer) clearTimeout(miniDropFlashTimer);
    const shell = sidebarMount.querySelector('.ptmod-sb-mini-shell');
    if (!shell) return;
    shell.classList.add('is-drop-success');
    miniDropFlashTimer = setTimeout(() => {
      miniDropFlashTimer = null;
      sidebarMount.querySelector('.ptmod-sb-mini-shell')?.classList.remove('is-drop-success');
    }, 900);
  }

  function completeConvDrop(convId, coords, dragMeta = null, { viaFloatDock = false } = {}) {
    if (!convId) return;
    const opts = {
      ...(coords ? { x: coords.x, y: coords.y } : {}),
      ...(dragMeta?.title ? { title: dragMeta.title } : {}),
      ...(dragMeta?.projectName ? { projectName: dragMeta.projectName } : {})
    };
    const res = addConversationNote(convId, opts);
    const label = String(res?.note?.title || dragMeta?.title || convId.slice(0, 12)).slice(0, 32);
    const msg = res?.moved ? t('droppedMoved', label) : t('droppedPinned', label);

    if (viaFloatDock) {
      showFloatDropDock(msg, { done: true });
      floatDropFlashTimer = setTimeout(() => {
        floatDropFlashTimer = null;
        floatDropEl.classList.remove('is-visible', 'is-over', 'is-done');
      }, 1300);
    } else if (isOverlayOpen) {
      showToast({ kind: 'info', message: msg, durationMs: 2200 });
    } else {
      flashMinimapSuccess();
    }
  }

  let cancelOverlayDrawerDrag = null;

  function cancelPointerDrag() {
    if (typeof cancelActiveMarquee === 'function') {
      const mfn = cancelActiveMarquee;
      cancelActiveMarquee = null;
      try { mfn(); } catch {}
    }
    if (typeof cancelOverlayDrawerDrag === 'function') {
      const fn = cancelOverlayDrawerDrag;
      cancelOverlayDrawerDrag = null;
      try { fn(); } catch {}
    }
    if (!pendingPtrDrag) return;
    const wasStarted = pendingPtrDrag.started;
    pendingPtrDrag = null;
    window.removeEventListener('pointermove', onPtrDragMove, true);
    window.removeEventListener('pointerup', onPtrDragUp, true);
    window.removeEventListener('pointercancel', onPtrDragCancel, true);
    if (wasStarted) {
      endConvDragUi();
      renderAll();
    }
  }

  function pointInRect(x, y, rect) {
    return Boolean(rect && rect.width > 0 && rect.height > 0 && x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom);
  }

  function attachOverlayDrawerDrag(node, dragMeta) {
    node.addEventListener('pointerdown', (e) => {
      if (disposed || e.button !== 0 || (e.pointerType && e.pointerType !== 'mouse')) return;
      const btnAncestor = e.target?.closest?.('button, input, textarea');
      if (btnAncestor && btnAncestor !== node) return;

      const startX = e.clientX;
      const startY = e.clientY;
      let started = false;

      const onMove = (ev) => {
        const dx = ev.clientX - startX;
        const dy = ev.clientY - startY;
        if (!started) {
          if (Math.hypot(dx, dy) < 6) return;
          started = true;
          activeConvDrag = { ...dragMeta, fromPicker: true, mode: 'pointer' };
          try { window.getSelection?.()?.removeAllRanges?.(); } catch {}
          applyThemeAttrs();
          dragGhostEl.textContent = '';
          dragGhostEl.appendChild(svgIcon(dragMeta.fromMigrationTray ? 'terminal' : 'pin', 12));
          dragGhostEl.appendChild(el('span', { text: String(dragMeta.title || '').slice(0, 32) }));
          dragGhostEl.classList.add('is-visible');
          beginConvDragUi(activeConvDrag);
        }
        ev.preventDefault();
        dragGhostEl.style.left = `${Math.round(ev.clientX + 12)}px`;
        dragGhostEl.style.top = `${Math.round(ev.clientY + 12)}px`;

        const overlayCanvas = overlayEl?.querySelector('.ptmod-sb-canvas');
        const rect = overlayCanvas?.getBoundingClientRect?.();
        if (rect && pointInRect(ev.clientX, ev.clientY, rect)) {
          overlayCanvas.classList.add('is-drop-over');
          const x = clamp((ev.clientX - rect.left) / rect.width, 0.08, 0.92, 0.5);
          const y = clamp((ev.clientY - rect.top) / rect.height, 0.10, 0.90, 0.5);
          updateCanvasDropPreview(overlayCanvas, x, y, dragMeta.title || t('dropHereMini'));
        } else if (overlayCanvas) {
          overlayCanvas.classList.remove('is-drop-over');
          overlayCanvas.querySelector('.ptmod-sb-canvas-drop-preview')?.remove();
        }
      };

      const cleanup = () => {
        if (cancelOverlayDrawerDrag === onCancel) cancelOverlayDrawerDrag = null;
        window.removeEventListener('pointermove', onMove, true);
        window.removeEventListener('pointerup', onUp, true);
        window.removeEventListener('pointercancel', onCancel, true);
      };

      const onCancel = () => {
        cleanup();
        if (started) {
          endConvDragUi();
          if (!disposed) renderAll();
        }
      };

      const onUp = (ev) => {
        cleanup();
        if (!started) return;
        suppressClickUntilMs = Date.now() + 280;
        const overlayCanvas = overlayEl?.querySelector('.ptmod-sb-canvas');
        const rect = overlayCanvas?.getBoundingClientRect?.();
        if (rect && pointInRect(ev.clientX, ev.clientY, rect)) {
          const coords = {
            x: clamp((ev.clientX - rect.left) / rect.width, 0.08, 0.92, 0.5),
            y: clamp((ev.clientY - rect.top) / rect.height, 0.10, 0.90, 0.5)
          };
          endConvDragUi();
          if (dragMeta.fromMigrationTray && dragMeta.migScopeFile && dragMeta.migNoteId) {
            migrateSingleLegacyNote(dragMeta.migScopeFile, dragMeta.migNoteId, coords);
          } else if (dragMeta.convId) {
            completeConvDrop(dragMeta.convId, coords, dragMeta);
          }
        } else {
          endConvDragUi();
          renderAll();
        }
      };

      if (typeof cancelOverlayDrawerDrag === 'function') {
        try { cancelOverlayDrawerDrag(); } catch {}
      }
      cancelOverlayDrawerDrag = onCancel;
      window.addEventListener('pointermove', onMove, true);
      window.addEventListener('pointerup', onUp, true);
      window.addEventListener('pointercancel', onCancel, true);
    });
  }

  function onPtrDragMove(e) {
    if (disposed || !pendingPtrDrag) return;
    const dx = e.clientX - pendingPtrDrag.startX;
    const dy = e.clientY - pendingPtrDrag.startY;
    if (!pendingPtrDrag.started) {
      if (Math.hypot(dx, dy) < 9) return;
      pendingPtrDrag.started = true;
      activeConvDrag = { ...pendingPtrDrag.info, mode: 'pointer' };
      try { window.getSelection?.()?.removeAllRanges?.(); } catch {}
      applyThemeAttrs();
      dragGhostEl.textContent = '';
      dragGhostEl.appendChild(svgIcon('pin', 12));
      dragGhostEl.appendChild(el('span', { text: pendingPtrDrag.info.title.slice(0, 32) }));
      dragGhostEl.classList.add('is-visible');
      beginConvDragUi(activeConvDrag);
    }

    e.preventDefault();
    dragGhostEl.style.left = `${Math.round(e.clientX + 12)}px`;
    dragGhostEl.style.top = `${Math.round(e.clientY + 12)}px`;

    const shell = sidebarMount.querySelector('.ptmod-sb-mini-shell');
    const miniCanvas = sidebarMount.querySelector('.ptmod-sb-mini-canvas');
    const miniRect = miniCanvas?.getBoundingClientRect?.();
    const shellRect = shell?.getBoundingClientRect?.();
    const floatVisible = floatDropEl.classList.contains('is-visible') && !floatDropEl.classList.contains('is-done');
    const floatRect = floatVisible ? floatDropEl.getBoundingClientRect() : null;

    if (miniRect && pointInRect(e.clientX, e.clientY, miniRect)) {
      shell?.classList.add('is-drop-over');
      miniCanvas.classList.add('is-drop-over');
      const x = clamp((e.clientX - miniRect.left) / miniRect.width, 0.08, 0.92, 0.5);
      const y = clamp((e.clientY - miniRect.top) / miniRect.height, 0.10, 0.90, 0.5);
      updateMiniDropPreview(miniCanvas, x, y, pendingPtrDrag.info.projectName);
      floatDropEl.classList.remove('is-over');
    } else if (shellRect && pointInRect(e.clientX, e.clientY, shellRect)) {
      clearMiniDropPreview();
      shell.classList.add('is-drop-over');
      floatDropEl.classList.remove('is-over');
    } else if (floatRect && pointInRect(e.clientX, e.clientY, floatRect)) {
      clearMiniDropPreview();
      floatDropEl.classList.add('is-over');
    } else {
      clearMiniDropPreview();
      floatDropEl.classList.remove('is-over');
    }
  }

  function onPtrDragUp(e) {
    if (!pendingPtrDrag) return;
    const state = pendingPtrDrag;
    pendingPtrDrag = null;
    window.removeEventListener('pointermove', onPtrDragMove, true);
    window.removeEventListener('pointerup', onPtrDragUp, true);
    window.removeEventListener('pointercancel', onPtrDragCancel, true);

    if (!state.started) return;

    suppressClickUntilMs = Date.now() + 280;
    const miniCanvas = sidebarMount.querySelector('.ptmod-sb-mini-canvas');
    const miniRect = miniCanvas?.getBoundingClientRect?.();
    const shellRect = sidebarMount.querySelector('.ptmod-sb-mini-shell')?.getBoundingClientRect?.();
    const floatVisible = floatDropEl.classList.contains('is-visible') && !floatDropEl.classList.contains('is-done');
    const floatRect = floatVisible ? floatDropEl.getBoundingClientRect() : null;

    if (miniRect && pointInRect(e.clientX, e.clientY, miniRect)) {
      const coords = {
        x: clamp((e.clientX - miniRect.left) / miniRect.width, 0.08, 0.92, 0.5),
        y: clamp((e.clientY - miniRect.top) / miniRect.height, 0.10, 0.90, 0.5)
      };
      endConvDragUi();
      completeConvDrop(state.info.convId, coords, state.info);
    } else if (shellRect && pointInRect(e.clientX, e.clientY, shellRect)) {
      endConvDragUi();
      completeConvDrop(state.info.convId, null, state.info);
    } else if (floatRect && pointInRect(e.clientX, e.clientY, floatRect)) {
      endConvDragUi({ keepFloatFlash: true });
      completeConvDrop(state.info.convId, null, state.info, { viaFloatDock: true });
    } else {
      endConvDragUi();
      renderAll();
    }
  }

  function onPtrDragCancel() {
    cancelPointerDrag();
  }

  function onSidebarPointerDown(e) {
    if (disposed || isOverlayOpen || resizingMinimap || draggingState) return;
    if (e.button !== 0 || (e.pointerType && e.pointerType !== 'mouse')) return;
    if (e.target?.closest?.('button, input, textarea, [role="menuitem"], [data-ptmod-sticky-board]')) return;
    const info = extractConvDragInfo(e.target, { allowPicker: false });
    if (!info) return;
    cancelPointerDrag();
    pendingPtrDrag = { info, startX: e.clientX, startY: e.clientY, started: false };
    window.addEventListener('pointermove', onPtrDragMove, true);
    window.addEventListener('pointerup', onPtrDragUp, true);
    window.addEventListener('pointercancel', onPtrDragCancel, true);
  }

  function onSuppressStrayClick(e) {
    if (Date.now() <= suppressClickUntilMs) {
      e.preventDefault();
      e.stopPropagation();
    }
  }

  function onDocDragStart(e) {
    if (disposed) return;
    cancelPointerDrag();
    const info = extractConvDragInfo(e.target, { allowPicker: true });
    if (!info) return;
    activeConvDrag = { ...info, mode: 'html5' };
    try {
      e.dataTransfer?.setData('application/x-ptmod-sb-conv', info.convId || info.migNoteId || '');
      if (e.dataTransfer) e.dataTransfer.effectAllowed = 'copyMove';
    } catch {}
    beginConvDragUi(activeConvDrag);
  }

  function onDocDragEnd() {
    if (!activeConvDrag) return;
    endConvDragUi();
    renderAll();
  }

  function onSidebarDragOver(e) {
    if (disposed) return;
    const convId = activeConvDrag?.convId || extractConvIdFromDataTransfer(e.dataTransfer);
    if (!convId || activeConvDrag?.fromPicker) return;
    e.preventDefault();
    e.stopPropagation();
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
    const shell = sidebarMount.querySelector('.ptmod-sb-mini-shell');
    const miniCanvas = sidebarMount.querySelector('.ptmod-sb-mini-canvas');
    shell?.classList.add('is-drop-over');
    if (miniCanvas) {
      const rect = miniCanvas.getBoundingClientRect();
      if (pointInRect(e.clientX, e.clientY, rect)) {
        miniCanvas.classList.add('is-drop-over');
        const x = clamp((e.clientX - rect.left) / rect.width, 0.08, 0.92, 0.5);
        const y = clamp((e.clientY - rect.top) / rect.height, 0.10, 0.90, 0.5);
        updateMiniDropPreview(miniCanvas, x, y, activeConvDrag?.projectName || liveSnapshot.byId[convId]?.projectName || '');
      } else {
        miniCanvas.classList.remove('is-drop-over');
        miniCanvas.querySelector('.ptmod-sb-mini-drop-preview')?.remove();
        miniCanvas.querySelector('.ptmod-sb-mini-drop-hint')?.remove();
      }
    }
  }

  function onSidebarDragLeave(e) {
    if (e.relatedTarget && sidebarMount.contains(e.relatedTarget)) return;
    clearMiniDropPreview();
  }

  function onSidebarDrop(e) {
    if (disposed) return;
    const dragMeta = activeConvDrag;
    const convId = dragMeta?.convId || extractConvIdFromDataTransfer(e.dataTransfer);
    if (!convId || dragMeta?.fromPicker) return;
    e.preventDefault();
    e.stopPropagation();
    const miniCanvas = sidebarMount.querySelector('.ptmod-sb-mini-canvas');
    const rect = miniCanvas?.getBoundingClientRect?.();
    const coords = (rect && pointInRect(e.clientX, e.clientY, rect))
      ? {
          x: clamp((e.clientX - rect.left) / rect.width, 0.08, 0.92, 0.5),
          y: clamp((e.clientY - rect.top) / rect.height, 0.10, 0.90, 0.5)
        }
      : null;
    endConvDragUi();
    completeConvDrop(convId, coords, dragMeta);
  }

  function onFloatDragOver(e) {
    if (disposed) return;
    const convId = activeConvDrag?.convId || extractConvIdFromDataTransfer(e.dataTransfer);
    if (!convId || activeConvDrag?.fromPicker) return;
    e.preventDefault();
    e.stopPropagation();
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
    floatDropEl.classList.add('is-over');
  }

  function onFloatDragLeave(e) {
    if (e.relatedTarget && floatDropEl.contains(e.relatedTarget)) return;
    floatDropEl.classList.remove('is-over');
  }

  function onFloatDrop(e) {
    if (disposed) return;
    const dragMeta = activeConvDrag;
    const convId = dragMeta?.convId || extractConvIdFromDataTransfer(e.dataTransfer);
    if (!convId || dragMeta?.fromPicker) return;
    e.preventDefault();
    e.stopPropagation();
    endConvDragUi({ keepFloatFlash: true });
    completeConvDrop(convId, null, dragMeta, { viaFloatDock: true });
  }

  document.addEventListener('dragstart', onDocDragStart, true);
  document.addEventListener('dragend', onDocDragEnd, true);
  document.addEventListener('pointerdown', onSidebarPointerDown, true);
  document.addEventListener('click', onSuppressStrayClick, true);
  window.addEventListener('blur', onPtrDragCancel);
  sidebarMount.addEventListener('dragover', onSidebarDragOver);
  sidebarMount.addEventListener('dragleave', onSidebarDragLeave);
  sidebarMount.addEventListener('drop', onSidebarDrop);
  floatDropEl.addEventListener('dragover', onFloatDragOver);
  floatDropEl.addEventListener('dragleave', onFloatDragLeave);
  floatDropEl.addEventListener('drop', onFloatDrop);

  // ---- Keyboard Shortcut (Alt+B / Esc) ----

  function onKeyDown(e) {
    if (disposed) return;
    if (e.key === 'Escape' && (pendingPtrDrag?.started || activeConvDrag)) {
      cancelPointerDrag();
      endConvDragUi();
      renderAll();
      return;
    }
    if (e.key === 'Escape' && isOverlayOpen) {
      if (editingNoteId || editingGuideKey || colorMenuNoteId || tagMenuNoteId || confirmArchiveNoteId || isTidyMenuOpen || batchMenuMode) {
        editingNoteId = '';
        editingGuideKey = '';
        colorMenuNoteId = '';
        tagMenuNoteId = '';
        addingCustomTag = false;
        draftCustomTagEmoji = '';
        draftCustomTagLabel = '';
        batchMenuMode = '';
        batchAddingCustomTag = false;
        batchDraftCustomTagLabel = '';
        isTidyMenuOpen = false;
        clearConfirmArchive();
        renderOverlay();
      } else if (selectedNoteIds.size > 0) {
        selectedNoteIds.clear();
        renderOverlay();
      } else {
        closeOverlay();
      }
      return;
    }
    if (isOverlayOpen && (e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && String(e.key || '').toLowerCase() === 'z') {
      const tag = document.activeElement?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || document.activeElement?.isContentEditable) return;
      if (tidyUndoStack.length > 0) {
        e.preventDefault();
        e.stopPropagation();
        undoTidyLayout();
      }
      return;
    }
    if (e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && e.code === 'KeyB') {
      const tag = document.activeElement?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || document.activeElement?.isContentEditable) return;
      e.preventDefault();
      if (isOverlayOpen) closeOverlay();
      else openOverlay();
    }
  }

  window.addEventListener('keydown', onKeyDown, true);

  // Fast reactive sampling when user types, pastes, or clears the active composer
  let composerInputTimer = null;
  function onComposerActivity(e) {
    if (disposed) return;
    const target = e.target;
    if (!target || target.closest?.('[data-ptmod-sticky-board]')) return;
    if (!target.closest?.('[data-testid="agent-input-box"], [aria-label="Message input"], [data-agy-original-aria-label="Message input"]')) return;
    if (composerInputTimer) clearTimeout(composerInputTimer);
    composerInputTimer = setTimeout(() => {
      composerInputTimer = null;
      sampleActiveComposerDraft(getCurrentConversationId());
      renderAll({ fromPoll: true });
    }, 120);
  }
  document.addEventListener('input', onComposerActivity, true);
  document.addEventListener('keyup', onComposerActivity, true);
  document.addEventListener('paste', onComposerActivity, true);

  // ---- Throttled DOM / Store Subscriptions ----

  let mutTimer = null;
  const observer = new MutationObserver(() => {
    if (disposed || mutTimer || resizingMinimap) return;
    mutTimer = setTimeout(() => {
      mutTimer = null;
      ensureSidebarMounted();
      applyThemeAttrs();
    }, 220);
  });
  observer.observe(document.documentElement, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ['class', 'data-theme', 'data-agy-theme', 'style', 'lang']
  });

  const colorSchemeMql = window.matchMedia?.('(prefers-color-scheme: dark)') || null;
  const onColorSchemeChange = () => {
    if (disposed) return;
    applyThemeAttrs();
    renderAll();
  };
  try { colorSchemeMql?.addEventListener?.('change', onColorSchemeChange); } catch {}

  let storeUnsub = null;
  let storeDebounce = null;
  function trySubscribeStore() {
    if (storeUnsub || disposed) return;
    try {
      const sub = globalThis.__agyNativeAdapter?.subscribeStore;
      if (typeof sub === 'function') {
        storeUnsub = sub(() => {
          if (storeDebounce) return;
          storeDebounce = setTimeout(() => {
            storeDebounce = null;
            refreshLiveState();
          }, 260);
        });
        return;
      }
      const s = getStore();
      if (typeof s?.subscribe === 'function') {
        storeUnsub = s.subscribe(() => {
          if (storeDebounce) return;
          storeDebounce = setTimeout(() => {
            storeDebounce = null;
            refreshLiveState();
          }, 260);
        });
      }
    } catch {}
  }

  const pollTimer = setInterval(() => {
    if (disposed) return;
    trySubscribeStore();
    refreshLiveState();
  }, 1200);

  function disposeInstance() {
    if (disposed) return;
    disposed = true;
    clearInterval(pollTimer);
    if (mutTimer) clearTimeout(mutTimer);
    if (storeDebounce) clearTimeout(storeDebounce);
    if (saveDebounceTimer) clearTimeout(saveDebounceTimer);
    if (saveRetryTimer) clearTimeout(saveRetryTimer);
    if (composerInputTimer) clearTimeout(composerInputTimer);
    if (floatDropFlashTimer) clearTimeout(floatDropFlashTimer);
    if (miniDropFlashTimer) clearTimeout(miniDropFlashTimer);
    cancelPointerDrag();
    endConvDragUi();
    clearConfirmArchive();
    clearToast();
    try { storeUnsub?.(); } catch {}
    try { observer.disconnect(); } catch {}
    try { colorSchemeMql?.removeEventListener?.('change', onColorSchemeChange); } catch {}
    window.removeEventListener('keydown', onKeyDown, true);
    window.removeEventListener('blur', onPtrDragCancel);
    document.removeEventListener('dragstart', onDocDragStart, true);
    document.removeEventListener('dragend', onDocDragEnd, true);
    document.removeEventListener('pointerdown', onSidebarPointerDown, true);
    document.removeEventListener('click', onSuppressStrayClick, true);
    document.removeEventListener('input', onComposerActivity, true);
    document.removeEventListener('keyup', onComposerActivity, true);
    document.removeEventListener('paste', onComposerActivity, true);
    sidebarMount.remove();
    tooltipEl.remove();
    floatDropEl.remove();
    dragGhostEl.remove();
    if (overlayEl) overlayEl.remove();
    styleEl.remove();
    for (const entry of rpcPending.values()) clearTimeout(entry.timer);
    rpcPending.clear();
    prevStatusById.clear();
    activeRunMetaById.clear();
    sessionFinishedIds.clear();
    optimisticTitles.clear();
    optimisticArchived.clear();
    draftByConvId.clear();
    locationHostMap.clear();
    selectedNoteIds.clear();
    tidyUndoStack.length = 0;
  }

  // Initial mount & state sync (atomic: roll back all DOM/timers/listeners on unexpected error)
  try {
    if (adoptedUnsavedState) {
      boardState = normalizeState(adoptedUnsavedState);
    }
    trySubscribeStore();
    refreshLiveState();
    if (adoptedUnsavedState) {
      persistState({ immediate: true });
    }
    if (wasOverlayOpenBeforeHotReload) {
      setTimeout(() => {
        if (!disposed && !isOverlayOpen) openOverlay();
      }, 90);
    }
    void sendHostRpc('board.load').then((res) => {
      if (disposed || !res?.ok || !res.state) return;
      const diskUpdated = Number(res.state.updatedAtMs || 0);
      const hasUnsavedLocal = boardState.updatedAtMs > lastConfirmedSaveAtMs;
      if (!hasUnsavedLocal && diskUpdated > (boardState.updatedAtMs || 0)) {
        boardState = normalizeState(res.state);
        if (diskUpdated > lastConfirmedSaveAtMs) lastConfirmedSaveAtMs = diskUpdated;
        renderAll({ fromPoll: true });
      }
    });
    if (SCOPE.kind === 'local') {
      void sendHostRpc('board.listLegacyScopes').then((res) => {
        if (disposed || !res?.ok || !Array.isArray(res.scopes)) return;
        legacyScopes = res.scopes;
        renderAll();
      });
    }
  } catch (err) {
    disposeInstance();
    throw err;
  }

  // ---- Public Controller ----

  globalThis.__ptmodStickyBoard = {
    version: VERSION,
    buildHash: BUILD_HASH,
    sessionId: SESSION_ID,
    scopeKey: SCOPE.scopeKey,
    get active() { return !disposed; },
    getPendingState() {
      if (boardState.updatedAtMs > lastConfirmedSaveAtMs) {
        return {
          scopeKey: SCOPE.scopeKey,
          updatedAtMs: boardState.updatedAtMs,
          state: boardState
        };
      }
      return null;
    },
    open: (id) => openOverlay(id),
    close: () => closeOverlay(),
    toggle: () => (isOverlayOpen ? closeOverlay() : openOverlay()),
    refresh: () => refreshLiveState(),
    pickColorForProject,
    receive: receiveHostReply,
    syncState(nextState) {
      if (disposed || !nextState) return;
      if ((nextState.updatedAtMs || 0) > (boardState.updatedAtMs || 0)) {
        boardState = normalizeState(nextState);
        lastConfirmedSaveAtMs = Math.max(lastConfirmedSaveAtMs, boardState.updatedAtMs);
        renderAll({ fromPoll: true });
      }
    },
    syncUpdateState(nextUpdateState) {
      if (disposed || !nextUpdateState || typeof nextUpdateState !== 'object') return;
      updateState = nextUpdateState;
      renderAll();
    },
    dispose: disposeInstance
  };
})();
