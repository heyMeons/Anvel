import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { atomicWriteJson, createHttpError, readJsonSafe } from './fs-utils.mjs';

export const CLI_PROVIDER_IDS = [
  'antigravity-cli',
  'codex-cli',
  'doubao-cli',
  'claude-cli',
  'gemini-cli',
];

export function getPointerFilePath() {
  if (process.platform === 'win32') {
    const base = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
    return path.join(base, 'MeonCanvas', 'workspace.json');
  }
  if (process.platform === 'darwin') {
    return path.join(os.homedir(), 'Library', 'Application Support', 'MeonCanvas', 'workspace.json');
  }
  const base = process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config');
  return path.join(base, 'meon-canvas', 'workspace.json');
}

export function readWorkspacePointer() {
  const pointer = readJsonSafe(getPointerFilePath(), null);
  const candidate = typeof pointer?.workspaceDir === 'string' ? pointer.workspaceDir.trim() : '';
  if (!candidate) return null;
  try {
    if (fs.existsSync(candidate) && fs.statSync(candidate).isDirectory()) {
      return path.resolve(candidate);
    }
  } catch {
    // ignore invalid pointer
  }
  return null;
}

export function writeWorkspacePointer(workspaceDir) {
  const raw = String(workspaceDir ?? '').trim();
  if (!raw) throw createHttpError('工作目录路径不能为空', 400);
  const resolved = path.resolve(raw);
  atomicWriteJson(getPointerFilePath(), {
    workspaceDir: resolved,
    updatedAt: new Date().toISOString(),
  });
}

export function resolveDefaultWorkspaceDir() {
  const envHome = process.env.MEON_CANVAS_HOME?.trim();
  if (envHome) return path.resolve(envHome);
  const pointed = readWorkspacePointer();
  if (pointed) return pointed;
  return path.join(os.homedir(), 'Documents', 'MeonCanvas');
}

export function createDefaultConfig(workspaceDir) {
  const cliIntegrations = {};
  for (const id of CLI_PROVIDER_IDS) {
    cliIntegrations[id] = {
      enabled: false,
      customPath: null,
      connectedAt: null,
    };
  }
  return {
    version: 1,
    workspaceDir: path.resolve(workspaceDir),
    theme: 'dark',
    defaultProvider: null,
    defaultModel: null,
    analysisProvider: null,
    analysisModel: null,
    chatProvider: null,
    chatModel: null,
    devSourceDir: null,
    updateManifestUrl: null,
    cliIntegrations,
  };
}

function normalizeConfig(raw, workspaceDir) {
  const base = createDefaultConfig(workspaceDir);
  if (!raw || typeof raw !== 'object') return base;

  const cliIntegrations = { ...base.cliIntegrations };
  if (raw.cliIntegrations && typeof raw.cliIntegrations === 'object') {
    for (const id of CLI_PROVIDER_IDS) {
      const entry = raw.cliIntegrations[id];
      if (entry && typeof entry === 'object') {
        cliIntegrations[id] = {
          enabled: Boolean(entry.enabled),
          customPath:
            typeof entry.customPath === 'string' && entry.customPath.trim()
              ? entry.customPath.trim()
              : null,
          connectedAt: typeof entry.connectedAt === 'string' ? entry.connectedAt : null,
        };
      }
    }
  }

  return {
    version: 1,
    workspaceDir: path.resolve(workspaceDir),
    theme: raw.theme === 'light' ? 'light' : 'dark',
    defaultProvider:
      typeof raw.defaultProvider === 'string' && raw.defaultProvider.trim()
        ? raw.defaultProvider.trim()
        : null,
    defaultModel:
      typeof raw.defaultModel === 'string' && raw.defaultModel.trim()
        ? raw.defaultModel.trim()
        : null,
    analysisProvider:
      typeof raw.analysisProvider === 'string' && raw.analysisProvider.trim()
        ? raw.analysisProvider.trim()
        : null,
    analysisModel:
      typeof raw.analysisModel === 'string' && raw.analysisModel.trim()
        ? raw.analysisModel.trim()
        : null,
    chatProvider:
      typeof raw.chatProvider === 'string' && raw.chatProvider.trim()
        ? raw.chatProvider.trim()
        : null,
    chatModel:
      typeof raw.chatModel === 'string' && raw.chatModel.trim()
        ? raw.chatModel.trim()
        : null,
    devSourceDir:
      typeof raw.devSourceDir === 'string' && raw.devSourceDir.trim()
        ? raw.devSourceDir.trim()
        : null,
    updateManifestUrl:
      typeof raw.updateManifestUrl === 'string' && raw.updateManifestUrl.trim()
        ? raw.updateManifestUrl.trim()
        : null,
    cliIntegrations,
  };
}

