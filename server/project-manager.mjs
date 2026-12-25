import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { CanvasStorage } from './storage.mjs';

function atomicWriteJson(filePath, data) {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmpPath, filePath);
}

function readJsonSafe(filePath, fallback) {
  try {
    if (!fs.existsSync(filePath)) return fallback;
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return fallback;
  }
}

export function sanitizeFolderName(rawName) {
  const cleaned = String(rawName || '')
    .trim()
    .replace(/[\\/:*?"<>|\x00-\x1f]/g, '-')
    .replace(/\s+/g, ' ')
    .replace(/^[.\s-]+|[.\s-]+$/g, '')
    .slice(0, 64);
  return cleaned || '未命名项目';
}

function isInsideDir(parentDir, targetPath) {
  const parent = path.resolve(parentDir);
  const target = path.resolve(targetPath);
  if (target === parent) return false;
  const rel = path.relative(parent, target);
  return Boolean(rel && !rel.startsWith('..') && !path.isAbsolute(rel));
}

function isProjectDir(dirPath) {
  if (fs.existsSync(path.join(dirPath, 'project.json'))) return true;
  const canvasesDir = path.join(dirPath, 'canvases');
  return fs.existsSync(canvasesDir) && fs.statSync(canvasesDir).isDirectory();
}

export class ProjectManager {
  constructor(configStore) {
    this.configStore = configStore;
  }

  get workspaceDir() {
    return this.configStore.workspaceDir;
  }

  ensureWorkspaceDir() {
    fs.mkdirSync(this.workspaceDir, { recursive: true });
  }

  #readProjectMeta(projectDir, folderName) {
    const metaPath = path.join(projectDir, 'project.json');
    const existing = readJsonSafe(metaPath, null);
    if (existing && existing.id) {
      return {
        id: String(existing.id),
        name: String(existing.name || folderName),
        folderName,
        createdAt: existing.createdAt || new Date().toISOString(),
        updatedAt: existing.updatedAt || existing.createdAt || new Date().toISOString(),
      };
    }
    const stat = fs.statSync(projectDir);
    const createdAt = stat.birthtime ? stat.birthtime.toISOString() : new Date().toISOString();
    const updatedAt = stat.mtime ? stat.mtime.toISOString() : createdAt;
    const synthesized = {
      id: `proj-${crypto.createHash('sha1').update(folderName).digest('hex').slice(0, 10)}`,
      name: folderName,
      folderName,
      createdAt,
      updatedAt,
    };
    atomicWriteJson(metaPath, synthesized);
    return synthesized;
  }

  #buildSummary(projectDir, folderName, formatCoverUrl) {
    const meta = this.#readProjectMeta(projectDir, folderName);
    let canvasCount = 0;
    let nodeCount = 0;
    let latestUpdated = meta.updatedAt || meta.createdAt;
    let imageCount = 0;
    let coverAssetId = null;
    let coverMtime = '';

    const canvasesDir = path.join(projectDir, 'canvases');
    if (fs.existsSync(canvasesDir)) {
      const files = fs.readdirSync(canvasesDir).filter((f) => f.endsWith('.json'));
      canvasCount = files.length;
      for (const file of files) {
        const doc = readJsonSafe(path.join(canvasesDir, file), null);
        if (!doc) continue;
        nodeCount += Array.isArray(doc.nodes) ? doc.nodes.length : 0;
        if (doc.updatedAt && String(doc.updatedAt) > String(latestUpdated)) {
          latestUpdated = doc.updatedAt;
        }
      }
    }

    const assetsIndex = readJsonSafe(path.join(projectDir, 'assets', 'index.json'), {});
    const assetsDir = path.join(projectDir, 'assets');
    for (const rec of Object.values(assetsIndex)) {
      if (!rec || !rec.storedName || !rec.assetId) continue;
      if (!fs.existsSync(path.join(assetsDir, rec.storedName))) continue;
      imageCount += 1;
      const createdAt = String(rec.createdAt || '');
      if (createdAt >= coverMtime) {
        coverMtime = createdAt;
        coverAssetId = rec.assetId;
      }
    }

    return {
      id: meta.id,
      name: meta.name,
      folderName,
      dirPath: projectDir,
      canvasCount,
      nodeCount,
      imageCount,
      coverAssetId,
      coverUrl: coverAssetId && typeof formatCoverUrl === 'function' ? formatCoverUrl(meta.id, coverAssetId) : null,
      createdAt: meta.createdAt,
      updatedAt: latestUpdated,
    };
  }

  listProjects(formatCoverUrl = null) {
    this.ensureWorkspaceDir();
    let entries = [];
    try {
      entries = fs.readdirSync(this.workspaceDir, { withFileTypes: true });
    } catch {
      return [];
    }

    const list = [];
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      if (entry.name.startsWith('.')) continue;
      const projectDir = path.join(this.workspaceDir, entry.name);
      if (!isProjectDir(projectDir)) continue;
      try {
        list.push(this.#buildSummary(projectDir, entry.name, formatCoverUrl));
      } catch {
        // skip unreadable folders
      }
    }
    list.sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')));
    return list;
  }

  findProjectEntry(projectId) {
    this.ensureWorkspaceDir();
    const entries = fs.readdirSync(this.workspaceDir, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isDirectory() || entry.name.startsWith('.')) continue;
      const projectDir = path.join(this.workspaceDir, entry.name);
      if (!isProjectDir(projectDir)) continue;
      const meta = this.#readProjectMeta(projectDir, entry.name);
      if (meta.id === projectId) {
        return { dirPath: projectDir, folderName: entry.name, meta };
      }
    }
    return null;
  }

  getProjectDir(projectId) {
    return this.findProjectEntry(projectId)?.dirPath || null;
  }

  getProjectSummary(projectId, formatCoverUrl = null) {
    const entry = this.findProjectEntry(projectId);
    if (!entry) return null;
    return this.#buildSummary(entry.dirPath, entry.folderName, formatCoverUrl);
  }

  createProject(name = '新项目', formatCoverUrl = null) {
    this.ensureWorkspaceDir();
    const displayName = String(name || '').trim() || '新项目';
    const baseFolder = sanitizeFolderName(displayName);
    let folderName = baseFolder;
    let counter = 2;
    while (fs.existsSync(path.join(this.workspaceDir, folderName))) {
      folderName = `${baseFolder}-${counter}`;
      counter += 1;
    }

    const projectDir = path.join(this.workspaceDir, folderName);
    fs.mkdirSync(projectDir, { recursive: true });
    const now = new Date().toISOString();
    const meta = {
      id: `proj-${crypto.randomUUID().slice(0, 10)}`,
      name: displayName,
      folderName,
      createdAt: now,
      updatedAt: now,
    };
    atomicWriteJson(path.join(projectDir, 'project.json'), meta);

    // Initialize pure 0-node blank main canvas inside the project folder
    new CanvasStorage(projectDir);

    return this.#buildSummary(projectDir, folderName, formatCoverUrl);
  }

  touchProject(projectId) {
    const entry = this.findProjectEntry(projectId);
    if (!entry) return;
    atomicWriteJson(path.join(entry.dirPath, 'project.json'), {
      ...entry.meta,
      updatedAt: new Date().toISOString(),
    });
  }

  renameProject(projectId, newName, formatCoverUrl = null) {
    const entry = this.findProjectEntry(projectId);
    if (!entry) throw new Error('找不到对应项目');
    const cleanName = String(newName || '').trim();
    if (!cleanName) throw new Error('项目名称不能为空');

    let targetDir = entry.dirPath;
    let targetFolder = entry.folderName;
    const candidateFolder = sanitizeFolderName(cleanName);
    const candidateDir = path.join(this.workspaceDir, candidateFolder);
    if (
      candidateFolder !== entry.folderName &&
      isInsideDir(this.workspaceDir, candidateDir) &&
      !fs.existsSync(candidateDir)
    ) {
      try {
        fs.renameSync(entry.dirPath, candidateDir);
        targetDir = candidateDir;
        targetFolder = candidateFolder;
      } catch {
        // Keep original folder name if OS refuses rename (e.g. file locked)
      }
    }

    const updatedMeta = {
      ...entry.meta,
      name: cleanName,
      folderName: targetFolder,
      updatedAt: new Date().toISOString(),
    };
    atomicWriteJson(path.join(targetDir, 'project.json'), updatedMeta);
    return this.#buildSummary(targetDir, targetFolder, formatCoverUrl);
  }

  deleteProject(projectId) {
    const entry = this.findProjectEntry(projectId);
    if (!entry) throw new Error('找不到对应项目');
    if (!isInsideDir(this.workspaceDir, entry.dirPath)) {
      throw new Error('安全校验失败：项目路径不在当前工作空间内');
    }
    fs.rmSync(entry.dirPath, { recursive: true, force: true });
    return { deletedId: projectId, folderName: entry.folderName };
  }
}
