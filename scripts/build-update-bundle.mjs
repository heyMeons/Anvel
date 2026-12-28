#!/usr/bin/env node
/**
 * Build cross-platform hot-update bundle (.tar.gz) + latest.json manifest for GitHub Releases.
 *
 * Usage:
 *   node scripts/build-update-bundle.mjs [--repo owner/repo] [--base-url https://...] [--notes "..."] [--out-dir release/updates]
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createTarGzBuffer, sha256Buffer } from '../desktop/update-archive.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(__dirname, '..');

function parseArg(argv, name) {
  const prefix = `--${name}=`;
  const eq = argv.find((a) => a.startsWith(prefix));
  if (eq) return eq.slice(prefix.length);
  const idx = argv.indexOf(`--${name}`);
  if (idx >= 0 && argv[idx + 1] && !argv[idx + 1].startsWith('--')) {
    return argv[idx + 1];
  }
  return null;
}

function collectFilesRecursive(rootDir, relDir) {
  const absDir = path.join(rootDir, relDir);
  if (!fs.existsSync(absDir)) return [];
  const results = [];
  const entries = fs.readdirSync(absDir, { withFileTypes: true });
  entries.sort((a, b) => a.name.localeCompare(b.name));
  for (const entry of entries) {
    if (entry.name === '.DS_Store' || entry.name.endsWith('.tmp') || entry.name.endsWith('.log')) {
      continue;
    }
    const relPath = path.posix.join(relDir.replace(/\\/g, '/'), entry.name);
    if (entry.isDirectory()) {
      results.push(...collectFilesRecursive(rootDir, relPath));
    } else if (entry.isFile()) {
      results.push(relPath);
    }
  }
  return results;
}

function detectRepoFromGitRemote() {
  try {
    const raw = execFileSync('git', ['remote', 'get-url', 'origin'], {
      cwd: PROJECT_ROOT,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
    const match = raw.match(/github\.com[:/]([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+?)(?:\.git)?$/i);
    return match ? match[1] : '';
  } catch {
    return '';
  }
}

function loadReleaseNotesEntries() {
  const notesPath = path.join(PROJECT_ROOT, 'release-notes.json');
  if (!fs.existsSync(notesPath)) return [];
  try {
    const raw = JSON.parse(fs.readFileSync(notesPath, 'utf8'));
    const list = Array.isArray(raw?.releases) ? raw.releases : [];
    return list
      .filter((item) => item && typeof item === 'object' && typeof item.version === 'string' && item.version.trim())
      .map((item) => ({
        version: String(item.version).trim().replace(/^v/i, ''),
        date: typeof item.date === 'string' ? item.date.trim() : '',
        title: typeof item.title === 'string' ? item.title.trim() : '',
        summary: typeof item.summary === 'string' ? item.summary.trim() : '',
        highlights: Array.isArray(item.highlights)
          ? item.highlights.map((h) => String(h || '').trim()).filter(Boolean).slice(0, 8)
          : [],
      }));
  } catch {
    return [];
  }
}

function extractNotesForVersion(version, releaseEntries) {
  const cleanVer = String(version || '').trim().replace(/^v/i, '');
  const exact = releaseEntries.find((item) => item.version === cleanVer);
  if (exact) {
    const list = [];
    if (exact.highlights.length > 0) {
      list.push(...exact.highlights);
    } else if (exact.summary) {
      list.push(exact.summary);
    } else if (exact.title) {
      list.push(exact.title);
    }
    return list.slice(0, 8);
  }
  return extractTopChangesNotes();
}

function extractTopChangesNotes() {
  const changesPath = path.join(PROJECT_ROOT, 'CHANGES.md');
  if (!fs.existsSync(changesPath)) return [];
  const raw = fs.readFileSync(changesPath, 'utf8');
  const lines = raw.split(/\r?\n/);
  const notes = [];
  let inFirstSection = false;
  for (const line of lines) {
    if (/^##\s+/.test(line)) {
      if (inFirstSection) break;
      inFirstSection = true;
      const heading = line
        .replace(/^##\s+/, '')
        .replace(/^\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}\s*[—–-]\s*/, '')
        .trim();
      if (heading) notes.push(heading);
      continue;
    }
    if (!inFirstSection) continue;
    const stepMatch = line.match(/^\s*-\s+\*\*改动步骤\*\*[:：]\s*(.+)$/);
    if (stepMatch) {
      const summary = stepMatch[1]
        .replace(/`/g, '')
        .replace(/\s+/g, ' ')
        .trim();
      if (summary) {
        const parts = summary
          .split(/[；;]/)
          .map((s) => s.trim())
          .filter(Boolean)
          .slice(0, 2);
        for (const p of parts) {
          if (notes.length < 3) notes.push(p.slice(0, 96));
        }
      }
    }
  }
  return notes.slice(0, 3);
}

export function buildUpdateBundle({
  repo = '',
  baseUrl = '',
  notes = null,
  outDir = path.join(PROJECT_ROOT, 'release', 'updates'),
} = {}) {
  const pkg = JSON.parse(fs.readFileSync(path.join(PROJECT_ROOT, 'package.json'), 'utf8'));
  const version = String(pkg.version || '1.0.0').trim();
  const shellVersion = String(pkg.meonUpdate?.shellVersion || '1.0.0').trim();

  const distHtml = path.join(PROJECT_ROOT, 'dist', 'app.html');
  if (!fs.existsSync(distHtml) || fs.statSync(distHtml).size === 0) {
    throw new Error('缺少 dist/app.html，请先运行 npm run build');
  }

  const serverFiles = collectFilesRecursive(PROJECT_ROOT, 'server');
  const desktopFiles = [
    'desktop/main.mjs',
    'desktop/updater.mjs',
    'desktop/update-archive.mjs',
  ].filter((rel) => fs.existsSync(path.join(PROJECT_ROOT, rel)));

  const assetFiles = ['assets/icons/icon.png', 'release-notes.json'].filter((rel) =>
    fs.existsSync(path.join(PROJECT_ROOT, rel))
  );

  const builtAt = new Date().toISOString();
  const internalManifest = {
    version,
    shellVersion,
    builtAt,
  };

  const entries = [
    {
      relPath: 'manifest.json',
      content: JSON.stringify(internalManifest, null, 2),
      mode: 0o644,
    },
    'dist/app.html',
    ...serverFiles,
    ...desktopFiles,
    ...assetFiles,
  ];

  const gzBuffer = createTarGzBuffer(PROJECT_ROOT, entries);
  const sha256 = sha256Buffer(gzBuffer);
  const bundleFilename = `meon-canvas-bundle-${version}.tar.gz`;

  fs.mkdirSync(outDir, { recursive: true });
  const bundlePath = path.join(outDir, bundleFilename);
  fs.writeFileSync(bundlePath, gzBuffer);

  const resolvedRepo = (
    repo ||
    process.env.GITHUB_REPOSITORY ||
    pkg.meonUpdate?.githubRepo ||
    detectRepoFromGitRemote() ||
    ''
  ).trim();

  let downloadBaseUrl = String(baseUrl || '').trim().replace(/\/+$/, '');
  let releasePageUrl = null;
  if (!downloadBaseUrl && resolvedRepo) {
    downloadBaseUrl = `https://github.com/${resolvedRepo}/releases/download/v${version}`;
    releasePageUrl = `https://github.com/${resolvedRepo}/releases/tag/v${version}`;
  }

  const bundleUrl = downloadBaseUrl
    ? `${downloadBaseUrl}/${bundleFilename}`
    : `https://github.com/OWNER/REPO/releases/download/v${version}/${bundleFilename}`;

  const releaseEntries = loadReleaseNotesEntries();
  const parsedNotes = Array.isArray(notes)
    ? notes.filter(Boolean)
    : typeof notes === 'string' && notes.trim()
      ? notes
          .split(/\r?\n/)
          .map((s) => s.trim())
          .filter(Boolean)
      : extractNotesForVersion(version, releaseEntries);

  const releaseHistory = releaseEntries.slice(0, 12);

  const latestManifest = {
    version,
    minShellVersion: shellVersion,
    publishedAt: builtAt,
    notes: parsedNotes.length > 0 ? parsedNotes : [`Anvel v${version} 更新`],
    releaseHistory,
    releasePageUrl:
      releasePageUrl ||
      (resolvedRepo ? `https://github.com/${resolvedRepo}/releases/latest` : null),
    bundle: {
      filename: bundleFilename,
      url: bundleUrl,
      sha256,
      size: gzBuffer.length,
    },
  };

  const manifestPath = path.join(outDir, 'latest.json');
  fs.writeFileSync(manifestPath, JSON.stringify(latestManifest, null, 2), 'utf8');

  return {
    version,
    shellVersion,
    repo: resolvedRepo,
    bundlePath,
    bundleFilename,
    bundleSize: gzBuffer.length,
    sha256,
    manifestPath,
    latestManifest,
    fileCount: entries.length,
  };
}

const isDirectRun =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isDirectRun) {
  const argv = process.argv.slice(2);
  const repo = parseArg(argv, 'repo') || '';
  const baseUrl = parseArg(argv, 'base-url') || '';
  const notes = parseArg(argv, 'notes');
  const outDirArg = parseArg(argv, 'out-dir');
  const outDir = outDirArg ? path.resolve(PROJECT_ROOT, outDirArg) : undefined;

  const result = buildUpdateBundle({ repo, baseUrl, notes, outDir });
  const sizeKb = (result.bundleSize / 1024).toFixed(1);
  console.log(`✅ Built update bundle v${result.version}`);
  console.log(`   Files:    ${result.fileCount}`);
  console.log(`   Bundle:   ${result.bundlePath} (${sizeKb} KB)`);
  console.log(`   SHA-256:  ${result.sha256}`);
  console.log(`   Manifest: ${result.manifestPath}`);
  if (!result.repo && !baseUrl) {
    console.warn(
      '⚠️  未检测到 GitHub 仓库（--repo / package.json meonUpdate.githubRepo / git remote），latest.json 中的 bundle.url 使用了占位地址。'
    );
  }
}
