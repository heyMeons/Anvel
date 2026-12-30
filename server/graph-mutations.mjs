import crypto from 'node:crypto';
import path from 'node:path';
import { autoLayoutNodes, resolveGenerateInputs, validateEdge } from './dag.mjs';

function getRefId(obj) {
  return obj?.file || obj?.assetId || null;
}

export function hydrateCanvasUrls(canvas, formatAssetUrl) {
  if (!canvas || typeof formatAssetUrl !== 'function') return canvas;
  const nodes = (Array.isArray(canvas.nodes) ? canvas.nodes : []).map((node) => {
    if (node.type === 'image') {
      const refId = getRefId(node.data);
      if (refId) {
        return {
          ...node,
          data: {
            ...node.data,
            assetId: refId,
            file: refId,
            url: formatAssetUrl(refId),
          },
        };
      }
      return node;
    }
    if (node.type === 'generate') {
      const versions = Array.isArray(node.data?.versions)
        ? node.data.versions.map((v) => {
            const refId = getRefId(v);
            const skillSrcRef = v.skillMeta?.sourceFile || v.skillMeta?.sourceAssetId || null;
            const hydratedSkillMeta = v.skillMeta
              ? {
                  ...v.skillMeta,
                  ...(skillSrcRef
                    ? {
                        sourceAssetId: skillSrcRef,
                        sourceFile: skillSrcRef,
                        sourceUrl: formatAssetUrl(skillSrcRef),
                      }
                    : {}),
                }
              : undefined;
            return {
              ...v,
              ...(refId ? { assetId: refId, file: refId, url: formatAssetUrl(refId) } : {}),
              ...(hydratedSkillMeta ? { skillMeta: hydratedSkillMeta } : {}),
            };
          })
        : [];
      const inlineRefs = Array.isArray(node.data?.inlineRefs)
        ? node.data.inlineRefs.map((ref) => {
            const refId = getRefId(ref);
            return {
              ...ref,
              ...(refId ? { assetId: refId, file: refId, url: formatAssetUrl(refId) } : {}),
            };
          })
        : [];
      const rawDetect = node.data?.subjectDetection;
      const hydratedDetection =
        rawDetect && typeof rawDetect === 'object'
          ? {
              ...rawDetect,
              ...(rawDetect.sourceAssetId
                ? { sourceUrl: formatAssetUrl(rawDetect.sourceAssetId) }
                : {}),
            }
          : rawDetect;
      return {
        ...node,
        data: {
          ...node.data,
          versions,
          inlineRefs,
          ...(rawDetect !== undefined ? { subjectDetection: hydratedDetection } : {}),
        },
      };
    }
    return node;
  });
  return {
    ...canvas,
    nodes,
  };
}

