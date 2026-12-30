import type { CanvasEdge, CanvasNode } from '../types';

const PROMPT_ROLE_PREFIX: Record<string, string> = {
  main: '',
  style: '[风格]',
  composition: '[构图]',
  detail: '[细节]',
};

export const SLOT_HANDLE_PREFIX = 'slot-in-';

export function isSlotHandle(handle?: string | null): boolean {
  return typeof handle === 'string' && handle.startsWith(SLOT_HANDLE_PREFIX);
}

/** Whether a skill node takes an image in and outputs text into a `prompt` node (e.g. `reverse-prompt`). */
export function isImageToPromptSkillNode(
  node?: { type?: string; data?: Record<string, unknown> } | null
): boolean {
  return Boolean(
    node &&
      node.type === 'skill' &&
      (node.data?.mode === 'image-to-prompt' || node.data?.skillId === 'reverse-prompt')
  );
}

export function getHandleChannel(
  handleId?: string | null,
  direction?: 'source' | 'target',
  nodeType?: string
): 'prompt' | 'image' | 'skill' | 'any' | null {
  if (typeof handleId === 'string') {
    if (handleId === 'any-in') return 'any';
    if (handleId === 'skill-out') return 'skill';
    if (handleId.startsWith(SLOT_HANDLE_PREFIX)) return 'image';
    if (handleId.startsWith('prompt')) return 'prompt';
    if (handleId.startsWith('image')) return 'image';
  }
  if (direction === 'source') {
    if (nodeType === 'skill') return 'skill';
    if (nodeType === 'prompt' || nodeType === 'concat') return 'prompt';
    if (nodeType === 'image' || nodeType === 'generate') return 'image';
  }
  if (direction === 'target') {
    if (nodeType === 'skill') return null;
    if (nodeType === 'concat' || nodeType === 'prompt') return 'prompt';
    if (nodeType === 'generate') return 'any';
  }
  return null;
}

/** Image nodes expose analysis dimensions via `prompt-out-<key>` / `prompt-out-all` handles. */
export const ANALYSIS_HANDLE_PREFIX = 'prompt-out-';
export const ANALYSIS_ALL_HANDLE = 'prompt-out-all';

export const ANALYSIS_TAGS: Record<string, string> = {
  pose: '动作参考',
  style: '画风参考',
  linework: '线条参考',
  composition: '构图参考',
  lighting: '光影参考',
  color: '色彩参考',
};

export function isAnalysisHandle(handle?: string | null): boolean {
  return typeof handle === 'string' && handle.startsWith(ANALYSIS_HANDLE_PREFIX);
}

function tagDimension(d?: { key: string; label: string; prompt: string }): string {
  const text = String(d?.prompt || '').trim();
  if (!d || !text) return '';
  return `[${ANALYSIS_TAGS[d.key] || `${d.label || d.key}参考`}] ${text}`;
}

/** Tagged auxiliary text an image node emits via an analysis handle (single dimension or all). */
export function getAnalysisOutputText(node: CanvasNode | undefined, sourceHandle?: string | null): string {
  if (!node || node.type !== 'generate' || !isAnalysisHandle(sourceHandle)) return '';
  const dims = node.data.analysis?.dimensions || [];
  const key = String(sourceHandle).slice(ANALYSIS_HANDLE_PREFIX.length);
  if (key === 'all') return dims.map(tagDimension).filter(Boolean).join('\n');
  return tagDimension(dims.find((d) => d.key === key));
}

function isPromptSourceEdge(e: CanvasEdge, srcType?: string): boolean {
  return srcType === 'prompt' || srcType === 'concat' || isAnalysisHandle(e.sourceHandle);
}

