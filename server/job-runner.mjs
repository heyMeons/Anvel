import crypto from 'node:crypto';
import path from 'node:path';
import { resolveGenerateInputs, topoSortGenerateNodes } from './dag.mjs';
import { getProviderCatalog, pickConnectedProvider, runCliProvider } from './providers/index.mjs';

export class JobRunner {
  constructor({ storage, broadcast, formatAssetUrl, configStore = null, getCatalog = null }) {
    this.storage = storage;
    this.broadcast = broadcast;
    this.formatAssetUrl = formatAssetUrl;
    this.configStore = configStore;
    this.getCatalog = getCatalog || (() => getProviderCatalog(this.configStore));
    this.activeControllers = new Map(); // jobId -> AbortController
    this.canvasWriteLocks = new Map(); // canvasId -> Promise
  }

  async #withCanvasLock(canvasId, fn) {
    const prev = this.canvasWriteLocks.get(canvasId) || Promise.resolve();
    const next = prev.then(fn, fn);
    this.canvasWriteLocks.set(canvasId, next.catch(() => {}));
    return next;
  }

  #resolveAsset(assetId) {
    const rec = this.storage.getAsset(assetId);
    if (!rec) return null;
    return {
      ...rec,
      url: this.formatAssetUrl(assetId),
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
    const picked = pickConnectedProvider(catalog, 'imageGen', requestedProvider || null);
    if (!picked) {
      throw new Error('尚未接入支持生图的本地 CLI，请前往设置一键接入 Antigravity CLI 或 Codex CLI');
    }
    const useOriginalModel =
      picked.id === requestedProvider &&
      requestedModel &&
      (picked.models || []).some((m) => m.id === requestedModel);
    return {
      provider: picked.id,
      model: useOriginalModel ? requestedModel : picked.models?.[0]?.id || '',
      binaryPath: picked.binaryPath,
      providerName: picked.name,
    };
  }

  async #attachVersionToNode(job, imagePath, { summary = '', modelLabel = '' } = {}) {
    const imported = this.storage.importAssetFromFile(imagePath, {
      filename: path.basename(imagePath),
      source: job.provider,
    });
    const url = this.formatAssetUrl(imported.assetId);

    const version = {
      id: `ver-${crypto.randomUUID().slice(0, 8)}`,
      assetId: imported.assetId,
      url,
      createdAt: new Date().toISOString(),
      provider: job.provider,
      model: modelLabel || job.model || 'builtin',
      promptSnapshot: job.resolved?.mergedPrompt || '',
      summary,
    };

    await this.#withCanvasLock(job.canvasId, async () => {
      const canvas = this.storage.loadCanvas(job.canvasId);
      if (!canvas) return;
      const idx = canvas.nodes.findIndex((n) => n.id === job.nodeId);
      if (idx >= 0) {
        const node = canvas.nodes[idx];
        const versions = Array.isArray(node.data?.versions) ? [...node.data.versions, version] : [version];
        canvas.nodes[idx] = {
          ...node,
          data: {
            ...node.data,
            versions,
            activeVersionId: version.id,
          },
        };
        const saved = this.storage.saveCanvas(canvas);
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
    return this.#updateJob(jobId, {
      status: 'cancelled',
      progress: '已取消',
      finishedAt: new Date().toISOString(),
    });
  }

  async runNodes(canvasId, requestedNodeIds) {
    const canvas = this.storage.loadCanvas(canvasId);
    if (!canvas) throw new Error(`找不到画布: ${canvasId}`);

    const targetIds =
      Array.isArray(requestedNodeIds) && requestedNodeIds.length > 0
        ? requestedNodeIds
        : canvas.nodes.filter((n) => n.type === 'generate').map((n) => n.id);

    const levels = topoSortGenerateNodes(canvas.nodes, canvas.edges, targetIds);
    if (levels.length === 0) {
      throw new Error('没有可执行的生图节点');
    }

    const createdJobs = [];
    const jobByNode = new Map();

    for (const level of levels) {
      for (const nodeId of level) {
        const resolved = resolveGenerateInputs(canvas.nodes, canvas.edges, nodeId, (id) =>
          this.#resolveAsset(id)
        );
        if (!resolved.mergedPrompt && resolved.referenceImages.length === 0) {
          throw new Error(`节点「${resolved.title}」缺少提示词或参考图输入，请先连接输入节点或填写描述`);
        }
        const execSpec = this.#resolveExecutableProvider(resolved.provider, resolved.model);
        const jobId = `job-${crypto.randomUUID().slice(0, 10)}`;
        const job = this.storage.createJobRecord({
          id: jobId,
          canvasId,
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
        createdJobs.push(job);
        this.broadcast('job:updated', job);
      }
    }

    void this.#executeCliLevels(canvasId, levels, jobByNode);

    return {
      jobs: createdJobs,
      awaitingAgentJobs: [],
    };
  }

  async #executeCliLevels(canvasId, cliLevels, jobByNode) {
    for (const level of cliLevels) {
      const queue = [...level];
      const workers = Array.from({ length: Math.min(2, queue.length) }, async () => {
        while (queue.length > 0) {
          const nodeId = queue.shift();
          if (!nodeId) break;
          const entry = jobByNode.get(nodeId);
          if (!entry) continue;
          const { job, binaryPath } = entry;

          const latestCanvas = this.storage.loadCanvas(canvasId);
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

            for (let i = 1; i <= count; i += 1) {
              if (controller.signal.aborted) break;
              const shotDir = count > 1 ? path.join(baseJobDir, `shot-${i}`) : baseJobDir;
              const prefix = count > 1 ? `[${i}/${count}] ` : '';
              if (count > 1) {
                this.#updateJob(job.id, { progress: `正在生成第 ${i}/${count} 张...` });
              }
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
                  this.#updateJob(job.id, { progress: `${prefix}${msg}` });
                },
              });
              lastAttached = await this.#attachVersionToNode(job, result.filePath, {
                summary: result.rawOutput,
                modelLabel: result.modelLabel,
              });
            }

            this.activeControllers.delete(job.id);
            if (!controller.signal.aborted && lastAttached) {
              this.#updateJob(job.id, {
                status: 'succeeded',
                progress: count > 1 ? `生成完成（共 ${count} 张）` : '生成完成',
                resultAssetId: lastAttached.imported.assetId,
                resultUrl: lastAttached.url,
                versionId: lastAttached.version.id,
                finishedAt: new Date().toISOString(),
              });
            }
          } catch (err) {
            this.activeControllers.delete(job.id);
            if (!controller.signal.aborted) {
              this.failJob(job.id, err);
            }
          }
        }
      });
      await Promise.all(workers);
    }
  }
}