export function summarizeCanvasGraph(canvas, storage, formatAssetUrl, boardPath = '') {
  const hydrated = hydrateCanvasUrls(canvas, formatAssetUrl);
  const nodesSummary = (hydrated.nodes || []).map((node) => {
    const base = {
      id: node.id,
      type: node.type,
      position: node.position,
      title: node.data?.title || node.id,
    };
    if (node.type === 'prompt') {
      return { ...base, role: node.data?.role || 'main', text: node.data?.text || '' };
    }
    if (node.type === 'concat') {
      return {
        ...base,
        separator: node.data?.separator || ', ',
        extraText: node.data?.extraText || '',
      };
    }
    if (node.type === 'skill') {
      return {
        ...base,
        skillId: node.data?.skillId || '',
        skillName: node.data?.skillName || base.title,
        mode: node.data?.mode || 'prompt',
        params: node.data?.params || {},
        ...(node.data?.reversePrompt
          ? {
              reversePrompt: {
                status: node.data.reversePrompt.status || 'idle',
                sourceNodeId: node.data.reversePrompt.sourceNodeId || null,
                outputNodeId: node.data.reversePrompt.outputNodeId || null,
                text: node.data.reversePrompt.text || '',
              },
            }
          : {}),
      };
    }
    if (node.type === 'image') {
      const refId = getRefId(node.data);
      const asset = refId ? storage.getAsset(refId) : null;
      return {
        ...base,
        role: node.data?.role || 'reference',
        assetId: refId,
        file: refId,
        filePath: asset?.filePath || null,
        url: node.data?.url || null,
      };
    }
    if (node.type === 'generate') {
      const resolved = resolveGenerateInputs(hydrated.nodes, hydrated.edges, node.id, (aid) => {
        const rec = storage.getAsset(aid);
        return rec ? { ...rec, url: formatAssetUrl(aid) } : null;
      });
      const activeVer =
        (node.data?.versions || []).find((v) => v.id === node.data?.activeVersionId) ||
        (node.data?.versions || []).at(-1);
      const activeRef = getRefId(activeVer);
      const activeAsset = activeRef ? storage.getAsset(activeRef) : null;
      return {
        ...base,
        provider: node.data?.provider || '',
        model: node.data?.model || '',
        aspectRatio: node.data?.aspectRatio || 'auto',
        extraPrompt: node.data?.extraPrompt || '',
        resolvedPrompt: resolved.mergedPrompt,
        negativePrompt: resolved.negativePrompt,
        referenceImages: resolved.referenceImages.map((r) => ({
          nodeId: r.nodeId,
          title: r.title,
          role: r.role,
          filePath: r.filePath,
        })),
        activeVersionId: activeVer?.id || null,
        activeImageFile: activeRef,
        activeImageFilePath: activeAsset?.filePath || null,
        analysis: node.data?.analysis?.dimensions?.length
          ? {
              status: node.data.analysis.status,
              dimensions: node.data.analysis.dimensions.map((d) => ({
                key: d.key,
                label: d.label,
                prompt: d.prompt,
                sourceHandle: `prompt-out-${d.key}`,
              })),
              allSourceHandle: 'prompt-out-all',
            }
          : null,
        activeImageUrl: activeVer?.url || null,
        versionCount: (node.data?.versions || []).length,
      };
    }
    return base;
  });

  const pendingJobs = storage
    .listJobs()
    .filter((j) => j.status === 'awaiting_agent' || j.status === 'running' || j.status === 'queued');

  return {
    boardPath,
    canvasId: boardPath || 'board',
    canvasName: hydrated.name,
    boardDir: storage.dataDir,
    nodes: nodesSummary,
    edges: hydrated.edges || [],
    pendingJobs,
  };
}