export function wouldCreateCycle(edges: CanvasEdge[], sourceId: string, targetId: string): boolean {
  if (sourceId === targetId) return true;
  const adj = new Map<string, string[]>();
  for (const edge of edges) {
    const list = adj.get(edge.source) || [];
    list.push(edge.target);
    adj.set(edge.source, list);
  }
  const visited = new Set<string>();
  const stack = [targetId];
  while (stack.length > 0) {
    const curr = stack.pop()!;
    if (curr === sourceId) return true;
    if (visited.has(curr)) continue;
    visited.add(curr);
    for (const next of adj.get(curr) || []) {
      if (!visited.has(next)) stack.push(next);
    }
  }
  return false;
}

export function validateEdgeClient(
  nodes: CanvasNode[],
  edges: CanvasEdge[],
  candidate: {
    source: string;
    sourceHandle?: string | null;
    target: string;
    targetHandle?: string | null;
  }
): { valid: boolean; reason?: string } {
  const nodeMap = new Map(nodes.map((n) => [n.id, n]));
  const src = nodeMap.get(candidate.source);
  const tgt = nodeMap.get(candidate.target);
  if (!src || !tgt) return { valid: false, reason: '节点不存在' };
  if (src.id === tgt.id) return { valid: false, reason: '不能连接节点自身' };
  if (tgt.type === 'skill') {
    if (!isImageToPromptSkillNode(tgt)) {
      return { valid: false, reason: 'Skill 节点只能向外连接到图片节点，不能被连入' };
    }
    const inCh = getHandleChannel(candidate.sourceHandle, 'source', src.type);
    if (inCh !== 'image' || isAnalysisHandle(candidate.sourceHandle)) {
      return { valid: false, reason: '「反推提示词」左侧仅接受图片节点连入' };
    }
  }
  const isPersonSlot =
    typeof candidate.targetHandle === 'string' &&
    candidate.targetHandle.startsWith('slot-in-character-');
  const skillSupportsPersonSlot =
    src.type === 'skill' &&
    (src.data?.skillId === 'expression-adjust' || Boolean(src.data?.supportsPersonSlot));

  if (src.type === 'skill') {
    if (isImageToPromptSkillNode(src)) {
      if (tgt.type !== 'prompt') {
        return {
          valid: false,
          reason: '「反推提示词」仅向文本节点输出，请将图片连入其左侧端口',
        };
      }
    } else {
      if (tgt.type !== 'generate') {
        return { valid: false, reason: 'Skill 节点只能连接到图片 / 生图节点' };
      }
      if (isSlotHandle(candidate.targetHandle) && !(isPersonSlot && skillSupportsPersonSlot)) {
        return {
          valid: false,
          reason: skillSupportsPersonSlot
            ? '请将此 Skill 连接到图片节点左侧主输入口，或「识别人物」的人物插槽'
            : '请将 Skill 连接到图片节点左侧主输入口',
        };
      }
    }
  }

  const srcCh = getHandleChannel(candidate.sourceHandle, 'source', src.type);
  const tgtCh =
    tgt.type === 'skill' && isImageToPromptSkillNode(tgt)
      ? 'image'
      : getHandleChannel(candidate.targetHandle, 'target', tgt.type);
  if (!srcCh || !tgtCh) return { valid: false, reason: '端口类型未知' };
  const allowSkillOnPersonSlot = srcCh === 'skill' && isPersonSlot && skillSupportsPersonSlot;
  const allowImageToPromptOutput =
    isImageToPromptSkillNode(src) && tgt.type === 'prompt' && tgtCh === 'prompt';
  if (!allowSkillOnPersonSlot && !allowImageToPromptOutput && tgtCh !== 'any' && srcCh !== tgtCh) {
    return {
      valid: false,
      reason: `类型不匹配：${srcCh === 'prompt' ? '提示词' : '图片'}端口无法接入${tgtCh === 'prompt' ? '提示词' : '图片'}端口`,
    };
  }

  const dup = edges.some(
    (e) =>
      e.source === candidate.source &&
      e.target === candidate.target &&
      (e.sourceHandle || '') === (candidate.sourceHandle || '') &&
      (e.targetHandle || '') === (candidate.targetHandle || '')
  );
  if (dup) return { valid: false, reason: '端口已连接' };
  if (wouldCreateCycle(edges, candidate.source, candidate.target)) {
    return { valid: false, reason: '禁止形成循环连线' };
  }
  return { valid: true };
}

