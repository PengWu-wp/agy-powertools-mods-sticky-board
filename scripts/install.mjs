import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveDevToolsPortFile } from '../lib/cdp-host.mjs';

const PLUGIN_ID = 'agy-powertools-mods-sticky-board';
const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const homeIdx = args.indexOf('--home');
const home = homeIdx >= 0 && args[homeIdx + 1] ? resolve(args[homeIdx + 1]) : homedir();
const asJson = args.includes('--json');

const manifestPath = join(rootDir, 'plugin.json');
if (!existsSync(manifestPath)) {
  console.error('Missing plugin.json in project root.');
  process.exit(1);
}
const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
if (manifest.name !== PLUGIN_ID) {
  console.error(`Unexpected plugin name: ${manifest.name}`);
  process.exit(1);
}

const targetDir = join(home, '.gemini', 'config', 'plugins', PLUGIN_ID);
const dataDir = join(home, '.gemini', 'antigravity', 'plugin_data', PLUGIN_ID);
const powertoolsDir = join(home, '.gemini', 'config', 'plugins', 'agy-powertools');
const portFile = resolveDevToolsPortFile({ home });

const filesToCopy = [
  'plugin.json',
  'package.json',
  'LICENSE',
  'README.md',
  'README_EN.md',
  'install.sh',
  'uninstall.sh',
  'install.ps1',
  'uninstall.ps1',
  'docs/INSTALL_AGENT.md',
  'lib/store.mjs',
  'lib/cdp-host.mjs',
  'lib/updater.mjs',
  'lib/renderer.js',
  'scripts/install.mjs',
  'scripts/uninstall.mjs',
  'scripts/build-release-bundle.mjs',
  'sidecars/sticky-board/sidecar.json',
  'sidecars/sticky-board/main.mjs'
];

for (const rel of filesToCopy) {
  const src = join(rootDir, rel);
  if (!existsSync(src)) continue;
  const dst = join(targetDir, rel);
  mkdirSync(dirname(dst), { recursive: true });
  copyFileSync(src, dst);
}

if (process.platform !== 'win32') {
  for (const sh of ['install.sh', 'uninstall.sh']) {
    const p = join(targetDir, sh);
    if (existsSync(p)) {
      try { chmodSync(p, 0o755); } catch {}
    }
  }
}

const installMeta = {
  pluginId: PLUGIN_ID,
  version: String(manifest.version || '0.2.0'),
  installedAt: new Date().toISOString(),
  nodeVersion: process.versions.node,
  platform: process.platform
};
writeFileSync(join(targetDir, '.sticky-board-install.json'), JSON.stringify(installMeta, null, 2) + '\n', 'utf8');

const result = {
  ok: true,
  ...installMeta,
  targetDir,
  boardDataFile: join(dataDir, 'board.json'),
  powertoolsDetected: existsSync(powertoolsDir),
  devToolsPortDetected: existsSync(portFile),
  sidecarLogFile: join(home, '.gemini', 'antigravity', 'sidecar_data', PLUGIN_ID, 'sticky-board', 'logs', 'sidecar.log')
};

if (asJson) {
  console.log(JSON.stringify(result, null, 2));
} else {
  console.log(`Installed ${PLUGIN_ID} v${result.version}`);
  console.log(`Plugin directory: ${result.targetDir}`);
  console.log(`Board data file:  ${result.boardDataFile}`);
  if (!result.powertoolsDetected && !result.devToolsPortDetected) {
    console.log('Note: Agy Powertools / DevToolsActivePort was not detected yet.');
    console.log('Install Agy Powertools (or launch Antigravity with --remote-debugging-port=0) so Sticky Board can attach to the sidebar.');
  } else {
    console.log('Antigravity will auto-start the Sticky Board sidecar (usually within 2-3 seconds; if not visible, check Customizations or restart Antigravity after your current task).');
  }
}
