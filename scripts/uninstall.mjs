import { existsSync, rmSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

const PLUGIN_ID = 'agy-powertools-mods-sticky-board';
const args = process.argv.slice(2);
const homeIdx = args.indexOf('--home');
const home = homeIdx >= 0 && args[homeIdx + 1] ? resolve(args[homeIdx + 1]) : homedir();
const purgeData = args.includes('--purge-data');
const asJson = args.includes('--json');

const targetDir = join(home, '.gemini', 'config', 'plugins', PLUGIN_ID);
const dataDir = join(home, '.gemini', 'antigravity', 'plugin_data', PLUGIN_ID);

let removedPlugin = false;
let removedData = false;

if (existsSync(targetDir)) {
  rmSync(targetDir, { recursive: true, force: true });
  removedPlugin = true;
}

if (purgeData && existsSync(dataDir)) {
  rmSync(dataDir, { recursive: true, force: true });
  removedData = true;
}

const result = {
  ok: true,
  pluginId: PLUGIN_ID,
  removedPlugin,
  removedData,
  keptDataDir: !removedData && existsSync(dataDir) ? dataDir : null
};

if (asJson) {
  console.log(JSON.stringify(result, null, 2));
} else {
  console.log(removedPlugin ? `Removed plugin directory: ${targetDir}` : `Plugin directory not found: ${targetDir}`);
  if (removedData) {
    console.log(`Removed board data directory: ${dataDir}`);
  } else if (existsSync(dataDir)) {
    console.log(`Kept your sticky-board data at: ${dataDir} (pass --purge-data to remove it too).`);
  }
}