function compareByPos(a: CanvasNode, b: CanvasNode): number {
  const ay = a.position?.y ?? 0;
  const by = b.position?.y ?? 0;
  if (Math.abs(ay - by) > 12) return ay - by;
  const ax = a.position?.x ?? 0;
  const bx = b.position?.x ?? 0;
  if (ax !== bx) return ax - bx;
  return a.id.localeCompare(b.id);
}

function sortIncomingPromptSources(targetNode: CanvasNode | undefined, list: CanvasNode[]): CanvasNode[] {
  const slotOrder =
    targetNode?.type === 'concat' && Array.isArray(targetNode.data.slotOrder)
      ? targetNode.data.slotOrder
      : [];
  if (slotOrder.length === 0) {
    return list.sort(compareByPos);
  }
  const orderMap = new Map(slotOrder.map((id, idx) => [id, idx]));
  return list.sort((a, b) => {
    const ai = orderMap.get(a.id);
    const bi = orderMap.get(b.id);
    if (ai !== undefined && bi !== undefined) return ai - bi;
    if (ai !== undefined) return -1;
    if (bi !== undefined) return 1;
    return compareByPos(a, b);
  });
}

export interface ConcatSlotItem {
  nodeId: string;
  title: string;
  role: string;
  text: string;
  type: 'prompt' | 'concat' | 'analysis';
}

export function resolveConcatSlots(
  nodes: CanvasNode[],
  edges: CanvasEdge[],
  concatNodeId: string
): ConcatSlotItem[] {
  const nodeMap = new Map(nodes.map((n) => [n.id, n]));
  const targetNode = nodeMap.get(concatNodeId);
  const incomingRaw = edges
    .filter((e) => {
      if (e.target !== concatNodeId) return false;
      const srcType = nodeMap.get(e.source)?.type;
      if (!isPromptSourceEdge(e, srcType)) return false;
      return (
        e.targetHandle === 'prompt-in' ||
        e.targetHandle === 'any-in' ||
        (!e.targetHandle && getHandleChannel(e.sourceHandle, 'source', srcType) === 'prompt')
      );
    })
    .map((e) => ({ src: nodeMap.get(e.source), handle: e.sourceHandle }))
    .filter((x): x is { src: CanvasNode; handle: string | null | undefined } => Boolean(x.src));

  const seen = new Set<string>();
  const uniqueSources: CanvasNode[] = [];
  const handleBySource = new Map<string, string | null | undefined>();
  for (const { src, handle } of incomingRaw) {
    if (seen.has(src.id)) continue;
    seen.add(src.id);
    uniqueSources.push(src);
    handleBySource.set(src.id, handle);
  }

  return sortIncomingPromptSources(targetNode, uniqueSources).map((src) => {
    if (src.type === 'generate') {
      const handle = handleBySource.get(src.id);
      const key = String(handle || '').slice(ANALYSIS_HANDLE_PREFIX.length);
      const dimLabel =
        key === 'all' ? '全部维度' : src.data.analysis?.dimensions?.find((d) => d.key === key)?.label;
      return {
        nodeId: src.id,
        title: `${src.data.title || '图片'} · ${dimLabel || '分析'}`,
        role: 'analysis',
        text: getAnalysisOutputText(src, handle),
        type: 'analysis',
      };
    }
    if (src.type === 'concat') {
      const subPreview = resolvePromptPreview(nodes, edges, src.id);
      return {
        nodeId: src.id,
        title: src.data.title || '提示词合并',
        role: 'concat',
        text: subPreview.mergedPrompt || src.data.extraText || '',
        type: 'concat',
      };
    }
    return {
      nodeId: src.id,
      title: src.type === 'prompt' ? src.data.title || '提示词' : src.id,
      role: src.type === 'prompt' ? src.data.role || 'main' : 'main',
      text: src.type === 'prompt' ? String(src.data.text || '').trim() : '',
      type: 'prompt',
    };
  });
}

