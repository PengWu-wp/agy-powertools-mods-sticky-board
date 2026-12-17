import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import {
  PLUGIN_ID,
  REPO_NAME,
  REPO_OWNER,
  buildReleaseBundle,
  bundleFilenameForVersion,
  checkForUpdates,
  checksumFilenameForVersion,
  compareVersions,
  createUpdateManager,
  decodeAndVerifyBundle,
  installVerifiedBundle,
  isAllowedApiUrl,
  isAllowedDownloadUrl,
  isStableVersion,
  sha256Hex
} from '../lib/updater.mjs';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

function makeTempDir(prefix) {
  return mkdtempSync(join(tmpdir(), prefix));
}

function makeFakeResponse({ status = 200, headers = {}, body = '', url = '' } = {}) {
  const buf = Buffer.isBuffer(body) ? body : Buffer.from(String(body), 'utf8');
  return {
    status,
    ok: status >= 200 && status < 300,
    redirected: false,
    url,
    headers: {
      get(name) {
        const lower = name.toLowerCase();
        for (const [k, v] of Object.entries(headers)) {
          if (k.toLowerCase() === lower) return String(v);
        }
        return null;
      }
    },
    arrayBuffer: async () => buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength),
    text: async () => buf.toString('utf8'),
    body: { cancel: async () => {} }
  };
}

test('compareVersions & isStableVersion handle semver ordering and invalid inputs strictly', () => {
  assert.equal(compareVersions('0.2.8', '0.2.7'), 1);
  assert.equal(compareVersions('0.2.10', '0.2.9'), 1);
  assert.equal(compareVersions('v0.2.8', '0.2.8'), 0);
  assert.equal(compareVersions('0.2.8-beta.1', '0.2.8'), -1);
  assert.equal(compareVersions('1.0.0', '0.9.99'), 1);
  assert.equal(compareVersions('not-a-version', '0.2.8'), null);
  assert.equal(isStableVersion('0.2.8'), true);
  assert.equal(isStableVersion('v0.2.8'), true);
  assert.equal(isStableVersion('0.2.8-beta.1'), false);
  assert.equal(isStableVersion('0.2.8+meta'), false);
});

test('URL allowlists restrict API and release downloads strictly to verified GitHub HTTPS hosts', () => {
  assert.equal(isAllowedApiUrl(`https://api.github.com/repos/${REPO_OWNER}/${REPO_NAME}/releases/latest`), true);
  assert.equal(isAllowedApiUrl(`http://api.github.com/repos/${REPO_OWNER}/${REPO_NAME}/releases/latest`), false);
  assert.equal(isAllowedApiUrl(`https://api.github.com/repos/other/${REPO_NAME}/releases/latest`), false);
  assert.equal(isAllowedApiUrl(`https://api.github.com/repos/${REPO_OWNER}/${REPO_NAME}/releases/latest?foo=1`), false);

  assert.equal(isAllowedDownloadUrl(`https://github.com/${REPO_OWNER}/${REPO_NAME}/releases/download/v0.2.8/sticky-board-v0.2.8.bundle.json.gz`), true);
  assert.equal(isAllowedDownloadUrl('https://release-assets.githubusercontent.com/github-production-release-asset/123'), true);
  assert.equal(isAllowedDownloadUrl(`http://github.com/${REPO_OWNER}/${REPO_NAME}/releases/download/v0.2.8/x`), false);
  assert.equal(isAllowedDownloadUrl('https://evil.example.com/releases/download/v0.2.8/x'), false);
  assert.equal(isAllowedDownloadUrl('https://github.com/other/repo/releases/download/v0.2.8/x'), false);
  assert.equal(isAllowedDownloadUrl('https://user:pass@release-assets.githubusercontent.com/x'), false);
});

