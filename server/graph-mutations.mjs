import crypto from 'node:crypto';
import path from 'node:path';
import { autoLayoutNodes, resolveGenerateInputs, validateEdge } from './dag.mjs';

export function hydrateCanvasUrls(canvas, formatAssetUrl) {
  if (!canvas || typeof formatAssetUrl !== 'function') return canvas;
  const nodes = (canvas.nodes || []).map((node) => {
    if (node.type === 'image' && node.data?.assetId) {
      return {
        ...node,
        data: {
          ...node.data,
          url: formatAssetUrl(node.data.assetId),
        },
      };
    }
    if (node.type === 'generate') {
      const versions = Array.isArray(node.data?.versions)
        ? node.data.versions.map((v) => ({
            ...v,
            url: v.assetId ? formatAssetUrl(v.assetId) : v.url,
          }))
        : [];
      const inlineRefs = Array.isArray(node.data?.inlineRefs)
        ? node.data.inlineRefs.map((ref) => ({
            ...ref,
            url: ref.assetId ? formatAssetUrl(ref.assetId) : ref.url,
          }))
        : [];
      return {
        ...node,
        data: {
          ...node.data,
          versions,
          inlineRefs,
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

export function summarizeCanvasGraph(canvas, storage, formatAssetUrl) {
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
    if (node.type === 'image') {
      const asset = node.data?.assetId ? storage.getAsset(node.data.assetId) : null;
      return {
        ...base,
        role: node.data?.role || 'reference',
        assetId: node.data?.assetId || null,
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
      const activeAsset = activeVer?.assetId ? storage.getAsset(activeVer.assetId) : null;
      return {
        ...base,
        provider: node.data?.provider || 'antigravity-cli',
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
    .listJobs(hydrated.id)
    .filter((j) => j.status === 'awaiting_agent' || j.status === 'running' || j.status === 'queued');

  return {
    canvasId: hydrated.id,
    canvasName: hydrated.name,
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
      if (nodeType === 'image' && nextData.filePath && !nextData.assetId) {
        const imported = storage.importAssetFromFile(nextData.filePath, { source: 'agent' });
        nextData = {
          ...nextData,
          assetId: imported.assetId,
          url: formatAssetUrl(imported.assetId),
          filename: imported.filename,
        };
        delete nextData.filePath;
      }
      if (nodeType === 'generate') {
        nextData = {
          title: '生图节点',
          provider: 'antigravity-cli',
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
        const imported = storage.importAssetFromFile(patchData.filePath, { source: 'agent' });
        patchData = {
          ...patchData,
          assetId: imported.assetId,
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
        (srcNode?.type === 'prompt' || srcNode?.type === 'concat' ? 'prompt-out' : 'image-out');
      const defaultTgtHandle =
        item.targetHandle ||
        (tgtNode?.type === 'generate'
          ? 'any-in'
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

export function attachImageToNode(
  canvas,
  {
    nodeId = null,
    imagePath,
    summary = '',
    modelLabel = 'Antigravity Agent',
    promptSnapshot = '',
    provider = 'antigravity-cli',
    title = 'Agent 生成图',
  },
  storage,
  formatAssetUrl
) {
  const imported = storage.importAssetFromFile(imagePath, {
    filename: path.basename(imagePath),
    source: provider,
  });
  const url = formatAssetUrl(imported.assetId);
  const version = {
    id: `ver-${crypto.randomUUID().slice(0, 8)}`,
    assetId: imported.assetId,
    url,
    createdAt: new Date().toISOString(),
    provider,
    model: modelLabel,
    promptSnapshot,
    summary,
  };

  let nodes = [...(canvas.nodes || [])];
  let targetNodeId = nodeId;
  const idx = targetNodeId ? nodes.findIndex((n) => n.id === targetNodeId) : -1;

  if (idx >= 0 && nodes[idx].type === 'generate') {
    const existing = nodes[idx];
    const versions = Array.isArray(existing.data?.versions)
      ? [...existing.data.versions, version]
      : [version];
    nodes[idx] = {
      ...existing,
      data: {
        ...existing.data,
        versions,
        activeVersionId: version.id,
      },
    };
  } else if (idx >= 0 && nodes[idx].type === 'image') {
    const existing = nodes[idx];
    nodes[idx] = {
      ...existing,
      data: {
        ...existing.data,
        assetId: imported.assetId,
        url,
        filename: imported.filename,
      },
    };
  } else {
    targetNodeId = targetNodeId || `gen-${crypto.randomUUID().slice(0, 8)}`;
    const maxX = nodes.reduce((m, n) => Math.max(m, n.position?.x ?? 100), 100);
    nodes.push({
      id: targetNodeId,
      type: 'generate',
      position: { x: maxX + 360, y: 120 },
      data: {
        title,
        provider,
        model: modelLabel,
        aspectRatio: 'auto',
        extraPrompt: promptSnapshot,
        versions: [version],
        activeVersionId: version.id,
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