export function resolvePromptPreview(
  nodes: CanvasNode[],
  edges: CanvasEdge[],
  targetNodeId: string
): { mergedPrompt: string; negativePrompt: string; promptCount: number } {
  const nodeMap = new Map(nodes.map((n) => [n.id, n]));
  const negativeParts: string[] = [];
  const seen = new Set<string>();
  let promptCount = 0;

  function walk(nodeId: string, handleFilter: string | null, guard: Set<string>): string[] {
    const incomingRaw = edges
      .filter((e) => {
        if (e.target !== nodeId) return false;
        const srcType = nodeMap.get(e.source)?.type;
        if (!isPromptSourceEdge(e, srcType)) return false;
        if (!handleFilter) {
          return getHandleChannel(e.targetHandle, 'target', nodeMap.get(nodeId)?.type) !== 'image';
        }
        return (
          e.targetHandle === handleFilter ||
          e.targetHandle === 'any-in' ||
          (!e.targetHandle && getHandleChannel(e.sourceHandle, 'source', srcType) === 'prompt')
        );
      })
      .map((e) => nodeMap.get(e.source))
      .filter((n): n is CanvasNode => Boolean(n));
    const incoming = sortIncomingPromptSources(nodeMap.get(nodeId), incomingRaw);

    const out: string[] = [];
    for (const src of incoming) {
      if (guard.has(src.id)) continue;
      const nextGuard = new Set(guard);
      nextGuard.add(src.id);

      if (src.type === 'generate') {
        // One image node may feed several rows (handles) into the same target
        const handles = edges
          .filter((e) => e.source === src.id && e.target === nodeId)
          .map((e) => e.sourceHandle);
        for (const h of handles) {
          const text = getAnalysisOutputText(src, h);
          if (text && !seen.has(`p:${text}`)) {
            seen.add(`p:${text}`);
            promptCount += 1;
            out.push(text);
          }
        }
      } else if (src.type === 'prompt') {
        out.push(...walk(src.id, 'prompt-in', nextGuard));
        const raw = String(src.data.text || '').trim();
        if (raw) {
          promptCount += 1;
          if (src.data.role === 'negative') {
            if (!seen.has(`n:${raw}`)) {
              seen.add(`n:${raw}`);
              negativeParts.push(raw);
            }
          } else {
            const prefix = PROMPT_ROLE_PREFIX[src.data.role] || '';
            const formatted = prefix ? `${prefix} ${raw}` : raw;
            if (!seen.has(`p:${formatted}`)) {
              seen.add(`p:${formatted}`);
              out.push(formatted);
            }
          }
        }
      } else if (src.type === 'concat') {
        const sub = walk(src.id, 'prompt-in', nextGuard);
        const extra = String(src.data.extraText || '').trim();
        if (extra && !seen.has(`p:${extra}`)) {
          seen.add(`p:${extra}`);
          sub.push(extra);
        }
        if (sub.length > 0) {
          const sep = src.data.separator === 'newline' ? '\n' : ', ';
          out.push(sub.join(sep));
        }
      }
    }
    return out;
  }

  const pos = walk(targetNodeId, 'prompt-in', new Set([targetNodeId]));
  const target = nodeMap.get(targetNodeId);
  if (target?.type === 'generate') {
    const extraPrompt = String(target.data.extraPrompt || '').trim();
    if (extraPrompt) pos.push(extraPrompt);
  }
  return {
    mergedPrompt: pos.join('\n'),
    negativePrompt: negativeParts.join(', '),
    promptCount,
  };
}