test('buildReleaseBundle & decodeAndVerifyBundle round-trip and reject tampering or path traversal', () => {
  const built = buildReleaseBundle({ rootDir: REPO_ROOT });
  assert.ok(built.fileCount >= 10);
  assert.ok(built.gzBytes.length > 1000);
  assert.match(built.sha256, /^[a-f0-9]{64}$/);

  const verified = decodeAndVerifyBundle({
    gzBytes: built.gzBytes,
    expectedSha256: built.sha256,
    expectedVersion: built.version
  });
  assert.equal(verified.version, built.version);
  assert.ok(verified.files['lib/renderer.js']);
  assert.ok(verified.files['lib/updater.mjs']);

  // Tampered checksum
  assert.throws(() => decodeAndVerifyBundle({
    gzBytes: built.gzBytes,
    expectedSha256: '0'.repeat(64),
    expectedVersion: built.version
  }), /SHA-256/i);

  // Version mismatch
  assert.throws(() => decodeAndVerifyBundle({
    gzBytes: built.gzBytes,
    expectedSha256: built.sha256,
    expectedVersion: '9.9.9'
  }), /mismatch/i);

  // Disallowed / traversal file path inside bundle
  const evilPayload = gzipSync(Buffer.from(JSON.stringify({
    format: 1,
    pluginId: PLUGIN_ID,
    version: '0.9.9',
    files: {
      'plugin.json': JSON.stringify({ name: PLUGIN_ID, version: '0.9.9' }),
      'lib/renderer.js': '// ok',
      'sidecars/sticky-board/main.mjs': '// ok',
      '../escaped.js': 'evil'
    }
  }), 'utf8'));
  assert.throws(() => decodeAndVerifyBundle({
    gzBytes: evilPayload,
    expectedSha256: sha256Hex(evilPayload),
    expectedVersion: '0.9.9'
  }), /Disallowed file path/i);
});

test('checkForUpdates handles API 200 and falls back to web redirect on API 403/429 rate-limit', async () => {
  const pkgName = bundleFilenameForVersion('0.9.0');
  const shaName = checksumFilenameForVersion('0.9.0');
  const fakeSha = 'a'.repeat(64);
  const apiUrl = `https://api.github.com/repos/${REPO_OWNER}/${REPO_NAME}/releases/latest`;

  // 1. Standard API 200
  const resApi = await checkForUpdates({
    currentVersion: '0.2.7',
    fetcher: async (url) => {
      assert.equal(url, apiUrl);
      return makeFakeResponse({
        status: 200,
        url: apiUrl,
        body: JSON.stringify({
          tag_name: 'v0.9.0',
          body: '### Highlights\n- New updater',
          draft: false,
          prerelease: false,
          assets: [
            { name: pkgName, state: 'uploaded', digest: `sha256:${fakeSha}` },
            { name: shaName, state: 'uploaded' }
          ]
        })
      });
    }
  });
  assert.equal(resApi.status, 'available');
  assert.equal(resApi.version, '0.9.0');
  assert.equal(resApi.canInstall, true);
  assert.equal(resApi.asset.sha256, fakeSha);

  // 2. API 403 rate-limited -> automatic web redirect fallback
  const resFallback = await checkForUpdates({
    currentVersion: '0.2.7',
    fetcher: async (url, opts) => {
      if (url === apiUrl) return makeFakeResponse({ status: 403, url });
      if (url === `https://github.com/${REPO_OWNER}/${REPO_NAME}/releases/latest` && opts.method === 'HEAD') {
        return makeFakeResponse({
          status: 302,
          headers: { location: `https://github.com/${REPO_OWNER}/${REPO_NAME}/releases/tag/v0.9.0` }
        });
      }
      if (url.endsWith(encodeURIComponent(shaName))) {
        return makeFakeResponse({ status: 200, url, body: `${fakeSha}  ${pkgName}\n` });
      }
      if (url.endsWith(encodeURIComponent(pkgName)) && opts.method === 'HEAD') {
        return makeFakeResponse({
          status: 302,
          headers: { location: 'https://release-assets.githubusercontent.com/asset/1' }
        });
      }
      return makeFakeResponse({ status: 404, url });
    }
  });
  assert.equal(resFallback.status, 'available');
  assert.equal(resFallback.version, '0.9.0');
  assert.equal(resFallback.canInstall, true);
  assert.equal(resFallback.asset.sha256, fakeSha);
});

