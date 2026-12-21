import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createScopedBoardStoreManager, defaultDataDir } from '../../lib/store.mjs';
import { startStickyBoardHost } from '../../lib/cdp-host.mjs';
import { createUpdateManager } from '../../lib/updater.mjs';

const rootDir = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const readVersion = () => {
  try {
    const pkg = JSON.parse(readFileSync(join(rootDir, 'plugin.json'), 'utf8'));
    if (pkg?.version) return String(pkg.version);
  } catch {}
  return '0.3.3';
};

const log = (msg) => console.log(`[sticky-board] ${new Date().toISOString()} ${msg}`);
const dataDir = process.env.PTMOD_STICKY_BOARD_DATA_DIR || defaultDataDir();
const storeManager = createScopedBoardStoreManager(dataDir);

let host = null;
let restartingForUpdate = false;

const updateManager = createUpdateManager({
  dataDir,
  targetDir: rootDir,
  getVersion: readVersion,
  onLog: log,
  onStateChange: (state) => {
    host?.broadcastUpdateState?.(state);
  },
  onInstalled: (newVersion) => {
    if (restartingForUpdate) return;
    restartingForUpdate = true;
    log(`Installed v${newVersion}; restarting sidecar so Antigravity loads the new version...`);
    setTimeout(async () => {
      try { updateManager.stop(); } catch {}
      try { await host?.stop({ disposeUi: false }); } catch {}
      process.exit(0);
    }, 450);
  }
});

host = startStickyBoardHost({
  storeManager,
  updateManager,
  version: readVersion(),
  getVersion: readVersion,
  onLog: log
});

updateManager.startSchedule({ initialDelayMs: 10_000 });

const shutdown = async (signal) => {
  console.log(`[sticky-board] Received ${signal}, cleaning up...`);
  try { updateManager.stop(); } catch {}
  try {
    await host.stop({ disposeUi: true });
  } catch {}
  process.exit(0);
};

process.on('SIGINT', () => { void shutdown('SIGINT'); });
process.on('SIGTERM', () => { void shutdown('SIGTERM'); });

const keepAlive = setInterval(() => {}, 60_000);
process.on('exit', () => clearInterval(keepAlive));

console.log(`[sticky-board] Sidecar running (v${readVersion()}), dataDir: ${dataDir}`);
