/**
 * Pure DAG validation, topological batching, input resolution, and layered auto-layout
 * for Meon Canvas workflows.
 */

export const PROMPT_ROLES = new Set(['main', 'style', 'composition', 'detail', 'negative']);
export const IMAGE_ROLES = new Set(['reference', 'subject', 'style', 'composition', 'base']);

const PROMPT_ROLE_PREFIX = {
  main: '',
  style: '[风格]',
  composition: '[构图]',
  detail: '[细节]',
};

export const SLOT_HANDLE_PREFIX = 'slot-in-';

export function isSlotHandle(handle) {
  return typeof handle === 'string' && handle.startsWith(SLOT_HANDLE_PREFIX);
}

/** Whether a skill node takes an image in and outputs text to a `prompt` node (e.g. `reverse-prompt`). */
export function isImageToPromptSkillNode(node) {
  return Boolean(
    node &&
      node.type === 'skill' &&
      (node.data?.mode === 'image-to-prompt' || node.data?.skillId === 'reverse-prompt')
  );
}

/**
 * Determine expected handle channel ('prompt' | 'image') from handle id or node type.
 */
export function getHandleChannel(handleId, direction, nodeType) {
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

/** Image nodes expose analysis dimensions through `prompt-out-<key>` / `prompt-out-all` source handles. */
export const ANALYSIS_HANDLE_PREFIX = 'prompt-out-';
export const ANALYSIS_ALL_KEY = 'all';

export const ANALYSIS_TAGS = {
  pose: '动作参考',
  style: '画风参考',
  linework: '线条参考',
  composition: '构图参考',
  lighting: '光影参考',
  color: '色彩参考',
};

export function isAnalysisHandle(handle) {
  return typeof handle === 'string' && handle.startsWith(ANALYSIS_HANDLE_PREFIX);
}

function tagDimension(d) {
  const text = String(d?.prompt || '').trim();
  if (!text) return '';
  const tag = ANALYSIS_TAGS[d.key] || `${d.label || d.key}参考`;
  return `[${tag}] ${text}`;
}

/**
 * Text emitted by an image node's analysis handle, tagged as an auxiliary reference:
 * `prompt-out-<key>` → that single dimension; `prompt-out-all` → every dimension, one per line.
 */
export function getAnalysisOutputText(node, sourceHandle) {
  const dims = Array.isArray(node?.data?.analysis?.dimensions) ? node.data.analysis.dimensions : [];
  if (!isAnalysisHandle(sourceHandle)) return '';
  const key = sourceHandle.slice(ANALYSIS_HANDLE_PREFIX.length);
  if (key === ANALYSIS_ALL_KEY) {
    return dims.map(tagDimension).filter(Boolean).join('\n');
  }
  return tagDimension(dims.find((d) => d.key === key));
}

const PROMPT_SOURCE_TYPES = new Set(['prompt', 'concat']);

function isPromptSourceEdge(edge, srcType) {
  return PROMPT_SOURCE_TYPES.has(srcType) || isAnalysisHandle(edge.sourceHandle);
}

/**
 * Check if `targetId` can reach `sourceId` along existing directed edges.
 */
export function wouldCreateCycle(edges, sourceId, targetId) {
  if (sourceId === targetId) return true;
  const adj = new Map();
  for (const edge of edges) {
    if (!adj.has(edge.source)) adj.set(edge.source, []);
    adj.get(edge.source).push(edge.target);
  }
  const visited = new Set();
  const stack = [targetId];
  while (stack.length > 0) {
    const curr = stack.pop();
    if (curr === sourceId) return true;
    if (visited.has(curr)) continue;
    visited.add(curr);
    const nexts = adj.get(curr) || [];
    for (const next of nexts) {
      if (!visited.has(next)) stack.push(next);
    }
  }
  return false;
}

/**
 * Validate whether a new connection edge is structurally & semantically legal.
 * Returns { valid: boolean, reason?: string }.
 */
export function validateEdge(nodes, edges, candidate) {
  const nodeMap = new Map(nodes.map((n) => [n.id, n]));
  const src = nodeMap.get(candidate.source);
  const tgt = nodeMap.get(candidate.target);

  if (!src || !tgt) {
    return { valid: false, reason: '源节点或目标节点不存在' };
  }
  if (src.id === tgt.id) {
    return { valid: false, reason: '不能将节点连接到自身' };
  }
  if (tgt.type === 'skill') {
    if (!isImageToPromptSkillNode(tgt)) {
      return { valid: false, reason: 'Skill 节点只能向外连接到生图节点，不能被其他节点连入' };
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

  const srcChannel = getHandleChannel(candidate.sourceHandle, 'source', src.type);
  const tgtChannel =
    tgt.type === 'skill' && isImageToPromptSkillNode(tgt)
      ? 'image'
      : getHandleChannel(candidate.targetHandle, 'target', tgt.type);

  if (!srcChannel || !tgtChannel) {
    return { valid: false, reason: '无法识别连接端口类型' };
  }
  const allowSkillOnPersonSlot = srcChannel === 'skill' && isPersonSlot && skillSupportsPersonSlot;
  const allowImageToPromptOutput =
    isImageToPromptSkillNode(src) && tgt.type === 'prompt' && tgtChannel === 'prompt';
  if (!allowSkillOnPersonSlot && !allowImageToPromptOutput && tgtChannel !== 'any' && srcChannel !== tgtChannel) {
    return {
      valid: false,
      reason: `端口类型不匹配：${srcChannel === 'prompt' ? '提示词' : '图片'}输出不能连接到${tgtChannel === 'prompt' ? '提示词' : '图片'}输入`,
    };
  }

  const duplicate = edges.some(
    (e) =>
      e.source === candidate.source &&
      e.target === candidate.target &&
      (e.sourceHandle || '') === (candidate.sourceHandle || '') &&
      (e.targetHandle || '') === (candidate.targetHandle || '')
  );
  if (duplicate) {
    return { valid: false, reason: '这两个端口已经连接' };
  }

  if (wouldCreateCycle(edges, candidate.source, candidate.target)) {
    return { valid: false, reason: '不能形成循环连线' };
  }

  return { valid: true };
}

function compareNodesByPosition(a, b) {
  const ay = a?.position?.y ?? 0;
  const by = b?.position?.y ?? 0;
  if (Math.abs(ay - by) > 12) return ay - by;
  const ax = a?.position?.x ?? 0;
  const bx = b?.position?.x ?? 0;
  if (ax !== bx) return ax - bx;
  return String(a?.id || '').localeCompare(String(b?.id || ''));
}

function sortIncomingPromptNodes(targetNode, items) {
  const slotOrder =
    targetNode?.type === 'concat' && Array.isArray(targetNode.data?.slotOrder)
      ? targetNode.data.slotOrder
      : [];
  if (slotOrder.length === 0) {
    return items.sort((a, b) => compareNodesByPosition(a.sourceNode, b.sourceNode));
  }
  const orderMap = new Map(slotOrder.map((id, idx) => [id, idx]));
  return items.sort((a, b) => {
    const ai = orderMap.get(a.sourceNode.id);
    const bi = orderMap.get(b.sourceNode.id);
    if (ai !== undefined && bi !== undefined) return ai - bi;
    if (ai !== undefined) return -1;
    if (bi !== undefined) return 1;
    return compareNodesByPosition(a.sourceNode, b.sourceNode);
  });
}

/**
 * Resolve all upstream prompt / concat chains into positive parts and negative parts.
 */
export function resolvePromptChain(nodes, edges, targetNodeId, targetHandle = 'prompt-in') {
  const nodeMap = new Map(nodes.map((n) => [n.id, n]));
  const positiveParts = [];
  const negativeParts = [];
  const visitedTextKeys = new Set();

  function walkPromptInput(nodeId, handleFilter, recursionGuard) {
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
      .map((e) => ({ edge: e, sourceNode: nodeMap.get(e.source) }))
      .filter((item) => Boolean(item.sourceNode));
    const incoming = sortIncomingPromptNodes(nodeMap.get(nodeId), incomingRaw);

    const localPositives = [];

    for (const { edge, sourceNode } of incoming) {
      if (recursionGuard.has(sourceNode.id)) continue;
      const nextGuard = new Set(recursionGuard);
      nextGuard.add(sourceNode.id);

      if (isAnalysisHandle(edge.sourceHandle)) {
        const text = getAnalysisOutputText(sourceNode, edge.sourceHandle);
        const key = `pos:${text}`;
        if (text && !visitedTextKeys.has(key)) {
          visitedTextKeys.add(key);
          localPositives.push(text);
        }
      } else if (sourceNode.type === 'prompt') {
        // Prompt nodes can themselves chain from upstream prompt/concat nodes
        const upstreamParts = walkPromptInput(sourceNode.id, 'prompt-in', nextGuard);
        for (const p of upstreamParts) {
          localPositives.push(p);
        }

        const rawText = String(sourceNode.data?.text || '').trim();
        if (rawText) {
          const role = sourceNode.data?.role || 'main';
          if (role === 'negative') {
            const key = `neg:${rawText}`;
            if (!visitedTextKeys.has(key)) {
              visitedTextKeys.add(key);
              negativeParts.push(rawText);
            }
          } else {
            const prefix = PROMPT_ROLE_PREFIX[role] || '';
            const formatted = prefix ? `${prefix} ${rawText}` : rawText;
            const key = `pos:${formatted}`;
            if (!visitedTextKeys.has(key)) {
              visitedTextKeys.add(key);
              localPositives.push(formatted);
            }
          }
        }
      } else if (sourceNode.type === 'concat') {
        const subParts = walkPromptInput(sourceNode.id, 'prompt-in', nextGuard);
        const extraText = String(sourceNode.data?.extraText || '').trim();
        if (extraText) {
          const key = `pos:${extraText}`;
          if (!visitedTextKeys.has(key)) {
            visitedTextKeys.add(key);
            subParts.push(extraText);
          }
        }
        if (subParts.length > 0) {
          const sep = sourceNode.data?.separator === 'newline' ? '\n' : sourceNode.data?.separator || ', ';
          const joined = subParts.join(sep);
          localPositives.push(joined);
        }
      }
    }

    return localPositives;
  }

  const collected = walkPromptInput(targetNodeId, targetHandle, new Set([targetNodeId]));
  positiveParts.push(...collected);

  return {
    positiveParts,
    negativeParts,
    mergedPositive: positiveParts.join('\n'),
    mergedNegative: negativeParts.join(', '),
  };
}

/**
 * Resolve all upstream inputs for a Generate node before execution.
 */
export function resolveGenerateInputs(nodes, edges, generateNodeId, assetResolver) {
  const nodeMap = new Map(nodes.map((n) => [n.id, n]));
  const genNode = nodeMap.get(generateNodeId);
  if (!genNode || genNode.type !== 'generate') {
    throw new Error(`目标节点不存在或不是生图节点: ${generateNodeId}`);
  }

  const promptResult = resolvePromptChain(nodes, edges, generateNodeId, 'prompt-in');
  const extraPrompt = String(genNode.data?.extraPrompt || '').trim();
  const positiveSections = [...promptResult.positiveParts];
  if (extraPrompt) {
    positiveSections.push(extraPrompt);
  }
  const mergedPrompt = positiveSections.join('\n').trim();
  const negativePrompt = promptResult.mergedNegative.trim();

  // Resolve image inputs (inlineRefs + ImageNode + upstream GenerateNode active output)
  const declaredSlots =
    Array.isArray(genNode.data?.inputSlots) && genNode.data.inputSlots.length > 0
      ? genNode.data.inputSlots
      : genNode.data?.inputSlot
        ? [genNode.data.inputSlot]
        : [];
  const slotOrderMap = new Map(declaredSlots.map((s, idx) => [s.handleId, idx]));
  const slotLabelMap = new Map(declaredSlots.map((s) => [s.handleId, s.label || 'replacement']));
  const fallbackSlotLabel = genNode.data?.inputSlot?.label || 'replacement';

  const incomingImages = edges
    .filter((e) => {
      if (e.target !== generateNodeId) return false;
      const srcType = nodeMap.get(e.source)?.type;
      if (srcType !== 'image' && srcType !== 'generate') return false;
      // Analysis dimension edges carry text, not the source image
      if (String(e.sourceHandle || '').startsWith('prompt')) return false;
      return (
        e.targetHandle === 'image-in' ||
        e.targetHandle === 'any-in' ||
        isSlotHandle(e.targetHandle) ||
        (!e.targetHandle && getHandleChannel(e.sourceHandle, 'source', srcType) === 'image')
      );
    })
    .map((e) => ({ edge: e, sourceNode: nodeMap.get(e.source) }))
    .filter((item) => Boolean(item.sourceNode))
    .sort((a, b) => {
      // Base inputs (`any-in` / `image-in`) always come before dedicated replacement slots (`slot-in-*`)
      const aSlot = isSlotHandle(a.edge.targetHandle) ? 1 : 0;
      const bSlot = isSlotHandle(b.edge.targetHandle) ? 1 : 0;
      if (aSlot !== bSlot) return aSlot - bSlot;
      if (aSlot === 1 && bSlot === 1) {
        const ai = slotOrderMap.has(a.edge.targetHandle)
          ? slotOrderMap.get(a.edge.targetHandle)
          : Number.MAX_SAFE_INTEGER;
        const bi = slotOrderMap.has(b.edge.targetHandle)
          ? slotOrderMap.get(b.edge.targetHandle)
          : Number.MAX_SAFE_INTEGER;
        if (ai !== bi) return ai - bi;
      }
      return compareNodesByPosition(a.sourceNode, b.sourceNode);
    });

  const referenceImages = [];
  const missingImageNodes = [];
  const seenKeys = new Set();

  // 1. Upstream wired image / generate nodes
  for (const { edge, sourceNode } of incomingImages) {
    const slotHandle = isSlotHandle(edge.targetHandle) ? String(edge.targetHandle) : null;
    const resolvedSlotLabel = slotHandle
      ? slotLabelMap.get(slotHandle) || fallbackSlotLabel
      : '';
    let assetId = null;
    let role = 'reference';
    const title = sourceNode.data?.title || sourceNode.id;

    if (sourceNode.type === 'image') {
      assetId = sourceNode.data?.assetId || null;
      role = slotHandle ? resolvedSlotLabel || 'replacement' : sourceNode.data?.role || 'reference';
    } else if (sourceNode.type === 'generate') {
      const versions = Array.isArray(sourceNode.data?.versions) ? sourceNode.data.versions : [];
      const activeId = sourceNode.data?.activeVersionId;
      const activeVersion = versions.find((v) => v.id === activeId) || versions[versions.length - 1];
      const fallbackInline = Array.isArray(sourceNode.data?.inlineRefs) ? sourceNode.data.inlineRefs[0] : null;
      assetId = activeVersion?.assetId || fallbackInline?.assetId || null;
      role = slotHandle ? resolvedSlotLabel || 'replacement' : sourceNode.data?.role || 'upstream-output';
    }

    if (!assetId) {
      missingImageNodes.push({ nodeId: sourceNode.id, title });
      continue;
    }
    const dedupeKey = `${slotHandle || 'base'}:${assetId}`;
    if (seenKeys.has(dedupeKey)) continue;
    seenKeys.add(dedupeKey);

    const resolved = typeof assetResolver === 'function' ? assetResolver(assetId) : null;
    referenceImages.push({
      index: referenceImages.length + 1,
      nodeId: sourceNode.id,
      title,
      role,
      slotHandle,
      assetId,
      filePath: resolved?.filePath || null,
      url: resolved?.url || null,
      mimeType: resolved?.mimeType || null,
    });
  }

  // 2. Inline reference images uploaded directly inside this GenerateNode
  const inlineRefs = Array.isArray(genNode.data?.inlineRefs) ? genNode.data.inlineRefs : [];
  for (const inlineRef of inlineRefs) {
    if (!inlineRef?.assetId || seenKeys.has(`base:${inlineRef.assetId}`)) continue;
    seenKeys.add(`base:${inlineRef.assetId}`);
    const resolved = typeof assetResolver === 'function' ? assetResolver(inlineRef.assetId) : null;
    referenceImages.push({
      index: referenceImages.length + 1,
      nodeId: genNode.id,
      title: inlineRef.filename || `参考图 ${referenceImages.length + 1}`,
      role: inlineRef.role || 'reference',
      assetId: inlineRef.assetId,
      filePath: resolved?.filePath || null,
      url: resolved?.url || inlineRef.url || null,
      mimeType: resolved?.mimeType || null,
    });
  }

  // Resolve connected Skill nodes (`skill` -> `generate`, including optional person-slot bindings)
  const allSkillEdges = edges
    .filter((e) => {
      if (e.target !== generateNodeId) return false;
      const src = nodeMap.get(e.source);
      return src?.type === 'skill' && !isImageToPromptSkillNode(src);
    })
    .map((e) => ({ edge: e, sourceNode: nodeMap.get(e.source) }))
    .filter((item) => Boolean(item.sourceNode))
    .sort((a, b) => compareNodesByPosition(a.sourceNode, b.sourceNode));

  const mapSkillEdge = ({ edge, sourceNode }) => ({
    edgeId: edge.id,
    nodeId: sourceNode.id,
    targetHandle: isSlotHandle(edge.targetHandle) ? String(edge.targetHandle) : null,
    skillId: String(sourceNode.data?.skillId || '').trim(),
    skillName: String(sourceNode.data?.skillName || sourceNode.data?.title || 'Skill').trim(),
    mode:
      sourceNode.data?.mode === 'local-script' || sourceNode.data?.mode === 'analyze-then-generate'
        ? sourceNode.data.mode
        : 'prompt',
    params:
      sourceNode.data?.params && typeof sourceNode.data.params === 'object'
        ? { ...sourceNode.data.params }
        : {},
    skillDir: typeof sourceNode.data?.skillDir === 'string' ? sourceNode.data.skillDir : null,
  });

  const attachedSkills = allSkillEdges
    .filter(({ edge }) => !isSlotHandle(edge.targetHandle))
    .map(mapSkillEdge)
    .filter((item) => Boolean(item.skillId));

  const slotSkills = allSkillEdges
    .filter(({ edge }) => isSlotHandle(edge.targetHandle))
    .map(mapSkillEdge)
    .filter((item) => Boolean(item.skillId));

  // 3. In-place source image (for Skill execution on any existing version, or img2img fallback on uploaded image)
  const ownVersions = Array.isArray(genNode.data?.versions) ? genNode.data.versions : [];
  const ownActive =
    ownVersions.find((v) => v.id === genNode.data?.activeVersionId) || ownVersions[ownVersions.length - 1] || null;
  let inPlaceSource = null;
  let baseAnchorSource = null;

  if (ownActive?.assetId) {
    const resolvedOwn = typeof assetResolver === 'function' ? assetResolver(ownActive.assetId) : null;
    inPlaceSource = {
      versionId: ownActive.id,
      provider: ownActive.provider || '',
      assetId: ownActive.assetId,
      file: ownActive.file || ownActive.assetId,
      url: resolvedOwn?.url || ownActive.url || null,
      filePath: resolvedOwn?.filePath || null,
      mimeType: resolvedOwn?.mimeType || null,
    };
  }

  if (ownVersions.length >= 2 && ownVersions[0]?.assetId && ownVersions[0].id !== ownActive?.id) {
    const firstVer = ownVersions[0];
    const resolvedFirst = typeof assetResolver === 'function' ? assetResolver(firstVer.assetId) : null;
    baseAnchorSource = {
      versionId: firstVer.id,
      assetId: firstVer.assetId,
      file: firstVer.file || firstVer.assetId,
      url: resolvedFirst?.url || firstVer.url || null,
      filePath: resolvedFirst?.filePath || null,
      mimeType: resolvedFirst?.mimeType || null,
    };
  }

  if (attachedSkills.length > 0 && inPlaceSource) {
    // When running a Skill in-place on a node that already holds an image, put its active image first as @图1
    if (!seenKeys.has(`base:${inPlaceSource.assetId}`)) {
      seenKeys.add(`base:${inPlaceSource.assetId}`);
      referenceImages.unshift({
        index: 1,
        nodeId: genNode.id,
        title: genNode.data?.title || '原图',
        role: genNode.data?.role || 'base',
        assetId: inPlaceSource.assetId,
        filePath: inPlaceSource.filePath,
        url: inPlaceSource.url,
        mimeType: inPlaceSource.mimeType,
      });
      referenceImages.forEach((item, idx) => {
        item.index = idx + 1;
      });
    }
  } else if (referenceImages.length === 0 && ownActive?.provider === 'upload' && inPlaceSource) {
    seenKeys.add(`base:${inPlaceSource.assetId}`);
    referenceImages.push({
      index: 1,
      nodeId: genNode.id,
      title: genNode.data?.title || '原图',
      role: genNode.data?.role || 'reference',
      assetId: inPlaceSource.assetId,
      filePath: inPlaceSource.filePath,
      url: inPlaceSource.url,
      mimeType: inPlaceSource.mimeType,
    });
  }

  // Resolve targeted multi-person replacement / per-person Skill metadata when detected subjects exist
  let targetedCharacterReplace = null;
  const detectedSubjects = Array.isArray(genNode.data?.subjectDetection?.subjects)
    ? genNode.data.subjectDetection.subjects
    : [];
  if (detectedSubjects.length >= 2) {
    const refBySlot = new Map();
    for (const ref of referenceImages) {
      if (ref.slotHandle) refBySlot.set(ref.slotHandle, ref);
    }
    const skillBySlot = new Map();
    for (const sk of slotSkills) {
      if (sk.targetHandle) skillBySlot.set(sk.targetHandle, sk);
    }
    const targets = [];
    const untouched = [];
    for (const subject of detectedSubjects) {
      const ref = refBySlot.get(subject.handleId) || null;
      const sk = skillBySlot.get(subject.handleId) || null;
      if (ref || sk) {
        targets.push({
          subject,
          refIndex: ref?.index ?? null,
          refTitle: ref?.title ?? null,
          skill: sk,
        });
      } else {
        untouched.push(subject);
      }
    }
    if (targets.length > 0 && untouched.length > 0) {
      const baseRef = referenceImages.find((r) => !r.slotHandle && r.filePath) || null;
      const sourceAssetId =
        baseRef?.assetId || genNode.data?.subjectDetection?.sourceAssetId || null;
      const resolvedSrc =
        baseRef?.filePath
          ? { filePath: baseRef.filePath }
          : sourceAssetId && typeof assetResolver === 'function'
            ? assetResolver(sourceAssetId)
            : null;
      const allFaceOnly = targets.every(
        (t) => t.refIndex === null && t.skill?.skillId === 'expression-adjust'
      );
      targetedCharacterReplace = {
        sourceAssetId,
        sourceFilePath: resolvedSrc?.filePath || null,
        totalCount: detectedSubjects.length,
        mode: allFaceOnly ? 'face' : 'body',
        targets,
        untouched,
      };
    }
  }

  return {
    nodeId: genNode.id,
    title: genNode.data?.title || '生图节点',
    mergedPrompt,
    negativePrompt,
    referenceImages,
    missingImageNodes,
    attachedSkills,
    slotSkills,
    targetedCharacterReplace,
    inPlaceSource,
    baseAnchorSource,
    aspectRatio: genNode.data?.aspectRatio || 'auto',
    resolution: genNode.data?.resolution || 'auto',
    count: Math.min(4, Math.max(1, Math.round(Number(genNode.data?.count) || 1))),
    provider: genNode.data?.provider || '',
    model: genNode.data?.model || '',
  };
}

/**
 * Group target `generate` nodes into sequential execution levels based on DAG dependencies.
 * Nodes in the same level have no dependencies on each other and can run concurrently.
 */
export function topoSortGenerateNodes(nodes, edges, targetNodeIds) {
  const targetSet = new Set(targetNodeIds);
  const nodeMap = new Map(nodes.map((n) => [n.id, n]));

  // Build adjacency list over entire graph to detect transitive dependencies between target generate nodes
  const forwardAdj = new Map();
  for (const edge of edges) {
    if (!forwardAdj.has(edge.source)) forwardAdj.set(edge.source, []);
    forwardAdj.get(edge.source).push(edge.target);
  }

  const depsOfTarget = new Map();
  const inDegree = new Map();
  for (const id of targetSet) {
    if (nodeMap.get(id)?.type !== 'generate') continue;
    depsOfTarget.set(id, new Set());
    inDegree.set(id, 0);
  }

  // For each target generate node u, find all downstream target generate nodes v reachable from u
  for (const u of depsOfTarget.keys()) {
    const visited = new Set();
    const stack = [...(forwardAdj.get(u) || [])];
    while (stack.length > 0) {
      const curr = stack.pop();
      if (visited.has(curr)) continue;
      visited.add(curr);
      if (curr !== u && depsOfTarget.has(curr)) {
        if (!depsOfTarget.get(u).has(curr)) {
          depsOfTarget.get(u).add(curr);
          inDegree.set(curr, (inDegree.get(curr) || 0) + 1);
        }
      }
      for (const next of forwardAdj.get(curr) || []) {
        if (!visited.has(next)) stack.push(next);
      }
    }
  }

  const levels = [];
  let ready = [...inDegree.entries()]
    .filter(([, deg]) => deg === 0)
    .map(([id]) => id)
    .sort((a, b) => compareNodesByPosition(nodeMap.get(a), nodeMap.get(b)));

  const processed = new Set();
  while (ready.length > 0) {
    levels.push(ready);
    const nextReady = [];
    for (const u of ready) {
      processed.add(u);
      for (const v of depsOfTarget.get(u) || []) {
        const nextDeg = (inDegree.get(v) || 0) - 1;
        inDegree.set(v, nextDeg);
        if (nextDeg === 0) nextReady.push(v);
      }
    }
    ready = nextReady.sort((a, b) => compareNodesByPosition(nodeMap.get(a), nodeMap.get(b)));
  }

  return levels;
}

const DEFAULT_NODE_WIDTH = 360;

const NODE_ESTIMATED_HEIGHT = {
  prompt: 180,
  image: 240,
  concat: 180,
  generate: 280,
  skill: 170,
};

function getPositiveNumber(val) {
  const n = typeof val === 'number' ? val : typeof val === 'string' ? Number.parseFloat(val) : NaN;
  return Number.isFinite(n) && n > 0 ? n : 0;
}

function resolveServerNodeSize(node, measuredSizes) {
  const fromMap =
    measuredSizes instanceof Map ? measuredSizes.get(node.id) : measuredSizes?.[node.id];
  const measuredW =
    getPositiveNumber(fromMap?.width) ||
    getPositiveNumber(node?.measured?.width) ||
    getPositiveNumber(node?.width) ||
    getPositiveNumber(node?.style?.width);
  const measuredH =
    getPositiveNumber(fromMap?.height) ||
    getPositiveNumber(node?.measured?.height) ||
    getPositiveNumber(node?.height) ||
    getPositiveNumber(node?.style?.height);

  let fallbackH = NODE_ESTIMATED_HEIGHT[node?.type] || 220;
  let fallbackW = DEFAULT_NODE_WIDTH;
  if (node?.type === 'generate') {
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

/**
 * Compute non-overlapping layered left-to-right node positions by longest path DAG depth,
 * respecting real measured card dimensions (e.g. tall portrait images and joined panels).
 */
export function autoLayoutNodes(nodes, edges, options = {}) {
  if (!Array.isArray(nodes) || nodes.length === 0) return [];
  const measuredSizes = options?.measuredSizes || null;
  const nodeMap = new Map(nodes.map((n) => [n.id, n]));
  const sizeMap = new Map(nodes.map((n) => [n.id, resolveServerNodeSize(n, measuredSizes)]));
  const incoming = new Map(nodes.map((n) => [n.id, []]));
  const outgoing = new Map(nodes.map((n) => [n.id, []]));

  for (const edge of edges) {
    if (nodeMap.has(edge.source) && nodeMap.has(edge.target)) {
      incoming.get(edge.target).push(edge.source);
      outgoing.get(edge.source).push(edge.target);
    }
  }

  // Compute longest path depth from roots
  const depth = new Map();
  const inDeg = new Map(nodes.map((n) => [n.id, incoming.get(n.id).length]));
  const queue = nodes
    .filter((n) => inDeg.get(n.id) === 0)
    .sort(compareNodesByPosition)
    .map((n) => n.id);

  for (const id of queue) depth.set(id, 0);

  let idx = 0;
  while (idx < queue.length) {
    const u = queue[idx++];
    const uDepth = depth.get(u) ?? 0;
    for (const v of outgoing.get(u) || []) {
      depth.set(v, Math.max(depth.get(v) ?? 0, uDepth + 1));
      const nextDeg = (inDeg.get(v) || 0) - 1;
      inDeg.set(v, nextDeg);
      if (nextDeg === 0) queue.push(v);
    }
  }

  // Fallback for any disconnected/unvisited nodes
  for (const n of nodes) {
    if (!depth.has(n.id)) depth.set(n.id, 0);
  }

  // Group into columns
  const columns = new Map();
  for (const n of nodes) {
    const col = depth.get(n.id) ?? 0;
    if (!columns.has(col)) columns.set(col, []);
    columns.get(col).push(n);
  }

  const colKeys = [...columns.keys()].sort((a, b) => a - b);
  const newPositions = new Map();
  const X_START = 80;
  const COL_GAP = 100;
  const Y_START = 80;
  const Y_GAP = 64;

  let cursorX = X_START;
  for (const col of colKeys) {
    const colNodes = columns.get(col);
    // Order nodes in column by average upstream vertical center then original position
    colNodes.sort((a, b) => {
      const aParents = incoming.get(a.id) || [];
      const bParents = incoming.get(b.id) || [];
      const centerOf = (pid) => {
        const y = newPositions.get(pid)?.y ?? nodeMap.get(pid)?.position?.y ?? 0;
        const h = sizeMap.get(pid)?.height ?? 220;
        return y + h * 0.5;
      };
      const aAvg =
        aParents.length > 0
          ? aParents.reduce((sum, pid) => sum + centerOf(pid), 0) / aParents.length
          : a.position?.y ?? 0;
      const bAvg =
        bParents.length > 0
          ? bParents.reduce((sum, pid) => sum + centerOf(pid), 0) / bParents.length
          : b.position?.y ?? 0;
      if (Math.abs(aAvg - bAvg) > 10) return aAvg - bAvg;
      return compareNodesByPosition(a, b);
    });

    let cursorY = Y_START;
    let colMaxWidth = DEFAULT_NODE_WIDTH;
    for (const node of colNodes) {
      const size = sizeMap.get(node.id);
      colMaxWidth = Math.max(colMaxWidth, size.width);
      newPositions.set(node.id, {
        x: Math.round(cursorX),
        y: Math.round(cursorY),
      });
      cursorY += Math.ceil(size.height) + Y_GAP;
    }
    cursorX += Math.ceil(colMaxWidth) + COL_GAP;
  }

  return nodes.map((n) => ({
    ...n,
    position: newPositions.get(n.id) || n.position,
  }));
}