export interface ResolvedRefImageItem {
  index: number;
  nodeId: string;
  title: string;
  role: string;
  url: string | null;
  assetId: string | null;
  inline?: boolean;
  slotHandle?: string | null;
  edgeId?: string;
}

export function resolveImageInputsPreview(
  nodes: CanvasNode[],
  edges: CanvasEdge[],
  targetNodeId: string
): ResolvedRefImageItem[] {
  const nodeMap = new Map(nodes.map((n) => [n.id, n]));
  const target = nodeMap.get(targetNodeId);
  const declaredSlots =
    target?.type === 'generate'
      ? Array.isArray(target.data.inputSlots) && target.data.inputSlots.length > 0
        ? target.data.inputSlots
        : target.data.inputSlot
          ? [target.data.inputSlot]
          : []
      : [];
  const slotOrderMap = new Map(declaredSlots.map((s, idx) => [s.handleId, idx]));
  const slotLabelMap = new Map(declaredSlots.map((s) => [s.handleId, s.label || 'replacement']));
  const fallbackSlotLabel = target?.type === 'generate' ? target.data.inputSlot?.label || 'replacement' : '';

  const incomingEntries = edges
    .filter((e) => {
      if (e.target !== targetNodeId) return false;
      const srcType = nodeMap.get(e.source)?.type;
      if (srcType !== 'image' && srcType !== 'generate') return false;
      if (String(e.sourceHandle || '').startsWith('prompt')) return false;
      return (
        e.targetHandle === 'image-in' ||
        e.targetHandle === 'any-in' ||
        isSlotHandle(e.targetHandle) ||
        (!e.targetHandle && getHandleChannel(e.sourceHandle, 'source', srcType) === 'image')
      );
    })
    .map((e) => ({ edge: e, src: nodeMap.get(e.source) }))
    .filter((item): item is { edge: CanvasEdge; src: CanvasNode } => Boolean(item.src))
    .sort((a, b) => {
      // Base inputs (`any-in` / `image-in`) always precede dedicated replacement slots (`slot-in-*`)
      const aSlot = isSlotHandle(a.edge.targetHandle) ? 1 : 0;
      const bSlot = isSlotHandle(b.edge.targetHandle) ? 1 : 0;
      if (aSlot !== bSlot) return aSlot - bSlot;
      if (aSlot === 1 && bSlot === 1) {
        const ai = slotOrderMap.has(String(a.edge.targetHandle))
          ? slotOrderMap.get(String(a.edge.targetHandle))!
          : Number.MAX_SAFE_INTEGER;
        const bi = slotOrderMap.has(String(b.edge.targetHandle))
          ? slotOrderMap.get(String(b.edge.targetHandle))!
          : Number.MAX_SAFE_INTEGER;
        if (ai !== bi) return ai - bi;
      }
      return compareByPos(a.src, b.src);
    });

  const items: ResolvedRefImageItem[] = [];
  const seenKeys = new Set<string>();

  for (const { edge, src } of incomingEntries) {
    const slotHandle = isSlotHandle(edge.targetHandle) ? String(edge.targetHandle) : null;
    const resolvedSlotLabel = slotHandle
      ? slotLabelMap.get(slotHandle) || fallbackSlotLabel
      : '';
    if (src.type === 'image') {
      const dedupeKey = src.data.assetId ? `${slotHandle || 'base'}:${src.data.assetId}` : '';
      if (dedupeKey) {
        if (seenKeys.has(dedupeKey)) continue;
        seenKeys.add(dedupeKey);
      }
      items.push({
        index: items.length + 1,
        nodeId: src.id,
        title: src.data.title || '参考图',
        role: slotHandle ? resolvedSlotLabel || 'replacement' : src.data.role || 'reference',
        url: src.data.url,
        assetId: src.data.assetId,
        slotHandle,
        edgeId: edge.id,
      });
    } else if (src.type === 'generate') {
      const versions = src.data.versions || [];
      const active = versions.find((v) => v.id === src.data.activeVersionId) || versions[versions.length - 1];
      const fallbackInline = src.data.inlineRefs?.[0];
      const assetId = active?.assetId || fallbackInline?.assetId || null;
      const url = active?.url || fallbackInline?.url || null;
      const dedupeKey = assetId ? `${slotHandle || 'base'}:${assetId}` : '';
      if (dedupeKey) {
        if (seenKeys.has(dedupeKey)) continue;
        seenKeys.add(dedupeKey);
      }
      items.push({
        index: items.length + 1,
        nodeId: src.id,
        title: src.data.title || '上游生图',
        role: slotHandle ? resolvedSlotLabel || 'replacement' : src.data.role || 'upstream-output',
        url,
        assetId,
        slotHandle,
        edgeId: edge.id,
      });
    }
  }

  if (target?.type === 'generate' && Array.isArray(target.data.inlineRefs)) {
    for (const inlineRef of target.data.inlineRefs) {
      if (!inlineRef?.assetId || seenKeys.has(`base:${inlineRef.assetId}`)) continue;
      seenKeys.add(`base:${inlineRef.assetId}`);
      items.push({
        index: items.length + 1,
        nodeId: target.id,
        title: inlineRef.filename || `参考图 ${items.length + 1}`,
        role: inlineRef.role || 'reference',
        url: inlineRef.url,
        assetId: inlineRef.assetId,
        inline: true,
      });
    }
  }

  return items;
}

