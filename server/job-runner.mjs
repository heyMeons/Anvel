import crypto from 'node:crypto';
import path from 'node:path';
import { resolveGenerateInputs, topoSortGenerateNodes } from './dag.mjs';
import { runCliProvider } from './providers/index.mjs';

export class JobRunner {
  constructor({ storage, broadcast, formatAssetUrl }) {
    this.storage = storage;
    this.broadcast = broadcast;
    this.formatAssetUrl = formatAssetUrl;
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

  /**
   * Queue and run one or more Generate nodes in topological dependency order.
   * Returns { jobs, awaitingAgentJobs }.
   */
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
    const awaitingAgentJobs = [];

    // Pre-create job records so UI immediately reflects queued state
    const jobByNode = new Map();
    for (const level of levels) {
      for (const nodeId of level) {
        const resolved = resolveGenerateInputs(canvas.nodes, canvas.edges, nodeId, (id) =>
          this.#resolveAsset(id)
        );
        if (!resolved.mergedPrompt && resolved.referenceImages.length === 0) {
          throw new Error(`节点「${resolved.title}」缺少提示词或参考图输入，请先连接输入节点或填写补充要求`);
        }
        const jobId = `job-${crypto.randomUUID().slice(0, 10)}`;
        const isChatMode = resolved.provider === 'antigravity-chat';
        const job = this.storage.createJobRecord({
          id: jobId,
          canvasId,
          nodeId,
          nodeTitle: resolved.title,
          provider: resolved.provider,
          model: resolved.model,
          status: isChatMode ? 'awaiting_agent' : 'queued',
          progress: isChatMode ? '等待 Antigravity 对话生图...' : '排队中...',
          resolved,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        });
        jobByNode.set(nodeId, job);
        createdJobs.push(job);
        this.broadcast('job:updated', job);
        if (isChatMode) {
          awaitingAgentJobs.push(job);
        }
      }
    }

    // Fire-and-forget topological CLI execution (does not block MCP response)
    const cliLevels = levels
      .map((lvl) => lvl.filter((nid) => jobByNode.get(nid)?.provider !== 'antigravity-chat'))
      .filter((lvl) => lvl.length > 0);

    if (cliLevels.length > 0) {
      void this.#executeCliLevels(canvasId, cliLevels, jobByNode);
    }

    return {
      jobs: createdJobs,
      awaitingAgentJobs,
    };
  }

  async #executeCliLevels(canvasId, cliLevels, jobByNode) {
    for (const level of cliLevels) {
      // Concurrency up to 2 per topological level
      const queue = [...level];
      const workers = Array.from({ length: Math.min(2, queue.length) }, async () => {
        while (queue.length > 0) {
          const nodeId = queue.shift();
          if (!nodeId) break;
          const job = jobByNode.get(nodeId);
          if (!job) continue;

          // Re-resolve inputs right before running so upstream completed outputs are picked up!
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
            resolved,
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
                jobDir: shotDir,
                assetsDir: this.storage.assetsDir,
                prompt: resolved.mergedPrompt,
                negativePrompt: resolved.negativePrompt,
                aspectRatio: resolved.aspectRatio,
                referenceImages: resolved.referenceImages,
                model: resolved.model,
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
