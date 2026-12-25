import crypto from 'node:crypto';
import path from 'node:path';
import { resolveGenerateInputs, topoSortGenerateNodes } from './dag.mjs';
import { hydrateCanvasUrls } from './graph-mutations.mjs';
import {
  getProviderCatalog,
  pickConnectedProvider,
  pickRecommendedModel,
  runCliProvider,
} from './providers/index.mjs';

export class JobRunner {
  constructor({ storage, broadcast, formatAssetUrl, configStore = null, getCatalog = null, boardPath = '' }) {
    this.storage = storage;
    this.broadcast = broadcast;
    this.formatAssetUrl = formatAssetUrl;
    this.configStore = configStore;
    this.boardPath = boardPath;
    this.getCatalog = getCatalog || (() => getProviderCatalog(this.configStore));
    this.activeControllers = new Map(); // jobId -> AbortController
    this.pendingJobIds = new Set(); // queued or currently executing jobIds
    this.writeLock = Promise.resolve();
    this.disposed = false;
  }

  getActiveCount() {
    return this.pendingJobIds.size;
  }

  abortAll() {
    this.disposed = true;
    for (const controller of this.activeControllers.values()) {
      controller.abort();
    }
    this.activeControllers.clear();
    this.pendingJobIds.clear();
  }