const DEFAULT_NODE_WIDTH = 360;

const EST_HEIGHT: Record<string, number> = {
  prompt: 180,
  image: 240,
  concat: 180,
  generate: 280,
  skill: 170,
};

export interface NodeMeasuredSize {
  width: number;
  height: number;
}

function getPositiveNumber(val: unknown): number {
  const n = typeof val === 'number' ? val : typeof val === 'string' ? Number.parseFloat(val) : NaN;
  return Number.isFinite(n) && n > 0 ? n : 0;
}

export function resolveNodeLayoutSize(
  node: CanvasNode,
  measuredSizes?: Map<string, NodeMeasuredSize> | Record<string, NodeMeasuredSize>
): NodeMeasuredSize {
  const fromMap =
    measuredSizes instanceof Map ? measuredSizes.get(node.id) : measuredSizes?.[node.id];
  const rawNode = node as CanvasNode & {
    measured?: { width?: number; height?: number };
    width?: number;
    height?: number;
    style?: { width?: number | string; height?: number | string };
  };

  const measuredW =
    getPositiveNumber(fromMap?.width) ||
    getPositiveNumber(rawNode.measured?.width) ||
    getPositiveNumber(rawNode.width) ||
    getPositiveNumber(rawNode.style?.width);
  const measuredH =
    getPositiveNumber(fromMap?.height) ||
    getPositiveNumber(rawNode.measured?.height) ||
    getPositiveNumber(rawNode.height) ||
    getPositiveNumber(rawNode.style?.height);

  let fallbackH = EST_HEIGHT[node.type] || 220;
  let fallbackW = DEFAULT_NODE_WIDTH;
  if (node.type === 'generate') {
    const customW = getPositiveNumber(node.data?.cardWidth);
    if (customW) fallbackW = customW;
    const slotCount =
      Array.isArray(node.data?.inputSlots) && node.data.inputSlots.length > 0
        ? node.data.inputSlots.length
        : node.data?.inputSlot
          ? 1
          : 0;
    if (slotCount > 0) fallbackH += slotCount * 40;
    if (node.data?.analysis?.expanded && (node.data.analysis.dimensions?.length || 0) > 0) {
      fallbackH += 220;
    }
  }

  return {
    width: measuredW || fallbackW,
    height: measuredH || fallbackH,
  };
}