test('createUpdateManager supports check, skip/dismiss, SHA-256 verified atomic install, and symlink rejection', async () => {
  const sandbox = makeTempDir('ptmod-sb-upd-');
  const dataDir = join(sandbox, 'data');
  const targetDir = join(sandbox, 'plugin');
  mkdirSync(dataDir, { recursive: true });
  mkdirSync(targetDir, { recursive: true });

  // Existing user board data that MUST NEVER be touched by self-update
  const boardPath = join(dataDir, 'board.json');
  writeFileSync(boardPath, JSON.stringify({ version: 1, notes: [{ id: 'keep-me' }] }), 'utf8');

  // Build a valid fake v0.9.1 bundle
  const nextVer = '0.9.1';
  const pkgName = bundleFilenameForVersion(nextVer);
  const shaName = checksumFilenameForVersion(nextVer);
  const bundlePayload = {
    format: 1,
    pluginId: PLUGIN_ID,
    version: nextVer,
    files: {
      'plugin.json': JSON.stringify({ name: PLUGIN_ID, version: nextVer }, null, 2),
      'lib/renderer.js': '// updated renderer v0.9.1\n',
      'sidecars/sticky-board/main.mjs': '// updated main v0.9.1\n'
    }
  };
  const gzBytes = gzipSync(Buffer.from(JSON.stringify(bundlePayload), 'utf8'));
  const digest = sha256Hex(gzBytes);
  const apiUrl = `https://api.github.com/repos/${REPO_OWNER}/${REPO_NAME}/releases/latest`;

  let installedVersion = '';
  const phases = [];

  try {
    const mgr = createUpdateManager({
      dataDir,
      targetDir,
      getVersion: () => '0.2.7',
      fetcher: async (url) => {
        if (url === apiUrl) {
          return makeFakeResponse({
            status: 200,
            url,
            body: JSON.stringify({
              tag_name: `v${nextVer}`,
              body: '- Test update release',
              assets: [
                { name: pkgName, state: 'uploaded' },
                { name: shaName, state: 'uploaded' }
              ]
            })
          });
        }
        if (url.endsWith(encodeURIComponent(shaName))) {
          return makeFakeResponse({ status: 200, url, body: `${digest}  ${pkgName}\n` });
        }
        if (url.endsWith(encodeURIComponent(pkgName))) {
          return makeFakeResponse({
            status: 302,
            headers: { location: 'https://objects.githubusercontent.com/fake-bundle' }
          });
        }
        if (url === 'https://objects.githubusercontent.com/fake-bundle') {
          return makeFakeResponse({ status: 200, url, body: gzBytes });
        }
        return makeFakeResponse({ status: 404, url });
      },
      onStateChange: (st) => {
        if (st.installPhase) phases.push(st.installPhase);
      },
      onInstalled: (v) => { installedVersion = v; }
    });

    const st1 = await mgr.check({ force: true });
    assert.equal(st1.status, 'available');
    assert.equal(st1.version, nextVer);
    assert.equal(st1.canInstall, true);

    // Dismiss persists across disk
    const stDismissed = mgr.dismiss(nextVer);
    assert.equal(stDismissed.dismissedVersion, nextVer);
    const savedDisk = JSON.parse(readFileSync(join(dataDir, 'update-check.json'), 'utf8'));
    assert.equal(savedDisk.dismissedVersion, nextVer);

    // Force check re-surfaces dismissed version
    const stForce = await mgr.check({ force: true });
    assert.equal(stForce.dismissedVersion, '');

    // Run full verified install
    const res = await mgr.install();
    assert.equal(res.ok, true);
    assert.equal(res.version, nextVer);
    assert.equal(installedVersion, nextVer);
    assert.deepEqual(phases, ['downloading', 'verifying', 'installing', 'restarting']);

    // Verify plugin files updated and user board.json completely untouched
    const installedManifest = JSON.parse(readFileSync(join(targetDir, 'plugin.json'), 'utf8'));
    assert.equal(installedManifest.version, nextVer);
    assert.equal(readFileSync(join(targetDir, 'lib/renderer.js'), 'utf8'), '// updated renderer v0.9.1\n');
    assert.equal(JSON.parse(readFileSync(boardPath, 'utf8')).notes[0].id, 'keep-me');
    assert.equal(existsSync(join(targetDir, '.sticky-board-install.json')), true);

    // Symlink target directory must be rejected
    const linkDir = join(sandbox, 'symlink-plugin');
    symlinkSync(targetDir, linkDir);
    const verified = decodeAndVerifyBundle({ gzBytes, expectedSha256: digest, expectedVersion: nextVer });
    assert.throws(() => installVerifiedBundle({ bundle: verified, targetDir: linkDir }), /symlink/i);

    mgr.stop();
  } finally {
    rmSync(sandbox, { recursive: true, force: true });
  }
});