  async #withBoardLock(fn) {
    const next = this.writeLock.then(fn, fn);
    this.writeLock = next.catch(() => {});
    return next;
  }

  #resolveAsset(assetId) {
    const rec = this.storage.getAsset(assetId);
    if (!rec) return null;
    return {
      ...rec,
      url: this.formatAssetUrl(rec.file || assetId),
    };
  }

  #updateJob(jobId, patch) {
    const updated = this.storage.updateJobRecord(jobId, patch);
    if (updated) {
      this.broadcast('job:updated', updated);
    }
    return updated;
  }

  #resolveExecutableProvider(requestedProvider, requestedModel) {
    const catalog = this.getCatalog();
    const cfg = this.configStore?.getConfig() || null;
    const picked = pickConnectedProvider(
      catalog,
      'imageGen',
      requestedProvider || cfg?.defaultProvider || null
    );
    if (!picked) {
      throw new Error('尚未接入支持生图的本地 CLI，请前往设置一键接入 Antigravity CLI 或 Codex CLI');
    }
    const models = Array.isArray(picked.models) ? picked.models : [];
    const useRequestedModel =
      picked.id === requestedProvider &&
      requestedModel &&
      models.some((m) => m.id === requestedModel);
    const useConfigModel =
      picked.id === cfg?.defaultProvider &&
      cfg?.defaultModel &&
      models.some((m) => m.id === cfg.defaultModel);
    const resolvedModel = useRequestedModel
      ? requestedModel
      : useConfigModel
        ? cfg.defaultModel
        : pickRecommendedModel(picked, 'imageGen') || models[0]?.id || '';
    return {
      provider: picked.id,
      model: resolvedModel,
      binaryPath: picked.binaryPath,
      providerName: picked.name,
    };
  }

  async #attachVersionToNode(job, imagePath, { summary = '', modelLabel = '' } = {}) {
    const imported = this.storage.importAssetFromFile(imagePath, {
      filename: path.basename(imagePath),
      source: job.provider,
      bucket: 'outputs',
      label: job.nodeTitle || job.resolved?.title || 'output',
    });
    const url = this.formatAssetUrl(imported.assetId);

    const version = {
      id: `ver-${crypto.randomUUID().slice(0, 8)}`,
      assetId: imported.assetId,
      file: imported.file,
      url,
      createdAt: new Date().toISOString(),
      provider: job.provider,
      model: modelLabel || job.model || 'builtin',
      promptSnapshot: job.resolved?.mergedPrompt || '',
      summary,
    };

    await this.#withBoardLock(async () => {
      if (this.disposed) return;
      const canvas = this.storage.loadCanvas();
      if (!canvas) return;
      const idx = canvas.nodes.findIndex((n) => n.id === job.nodeId);
      if (idx >= 0) {
        const node = canvas.nodes[idx];
        const versions = Array.isArray(node.data?.versions)
          ? [...node.data.versions, version]
          : [version];
        canvas.nodes[idx] = {
          ...node,
          data: {
            ...node.data,
            versions,
            activeVersionId: version.id,
          },
        };
        const saved = hydrateCanvasUrls(this.storage.saveCanvas(canvas), this.formatAssetUrl);
        this.broadcast('canvas:updated', { canvas: saved, source: 'job-runner' });
      }
    });

    return { imported, url, version };
  }

  async completeJobWithImageFile(jobId, imagePath, { summary = '', modelLabel = '' } = {}) {
    const job = this.storage.getJob(jobId);
    if (!job) throw new Error(`找不到任务: ${jobId}`);

    const { imported, url, version } = await this.#attachVersionToNode(job, imagePath, {
      summary,
      modelLabel,
    });

    return this.#updateJob(jobId, {
      status: 'succeeded',
      progress: '生成完成',
      resultAssetId: imported.assetId,
      resultFile: imported.file,
      resultUrl: url,
      versionId: version.id,
      finishedAt: new Date().toISOString(),
    });
  }

  failJob(jobId, error) {
    return this.#updateJob(jobId, {
      status: 'failed',
      error: error instanceof Error ? error.message : String(error),
      finishedAt: new Date().toISOString(),
    });
  }

  cancelJob(jobId) {
    const controller = this.activeControllers.get(jobId);
    if (controller) {
      controller.abort();
      this.activeControllers.delete(jobId);
    }
    this.pendingJobIds.delete(jobId);
    return this.#updateJob(jobId, {
      status: 'cancelled',
      progress: '已取消',
      finishedAt: new Date().toISOString(),
    });
  }

  async runNodes(requestedNodeIdsOrBoard, maybeNodeIds) {
    const requestedNodeIds = Array.isArray(requestedNodeIdsOrBoard)
      ? requestedNodeIdsOrBoard
      : maybeNodeIds;
    const canvas = this.storage.loadCanvas();
    if (!canvas) throw new Error('找不到当前画板');

    const targetIds =
      Array.isArray(requestedNodeIds) && requestedNodeIds.length > 0
        ? requestedNodeIds
        : canvas.nodes.filter((n) => n.type === 'generate').map((n) => n.id);

    const levels = topoSortGenerateNodes(canvas.nodes, canvas.edges, targetIds);
    if (levels.length === 0) {
      throw new Error('没有可执行的生图节点');
    }

    // Pass 1: validate every target node before creating any queued job records
    const planned = [];
    for (const level of levels) {
      for (const nodeId of level) {
        const resolved = resolveGenerateInputs(canvas.nodes, canvas.edges, nodeId, (id) =>
          this.#resolveAsset(id)
        );
        if (!resolved.mergedPrompt && resolved.referenceImages.length === 0) {
          throw new Error(`节点「${resolved.title}」缺少提示词或参考图输入，请先连接输入节点或填写描述`);
        }
        const execSpec = this.#resolveExecutableProvider(resolved.provider, resolved.model);
        planned.push({ nodeId, resolved, execSpec });
      }
    }

    // Pass 2: persist queued records and kick off execution
    const createdJobs = [];
    const jobByNode = new Map();
    for (const { nodeId, resolved, execSpec } of planned) {
      const jobId = `job-${crypto.randomUUID().slice(0, 10)}`;
      const job = this.storage.createJobRecord({
        id: jobId,
        boardPath: this.boardPath,
        nodeId,
        nodeTitle: resolved.title,
        provider: execSpec.provider,
        model: execSpec.model,
        status: 'queued',
        progress: `排队中（${execSpec.providerName}）...`,
        resolved: {
          ...resolved,
          provider: execSpec.provider,
          model: execSpec.model,
        },
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      });
      jobByNode.set(nodeId, { job, binaryPath: execSpec.binaryPath });
      this.pendingJobIds.add(jobId);
      createdJobs.push(job);
      this.broadcast('job:updated', job);
    }

    void this.#executeCliLevels(levels, jobByNode);

    return {
      jobs: createdJobs,
      awaitingAgentJobs: [],
    };
  }

  async #executeCliLevels(cliLevels, jobByNode) {
    for (const level of cliLevels) {
      if (this.disposed) break;
      const queue = [...level];
      const workers = Array.from({ length: Math.min(2, queue.length) }, async () => {
        while (queue.length > 0) {
          if (this.disposed) break;
          const nodeId = queue.shift();
          if (!nodeId) break;
          const entry = jobByNode.get(nodeId);
          if (!entry) continue;
          const { job, binaryPath } = entry;

          const latestJob = this.storage.getJob(job.id);
          if (!latestJob || latestJob.status === 'cancelled') {
            this.pendingJobIds.delete(job.id);
            continue;
          }

          const latestCanvas = this.storage.loadCanvas();
          const resolved = latestCanvas
            ? resolveGenerateInputs(latestCanvas.nodes, latestCanvas.edges, nodeId, (id) =>
                this.#resolveAsset(id)
              )
            : job.resolved;

          const controller = new AbortController();
          this.activeControllers.set(job.id, controller);
          this.#updateJob(job.id, {
            status: 'running',
            progress: '正在准备执行...',
            resolved: { ...resolved, provider: job.provider, model: job.model },
            startedAt: new Date().toISOString(),
          });

          try {
            const count = Math.min(4, Math.max(1, Math.round(Number(resolved.count) || 1)));
            const baseJobDir = path.join(this.storage.jobsDir, job.id);
            let lastAttached = null;
            let completedCount = 0;
            const shotErrors = [];

            const shotIndices = Array.from({ length: count }, (_, idx) => idx + 1);
            const shotConcurrency = Math.min(2, count);
            if (count > 1) {
              this.#updateJob(job.id, { progress: `并发生成 ${count} 张（同时 ${shotConcurrency} 张）...` });
            }

            const runShot = async (i) => {
              if (this.disposed || controller.signal.aborted) return;
              if (this.storage.getJob(job.id)?.status === 'cancelled') {
                controller.abort();
                return;
              }
              const shotDir = count > 1 ? path.join(baseJobDir, `shot-${i}`) : baseJobDir;
              const prefix = count > 1 ? `[${i}/${count}] ` : '';
              try {
                const result = await runCliProvider(job.provider, {
                  binaryPath,
                  jobDir: shotDir,
                  assetsDir: this.storage.assetsDir,
                  prompt: resolved.mergedPrompt,
                  negativePrompt: resolved.negativePrompt,
                  aspectRatio: resolved.aspectRatio,
                  referenceImages: resolved.referenceImages,
                  model: job.model,
                  signal: controller.signal,
                  onProgress: (msg) => {
                    if (!this.disposed && !controller.signal.aborted) {
                      this.#updateJob(job.id, { progress: `${prefix}${msg}` });
                    }
                  },
                });
                if (this.disposed || controller.signal.aborted) return;
                const attached = await this.#attachVersionToNode(job, result.filePath, {
                  summary: result.rawOutput,
                  modelLabel: result.modelLabel,
                });
                completedCount += 1;
                lastAttached = attached;
                if (count > 1 && !this.disposed && !controller.signal.aborted) {
                  this.#updateJob(job.id, {
                    progress: `已完成 ${completedCount}/${count} 张...`,
                  });
                }
              } catch (err) {
                if (!this.disposed && !controller.signal.aborted) {
                  shotErrors.push(err);
                }
              }
            };

            const shotQueue = [...shotIndices];
            await Promise.all(
              Array.from({ length: shotConcurrency }, async () => {
                while (shotQueue.length > 0 && !this.disposed && !controller.signal.aborted) {
                  const nextIdx = shotQueue.shift();
                  if (nextIdx) await runShot(nextIdx);
                }
              })
            );

            this.activeControllers.delete(job.id);
            this.pendingJobIds.delete(job.id);
            if (!this.disposed && !controller.signal.aborted) {
              if (lastAttached) {
                const summary =
                  count > 1
                    ? shotErrors.length > 0
                      ? `生成完成（成功 ${completedCount}/${count} 张）`
                      : `生成完成（共 ${count} 张）`
                    : '生成完成';
                this.#updateJob(job.id, {
                  status: 'succeeded',
                  progress: summary,
                  resultAssetId: lastAttached.imported.assetId,
                  resultFile: lastAttached.imported.file,
                  resultUrl: lastAttached.url,
                  versionId: lastAttached.version.id,
                  finishedAt: new Date().toISOString(),
                });
              } else if (shotErrors.length > 0) {
                throw shotErrors[0];
              }
            }
          } catch (err) {
            this.activeControllers.delete(job.id);
            this.pendingJobIds.delete(job.id);
            if (!this.disposed && !controller.signal.aborted) {
              this.failJob(job.id, err);
            }
          }
        }
      });
      await Promise.all(workers);
    }
  }
}