export function applyCanvasMutations(canvas, operations, storage, formatAssetUrl) {
  let nodes = [...(canvas.nodes || [])];
  let edges = [...(canvas.edges || [])];
  const applied = [];

  for (const item of operations || []) {
    if (item.op === 'add_node') {
      const nodeId = item.id || `${item.type || 'prompt'}-${crypto.randomUUID().slice(0, 8)}`;
      const nodeType = item.type || 'prompt';
      let nextData = { ...(item.data || {}) };
      if (nodeType === 'image' && nextData.filePath && !nextData.assetId && !nextData.file) {
        const imported = storage.importAssetFromFile(nextData.filePath, {
          source: 'agent',
          bucket: 'uploads',
        });
        nextData = {
          ...nextData,
          assetId: imported.assetId,
          file: imported.file,
          url: formatAssetUrl(imported.assetId),
          filename: imported.filename,
        };
        delete nextData.filePath;
      }
      if (nodeType === 'generate') {
        nextData = {
          title: '空白图片节点',
          provider: '',
          model: '',
          aspectRatio: 'auto',
          extraPrompt: '',
          versions: [],
          activeVersionId: null,
          ...nextData,
        };
      } else if (nodeType === 'prompt') {
        nextData = {
          title: '提示词',
          role: 'main',
          text: '',
          ...nextData,
        };
      } else if (nodeType === 'concat') {
        nextData = {
          title: '提示词合并',
          separator: ', ',
          extraText: '',
          ...nextData,
        };
      }
      const pos = item.position || {
        x: 120 + (nodes.length % 3) * 360,
        y: 80 + Math.floor(nodes.length / 3) * 260,
      };
      nodes.push({ id: nodeId, type: nodeType, position: pos, data: nextData });
      applied.push({ op: 'add_node', id: nodeId, type: nodeType });
    } else if (item.op === 'update_node') {
      const idx = nodes.findIndex((n) => n.id === item.id);
      if (idx < 0) throw new Error(`update_node: node not found: ${item.id}`);
      let patchData = { ...(item.data || {}) };
      if (nodes[idx].type === 'image' && patchData.filePath) {
        const imported = storage.importAssetFromFile(patchData.filePath, {
          source: 'agent',
          bucket: 'uploads',
        });
        patchData = {
          ...patchData,
          assetId: imported.assetId,
          file: imported.file,
          url: formatAssetUrl(imported.assetId),
          filename: imported.filename,
        };
        delete patchData.filePath;
      }
      nodes[idx] = {
        ...nodes[idx],
        position: item.position ?? nodes[idx].position,
        data: { ...nodes[idx].data, ...patchData },
      };
      applied.push({ op: 'update_node', id: item.id });
    } else if (item.op === 'delete_node') {
      nodes = nodes.filter((n) => n.id !== item.id);
      edges = edges.filter((e) => e.source !== item.id && e.target !== item.id);
      applied.push({ op: 'delete_node', id: item.id });
    } else if (item.op === 'connect') {
      const srcNode = nodes.find((n) => n.id === item.source);
      const tgtNode = nodes.find((n) => n.id === item.target);
      const defaultSrcHandle =
        item.sourceHandle ||
        (srcNode?.type === 'skill'
          ? 'skill-out'
          : srcNode?.type === 'prompt' || srcNode?.type === 'concat'
            ? 'prompt-out'
            : 'image-out');
      const isTargetReverseSkill =
        tgtNode?.type === 'skill' &&
        (tgtNode.data?.mode === 'image-to-prompt' || tgtNode.data?.skillId === 'reverse-prompt');
      const isSourceReverseSkill =
        srcNode?.type === 'skill' &&
        (srcNode.data?.mode === 'image-to-prompt' || srcNode.data?.skillId === 'reverse-prompt');
      const defaultTgtHandle =
        item.targetHandle ||
        (tgtNode?.type === 'generate'
          ? 'any-in'
          : isTargetReverseSkill
            ? 'image-in'
            : isSourceReverseSkill && tgtNode?.type === 'prompt'
              ? 'prompt-in'
              : defaultSrcHandle.startsWith('prompt')
                ? 'prompt-in'
                : 'image-in');
      const candidate = {
        id: item.edgeId || `edge-${crypto.randomUUID().slice(0, 8)}`,
        source: item.source,
        sourceHandle: defaultSrcHandle,
        target: item.target,
        targetHandle: defaultTgtHandle,
        type: 'typed',
      };
      const check = validateEdge(nodes, edges, candidate);
      if (!check.valid) throw new Error(`connect failed: ${check.reason}`);
      edges.push(candidate);
      applied.push({ op: 'connect', edgeId: candidate.id, source: candidate.source, target: candidate.target });
    } else if (item.op === 'disconnect') {
      edges = edges.filter((e) => {
        if (item.edgeId) return e.id !== item.edgeId;
        return !(e.source === item.source && e.target === item.target);
      });
      applied.push({ op: 'disconnect' });
    } else if (item.op === 'auto_layout') {
      nodes = autoLayoutNodes(nodes, edges);
      applied.push({ op: 'auto_layout' });
    }
  }

  const saved = hydrateCanvasUrls(storage.saveCanvas({ ...canvas, nodes, edges }), formatAssetUrl);
  return { canvas: saved, applied };
}