export function autoLayoutNodesClient(
  nodes: CanvasNode[],
  edges: CanvasEdge[],
  measuredSizes?: Map<string, NodeMeasuredSize> | Record<string, NodeMeasuredSize>
): CanvasNode[] {
  if (nodes.length === 0) return nodes;
  const nodeMap = new Map(nodes.map((n) => [n.id, n]));
  const sizeMap = new Map(nodes.map((n) => [n.id, resolveNodeLayoutSize(n, measuredSizes)]));
  const incoming = new Map<string, string[]>(nodes.map((n) => [n.id, []]));
  const outgoing = new Map<string, string[]>(nodes.map((n) => [n.id, []]));

  for (const edge of edges) {
    if (nodeMap.has(edge.source) && nodeMap.has(edge.target)) {
      incoming.get(edge.target)!.push(edge.source);
      outgoing.get(edge.source)!.push(edge.target);
    }
  }

  const depth = new Map<string, number>();
  const inDeg = new Map<string, number>(nodes.map((n) => [n.id, incoming.get(n.id)!.length]));
  const queue = nodes
    .filter((n) => inDeg.get(n.id) === 0)
    .sort(compareByPos)
    .map((n) => n.id);
  for (const id of queue) depth.set(id, 0);

  let idx = 0;
  while (idx < queue.length) {
    const u = queue[idx++];
    const d = depth.get(u) ?? 0;
    for (const v of outgoing.get(u) || []) {
      depth.set(v, Math.max(depth.get(v) ?? 0, d + 1));
      const nd = (inDeg.get(v) ?? 0) - 1;
      inDeg.set(v, nd);
      if (nd === 0) queue.push(v);
    }
  }
  for (const n of nodes) {
    if (!depth.has(n.id)) depth.set(n.id, 0);
  }

  const cols = new Map<number, CanvasNode[]>();
  for (const n of nodes) {
    const c = depth.get(n.id) ?? 0;
    const arr = cols.get(c) || [];
    arr.push(n);
    cols.set(c, arr);
  }

  const posMap = new Map<string, { x: number; y: number }>();
  const X_START = 80;
  const COL_GAP = 100;
  const Y_START = 80;
  // Reserve space for the floating title label (`bottom: calc(100% + 7px)`) above the next card
  const Y_GAP = 64;

  let cursorX = X_START;
  for (const col of [...cols.keys()].sort((a, b) => a - b)) {
    const colNodes = cols.get(col)!;
    colNodes.sort((a, b) => {
      const ap = incoming.get(a.id) || [];
      const bp = incoming.get(b.id) || [];
      const centerOf = (pid: string) => {
        const y = posMap.get(pid)?.y ?? nodeMap.get(pid)?.position.y ?? 0;
        const h = sizeMap.get(pid)?.height ?? 220;
        return y + h * 0.5;
      };
      const aAvg = ap.length > 0 ? ap.reduce((s, pid) => s + centerOf(pid), 0) / ap.length : a.position.y;
      const bAvg = bp.length > 0 ? bp.reduce((s, pid) => s + centerOf(pid), 0) / bp.length : b.position.y;
      if (Math.abs(aAvg - bAvg) > 10) return aAvg - bAvg;
      return compareByPos(a, b);
    });

    let cursorY = Y_START;
    let colMaxWidth = DEFAULT_NODE_WIDTH;
    for (const node of colNodes) {
      const size = sizeMap.get(node.id)!;
      colMaxWidth = Math.max(colMaxWidth, size.width);
      posMap.set(node.id, { x: Math.round(cursorX), y: Math.round(cursorY) });
      cursorY += Math.ceil(size.height) + Y_GAP;
    }
    cursorX += Math.ceil(colMaxWidth) + COL_GAP;
  }

  return nodes.map((n) => ({
    ...n,
    position: posMap.get(n.id) || n.position,
  }));
}
