import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildReleaseBundle } from '../lib/updater.mjs';

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const outIdx = args.indexOf('--out-dir');
const outDir = outIdx >= 0 && args[outIdx + 1] ? resolve(args[outIdx + 1]) : join(rootDir, 'dist');
const asJson = args.includes('--json');

const built = buildReleaseBundle({ rootDir });
mkdirSync(outDir, { recursive: true });

const bundlePath = join(outDir, built.bundleFilename);
const checksumPath = join(outDir, built.checksumFilename);
writeFileSync(bundlePath, built.gzBytes);
writeFileSync(checksumPath, built.checksumText, 'utf8');

const summary = {
  ok: true,
  version: built.version,
  fileCount: built.fileCount,
  bytes: built.gzBytes.length,
  sha256: built.sha256,
  bundlePath,
  checksumPath
};

if (asJson) {
  console.log(JSON.stringify(summary, null, 2));
} else {
  console.log(`Built ${built.bundleFilename} (${built.gzBytes.length} bytes, ${built.fileCount} files)`);
  console.log(`SHA-256: ${built.sha256}`);
  console.log(`Bundle:   ${bundlePath}`);
  console.log(`Checksum: ${checksumPath}`);
}
