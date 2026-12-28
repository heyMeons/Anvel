import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import zlib from 'node:zlib';
import {
  compareSemver,
  createTarGzBuffer,
  extractTarGzToDir,
  normalizeManifestUrl,
  sha256Buffer,
} from '../desktop/update-archive.mjs';
import {
  UpdateManager,
  markBootHealthy,
  readActiveState,
  recordFailedBoot,
  resolveActiveBundle,
  validateBundleDir,
} from '../desktop/updater.mjs';
import { ConfigStore } from '../server/config-store.mjs';

function makeTempDir(prefix = 'meon-updater-test-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function makeFakeBundleArchive(version, { extraFiles = [] } = {}) {
  return createTarGzBuffer(os.tmpdir(), [
    { relPath: 'manifest.json', content: JSON.stringify({ version, shellVersion: '1.0.0' }) },
    { relPath: 'dist/app.html', content: `<html><body>Meon Canvas v${version}</body></html>` },
    { relPath: 'server/desktop-server.mjs', content: `export const VERSION = '${version}';\n` },
    { relPath: 'server/canvas-bridge-cli.mjs', content: '#!/usr/bin/env node\nconsole.log("ok");\n', mode: 0o755 },
    { relPath: 'desktop/main.mjs', content: `export function startDesktopApp() { return '${version}'; }\n` },
    ...extraFiles,
  ]);
}

function createMaliciousTarGz(entryName, typeFlag = '0') {
  const header = Buffer.alloc(512, 0);
  header.write(entryName, 0, Math.min(100, entryName.length), 'utf8');
  header.write('0000644\0', 100, 8, 'ascii');
  header.write('0000000\0', 108, 8, 'ascii');
  header.write('0000000\0', 116, 8, 'ascii');
  header.write('00000000004\0', 124, 12, 'ascii'); // size = 4 bytes
  header.write('14500000000\0', 136, 12, 'ascii');
  header.fill(0x20, 148, 156);
  header[156] = typeFlag.charCodeAt(0);
  header.write('ustar\0', 257, 6, 'ascii');
  header.write('00', 263, 2, 'ascii');
  let sum = 0;
  for (let i = 0; i < 512; i += 1) sum += header[i];
  header.write(sum.toString(8).padStart(6, '0'), 148, 6, 'ascii');
  header[154] = 0;
  header[155] = 0x20;

  const data = Buffer.alloc(512, 0);
  data.write('evil', 0, 4, 'utf8');
  const eof = Buffer.alloc(1024, 0);
  return zlib.gzipSync(Buffer.concat([header, data, eof]));
}

test('compareSemver & normalizeManifestUrl handle GitHub shorthands and reject unsafe protocols', () => {
  assert.ok(compareSemver('1.14.0', '1.9.0') > 0);
  assert.ok(compareSemver('v1.15.0', '1.14.9') > 0);
  assert.equal(compareSemver('v1.14.0', '1.14.0'), 0);
  assert.ok(compareSemver('1.14.0', '1.14.0-beta.1') > 0);
  assert.ok(compareSemver('1.14.0-beta.2', '1.14.0-beta.1') > 0);

  assert.equal(
    normalizeManifestUrl('meon/meon-canvas'),
    'https://github.com/meon/meon-canvas/releases/latest/download/latest.json'
  );
  assert.equal(
    normalizeManifestUrl('https://github.com/meon/meon-canvas/releases'),
    'https://github.com/meon/meon-canvas/releases/latest/download/latest.json'
  );
  assert.equal(
    normalizeManifestUrl('https://cdn.example.com/updates/latest.json'),
    'https://cdn.example.com/updates/latest.json'
  );
  assert.equal(
    normalizeManifestUrl('http://127.0.0.1:8787/latest.json'),
    'http://127.0.0.1:8787/latest.json'
  );
  // Reject non-loopback http & file protocols
  assert.equal(normalizeManifestUrl('http://example.com/latest.json'), null);
  assert.equal(normalizeManifestUrl('file:///etc/passwd'), null);
  assert.equal(normalizeManifestUrl('javascript:alert(1)'), null);
});