export function appendVersionWithNumber(prevVersions, newVersion, existingNext) {
  const list = Array.isArray(prevVersions) ? prevVersions : [];
  let maxNum = 0;
  const stamped = list.map((v, idx) => {
    const num =
      typeof v?.versionNumber === 'number' && Number.isInteger(v.versionNumber) && v.versionNumber >= 1
        ? v.versionNumber
        : idx + 1;
    if (num > maxNum) maxNum = num;
    return v?.versionNumber === num ? v : { ...v, versionNumber: num };
  });
  const storedNext =
    typeof existingNext === 'number' && Number.isInteger(existingNext) && existingNext >= 1
      ? existingNext
      : 1;
  const assignedNum = Math.max(storedNext, maxNum + 1);
  const appended = { ...newVersion, versionNumber: assignedNum };
  return {
    versions: [...stamped, appended],
    appended,
    nextVersionNumber: assignedNum + 1,
  };
}

export function attachImageToNode(
  canvas,
  {
    nodeId = null,
    imagePath,
    summary = '',
    modelLabel = 'Meon Agent',
    promptSnapshot = '',
    provider = 'agent',
    title = 'Agent 生成图',
  },
  storage,
  formatAssetUrl
) {
  const imported = storage.importAssetFromFile(imagePath, {
    filename: path.basename(imagePath),
    source: provider || 'agent',
    bucket: 'outputs',
    label: title || 'agent-output',
  });
  const url = formatAssetUrl(imported.assetId);
  const version = {
    id: `ver-${crypto.randomUUID().slice(0, 8)}`,
    assetId: imported.assetId,
    file: imported.file,
    url,
    createdAt: new Date().toISOString(),
    provider: provider || 'agent',
    model: modelLabel,
    promptSnapshot,
    summary,
  };

  let nodes = [...(canvas.nodes || [])];
  let targetNodeId = nodeId;
  const idx = targetNodeId ? nodes.findIndex((n) => n.id === targetNodeId) : -1;

  if (idx >= 0 && nodes[idx].type === 'generate') {
    const existing = nodes[idx];
    const { versions, appended, nextVersionNumber } = appendVersionWithNumber(
      existing.data?.versions,
      version,
      existing.data?.nextVersionNumber
    );
    version.versionNumber = appended.versionNumber;
    nodes[idx] = {
      ...existing,
      data: {
        ...existing.data,
        versions,
        nextVersionNumber,
        activeVersionId: appended.id,
      },
    };
  } else if (idx >= 0 && nodes[idx].type === 'image') {
    const existing = nodes[idx];
    nodes[idx] = {
      ...existing,
      data: {
        ...existing.data,
        assetId: imported.assetId,
        file: imported.file,
        url,
        filename: imported.filename,
      },
    };
  } else {
    targetNodeId = targetNodeId || `gen-${crypto.randomUUID().slice(0, 8)}`;
    const maxX = nodes.reduce((m, n) => Math.max(m, n.position?.x ?? 100), 100);
    const { versions, appended, nextVersionNumber } = appendVersionWithNumber([], version, 1);
    version.versionNumber = appended.versionNumber;
    nodes.push({
      id: targetNodeId,
      type: 'generate',
      position: { x: maxX + 360, y: 120 },
      data: {
        title,
        provider: provider || '',
        model: modelLabel,
        aspectRatio: 'auto',
        extraPrompt: promptSnapshot,
        versions,
        nextVersionNumber,
        activeVersionId: appended.id,
      },
    });
  }

  const saved = hydrateCanvasUrls(storage.saveCanvas({ ...canvas, nodes }), formatAssetUrl);
  return {
    canvas: saved,
    nodeId: targetNodeId,
    version,
    asset: { ...imported, url },
  };
}
