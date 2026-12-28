import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { runVisionInstructionOnImage } from './analysis.mjs';
import { resolveGenerateInputs, topoSortGenerateNodes } from './dag.mjs';
import { appendVersionWithNumber, hydrateCanvasUrls } from './graph-mutations.mjs';
import { decodeImageFile, encodeImageFile } from './pixel-codec.mjs';
import {
  REALESRGAN_RUNTIME_ID,
  getUpscalerRuntimeStatus,
  startRuntimePreparation,
} from './local-upscaler.mjs';
import {
  compositeAnnotationStrokesRgba,
  compositeTargetedRegionsRgba,
  renderTargetedReplaceMaskRgba,
} from './pixel-repair.mjs';
import {
  getProviderCatalog,
  pickConnectedProvider,
  pickRecommendedModel,
  runCliProvider,
} from './providers/index.mjs';
import {
  buildMaterialRegenAnalysisInstruction,
  buildPromptSkillDirectives,
  compileMaterialRegenPrompt,
  findSkillInCatalog,
  formatExpressionAxesDirective,
  parseMaterialRegenAnalysis,
  runColorLockPostProcess,
  runLocalPixelSkill,
} from './skills.mjs';

export class JobRunner {
  constructor({
    storage,
    broadcast,
    formatAssetUrl,
    configStore = null,
    getCatalog = null,
    boardPath = '',
    runVision = runVisionInstructionOnImage,
    runProvider = runCliProvider,
  }) {
    this.storage = storage;
    this.broadcast = broadcast;
    this.formatAssetUrl = formatAssetUrl;
    this.configStore = configStore;
    this.boardPath = boardPath;
    this.getCatalog = getCatalog || (() => getProviderCatalog(this.configStore));
    this.runVision = runVision;
    this.runProvider = runProvider;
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

  async #attachVersionToNode(
    job,
    imagePath,
    { summary = '', modelLabel = '', skillMeta = null, promptSnapshot = null } = {}
  ) {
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
      promptSnapshot:
        typeof promptSnapshot === 'string' ? promptSnapshot : job.resolved?.mergedPrompt || '',
      summary,
      ...(skillMeta ? { skillMeta } : {}),
    };