test('tar.gz round-trip supports long ustar paths and rejects path traversal / symlinks', () => {
  const dir = makeTempDir('meon-tar-');
  try {
    const longPath =
      'server/providers/very-long-nested-segment-one/very-long-nested-segment-two/very-long-nested-segment-three/provider-adapter-file.mjs';
    assert.ok(Buffer.byteLength(longPath, 'utf8') > 100);

    const gz = makeFakeBundleArchive('1.15.0', {
      extraFiles: [{ relPath: longPath, content: 'export const longOk = true;\n' }],
    });
    const outDir = path.join(dir, 'extracted');
    const res = extractTarGzToDir(gz, outDir);
    assert.ok(res.files.includes(longPath));
    assert.ok(validateBundleDir(outDir));
    assert.equal(fs.readFileSync(path.join(outDir, longPath), 'utf8'), 'export const longOk = true;\n');

    // Reject path traversal
    assert.throws(
      () => extractTarGzToDir(createMaliciousTarGz('../escape.txt', '0'), path.join(dir, 'bad1')),
      /非法片段|越界/
    );
    // Reject symlink
    assert.throws(
      () => extractTarGzToDir(createMaliciousTarGz('dist/link', '2'), path.join(dir, 'bad2')),
      /不支持的条目类型/
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('UpdateManager end-to-end check, redirect download, SHA-256 verification, install & shell upgrade', async () => {
  const dir = makeTempDir('meon-mgr-');
  const updatesDir = path.join(dir, 'updates');
  const bundleGz = makeFakeBundleArchive('1.15.0');
  const validSha = sha256Buffer(bundleGz);

  let manifestOverride = null;
  let serveBadBytes = false;

  const server = http.createServer((req, res) => {
    const url = req.url || '/';
    if (url === '/latest.json') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(manifestOverride));
      return;
    }
    if (url === '/releases/download/v1.15.0/bundle.tar.gz') {
      // Simulate GitHub Releases 302 redirect to CDN asset URL
      res.writeHead(302, { Location: '/cdn/bundle.tar.gz' });
      res.end();
      return;
    }
    if (url === '/cdn/bundle.tar.gz') {
      const payload = serveBadBytes ? Buffer.from('corrupted-archive-data') : bundleGz;
      res.writeHead(200, {
        'Content-Type': 'application/octet-stream',
        'Content-Length': String(payload.length),
      });
      // Stream in two chunks so progress events fire
      const mid = Math.floor(payload.length / 2);
      res.write(payload.subarray(0, mid));
      setTimeout(() => {
        res.end(payload.subarray(mid));
      }, 20);
      return;
    }
    res.writeHead(404);
    res.end('not found');
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const origin = `http://127.0.0.1:${port}`;

  try {
    let savedSource = `${origin}/latest.json`;
    const mgr = new UpdateManager({
      updatesDir,
      currentVersion: '1.14.0',
      bundledVersion: '1.14.0',
      shellVersion: '1.0.0',
      getSourceInput: () => savedSource,
      getManifestUrl: () => savedSource,
      saveSourceConfig: (val) => {
        savedSource = val || '';
      },
    });

    const seenStatuses = [];
    mgr.on('state-changed', (st) => seenStatuses.push(st.status));

    // 1. Check when remote is same version -> up-to-date
    manifestOverride = {
      version: '1.14.0',
      minShellVersion: '1.0.0',
      notes: ['No new changes'],
      bundle: {
        filename: 'bundle.tar.gz',
        url: `${origin}/releases/download/v1.15.0/bundle.tar.gz`,
        sha256: validSha,
        size: bundleGz.length,
      },
    };
    const sameState = await mgr.checkForUpdates({ manual: true });
    assert.equal(sameState.status, 'up-to-date');

    // 2. Check when minShellVersion exceeds local shellVersion -> shell-upgrade-required
    manifestOverride = {
      version: '2.0.0',
      minShellVersion: '2.0.0',
      notes: ['Electron shell upgrade'],
      releasePageUrl: 'https://github.com/meon/meon-canvas/releases/tag/v2.0.0',
      bundle: {
        filename: 'bundle.tar.gz',
        url: `${origin}/releases/download/v1.15.0/bundle.tar.gz`,
        sha256: validSha,
        size: bundleGz.length,
      },
    };
    const shellState = await mgr.checkForUpdates({ manual: true });
    assert.equal(shellState.status, 'shell-upgrade-required');

    // 3. Check available hot-update v1.15.0
    manifestOverride = {
      version: '1.15.0',
      minShellVersion: '1.0.0',
      notes: ['自动更新弹窗', '极速出图优化'],
      bundle: {
        filename: 'bundle.tar.gz',
        url: `${origin}/releases/download/v1.15.0/bundle.tar.gz`,
        sha256: validSha,
        size: bundleGz.length,
      },
    };
    const availState = await mgr.checkForUpdates({ manual: true });
    assert.equal(availState.status, 'available');
    assert.equal(availState.latestVersion, '1.15.0');
    assert.deepEqual(availState.notes, ['自动更新弹窗', '极速出图优化']);

    // 4. Tampered download fails SHA-256 verification and does NOT write active.json
    serveBadBytes = true;
    const badRes = await mgr.downloadAndInstall();
    assert.equal(badRes.status, 'error');
    assert.match(badRes.error || '', /SHA-256/);
    assert.equal(readActiveState(updatesDir), null);

    // 5. Clean download via 302 redirect succeeds, extracts bundle, writes pending active.json
    serveBadBytes = false;
    const okRes = await mgr.downloadAndInstall();
    assert.equal(okRes.status, 'ready-to-restart');
    assert.equal(okRes.stagedVersion, '1.15.0');
    assert.equal(okRes.percent, 100);
    assert.ok(seenStatuses.includes('downloading'));
    assert.ok(seenStatuses.includes('installing'));

    const active = readActiveState(updatesDir);
    assert.equal(active.version, '1.15.0');
    assert.equal(active.pendingVerification, true);
    assert.equal(active.bootAttempts, 0);
    assert.ok(validateBundleDir(active.activeDir));
  } finally {
    server.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('two-stage boot verification rolls back crashed bundle and newer full installer supersedes hot bundle', () => {
  const dir = makeTempDir('meon-boot-');
  const bundledRoot = path.join(dir, 'bundled');
  const updatesDir = path.join(dir, 'updates');
  const v115Dir = path.join(updatesDir, 'v1.15.0');
  const v116Dir = path.join(updatesDir, 'v1.16.0');

  try {
    extractTarGzToDir(makeFakeBundleArchive('1.14.0'), bundledRoot);
    extractTarGzToDir(makeFakeBundleArchive('1.15.0'), v115Dir);

    // Stage v1.15.0 as pending verification
    fs.mkdirSync(updatesDir, { recursive: true });
    fs.writeFileSync(
      path.join(updatesDir, 'active.json'),
      JSON.stringify({
        version: '1.15.0',
        shellVersion: '1.0.0',
        activeDir: v115Dir,
        previousVersion: null,
        previousDir: null,
        pendingVerification: true,
        bootAttempts: 0,
        failedVersions: [],
      })
    );

    // Boot #1: loads v1.15.0 and increments bootAttempts to 1
    const boot1 = resolveActiveBundle({
      updatesDir,
      bundledRoot,
      bundledVersion: '1.14.0',
      shellVersion: '1.0.0',
    });
    assert.equal(boot1.activeVersion, '1.15.0');
    assert.equal(boot1.isHotUpdated, true);
    assert.equal(readActiveState(updatesDir).bootAttempts, 1);

    // Mark v1.15.0 healthy (also prunes any unrelated stale dirs)
    assert.equal(markBootHealthy(updatesDir, '1.15.0'), true);
    assert.equal(readActiveState(updatesDir).pendingVerification, false);

    // Now install broken v1.16.0 on top of verified v1.15.0
    extractTarGzToDir(makeFakeBundleArchive('1.16.0'), v116Dir);
    fs.writeFileSync(
      path.join(updatesDir, 'active.json'),
      JSON.stringify({
        version: '1.16.0',
        shellVersion: '1.0.0',
        activeDir: v116Dir,
        previousVersion: '1.15.0',
        previousDir: v115Dir,
        pendingVerification: true,
        bootAttempts: 0,
        failedVersions: [],
      })
    );

    // First attempt of v1.16.0 starts...
    const boot116 = resolveActiveBundle({
      updatesDir,
      bundledRoot,
      bundledVersion: '1.14.0',
      shellVersion: '1.0.0',
    });
    assert.equal(boot116.activeVersion, '1.16.0');
    assert.equal(readActiveState(updatesDir).bootAttempts, 1);

    // ...and simulates crash before markBootHealthy! Next boot MUST auto-rollback to v1.15.0
    const bootAfterCrash = resolveActiveBundle({
      updatesDir,
      bundledRoot,
      bundledVersion: '1.14.0',
      shellVersion: '1.0.0',
    });
    assert.equal(bootAfterCrash.activeVersion, '1.15.0');
    assert.equal(bootAfterCrash.isHotUpdated, true);
    assert.equal(bootAfterCrash.rolledBackFrom, '1.16.0');
    assert.ok(readActiveState(updatesDir).failedVersions.includes('1.16.0'));

    // Immediate exception inside boot.mjs catch block also falls back cleanly to bundled baseline
    const catchFallback = recordFailedBoot(updatesDir, '1.15.0', {
      bundledRoot,
      bundledVersion: '1.14.0',
      shellVersion: '1.0.0',
    });
    assert.equal(catchFallback.activeVersion, '1.14.0');
    assert.equal(catchFallback.isHotUpdated, false);
    assert.equal(catchFallback.bundleRoot, bundledRoot);

    // If user later installs a newer full installer (bundledVersion 1.20.0), old hot v1.15.0 is superseded & pruned
    fs.writeFileSync(
      path.join(updatesDir, 'active.json'),
      JSON.stringify({
        version: '1.15.0',
        shellVersion: '1.0.0',
        activeDir: v115Dir,
        pendingVerification: false,
        bootAttempts: 0,
        failedVersions: [],
      })
    );
    const superseded = resolveActiveBundle({
      updatesDir,
      bundledRoot,
      bundledVersion: '1.20.0',
      shellVersion: '1.0.0',
    });
    assert.equal(superseded.activeVersion, '1.20.0');
    assert.equal(superseded.isHotUpdated, false);
    assert.equal(fs.existsSync(v115Dir), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('ConfigStore preserves updateManifestUrl across unrelated config updates', () => {
  const dir = makeTempDir('meon-cfg-');
  try {
    const store = new ConfigStore(dir);
    store.updateConfig({ updateManifestUrl: 'meon/meon-canvas' });
    assert.equal(store.getConfig().updateManifestUrl, 'meon/meon-canvas');

    store.updateConfig({ theme: 'light' });
    assert.equal(store.getConfig().theme, 'light');
    assert.equal(store.getConfig().updateManifestUrl, 'meon/meon-canvas');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('buildUpdateBundle embeds release-notes.json highlights & releaseHistory and UpdateManager exposes them', async () => {
  const { buildUpdateBundle } = await import('../scripts/build-update-bundle.mjs');
  const outDir = makeTempDir('meon-bundle-notes-');
  const updatesDir = makeTempDir('meon-upd-hist-');
  try {
    const built = buildUpdateBundle({
      repo: 'heyMeons/meon-canvas',
      outDir,
    });
    assert.ok(Array.isArray(built.latestManifest.notes) && built.latestManifest.notes.length >= 3);
    assert.ok(
      Array.isArray(built.latestManifest.releaseHistory) &&
        built.latestManifest.releaseHistory.length >= 3
    );
    assert.equal(built.latestManifest.releaseHistory[0].version, built.version);
    assert.ok(built.latestManifest.releaseHistory[0].summary.length > 10);

    // Feed manifest to UpdateManager from an older client version
    const mgr = new UpdateManager({
      updatesDir,
      currentVersion: '1.18.0',
      bundledVersion: '1.18.0',
      shellVersion: '1.0.0',
      getSourceInput: () => 'heyMeons/meon-canvas',
      getManifestUrl: () => 'https://example.test/latest.json',
      fetchImpl: async () =>
        new Response(JSON.stringify(built.latestManifest), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
    });
    const st = await mgr.checkForUpdates({ manual: true });
    assert.equal(st.status, 'available');
    assert.equal(st.latestVersion, built.version);
    assert.ok(st.notes.length >= 3);
    assert.ok(Array.isArray(st.releaseHistory) && st.releaseHistory.length >= 3);
    assert.equal(st.releaseHistory[0].version, built.version);
  } finally {
    fs.rmSync(outDir, { recursive: true, force: true });
    fs.rmSync(updatesDir, { recursive: true, force: true });
  }
});