export class ConfigStore {
  constructor(workspaceDir = resolveDefaultWorkspaceDir(), { persistPointer = false } = {}) {
    this.workspaceDir = path.resolve(workspaceDir);
    this.persistPointer = persistPointer;
    fs.mkdirSync(this.workspaceDir, { recursive: true });
  }

  get configPath() {
    return path.join(this.workspaceDir, 'config.json');
  }

  /**
   * Always reads fresh from disk so deleting config.json resets the app cleanly.
   */
  getConfig() {
    const raw = readJsonSafe(this.configPath, null);
    return normalizeConfig(raw, this.workspaceDir);
  }

  saveConfig(nextConfig) {
    fs.mkdirSync(this.workspaceDir, { recursive: true });
    const normalized = normalizeConfig(nextConfig, this.workspaceDir);
    atomicWriteJson(this.configPath, normalized);
    return normalized;
  }

  updateConfig(patch = {}) {
    const current = this.getConfig();
    const merged = {
      ...current,
      ...patch,
      cliIntegrations: patch.cliIntegrations
        ? { ...current.cliIntegrations, ...patch.cliIntegrations }
        : current.cliIntegrations,
    };
    return this.saveConfig(merged);
  }

  setWorkspaceDir(nextDir) {
    const raw = String(nextDir ?? '').trim();
    if (!raw) throw createHttpError('工作目录路径不能为空', 400);
    const resolved = path.resolve(raw);
    if (fs.existsSync(resolved) && !fs.statSync(resolved).isDirectory()) {
      throw createHttpError('工作目录路径不是有效文件夹', 400);
    }
    fs.mkdirSync(resolved, { recursive: true });
    const prev = this.getConfig();
    this.workspaceDir = resolved;
    if (this.persistPointer) {
      writeWorkspacePointer(resolved);
    }
    const existingNext = readJsonSafe(this.configPath, null);
    if (existingNext) {
      return this.getConfig();
    }
    // Preserve theme/devSourceDir/CLI links when switching to a fresh workspace
    return this.saveConfig({
      ...prev,
      workspaceDir: resolved,
    });
  }

  getCliIntegration(providerId) {
    const cfg = this.getConfig();
    return (
      cfg.cliIntegrations[providerId] || {
        enabled: false,
        customPath: null,
        connectedAt: null,
      }
    );
  }

  setCliIntegration(providerId, patch = {}) {
    if (!CLI_PROVIDER_IDS.includes(providerId)) {
      throw createHttpError(`未知 CLI 提供方: ${providerId}`, 400);
    }
    const current = this.getConfig();
    const prev = current.cliIntegrations[providerId] || {
      enabled: false,
      customPath: null,
      connectedAt: null,
    };
    const nextEnabled =
      typeof patch.enabled === 'boolean' ? patch.enabled : prev.enabled;
    const nextCustomPath =
      patch.customPath === undefined
        ? prev.customPath
        : typeof patch.customPath === 'string' && patch.customPath.trim()
          ? patch.customPath.trim()
          : null;

    const updated = {
      enabled: nextEnabled,
      customPath: nextCustomPath,
      connectedAt: nextEnabled ? patch.connectedAt || prev.connectedAt || new Date().toISOString() : null,
    };
    return this.saveConfig({
      ...current,
      cliIntegrations: {
        ...current.cliIntegrations,
        [providerId]: updated,
      },
    });
  }
}
