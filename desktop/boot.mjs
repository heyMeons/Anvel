import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { app } from 'electron';
import { normalizeManifestUrl } from './update-archive.mjs';
import { markBootHealthy, recordFailedBoot, resolveActiveBundle } from './updater.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BUNDLED_ROOT = path.resolve(__dirname, '..');
const PRELOAD_PATH = path.join(__dirname, 'preload.cjs');

function readBundledPackageMeta() {
  try {
    const pkgPath = path.join(BUNDLED_ROOT, 'package.json');
    const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
    const updateCfg = pkg?.meonUpdate && typeof pkg.meonUpdate === 'object' ? pkg.meonUpdate : {};
    const defaultGithubRepo =
      typeof updateCfg.githubRepo === 'string' ? updateCfg.githubRepo.trim() : '';
    const defaultManifestRaw =
      (typeof updateCfg.manifestUrl === 'string' && updateCfg.manifestUrl.trim()) ||
      defaultGithubRepo;
    return {
      bundledVersion: String(pkg?.version || app.getVersion() || '1.0.0').trim(),
      shellVersion: String(updateCfg.shellVersion || '1.0.0').trim(),
      defaultGithubRepo,
      defaultManifestUrl: normalizeManifestUrl(defaultManifestRaw),
    };
  } catch {
    return {
      bundledVersion: app.getVersion() || '1.0.0',
      shellVersion: '1.0.0',
      defaultGithubRepo: '',
      defaultManifestUrl: null,
    };
  }
}

async function boot() {
  // Acquire single-instance lock before loading any bundle so secondary instances exit immediately
  const gotLock = app.requestSingleInstanceLock();
  if (!gotLock) {
    app.quit();
    return;
  }

  const meta = readBundledPackageMeta();
  const updatesDir = path.join(app.getPath('userData'), 'updates');
  const resolved = resolveActiveBundle({
    updatesDir,
    bundledRoot: BUNDLED_ROOT,
    bundledVersion: meta.bundledVersion,
    shellVersion: meta.shellVersion,
  });

  const makeBootCtx = (descriptor) => {
    let healthyMarked = false;
    return {
      lockAcquired: true,
      bundledRoot: BUNDLED_ROOT,
      bundleRoot: descriptor.bundleRoot,
      preloadPath: PRELOAD_PATH,
      activeVersion: descriptor.activeVersion,
      bundledVersion: meta.bundledVersion,
      shellVersion: meta.shellVersion,
      isHotUpdated: descriptor.isHotUpdated,
      rolledBackFrom: descriptor.rolledBackFrom || null,
      updatesDir,
      defaultGithubRepo: meta.defaultGithubRepo,
      defaultManifestUrl: meta.defaultManifestUrl,
      markBootHealthy: () => {
        if (healthyMarked) return;
        healthyMarked = true;
        if (descriptor.isHotUpdated) {
          try {
            markBootHealthy(updatesDir, descriptor.activeVersion);
          } catch {
            // ignore state write errors
          }
        }
      },
    };
  };

  try {
    const entryFile = path.join(resolved.bundleRoot, 'desktop', 'main.mjs');
    const mod = await import(pathToFileURL(entryFile).href);
    if (typeof mod?.startDesktopApp !== 'function') {
      throw new Error(`主入口缺少 startDesktopApp 导出: ${entryFile}`);
    }
    await mod.startDesktopApp(makeBootCtx(resolved));
  } catch (err) {
    console.error('[MeonCanvas Boot] 启动更新版本失败，尝试自动回退:', err);
    if (!resolved.isHotUpdated) {
      throw err;
    }
    // Roll back from broken hot-updated bundle to previous verified bundle or bundled baseline
    const fallback = recordFailedBoot(updatesDir, resolved.activeVersion, {
      bundledRoot: BUNDLED_ROOT,
      bundledVersion: meta.bundledVersion,
      shellVersion: meta.shellVersion,
    });
    const fallbackEntry = path.join(fallback.bundleRoot, 'desktop', 'main.mjs');
    const fallbackMod = await import(pathToFileURL(fallbackEntry).href);
    await fallbackMod.startDesktopApp(makeBootCtx(fallback));
  }
}

void boot();