    await this.#withBoardLock(async () => {
      if (this.disposed) return;
      const canvas = this.storage.loadCanvas();
      if (!canvas) return;
      const idx = canvas.nodes.findIndex((n) => n.id === job.nodeId);
      if (idx >= 0) {
        const node = canvas.nodes[idx];
        const { versions, appended, nextVersionNumber } = appendVersionWithNumber(
          node.data?.versions,
          version,
          node.data?.nextVersionNumber
        );
        version.versionNumber = appended.versionNumber;
        const nextData = {
          ...node.data,
          versions,
          nextVersionNumber,
          activeVersionId: appended.id,
        };
        // Keep legacy `image` nodes cleanly updated if edited from Lightbox
        if (node.type === 'image') {
          nextData.assetId = imported.assetId;
          nextData.file = imported.file;
          nextData.url = url;
        }
        canvas.nodes[idx] = {
          ...node,
          data: nextData,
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

  /**
   * Direct fullscreen visual-annotation / dialogue edit on a single image node:
   * sends original `@图1` + optional red-annotated overlay `@图2` + normalized region coordinates
   * + user edit instruction directly to the image-gen CLI, attaches the new version to the node
   * with Before/After comparison metadata, and (for pure erase strokes) surgically locks untouched pixels.
   */
  async runAnnotatedEdit({
    nodeId,
    sourceAssetId = null,
    sourceVersionId = null,
    prompt = '',
    annotatedImageBase64 = null,
    annotationMode = 'none',
    annotationsMeta = null,
    provider = null,
    model = null,
  }) {
    const canvas = this.storage.loadCanvas();
    if (!canvas) throw new Error('找不到当前画板');
    const node = canvas.nodes.find((n) => n.id === nodeId);
    if (!node) throw new Error(`找不到目标图片节点: ${nodeId}`);

    const versions = Array.isArray(node.data?.versions) ? node.data.versions : [];
    const matchedVersion =
      (sourceVersionId ? versions.find((v) => v.id === sourceVersionId) : null) ||
      (node.data?.activeVersionId ? versions.find((v) => v.id === node.data.activeVersionId) : null) ||
      versions[versions.length - 1] ||
      null;

    const resolvedAssetId =
      sourceAssetId || matchedVersion?.assetId || node.data?.assetId || null;
    if (!resolvedAssetId) {
      throw new Error('当前节点还没有可编辑的原图');
    }
    const sourceAsset = this.#resolveAsset(resolvedAssetId);
    if (!sourceAsset?.filePath || !fs.existsSync(sourceAsset.filePath)) {
      throw new Error('找不到原图文件，无法执行标注编辑');
    }

    const cleanUserPrompt = String(prompt || '').trim();
    const hasAnnotatedImage =
      typeof annotatedImageBase64 === 'string' && annotatedImageBase64.trim().length > 32;
    const effectiveMode = hasAnnotatedImage
      ? annotationMode === 'erase'
        ? 'erase'
        : 'annotate'
      : 'none';

    if (!cleanUserPrompt && effectiveMode !== 'erase') {
      throw new Error('请输入修改说明，或使用「擦除」涂抹需要消除的区域');
    }

    const execSpec = this.#resolveExecutableProvider(
      provider || node.data?.provider || null,
      model || node.data?.model || null
    );

    const regions = Array.isArray(annotationsMeta?.regions) ? annotationsMeta.regions : [];
    const strokes = Array.isArray(annotationsMeta?.strokes) ? annotationsMeta.strokes : [];
    const coordSummary = regions
      .slice(0, 8)
      .map((r, idx) => {
        const x1 = Math.max(0, Math.min(100, Math.round((Number(r.x) || 0) * 100)));
        const y1 = Math.max(0, Math.min(100, Math.round((Number(r.y) || 0) * 100)));
        const x2 = Math.max(x1, Math.min(100, Math.round(((Number(r.x) || 0) + (Number(r.w) || 0)) * 100)));
        const y2 = Math.max(y1, Math.min(100, Math.round(((Number(r.y) || 0) + (Number(r.h) || 0)) * 100)));
        return `区域 ${idx + 1}（x:${x1}%~${x2}%, y:${y1}%~${y2}%）`;
      })
      .join('、');

    let compiledPrompt = '';
    let negativePrompt = '';
    if (effectiveMode === 'erase') {
      const intent =
        cleanUserPrompt ||
        '自然无痕消除红色涂抹/圈选区域的全部目标内容（如水印、文字、杂物或多余元素），并根据周围背景的真实纹理、色彩与光影无缝自然补全';
      compiledPrompt = [
        `@图1 为纯净原图基准，@图2 为与 @图1 严格 1:1 对齐的局部标注指引图，其中鲜红色手绘涂抹/圈选区域精准标出了需要擦除消除的目标位置${coordSummary ? `（${coordSummary}）` : ''}。`,
        `编辑要求：${intent}。`,
        `硬性约束：1）仅修改 @图2 红色标注指示的目标区域，严格 1:1 保持 @图1 的原始构图、尺寸比例、色彩滤镜与所有未标注区域的细节完全不变；2）绝对禁止在最终输出图中残留任何红色涂抹、圆圈轮廓、高亮遮罩或标注痕迹。`,
      ].join('\n');
      negativePrompt =
        'red pen strokes, red scribble, red highlight, annotation marks, drawing overlay, mask residue, watermark residue, altered untouched areas, reframing, cropped composition';
    } else if (effectiveMode === 'annotate') {
      compiledPrompt = [
        `@图1 为纯净原图基准，@图2 为与 @图1 严格 1:1 对齐的视觉标注指引图，画面上的鲜红色手绘圈选/标记精准指明了需要修改的目标区域${coordSummary ? `（${coordSummary}）` : ''}。`,
        `用户修改指令：${cleanUserPrompt}。`,
        `硬性约束：1）请针对 @图2 红色标注所指区域精准落实上述修改，使新增或修改后的内容在透视、光影与材质上自然融入原画面；2）严格 1:1 保持 @图1 的原始构图、机位、整体画风及未标注区域的细节不变；3）绝对禁止在最终生成图中输出或残留任何红色标注线条、画圈轮廓、高亮涂抹或标记。`,
      ].join('\n');
      negativePrompt =
        'red pen strokes, red circle, red lines, red scribble, annotation overlay, doodle marks, highlight outline, altered composition, reframing';
    } else {
      compiledPrompt = [
        `请以 @图1 为纯净原图基准，严格保持原始构图、机位、主体身份与未提及区域的细节不变，精准落实以下画面修改要求：`,
        cleanUserPrompt,
      ].join('\n');
      negativePrompt = 'unintended identity drift, altered framing, cropped composition';
    }

    const jobId = `job-${crypto.randomUUID().slice(0, 10)}`;
    const jobDir = path.join(this.storage.jobsDir, jobId);
    fs.mkdirSync(jobDir, { recursive: true });

    const referenceImages = [
      {
        index: 1,
        nodeId,
        title: node.data?.title || '原图',
        role: 'base',
        assetId: sourceAsset.assetId,
        filePath: sourceAsset.filePath,
        url: sourceAsset.url,
        mimeType: null,
      },
    ];

    if (hasAnnotatedImage) {
      const stripped = annotatedImageBase64.replace(/^data:image\/[a-z0-9.+-]+;base64,/i, '');
      const buf = Buffer.from(stripped, 'base64');
      if (buf.length < 64) {
        throw new Error('标注指引图编码无效，请重试');
      }
      const guidesDir = path.join(this.storage.jobsDir, '.guides');
      fs.mkdirSync(guidesDir, { recursive: true });
      const guidePath = path.join(guidesDir, `${jobId}-annotated-guide.png`);
      fs.writeFileSync(guidePath, buf);
      referenceImages.push({
        index: 2,
        nodeId: `${nodeId}-annotated-guide`,
        title: '红线标注指引图',
        role: 'annotation-guide',
        assetId: null,
        filePath: guidePath,
        url: null,
        mimeType: 'image/png',
      });
    }

    const modeLabel =
      effectiveMode === 'erase' ? '涂抹擦除' : effectiveMode === 'annotate' ? '标注改图' : '对话精修';
    const job = this.storage.createJobRecord({
      id: jobId,
      boardPath: this.boardPath,
      nodeId,
      nodeTitle: node.data?.title || '图片精修',
      provider: execSpec.provider,
      model: execSpec.model,
      status: 'queued',
      progress: `排队中（${modeLabel} · ${execSpec.providerName}）...`,
      resolved: {
        nodeId,
        title: node.data?.title || '图片精修',
        mergedPrompt: compiledPrompt,
        negativePrompt,
        referenceImages,
        aspectRatio: node.data?.aspectRatio || 'auto',
        resolution: node.data?.resolution || 'auto',
        count: 1,
        provider: execSpec.provider,
        model: execSpec.model,
      },
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });

    this.pendingJobIds.add(jobId);
    this.broadcast('job:updated', job);

    const controller = new AbortController();
    this.activeControllers.set(jobId, controller);

    void (async () => {
      try {
        this.#updateJob(jobId, {
          status: 'running',
          progress: `正在执行${modeLabel}...`,
          startedAt: new Date().toISOString(),
        });

        const result = await this.runProvider(execSpec.provider, {
          binaryPath: execSpec.binaryPath,
          jobDir,
          assetsDir: this.storage.assetsDir,
          prompt: compiledPrompt,
          negativePrompt,
          aspectRatio: node.data?.aspectRatio || 'auto',
          resolution: node.data?.resolution || 'auto',
          referenceImages,
          model: execSpec.model,
          signal: controller.signal,
          onProgress: (msg) => {
            if (!this.disposed && !controller.signal.aborted) {
              this.#updateJob(jobId, { progress: msg });
            }
          },
        });
        if (this.disposed || controller.signal.aborted) return;

        let finalFilePath = result.filePath;
        let lockMetrics = null;
        let summaryText =
          cleanUserPrompt || (effectiveMode === 'erase' ? '涂抹区域无痕擦除' : modeLabel);

        // For pure Erase mode, surgically lock non-erased pixels bit-for-bit back to original `@图1`
        const canLockErase =
          effectiveMode === 'erase' &&
          strokes.length > 0 &&
          strokes.every((s) => !s.mode || s.mode === 'erase');
        if (canLockErase) {
          try {
            this.#updateJob(jobId, {
              progress: '正在像素级锁定未擦除区域原貌...',
            });
            const origDecoded = decodeImageFile(sourceAsset.filePath);
            const genDecoded = decodeImageFile(result.filePath);
            const comp = compositeAnnotationStrokesRgba(origDecoded, genDecoded, strokes);
            if (comp?.applied) {
              const lockedPath = path.join(jobDir, 'erase-locked.png');
              encodeImageFile(lockedPath, {
                data: comp.data,
                width: comp.width,
                height: comp.height,
                format: 'png',
              });
              finalFilePath = lockedPath;
              lockMetrics = comp.metrics || null;
              summaryText = `${summaryText} · 非擦除区像素锁定`;
            }
          } catch (err) {
            if (controller.signal.aborted) throw err;
          }
        }
        if (this.disposed || controller.signal.aborted) return;

        const skillMeta = {
          skillId:
            effectiveMode === 'erase'
              ? 'lightbox-erase'
              : effectiveMode === 'annotate'
                ? 'lightbox-annotate'
                : 'lightbox-edit',
          skillName: modeLabel,
          skillMode: 'prompt',
          sourceVersionId: matchedVersion?.id || null,
          sourceAssetId: sourceAsset.assetId,
          sourceFile: sourceAsset.file || sourceAsset.assetId,
          sourceUrl: sourceAsset.url,
          ...(lockMetrics ? { metrics: lockMetrics } : {}),
        };

        const attached = await this.#attachVersionToNode(job, finalFilePath, {
          summary: summaryText,
          modelLabel: `${modeLabel} · ${result.modelLabel || execSpec.model}`,
          promptSnapshot: cleanUserPrompt || compiledPrompt,
          skillMeta,
        });

        this.activeControllers.delete(jobId);
        this.pendingJobIds.delete(jobId);
        if (!this.disposed && !controller.signal.aborted) {
          this.#updateJob(jobId, {
            status: 'succeeded',
            progress: `${modeLabel}完成`,
            resultAssetId: attached.imported.assetId,
            resultFile: attached.imported.file,
            resultUrl: attached.url,
            versionId: attached.version.id,
            finishedAt: new Date().toISOString(),
          });
        }
      } catch (err) {
        this.activeControllers.delete(jobId);
        this.pendingJobIds.delete(jobId);
        if (!this.disposed && !controller.signal.aborted) {
          this.failJob(jobId, err);
        }
      }
    })();

    return { job };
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
        const primarySkill = resolved.attachedSkills?.[0] || null;
        let execSpec;
        let resolvedForJob = resolved;

        if (primarySkill) {
          const catalogSkill = findSkillInCatalog(primarySkill.skillId);
          if (!catalogSkill) {
            throw new Error(
              `Skill「${primarySkill.skillName}」不在内置已校验列表中，当前暂不支持本地或外部 Skill`
            );
          }
          const effectiveMode = catalogSkill.mode;
          const sourceImg = resolved.inPlaceSource || resolved.referenceImages[0] || null;

          if (effectiveMode === 'local-script') {
            if (!sourceImg?.filePath) {
              throw new Error(
                `节点「${resolved.title}」还没有可处理的图片，请先上传或生成图片后再应用 Skill「${primarySkill.skillName}」`
              );
            }
            if (primarySkill.skillId === 'hd-upscale') {
              const rt = getUpscalerRuntimeStatus();
              if (rt.status === 'downloading' || rt.status === 'verifying' || rt.status === 'extracting') {
                throw new Error(
                  `本地超分引擎正在准备中（${rt.progress}%），请等待右上角下载完成后再运行「高清修复」`
                );
              }
              if (rt.status !== 'ready') {
                startRuntimePreparation(REALESRGAN_RUNTIME_ID);
                throw new Error(
                  `首次使用「高清修复」需先下载本地超分引擎（约 ${rt.sizeMB || 45} MB），已开始在右上角后台下载，请等待完成后点击运行`
                );
              }
            }
            if (primarySkill.skillId === 'banana-color-fix') {
              const baseAnchor =
                resolved.baseAnchorSource ||
                resolved.referenceImages.find((r) => r.assetId !== sourceImg.assetId && r.filePath) ||
                null;
              if (!baseAnchor?.filePath) {
                throw new Error(
                  `「${primarySkill.skillName}」需要原始底图做色彩锚点：请在包含原图+改图多版本的节点上运行，或从上游连入原始底图节点`
                );
              }
            }
            execSpec = {
              provider: 'skill-local',
              model: primarySkill.skillName,
              binaryPath: null,
              providerName: primarySkill.skillName,
              skillExec: {
                ...primarySkill,
                mode: 'local-script',
                skillDir: catalogSkill?.skillDir || primarySkill.skillDir || null,
              },
            };
          } else if (effectiveMode === 'analyze-then-generate') {
            if (!sourceImg?.filePath) {
              throw new Error(
                `节点「${resolved.title}」还没有可修复的图片，请先上传或生成图片后再应用 Skill「${primarySkill.skillName}」`
              );
            }
            const catalog = this.getCatalog();
            const cfg = this.configStore?.getConfig() || null;
            const analysisPicked = pickConnectedProvider(
              catalog,
              'analysis',
              cfg?.analysisProvider || null
            );
            if (!analysisPicked) {
              throw new Error(
                `「${primarySkill.skillName}」第一步需要识图分析能力：请先在设置中接入任意支持画面分析的 CLI`
              );
            }
            let preferredProvider = resolved.provider;
            let preferredModel = resolved.model;
            if (primarySkill.params?.preferCrossModel !== false) {
              const sourceProvider = resolved.inPlaceSource?.provider || '';
              const crossTargetId =
                sourceProvider === 'antigravity-cli' ? 'codex-cli' : 'antigravity-cli';
              const crossProvider = pickConnectedProvider(catalog, 'imageGen', crossTargetId);
              if (crossProvider && crossProvider.id === crossTargetId) {
                preferredProvider = crossProvider.id;
                preferredModel = pickRecommendedModel(crossProvider, 'imageGen') || '';
              }
            }
            const cliSpec = this.#resolveExecutableProvider(preferredProvider, preferredModel);
            execSpec = {
              ...cliSpec,
              skillExec: {
                ...primarySkill,
                mode: 'analyze-then-generate',
                analysisProvider: cfg?.analysisProvider || analysisPicked.id,
                analysisModel: cfg?.analysisModel || null,
              },
            };
          } else {
            const directives = buildPromptSkillDirectives(
              catalogSkill || primarySkill,
              primarySkill.params,
              resolved.mergedPrompt
            );
            if (!directives.prompt && resolved.referenceImages.length === 0) {
              throw new Error(`节点「${resolved.title}」缺少图片或提示词输入，无法运行 Skill「${primarySkill.skillName}」`);
            }
            let preferredProvider = resolved.provider;
            let preferredModel = resolved.model;
            if (directives.preferCrossModel) {
              const catalog = this.getCatalog();
              const sourceProvider = resolved.inPlaceSource?.provider || '';
              const crossTargetId =
                sourceProvider === 'antigravity-cli' ? 'codex-cli' : 'antigravity-cli';
              const crossProvider = pickConnectedProvider(catalog, 'imageGen', crossTargetId);
              if (crossProvider && crossProvider.id === crossTargetId) {
                preferredProvider = crossProvider.id;
                preferredModel = pickRecommendedModel(crossProvider, 'imageGen') || '';
              }
            }
            const cliSpec = this.#resolveExecutableProvider(preferredProvider, preferredModel);
            execSpec = {
              ...cliSpec,
              skillExec: {
                ...primarySkill,
                mode: 'prompt',
                skillDir: catalogSkill?.skillDir || primarySkill.skillDir || null,
                directives,
              },
            };
            resolvedForJob = {
              ...resolved,
              mergedPrompt: directives.prompt,
              negativePrompt: [resolved.negativePrompt, directives.negativePrompt]
                .filter(Boolean)
                .join(', '),
            };
          }
        } else {
          if (!resolved.mergedPrompt && resolved.referenceImages.length === 0) {
            throw new Error(`节点「${resolved.title}」缺少提示词或参考图输入，请先连接输入节点或填写描述`);
          }
          execSpec = this.#resolveExecutableProvider(resolved.provider, resolved.model);
        }

        planned.push({ nodeId, resolved: resolvedForJob, execSpec });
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
      jobByNode.set(nodeId, {
        job,
        binaryPath: execSpec.binaryPath,
        skillExec: execSpec.skillExec || null,
      });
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
          const { job, binaryPath, skillExec } = entry;

          const latestJob = this.storage.getJob(job.id);
          if (!latestJob || latestJob.status === 'cancelled') {
            this.pendingJobIds.delete(job.id);
            continue;
          }

          const latestCanvas = this.storage.loadCanvas();
          const freshResolved = latestCanvas
            ? resolveGenerateInputs(latestCanvas.nodes, latestCanvas.edges, nodeId, (id) =>
                this.#resolveAsset(id)
              )
            : job.resolved;
          const resolved =
            skillExec?.mode === 'prompt' && skillExec.directives
              ? {
                  ...freshResolved,
                  mergedPrompt: skillExec.directives.prompt,
                  negativePrompt: [
                    freshResolved.negativePrompt,
                    skillExec.directives.negativePrompt,
                  ]
                    .filter(Boolean)
                    .join(', '),
                }
              : freshResolved;

          const sourceImgForSkill = skillExec
            ? freshResolved.inPlaceSource || freshResolved.referenceImages[0] || null
            : null;
          const buildSkillMeta = (metrics = null, extraMeta = null) =>
            skillExec
              ? {
                  skillId: skillExec.skillId,
                  skillName: skillExec.skillName,
                  skillMode: skillExec.mode,
                  sourceVersionId: sourceImgForSkill?.versionId || null,
                  sourceAssetId: sourceImgForSkill?.assetId || null,
                  sourceFile: sourceImgForSkill?.file || sourceImgForSkill?.assetId || null,
                  sourceUrl: sourceImgForSkill?.url || null,
                  params: skillExec.params || {},
                  ...(extraMeta || {}),
                  ...(metrics ? { metrics } : {}),
                }
              : null;

          const controller = new AbortController();
          this.activeControllers.set(job.id, controller);
          this.#updateJob(job.id, {
            status: 'running',
            progress: skillExec ? `正在执行 Skill「${skillExec.skillName}」...` : '正在准备执行...',
            resolved: { ...resolved, provider: job.provider, model: job.model },
            startedAt: new Date().toISOString(),
          });

          try {
            const baseJobDir = path.join(this.storage.jobsDir, job.id);
            let lastAttached = null;
            let completedCount = 0;
            const shotErrors = [];

            if (skillExec?.mode === 'local-script') {
              const baseAnchor =
                freshResolved.baseAnchorSource ||
                freshResolved.referenceImages.find(
                  (r) => r.assetId !== sourceImgForSkill?.assetId && r.filePath
                ) ||
                null;
              const result = await runLocalPixelSkill(skillExec, {
                inputPath: sourceImgForSkill?.filePath || null,
                basePath: baseAnchor?.filePath || null,
                jobDir: baseJobDir,
                signal: controller.signal,
                onProgress: (msg) => {
                  if (!this.disposed && !controller.signal.aborted) {
                    this.#updateJob(job.id, { progress: msg });
                  }
                },
              });
              if (!this.disposed && !controller.signal.aborted) {
                lastAttached = await this.#attachVersionToNode(job, result.filePath, {
                  summary: result.summary,
                  modelLabel: result.modelLabel,
                  skillMeta: buildSkillMeta(result.metrics || null),
                });
                completedCount = 1;
              }
            } else {
              let effectivePrompt = resolved.mergedPrompt;
              let effectiveNegativePrompt = resolved.negativePrompt;
              let stage1Meta = null;
              let stage1SummaryPrefix = '';

              if (skillExec?.mode === 'analyze-then-generate') {
                if (!sourceImgForSkill?.filePath) {
                  throw new Error(`节点「${resolved.title}」缺少待识别的原图文件`);
                }
                const tStage1 = Date.now();
                this.#updateJob(job.id, {
                  progress: '阶段 1/3：识图解析结构与材质，生成专属修复提示词…',
                });
                const activeCatalogSkill = findSkillInCatalog(skillExec.skillId);
                const stage1 = await this.runVision({
                  imagePath: sourceImgForSkill.filePath,
                  buildInstruction: (imgPath) =>
                    buildMaterialRegenAnalysisInstruction(imgPath, skillExec.params, activeCatalogSkill),
                  parseResult: parseMaterialRegenAnalysis,
                  provider: skillExec.analysisProvider,
                  model: skillExec.analysisModel,
                  jobDir: path.join(baseJobDir, 'stage1-analysis'),
                  assetsDir: this.storage.assetsDir,
                  signal: controller.signal,
                  catalog: this.getCatalog(),
                });
                if (this.disposed || controller.signal.aborted) return;

                const compiled = compileMaterialRegenPrompt(
                  stage1.result,
                  skillExec.params,
                  freshResolved.mergedPrompt,
                  activeCatalogSkill
                );
                effectivePrompt = compiled.prompt;
                effectiveNegativePrompt = [freshResolved.negativePrompt, compiled.negativePrompt]
                  .filter(Boolean)
                  .join(', ');
                const stage1Sec = Number(((Date.now() - tStage1) / 1000).toFixed(1));
                const catMap = {
                  portrait: '人物肖像',
                  product: '商业产品',
                  scene: '空间场景',
                  mixed: '人物+产品',
                  object: '主体对象',
                };
                const clauses = [
                  compiled.includePerson ? '人物肌理强制重生' : null,
                  compiled.includeProduct ? '产品精修' : null,
                ].filter(Boolean);
                stage1SummaryPrefix = `识图(${stage1.engine})→${catMap[compiled.category] || '全局重构'}${
                  clauses.length ? ` · ${clauses.join('+')}` : ''
                } · 识图 ${stage1Sec}s`;
                stage1Meta = {
                  generatedPrompt: compiled.prompt,
                  analysisEngine: stage1.engine,
                  metrics: {
                    action: 'analyze+regen',
                    category: compiled.category,
                    hasPerson: compiled.includePerson,
                    hasProduct: compiled.includeProduct,
                    analysisEngine: stage1.engine,
                    analysisModel: stage1.model || '',
                    stage1Seconds: stage1Sec,
                  },
                };
                this.#updateJob(job.id, {
                  progress: '阶段 2/3：按专属材质修复提示词执行全局图生图重构…',
                  resolved: {
                    ...resolved,
                    mergedPrompt: effectivePrompt,
                    negativePrompt: effectiveNegativePrompt,
                    provider: job.provider,
                    model: job.model,
                  },
                });
              }

              const count = Math.min(4, Math.max(1, Math.round(Number(resolved.count) || 1)));
              const shotIndices = Array.from({ length: count }, (_, idx) => idx + 1);
              const shotConcurrency = Math.min(2, count);
              if (count > 1 && skillExec?.mode !== 'analyze-then-generate') {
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
                  let shotPrompt = effectivePrompt;
                  let shotNegative = effectiveNegativePrompt;
                  let shotRefs = resolved.referenceImages;
                  if (!skillExec && Array.isArray(resolved.slotSkills) && resolved.slotSkills.length > 0) {
                    const exprSlots = resolved.slotSkills.filter(
                      (sk) => sk.skillId === 'expression-adjust'
                    );
                    if (exprSlots.length > 0 && !shotPrompt.includes('面部表情')) {
                      const extraExprLines = exprSlots.map((sk) => {
                        const expr = formatExpressionAxesDirective(sk.params || {});
                        return `针对插槽 ${sk.targetHandle || '目标人物'} 对应的人物，仅调整其面部表情（${expr.shortBadge}）：${expr.summary}；严格保持其身份五官、发型、服饰与画面构图完全不变。`;
                      });
                      shotPrompt = [shotPrompt, ...extraExprLines].filter(Boolean).join('\n');
                    }
                  }
                  const targetPlan = !skillExec ? resolved.targetedCharacterReplace || null : null;
                  const canProtectTargets = Boolean(
                    targetPlan &&
                      targetPlan.sourceFilePath &&
                      fs.existsSync(targetPlan.sourceFilePath) &&
                      Array.isArray(targetPlan.targets) &&
                      targetPlan.targets.length > 0 &&
                      Array.isArray(targetPlan.untouched) &&
                      targetPlan.untouched.length > 0
                  );

                  if (canProtectTargets) {
                    try {
                      fs.mkdirSync(shotDir, { recursive: true });
                      const srcMeta = decodeImageFile(targetPlan.sourceFilePath);
                      const maskScale = Math.min(1, 512 / Math.max(srcMeta.width, srcMeta.height));
                      const mw = Math.max(64, Math.round(srcMeta.width * maskScale));
                      const mh = Math.max(64, Math.round(srcMeta.height * maskScale));
                      const maskImg = renderTargetedReplaceMaskRgba(
                        mw,
                        mh,
                        targetPlan.targets.map((t) => t.subject),
                        targetPlan.untouched,
                        { mode: targetPlan.mode || 'body' }
                      );
                      const guidesDir = path.join(this.storage.jobsDir, '.guides');
                      fs.mkdirSync(guidesDir, { recursive: true });
                      const maskPath = path.join(guidesDir, `${job.id}-target-mask-guide-${i}.png`);
                      encodeImageFile(maskPath, {
                        data: maskImg.data,
                        width: maskImg.width,
                        height: maskImg.height,
                        format: 'png',
                      });
                      const maskIndex = shotRefs.length + 1;
                      shotRefs = [
                        ...shotRefs,
                        {
                          index: maskIndex,
                          nodeId: `${resolved.nodeId}-mask`,
                          title: '目标人物区域黑白蒙版',
                          role: 'edit-mask',
                          assetId: null,
                          filePath: maskPath,
                          url: null,
                          mimeType: 'image/png',
                        },
                      ];
                      const targetDesc = targetPlan.targets
                        .map((t) => {
                          const base = `人物 ${t.subject.index}（${t.subject.region} · ${t.subject.label}）`;
                          if (t.skill?.skillId === 'expression-adjust') {
                            const expr = formatExpressionAxesDirective(t.skill.params || {});
                            return `${base}【仅调整面部表情：${expr.summary}，严禁改变该人物身份长相】`;
                          }
                          return base;
                        })
                        .join('、');
                      const untouchedDesc = targetPlan.untouched
                        .map((u) => `人物 ${u.index}（${u.region} · ${u.label}）`)
                        .join('、');
                      const guardClause = [
                        `【硬性局部区域锁定】@图${maskIndex} 为与 @图1 严格对齐的黑白定位蒙版：仅白色区域对应本次允许修改的 ${targetPlan.targets.length} 位目标人物（${targetDesc}），全部黑色区域覆盖的其余 ${targetPlan.untouched.length} 位人物（${untouchedDesc}）与背景严禁做任何改动！`,
                        `严禁把替换人物的脸或五官/表情改动波及到黑色区域的任何其他人身上，严禁在最终生成图中输出黑白蒙版或边框，并严格 1:1 保持 @图1 的原始构图、机位与人物位置。`,
                      ].join('');
                      shotPrompt = `${shotPrompt}\n\n${guardClause}`;
                      const guardNeg =
                        'cloning replacement face onto other people, altering untouched people, changing all characters to same person, mask overlay, white silhouette, reframing, cropped composition';
                      shotNegative = [shotNegative, guardNeg].filter(Boolean).join(', ');
                    } catch {
                      // If source image format cannot be decoded locally, still run text-guarded edit cleanly
                    }
                  }

                  const result = await this.runProvider(job.provider, {
                    binaryPath,
                    jobDir: shotDir,
                    assetsDir: this.storage.assetsDir,
                    prompt: shotPrompt,
                    negativePrompt: shotNegative,
                    aspectRatio: resolved.aspectRatio,
                    resolution: (() => {
                      const reqRes = resolved.resolution || 'auto';
                      if (reqRes === 'auto') return 'auto';
                      const prov = this.getCatalog().find((p) => p.id === job.provider);
                      const supported = prov?.capabilities?.supportedResolutions;
                      if (Array.isArray(supported) && supported.length > 0 && !supported.includes(reqRes)) {
                        return 'auto';
                      }
                      return reqRes;
                    })(),
                    referenceImages: shotRefs,
                    model: job.model,
                    signal: controller.signal,
                    onProgress: (msg) => {
                      if (!this.disposed && !controller.signal.aborted) {
                        const stagePrefix =
                          skillExec?.mode === 'analyze-then-generate' ? '阶段 2/3：' : '';
                        this.#updateJob(job.id, { progress: `${prefix}${stagePrefix}${msg}` });
                      }
                    },
                  });
                  if (this.disposed || controller.signal.aborted) return;

                  let finalFilePath = result.filePath;
                  let lockMetrics = null;
                  let targetLockSummary = '';

                  if (canProtectTargets) {
                    this.#updateJob(job.id, {
                      progress: `${prefix}正在像素级锁定其余 ${targetPlan.untouched.length} 位未替换人物原貌…`,
                    });
                    try {
                      const origDecoded = decodeImageFile(targetPlan.sourceFilePath);
                      const genDecoded = decodeImageFile(result.filePath);
                      const comp = compositeTargetedRegionsRgba(
                        origDecoded,
                        genDecoded,
                        targetPlan.targets.map((t) => t.subject),
                        targetPlan.untouched,
                        { mode: targetPlan.mode || 'body' }
                      );
                      if (comp?.applied) {
                        const protectedPath = path.join(shotDir, `targeted-protected-${i}.png`);
                        encodeImageFile(protectedPath, {
                          data: comp.data,
                          width: comp.width,
                          height: comp.height,
                          format: 'png',
                        });
                        finalFilePath = protectedPath;
                        lockMetrics = comp.metrics || null;
                        targetLockSummary = `定向修改 ${targetPlan.targets.length} 人 · 像素锁定其余 ${targetPlan.untouched.length} 人原貌`;
                      }
                    } catch (compErr) {
                      if (controller.signal.aborted) throw compErr;
                    }
                  }

                  const directiveLockStrength = Number(
                    skillExec?.directives?.colorLockStrength || 0
                  );
                  const isHdUpscaleLock =
                    skillExec?.skillId === 'hd-upscale' && skillExec?.params?.lockColor !== false;
                  const preserveHigherRes = Boolean(
                    skillExec?.directives?.preserveHigherRes || isHdUpscaleLock
                  );
                  const needsColorLock =
                    sourceImgForSkill?.filePath &&
                    (skillExec?.skillId === 'material-regen-denoise' ||
                      skillExec?.skillId === 'gpt-clean-redraw' ||
                      isHdUpscaleLock ||
                      directiveLockStrength > 0);
                  const effectiveLockStrength =
                    directiveLockStrength > 0 ? directiveLockStrength : isHdUpscaleLock ? 45 : 72;

                  if (needsColorLock) {
                    this.#updateJob(job.id, {
                      progress:
                        skillExec?.mode === 'analyze-then-generate'
                          ? `${prefix}阶段 3/3：锁定原图滤镜/色光/黑位并清除暗部颗粒与色带…`
                          : preserveHigherRes
                            ? `${prefix}正在锁定原图色彩并输出无损超清 PNG…`
                            : `${prefix}正在锁定原图色彩与暗部去色带（无损 PNG）…`,
                    });
                    try {
                      const lockedOutPath = path.join(shotDir, `skill-color-locked-${i}.png`);
                      const locked = await runColorLockPostProcess({
                        origPath: sourceImgForSkill.filePath,
                        genPath: result.filePath,
                        outPath: lockedOutPath,
                        strength: effectiveLockStrength,
                        preserveHigherRes,
                        signal: controller.signal,
                      });
                      if (locked?.filePath) {
                        finalFilePath = locked.filePath;
                        lockMetrics = locked.metrics || null;
                      }
                    } catch (lockErr) {
                      if (controller.signal.aborted) throw lockErr;
                      // If source format is unsupported (e.g. WebP), keep Stage 2 image safely
                    }
                  }
                  if (this.disposed || controller.signal.aborted) return;

                  const mergedMetrics =
                    stage1Meta?.metrics || lockMetrics
                      ? { ...(stage1Meta?.metrics || {}), ...(lockMetrics || {}) }
                      : null;
                  const lockNote =
                    lockMetrics && typeof lockMetrics.rgb_mean_drift === 'number'
                      ? ` · 锁色偏 ${lockMetrics.rgb_mean_drift} · 无损 ${lockMetrics.restored_size}`
                      : '';
                  const finalSummary = stage1SummaryPrefix
                    ? `${stage1SummaryPrefix}${lockNote}`
                    : targetLockSummary
                      ? targetLockSummary
                      : lockNote
                        ? `原图滤镜锁色去噪${lockNote}`
                        : result.rawOutput;

                  const attached = await this.#attachVersionToNode(job, finalFilePath, {
                    summary: finalSummary,
                    modelLabel: skillExec
                      ? `${skillExec.skillName} · ${result.modelLabel || job.model}`
                      : result.modelLabel,
                    promptSnapshot: effectivePrompt,
                    skillMeta: buildSkillMeta(
                      mergedMetrics,
                      stage1Meta
                        ? {
                            generatedPrompt: stage1Meta.generatedPrompt,
                            analysisEngine: stage1Meta.analysisEngine,
                          }
                        : null
                    ),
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
            }

            const totalCount =
              skillExec?.mode === 'local-script'
                ? 1
                : Math.min(4, Math.max(1, Math.round(Number(resolved.count) || 1)));
            this.activeControllers.delete(job.id);
            this.pendingJobIds.delete(job.id);
            if (!this.disposed && !controller.signal.aborted) {
              if (lastAttached) {
                const summary =
                  totalCount > 1
                    ? shotErrors.length > 0
                      ? `生成完成（成功 ${completedCount}/${totalCount} 张）`
                      : `生成完成（共 ${totalCount} 张）`
                    : skillExec
                      ? `Skill「${skillExec.skillName}」完成`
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
