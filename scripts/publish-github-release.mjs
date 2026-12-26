#!/usr/bin/env node
/**
 * Build and publish a Meon Canvas hot-update (and optional full installers) to GitHub Releases.
 *
 * Usage:
 *   node scripts/publish-github-release.mjs --repo owner/meon-canvas [--dry-run] [--skip-build] [--with-installers] [--notes "..."]
 */
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildUpdateBundle } from './build-update-bundle.mjs';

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

function hasFlag(argv, name) {
  return argv.includes(`--${name}`);
}

function collectReleaseInstallers(releaseDir, version) {
  if (!fs.existsSync(releaseDir)) return [];
  const entries = fs.readdirSync(releaseDir, { withFileTypes: true });
  return entries
    .filter((e) => e.isFile() && /\.(dmg|exe|zip)$/i.test(e.name) && e.name.includes(version))
    .map((e) => path.join(releaseDir, e.name));
}

function main() {
  const argv = process.argv.slice(2);
  const dryRun = hasFlag(argv, 'dry-run');
  const skipBuild = hasFlag(argv, 'skip-build');
  const withInstallers = hasFlag(argv, 'with-installers');
  const repoArg = parseArg(argv, 'repo') || '';
  const notesArg = parseArg(argv, 'notes');

  if (!skipBuild) {
    console.log('🔨 Building frontend (npm run build)...');
    execFileSync(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['run', 'build'], {
      cwd: PROJECT_ROOT,
      stdio: 'inherit',
    });
  }

  const built = buildUpdateBundle({
    repo: repoArg,
    notes: notesArg,
  });

  if (!built.repo) {
    console.error(
      '❌ 缺少目标 GitHub 仓库。请传入 --repo <owner>/<repo>，或在 package.json 的 meonUpdate.githubRepo 中配置。'
    );
    process.exit(1);
  }

  const tag = `v${built.version}`;
  const assets = [built.manifestPath, built.bundlePath];
  if (withInstallers) {
    const installers = collectReleaseInstallers(path.join(PROJECT_ROOT, 'release'), built.version);
    assets.push(...installers);
  }

  const releaseNotesBody = [
    `## Meon Canvas ${tag}`,
    '',
    ...built.latestManifest.notes.map((line) => `- ${line}`),
    '',
    '### 自动更新校验',
    `- Bundle: \`${built.bundleFilename}\` (${(built.bundleSize / 1024).toFixed(1)} KB)`,
    `- SHA-256: \`${built.sha256}\``,
  ].join('\n');

  if (dryRun) {
    console.log('\n🧪 Dry-run mode — no GitHub changes made:');
    console.log(`   Repo:   ${built.repo}`);
    console.log(`   Tag:    ${tag}`);
    console.log(`   Assets: ${assets.map((a) => path.basename(a)).join(', ')}`);
    console.log('\n--- Release Notes ---');
    console.log(releaseNotesBody);
    return;
  }

  // Check whether release already exists; if so, upload/clobber assets, otherwise create release
  const viewRes = spawnSync('gh', ['release', 'view', tag, '--repo', built.repo], {
    cwd: PROJECT_ROOT,
    stdio: 'ignore',
  });

  if (viewRes.status === 0) {
    console.log(`📦 Release ${tag} already exists on ${built.repo}, uploading updated assets...`);
    execFileSync(
      'gh',
      ['release', 'upload', tag, ...assets, '--repo', built.repo, '--clobber'],
      { cwd: PROJECT_ROOT, stdio: 'inherit' }
    );
  } else {
    console.log(`🚀 Creating GitHub Release ${tag} on ${built.repo}...`);
    execFileSync(
      'gh',
      [
        'release',
        'create',
        tag,
        ...assets,
        '--repo',
        built.repo,
        '--title',
        `Meon Canvas ${tag}`,
        '--notes',
        releaseNotesBody,
      ],
      { cwd: PROJECT_ROOT, stdio: 'inherit' }
    );
  }

  console.log(`✅ Published ${tag} to https://github.com/${built.repo}/releases/tag/${tag}`);
}

main();
