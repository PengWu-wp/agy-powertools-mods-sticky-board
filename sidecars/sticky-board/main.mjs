import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createScopedBoardStoreManager, defaultDataDir } from '../../lib/store.mjs';
import { startStickyBoardHost } from '../../lib/cdp-host.mjs';

const rootDir = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const readVersion = () => {
  try {
    const pkg = JSON.parse(readFileSync(join(rootDir, 'plugin.json'), 'utf8'));
    if (pkg?.version) return String(pkg.version);
  } catch {}
  return '0.2.4';
};

const dataDir = process.env.PTMOD_STICKY_BOARD_DATA_DIR || defaultDataDir();
const storeManager = createScopedBoardStoreManager(dataDir);

const host = startStickyBoardHost({
  storeManager,
  version: readVersion(),
  getVersion: readVersion,
  onLog: (msg) => console.log(`[sticky-board] ${new Date().toISOString()} ${msg}`)
});

const shutdown = async (signal) => {
  console.log(`[sticky-board] Received ${signal}, cleaning up...`);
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
