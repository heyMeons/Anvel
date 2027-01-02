import { useCallback, useEffect, useRef, useState, type ChangeEvent, type DragEvent, type MouseEvent } from 'react';
import {
  Background,
  BackgroundVariant,
  MiniMap,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
  type FinalConnectionState,
  type NodeChange,
  type OnNodeDrag,
} from '@xyflow/react';
import {
  ChevronLeft,
  ChevronRight,
  FolderSync,
  Hand,
  Image as ImageIcon,
  ImagePlus,
  Keyboard,
  Map as MapIcon,
  Merge,
  Minus,
  MousePointer2,
  Plus,
  SlidersHorizontal,
  Sparkles,
  Type,
  Upload,
  Wand2,
} from 'lucide-react';
import { computeSmartSnap, type AlignmentGuide, type NodeRect } from '../lib/alignment';
import { isImageToPromptSkillNode } from '../lib/dag';
import { isWorkspaceEntryDrag } from '../lib/entry-dnd';
import { EMPTY_MEDIA_HEIGHT, GRID_SIZE, NODE_WIDTH, snapPosition } from '../lib/grid';
import { formatShortcut } from '../lib/shortcuts';
import {
  resolveDefaultProvider,
  setCenterFlowPosGetter,
  useCanvasStore,
} from '../store/canvas-store';
import type { CanvasNode } from '../types';
import { AlignmentGuides } from './AlignmentGuides';
import { NodeSearchBar } from './NodeSearchBar';
import { ConcatNode } from './nodes/ConcatNode';
import { GenerateNode } from './nodes/GenerateNode';
import { ImageNode } from './nodes/ImageNode';
import { PromptNode } from './nodes/PromptNode';
import { SkillNode } from './nodes/SkillNode';
import { TypedEdge } from './TypedEdge';

const NODE_TYPES = {
  prompt: PromptNode,
  image: ImageNode,
  concat: ConcatNode,
  generate: GenerateNode,
  skill: SkillNode,
};

const EDGE_TYPES = {
  typed: TypedEdge,
};

interface ContextMenuState {
  screenX: number;
  screenY: number;
  flowPos: { x: number; y: number };
  view: 'root' | 'add-node';
  targetNodeId?: string;
}

function isEditableTarget(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el) return false;
  if (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT') {
    return true;
  }
  return Boolean(el.isContentEditable);
}

function FlowInner() {
  const { screenToFlowPosition, fitView, zoomIn, zoomOut } = useReactFlow();
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const contextFileInputRef = useRef<HTMLInputElement | null>(null);
  const pendingUploadPosRef = useRef<{ x: number; y: number } | null>(null);
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
  const [spacePanning, setSpacePanning] = useState(false);
  const [isConnecting, setIsConnecting] = useState(false);
  const [leftBarExpanded, setLeftBarExpanded] = useState(false);
  const [alignmentGuides, setAlignmentGuides] = useState<AlignmentGuide[]>([]);

  const canUndo = useCanvasStore((s) => s.past.length > 0);
  const canRedo = useCanvasStore((s) => s.future.length > 0);

  const activeBoard = useCanvasStore((s) => s.activeBoard);
  const activeBoardPath = useCanvasStore((s) => s.activeBoard?.path || s.activeCanvasId);
  const nodes = useCanvasStore((s) => s.nodes);
  const edges = useCanvasStore((s) => s.edges);
  const viewport = useCanvasStore((s) => s.viewport);
  const providers = useCanvasStore((s) => s.providers);
  const config = useCanvasStore((s) => s.config);
  const layoutTick = useCanvasStore((s) => s.layoutTick);
  const pendingFocusNodeId = useCanvasStore((s) => s.pendingFocusNodeId);
  const clearPendingFocusNode = useCanvasStore((s) => s.clearPendingFocusNode);
  const showMiniMap = useCanvasStore((s) => s.showMiniMap);
  const syncingBoardFiles = useCanvasStore((s) => s.syncingBoardFiles);
  const syncBoardFiles = useCanvasStore((s) => s.syncBoardFiles);
  const interactionMode = useCanvasStore((s) => s.interactionMode);
  const shortcutsOpen = useCanvasStore((s) => s.shortcutsOpen);
  const searchOpen = useCanvasStore((s) => s.searchOpen);
  const settingsOpen = useCanvasStore((s) => s.settingsOpen);

  const onNodesChange = useCanvasStore((s) => s.onNodesChange);
  const onEdgesChange = useCanvasStore((s) => s.onEdgesChange);
  const onConnect = useCanvasStore((s) => s.onConnect);
  const setViewport = useCanvasStore((s) => s.setViewport);
  const saveViewport = useCanvasStore((s) => s.saveViewport);
  const addNode = useCanvasStore((s) => s.addNode);
  const cloneNodeInPlace = useCanvasStore((s) => s.cloneNodeInPlace);
  const duplicateNode = useCanvasStore((s) => s.duplicateNode);
  const deleteNode = useCanvasStore((s) => s.deleteNode);
  const setBoardCover = useCanvasStore((s) => s.setBoardCover);
  const duplicateSelected = useCanvasStore((s) => s.duplicateSelected);
  const mergeConnectSelected = useCanvasStore((s) => s.mergeConnectSelected);
  const autoLayout = useCanvasStore((s) => s.autoLayout);
  const runNodes = useCanvasStore((s) => s.runNodes);
  const undo = useCanvasStore((s) => s.undo);
  const redo = useCanvasStore((s) => s.redo);
  const uploadImageFile = useCanvasStore((s) => s.uploadImageFile);
  const toggleMiniMap = useCanvasStore((s) => s.toggleMiniMap);
  const setInteractionMode = useCanvasStore((s) => s.setInteractionMode);
  const toggleShortcuts = useCanvasStore((s) => s.toggleShortcuts);
  const setShortcutsOpen = useCanvasStore((s) => s.setShortcutsOpen);
  const setSearchOpen = useCanvasStore((s) => s.setSearchOpen);
  const toggleSettings = useCanvasStore((s) => s.toggleSettings);
  const setSettingsOpen = useCanvasStore((s) => s.setSettingsOpen);
  const openSkillStore = useCanvasStore((s) => s.openSkillStore);
  const pushToast = useCanvasStore((s) => s.pushToast);

  const defaultGen = resolveDefaultProvider(providers, 'imageGen', config?.defaultProvider);
  const zoomOutShortcut = formatShortcut(['mod', '-'], ' ');
  const zoomInShortcut = formatShortcut(['mod', '+'], ' ');
  const fitShortcut = formatShortcut(['mod', '0'], ' ');
  const pasteShortcut = formatShortcut(['mod', 'V']);
  const dupShortcut = formatShortcut(['mod', 'D']);
  const delShortcut = formatShortcut(['backspace']);
  const undoShortcut = formatShortcut(['mod', 'Z']);
  const redoShortcut = formatShortcut(['shift', 'mod', 'Z']);

  const centerFlowPos = useCallback(() => {
    const rect = wrapperRef.current?.getBoundingClientRect();
    if (!rect) return { x: 240, y: 180 };
    return snapPosition(
      screenToFlowPosition({
        x: rect.left + rect.width / 2 - 180,
        y: rect.top + rect.height / 2 - 120,
      })
    );
  }, [screenToFlowPosition]);

  useEffect(() => {
    setCenterFlowPosGetter(centerFlowPos);
    return () => setCenterFlowPosGetter(null);
  }, [centerFlowPos]);

  const handleConnectEnd = useCallback(
    (event: globalThis.MouseEvent | globalThis.TouchEvent, connectionState: FinalConnectionState) => {
      setIsConnecting(false);
      if (connectionState.isValid || !connectionState.fromNode || !connectionState.fromHandle) {
        return;
      }

      const clientX =
        'changedTouches' in event ? event.changedTouches[0]?.clientX ?? 0 : event.clientX;
      const clientY =
        'changedTouches' in event ? event.changedTouches[0]?.clientY ?? 0 : event.clientY;
      const flowPos = screenToFlowPosition({ x: clientX, y: clientY });

      // Detect drop anywhere on an existing node card (or directly on a dedicated replacement slot row)
      const fromId = connectionState.fromNode.id;
      let dropNode: CanvasNode | undefined;
      let dropSlotHandle: string | null = null;
      if (typeof document.elementsFromPoint === 'function') {
        for (const el of document.elementsFromPoint(clientX, clientY)) {
          if (!dropSlotHandle) {
            const slotEl = (el as HTMLElement).closest?.('[data-slot-handle]') as HTMLElement | null;
            const slotAttr = slotEl?.getAttribute('data-slot-handle');
            if (slotAttr) dropSlotHandle = slotAttr;
          }
          const nodeEl = (el as HTMLElement).closest?.('.react-flow__node[data-id]') as HTMLElement | null;
          const nodeId = nodeEl?.getAttribute('data-id');
          if (nodeId && nodeId !== fromId) {
            dropNode = nodes.find((n) => n.id === nodeId);
            if (dropNode) break;
          }
        }
      }
      if (!dropNode) {
        dropNode = nodes.find((n) => {
          if (n.id === fromId) return false;
          const w = n.measured?.width ?? 360;
          const h = n.measured?.height ?? (n.type === 'generate' ? 248 : n.type === 'image' ? 192 : 110);
          return (
            flowPos.x >= n.position.x - 16 &&
            flowPos.x <= n.position.x + w + 16 &&
            flowPos.y >= n.position.y - 16 &&
            flowPos.y <= n.position.y + h + 16
          );
        });
      }

      const isFromSkill = connectionState.fromNode.type === 'skill';
      const isFromReverseSkill = isFromSkill && isImageToPromptSkillNode(connectionState.fromNode);

      if (dropNode) {
        if (connectionState.fromHandle.type === 'source') {
          if (dropNode.type === 'skill') {
            if (isImageToPromptSkillNode(dropNode)) {
              onConnect({
                source: fromId,
                sourceHandle: connectionState.fromHandle.id || 'image-out',
                target: dropNode.id,
                targetHandle: 'image-in',
              });
              return;
            }
            pushToast('info', 'Skill 节点只能向外连接到图片节点，不能被连入');
            return;
          }
          if (isFromReverseSkill) {
            if (dropNode.type === 'prompt') {
              onConnect({
                source: fromId,
                sourceHandle: 'skill-out',
                target: dropNode.id,
                targetHandle: 'prompt-in',
              });
              return;
            }
            pushToast('info', '「反推提示词」仅向文本节点输出，请将图片连入其左侧 +');
            return;
          }
          if (dropNode.type === 'generate') {
            const skillSupportsPersonSlot =
              isFromSkill &&
              (connectionState.fromNode.data?.skillId === 'expression-adjust' ||
                Boolean(connectionState.fromNode.data?.supportsPersonSlot));
            const allowDropSlot =
              Boolean(dropSlotHandle) &&
              (!isFromSkill ||
                (skillSupportsPersonSlot &&
                  String(dropSlotHandle).startsWith('slot-in-character-')));
            onConnect({
              source: fromId,
              sourceHandle: connectionState.fromHandle.id || (isFromSkill ? 'skill-out' : 'prompt-out'),
              target: dropNode.id,
              targetHandle: allowDropSlot && dropSlotHandle ? dropSlotHandle : 'any-in',
            });
            return;
          }
          if (isFromSkill) {
            pushToast('info', 'Skill 节点只能连接到图片 / 生图节点');
            return;
          }
          if (dropNode.type === 'concat') {
            onConnect({
              source: fromId,
              sourceHandle: connectionState.fromHandle.id || 'prompt-out',
              target: dropNode.id,
              targetHandle: 'prompt-in',
            });
            return;
          }
          pushToast('info', '请连向图片或提示词合并');
          return;
        }

        if (connectionState.fromHandle.type === 'target') {
          const sourceHandle =
            dropNode.type === 'skill'
              ? 'skill-out'
              : dropNode.type === 'prompt' || dropNode.type === 'concat'
                ? 'prompt-out'
                : 'image-out';
          onConnect({
            source: dropNode.id,
            sourceHandle,
            target: fromId,
            targetHandle: connectionState.fromHandle.id || 'any-in',
          });
          return;
        }
      }

      if (connectionState.fromHandle.type !== 'source') return;

      // Skill nodes never spawn orphan empty image nodes when dropped onto blank canvas
      if (isFromSkill) {
        pushToast(
          'info',
          isFromReverseSkill
            ? '请将图片连入「反推提示词」左侧 +，会自动新建文本节点'
            : '请将 Skill 连线到画布上的图片 / 生图节点'
        );
        return;
      }

      const newGen = addNode('generate', snapPosition(flowPos), {
        provider: defaultGen.provider,
        model: defaultGen.model,
      });
      const fromHandleId = connectionState.fromHandle.id || 'prompt-out';

      onConnect({
        source: fromId,
        sourceHandle: fromHandleId,
        target: newGen.id,
        targetHandle: 'any-in',
      });
    },
    [addNode, defaultGen.model, defaultGen.provider, nodes, onConnect, pushToast, screenToFlowPosition]
  );

  const handleNodeDragStart = useCallback<OnNodeDrag<CanvasNode>>(
    (event, node) => {
      if ('altKey' in event && event.altKey) {
        cloneNodeInPlace(node.id);
      }
    },
    [cloneNodeInPlace]
  );

  const handleCanvasDrop = useCallback(
    async (e: DragEvent<HTMLDivElement>) => {
      e.preventDefault();
      const files = Array.from(e.dataTransfer?.files || []).filter((f) =>
        f.type.startsWith('image/')
      );
      if (files.length === 0) return;
      const basePos = snapPosition(screenToFlowPosition({ x: e.clientX, y: e.clientY }));
      for (let i = 0; i < files.length; i += 1) {
        await uploadImageFile(files[i], {
          position: { x: basePos.x + i * 40, y: basePos.y + i * 40 },
          select: i === files.length - 1,
        });
      }
    },
    [screenToFlowPosition, uploadImageFile]
  );

  useEffect(() => {
    if (layoutTick === 0) return;
    const t = setTimeout(() => {
      void fitView({ padding: 0.2, duration: 220 });
    }, 30);
    return () => clearTimeout(t);
  }, [layoutTick, fitView]);

  // Smoothly focus a node when jumping from Gallery tab -> Canvas tab
  useEffect(() => {
    if (!pendingFocusNodeId) return;
    const targetId = pendingFocusNodeId;
    const t = setTimeout(() => {
      void fitView({
        nodes: [{ id: targetId }],
        padding: 0.55,
        duration: 280,
        maxZoom: 1.05,
      });
      clearPendingFocusNode();
    }, 40);
    return () => clearTimeout(t);
  }, [pendingFocusNodeId, fitView, clearPendingFocusNode]);

  useEffect(() => {
    const onKeyDown = (e: globalThis.KeyboardEvent) => {
      if (e.isComposing || e.keyCode === 229) return;
      const mod = e.metaKey || e.ctrlKey;
      const editable = isEditableTarget(e.target);

      if (e.key === 'Escape') {
        const st = useCanvasStore.getState();
        if (st.settingsOpen || st.lightbox) return;
        if (searchOpen) {
          setSearchOpen(false);
          return;
        }
        if (shortcutsOpen) {
          setShortcutsOpen(false);
          return;
        }
        if (contextMenu) {
          setContextMenu(null);
          return;
        }
      }

      if (mod && e.key === ',') {
        e.preventDefault();
        toggleSettings();
        return;
      }

      if (mod && e.key === 'Enter' && !editable) {
        const selectedGenIds = nodes
          .filter((n) => n.selected && n.type === 'generate')
          .map((n) => n.id);
        if (selectedGenIds.length > 0) {
          e.preventDefault();
          void runNodes(selectedGenIds);
        }
        return;
      }

      if (mod && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        setSearchOpen(!searchOpen);
        return;
      }

      if (mod && e.key.toLowerCase() === 'z' && !editable) {
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
        return;
      }

      if (mod && e.key.toLowerCase() === 'l' && !editable) {
        e.preventDefault();
        mergeConnectSelected();
        return;
      }

      if (mod && e.key.toLowerCase() === 'd' && !editable) {
        e.preventDefault();
        duplicateSelected();
        return;
      }

      if (mod && (e.key === '=' || e.key === '+')) {
        e.preventDefault();
        void zoomIn({ duration: 150 });
        return;
      }

      if (mod && e.key === '-') {
        e.preventDefault();
        void zoomOut({ duration: 150 });
        return;
      }

      if (mod && e.key === '0') {
        e.preventDefault();
        void fitView({ padding: 0.2, duration: 220 });
        return;
      }

      if (e.altKey && e.shiftKey && e.code === 'KeyF') {
        e.preventDefault();
        autoLayout();
        return;
      }

      if (editable || searchOpen || shortcutsOpen || settingsOpen) return;

      if (e.key === 'Tab') {
        e.preventDefault();
        addNode('generate', centerFlowPos(), {
          provider: defaultGen.provider,
          model: defaultGen.model,
        });
        return;
      }

      if (e.code === 'KeyV' && !mod && !e.altKey) {
        setInteractionMode('select');
        return;
      }

      if (e.code === 'KeyH' && !mod && !e.altKey) {
        setInteractionMode('pan');
        return;
      }

      if (e.code === 'Space' && !e.repeat) {
        e.preventDefault();
        setSpacePanning(true);
        return;
      }

      if (e.key === '?') {
        toggleShortcuts();
      }
    };

    const onKeyUp = (e: globalThis.KeyboardEvent) => {
      if (e.code === 'Space') {
        setSpacePanning(false);
      }
    };

    const onBlur = () => setSpacePanning(false);

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
    };
  }, [
    addNode,
    autoLayout,
    centerFlowPos,
    contextMenu,
    defaultGen.model,
    defaultGen.provider,
    duplicateSelected,
    fitView,
    mergeConnectSelected,
    nodes,
    redo,
    runNodes,
    searchOpen,
    setInteractionMode,
    setSearchOpen,
    setSettingsOpen,
    setShortcutsOpen,
    settingsOpen,
    shortcutsOpen,
    toggleSettings,
    toggleShortcuts,
    undo,
    zoomIn,
    zoomOut,
  ]);

  useEffect(() => {
    const onPaste = async (e: ClipboardEvent) => {
      if (isEditableTarget(e.target)) return;
      const items = Array.from(e.clipboardData?.items || []);
      const imgItem = items.find((item) => item.type.startsWith('image/'));
      if (imgItem) {
        const file = imgItem.getAsFile();
        if (!file) return;
        await uploadImageFile(file, { position: centerFlowPos() });
        return;
      }
      const text = e.clipboardData?.getData('text/plain')?.trim();
      if (text) {
        addNode('prompt', centerFlowPos(), { text });
      }
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [addNode, centerFlowPos, uploadImageFile]);

  const triggerContextUpload = useCallback((flowPos: { x: number; y: number }) => {
    pendingUploadPosRef.current = flowPos;
    setContextMenu(null);
    contextFileInputRef.current?.click();
  }, []);

  const handleContextFileChange = useCallback(
    async (e: ChangeEvent<HTMLInputElement>) => {
      const files = Array.from(e.target.files || []);
      const base = pendingUploadPosRef.current || centerFlowPos();
      pendingUploadPosRef.current = null;
      for (let i = 0; i < files.length; i += 1) {
        await uploadImageFile(files[i], {
          position: { x: base.x + i * 44, y: base.y + i * 44 },
          select: i === files.length - 1,
        });
      }
      e.target.value = '';
    },
    [centerFlowPos, uploadImageFile]
  );

  const handleContextPaste = useCallback(
    async (flowPos: { x: number; y: number }) => {
      setContextMenu(null);
      try {
        if (navigator.clipboard?.read) {
          const items = await navigator.clipboard.read();
          for (const item of items) {
            const imgType = item.types.find((t) => t.startsWith('image/'));
            if (imgType) {
              const blob = await item.getType(imgType);
              const ext = imgType.split('/')[1] || 'png';
              const file = new File([blob], `pasted-${Date.now()}.${ext}`, { type: imgType });
              await uploadImageFile(file, { position: flowPos });
              return;
            }
          }
        }
        if (navigator.clipboard?.readText) {
          const text = (await navigator.clipboard.readText()).trim();
          if (text) {
            addNode('prompt', flowPos, { text });
            return;
          }
        }
        pushToast('info', `剪贴板无可用内容，或请直接按 ${pasteShortcut}`);
      } catch {
        pushToast('info', `剪贴板无可用内容，或请直接按 ${pasteShortcut}`);
      }
    },
    [addNode, pasteShortcut, pushToast, uploadImageFile]
  );

  const handlePaneContextMenu = useCallback(
    (e: globalThis.MouseEvent | MouseEvent) => {
      e.preventDefault();
      const menuW = 204;
      const menuH = 248;
      const screenX = Math.max(12, Math.min(e.clientX, window.innerWidth - menuW - 12));
      const screenY = Math.max(12, Math.min(e.clientY, window.innerHeight - menuH - 12));
      setContextMenu({
        screenX,
        screenY,
        flowPos: snapPosition(screenToFlowPosition({ x: e.clientX, y: e.clientY })),
        view: 'root',
      });
    },
    [screenToFlowPosition]
  );

  const handleNodeContextMenu = useCallback(
    (e: MouseEvent, node: CanvasNode) => {
      e.preventDefault();
      e.stopPropagation();
      const menuW = 204;
      const menuH = 336;
      const screenX = Math.max(12, Math.min(e.clientX, window.innerWidth - menuW - 12));
      const screenY = Math.max(12, Math.min(e.clientY, window.innerHeight - menuH - 12));
      setContextMenu({
        screenX,
        screenY,
        flowPos: snapPosition(screenToFlowPosition({ x: e.clientX, y: e.clientY })),
        view: 'root',
        targetNodeId: node.id,
      });
    },
    [screenToFlowPosition]
  );

  const handleNodesChange = useCallback(
    (changes: NodeChange<CanvasNode>[]) => {
      const posChanges = changes.filter(
        (c): c is Extract<NodeChange<CanvasNode>, { type: 'position' }> =>
          c.type === 'position' && Boolean(c.position)
      );
      const isActivelyDragging = posChanges.some((c) => Boolean(c.dragging));

      if (posChanges.length > 0) {
        const nodeMap = new Map(nodes.map((n) => [n.id, n]));
        const dragIds = new Set(posChanges.map((c) => c.id));
        const defaultHeight = (n: CanvasNode) =>
          n.type === 'generate' ? EMPTY_MEDIA_HEIGHT : n.type === 'concat' ? 60 : 80;

        const dragRects: NodeRect[] = posChanges
          .map((c) => {
            const n = nodeMap.get(c.id);
            if (!n || !c.position) return null;
            return {
              id: n.id,
              x: c.position.x,
              y: c.position.y,
              width: n.measured?.width ?? NODE_WIDTH,
              height: n.measured?.height ?? defaultHeight(n),
            };
          })
          .filter((r): r is NodeRect => Boolean(r));

        if (dragRects.length > 0) {
          const minX = Math.min(...dragRects.map((r) => r.x));
          const minY = Math.min(...dragRects.map((r) => r.y));
          const maxX = Math.max(...dragRects.map((r) => r.x + r.width));
          const maxY = Math.max(...dragRects.map((r) => r.y + r.height));

          const siblingRects: NodeRect[] = nodes
            .filter((n) => !dragIds.has(n.id))
            .map((n) => ({
              id: n.id,
              x: n.position.x,
              y: n.position.y,
              width: n.measured?.width ?? NODE_WIDTH,
              height: n.measured?.height ?? defaultHeight(n),
            }));

          const snapped = computeSmartSnap(
            { id: '__drag__', x: minX, y: minY, width: maxX - minX, height: maxY - minY },
            siblingRects,
            { grid: GRID_SIZE, threshold: 8 }
          );
          const dx = snapped.x - minX;
          const dy = snapped.y - minY;
          setAlignmentGuides(isActivelyDragging ? snapped.guides : []);

          const snappedChanges = changes.map((c) => {
            if (c.type === 'position' && c.position) {
              return {
                ...c,
                position: { x: c.position.x + dx, y: c.position.y + dy },
              };
            }
            return c;
          });
          onNodesChange(snappedChanges);
          return;
        }
      }

      if (changes.some((c) => c.type === 'position' && c.dragging === false)) {
        setAlignmentGuides([]);
      }

      onNodesChange(changes);
    },
    [nodes, onNodesChange]
  );

  const effectivePanMode = spacePanning || interactionMode === 'pan';
  const zoomPercent = Math.round((viewport?.zoom || 1) * 100);

  return (
    <div
      ref={wrapperRef}
      className="nc-canvas-wrap"
      data-connecting={isConnecting ? 'true' : undefined}
      style={{ cursor: effectivePanMode ? 'grab' : undefined }}
      onDragOver={(e) => {
        if (isWorkspaceEntryDrag(e.dataTransfer)) return;
        e.preventDefault();
      }}
      onDrop={handleCanvasDrop}
      onClick={() => {
        if (contextMenu) setContextMenu(null);
      }}
    >
      <ReactFlow
        key={activeBoardPath || 'default'}
        nodes={nodes}
        edges={edges}
        nodeTypes={NODE_TYPES}
        edgeTypes={EDGE_TYPES}
        defaultViewport={viewport}
        onNodesChange={handleNodesChange}
        onNodeDragStop={() => setAlignmentGuides([])}
        onEdgesChange={onEdgesChange}
        onConnect={onConnect}
        onConnectStart={() => setIsConnecting(true)}
        onConnectEnd={handleConnectEnd}
        connectionRadius={32}
        onNodeDragStart={handleNodeDragStart}
        onMove={(_ev, vp) => setViewport(vp)}
        onMoveEnd={(_ev, vp) => saveViewport(vp)}
        onPaneContextMenu={handlePaneContextMenu}
        onNodeContextMenu={handleNodeContextMenu}
        deleteKeyCode={['Backspace', 'Delete']}
        selectionOnDrag={!effectivePanMode}
        panOnScroll
        panOnDrag={effectivePanMode ? true : [1]}
        zoomOnDoubleClick={false}
        autoPanOnConnect={false}
        fitViewOptions={{ padding: 0.22 }}
        proOptions={{ hideAttribution: true }}
      >
        <Background
          id="nc-grid-minor"
          variant={BackgroundVariant.Dots}
          gap={22}
          size={1.15}
          color="var(--nc-canvas-dot)"
        />
        <AlignmentGuides guides={alignmentGuides} />
        {showMiniMap && (
          <MiniMap
            position="bottom-left"
            style={{ bottom: 64, left: 16 }}
            pannable
            zoomable
            bgColor="transparent"
            maskColor="var(--nc-minimap-mask)"
            nodeColor={() => 'var(--nc-minimap-node)'}
          />
        )}
      </ReactFlow>

      {/* Pure blank canvas (0 nodes) centered quick actions matching bottom dock first 3 items */}
      {nodes.length === 0 && (
        <div className="mc-empty-canvas-overlay">
          <div className="mc-empty-canvas-actions" role="group" aria-label="空白画布快捷操作">
            <button
              type="button"
              className="mc-empty-action-btn nc-glass"
              onClick={() => triggerContextUpload(centerFlowPos())}
            >
              <span className="mc-empty-action-icon">
                <ImagePlus size={20} strokeWidth={1.7} />
              </span>
              <span className="mc-empty-action-label">上传图片</span>
            </button>

            <button
              type="button"
              className="mc-empty-action-btn nc-glass"
              onClick={() =>
                addNode('generate', centerFlowPos(), {
                  provider: defaultGen.provider,
                  model: defaultGen.model,
                })
              }
            >
              <span className="mc-empty-action-icon">
                <Sparkles size={20} strokeWidth={1.7} />
              </span>
              <span className="mc-empty-action-label">空白图片节点</span>
            </button>

            <button
              type="button"
              className="mc-empty-action-btn nc-glass"
              onClick={() => addNode('prompt', centerFlowPos())}
            >
              <span className="mc-empty-action-icon">
                <Type size={20} strokeWidth={1.7} />
              </span>
              <span className="mc-empty-action-label">输入提示词</span>
            </button>
          </div>
        </div>
      )}

      {/* Bottom-Left Collapsible Liquid Glass Tools Pill (40×40 circle at rest; expands on hover) */}
      <div
        className={`nc-bottom-left nc-glass ${leftBarExpanded ? 'is-expanded' : ''}`}
        onMouseEnter={() => setLeftBarExpanded(true)}
        onMouseLeave={() => setLeftBarExpanded(false)}
      >
        {!leftBarExpanded ? (
          <span className="nc-tool-btn" aria-label="画布控制工具">
            <SlidersHorizontal size={15} />
          </span>
        ) : (
          <>
            <button
              type="button"
              className={`nc-tool-btn nc-tip nc-tip-left ${!effectivePanMode ? 'is-active' : ''}`}
              data-tip="选择指针 (V)"
              aria-label="选择指针"
              onClick={() => setInteractionMode('select')}
            >
              <MousePointer2 size={14} />
            </button>

            <button
              type="button"
              className={`nc-tool-btn nc-tip ${effectivePanMode ? 'is-active' : ''}`}
              data-tip="抓手平移 (H / 长按 Space)"
              aria-label="抓手平移"
              onClick={() => setInteractionMode('pan')}
            >
              <Hand size={14} />
            </button>

            <div className="nc-divider" />

            <button
              type="button"
              className="nc-tool-btn nc-tip"
              data-tip={`缩小 (${zoomOutShortcut})`}
              aria-label="缩小画布"
              onClick={() => void zoomOut({ duration: 150 })}
            >
              <Minus size={13} />
            </button>

            <button
              type="button"
              className="nc-zoom-pill nc-tip"
              data-tip={`适应全部节点 (${fitShortcut})`}
              aria-label={`当前缩放 ${zoomPercent}%，点击适应画布`}
              onClick={() => void fitView({ padding: 0.2, duration: 220 })}
            >
              {zoomPercent}%
            </button>

            <button
              type="button"
              className="nc-tool-btn nc-tip"
              data-tip={`放大 (${zoomInShortcut})`}
              aria-label="放大画布"
              onClick={() => void zoomIn({ duration: 150 })}
            >
              <Plus size={13} />
            </button>

            <div className="nc-divider" />

            <button
              type="button"
              className={`nc-tool-btn nc-tip ${showMiniMap ? 'is-active' : ''}`}
              data-tip={showMiniMap ? '隐藏缩略图' : '显示画布缩略图'}
              aria-label={showMiniMap ? '隐藏缩略图' : '显示画布缩略图'}
              onClick={toggleMiniMap}
            >
              <MapIcon size={14} />
            </button>

            <button
              type="button"
              className="nc-tool-btn nc-tip"
              data-tip="同步文件夹图片"
              aria-label="同步文件夹图片"
              disabled={syncingBoardFiles}
              data-action="bottom-sync-folder"
              onClick={() => void syncBoardFiles()}
            >
              <FolderSync size={14} className={syncingBoardFiles ? 'nc-spin' : undefined} />
            </button>

            <button
              type="button"
              className={`nc-tool-btn nc-tip ${shortcutsOpen ? 'is-active' : ''}`}
              data-tip="快捷键指南 (?)"
              aria-label="快捷键指南"
              onClick={toggleShortcuts}
            >
              <Keyboard size={14} />
            </button>
          </>
        )}
      </div>

      {/* Node Quick Search Bar (inside ReactFlowProvider for fitView) */}
      <NodeSearchBar />

      <input
        ref={contextFileInputRef}
        type="file"
        multiple
        accept="image/png,image/jpeg,image/webp,image/gif"
        style={{ display: 'none' }}
        onChange={(e) => void handleContextFileChange(e)}
      />

      {/* Right-Click Context Menu (2-level menu) */}
      {contextMenu && (
        <div
          className="nc-context-menu nc-glass"
          style={{ left: contextMenu.screenX, top: contextMenu.screenY }}
          onClick={(e) => e.stopPropagation()}
        >
          {contextMenu.view === 'root' ? (
            <>
              {contextMenu.targetNodeId && (() => {
                const targetNode = nodes.find((n) => n.id === contextMenu.targetNodeId);
                let targetCoverFile: string | null = null;
                if (targetNode?.type === 'generate') {
                  const vs = targetNode.data.versions || [];
                  const activeVer =
                    vs.find((v) => v.id === targetNode.data.activeVersionId) || vs[vs.length - 1];
                  targetCoverFile = activeVer?.file || activeVer?.assetId || null;
                } else if (targetNode?.type === 'image') {
                  targetCoverFile = targetNode.data.assetId || null;
                }
                const isAlreadyBoardCover = Boolean(
                  targetCoverFile && activeBoard?.coverFile === targetCoverFile
                );
                return (
                  <>
                    {targetCoverFile && (
                      <button
                        type="button"
                        className="nc-context-item"
                        data-action="set-board-cover"
                        onClick={() => {
                          void setBoardCover(targetCoverFile!);
                          setContextMenu(null);
                        }}
                      >
                        <span className="nc-context-item-main">设为画板封面</span>
                        {isAlreadyBoardCover && (
                          <span className="nc-context-shortcut">当前封面</span>
                        )}
                      </button>
                    )}
                    <button
                      type="button"
                      className="nc-context-item"
                      onClick={() => {
                        duplicateNode(contextMenu.targetNodeId!);
                        setContextMenu(null);
                      }}
                    >
                      <span className="nc-context-item-main">复制</span>
                      <span className="nc-context-shortcut">{dupShortcut}</span>
                    </button>
                    <button
                      type="button"
                      className="nc-context-item is-danger"
                      onClick={() => {
                        deleteNode(contextMenu.targetNodeId!);
                        setContextMenu(null);
                      }}
                    >
                      <span className="nc-context-item-main">删除</span>
                      <span className="nc-context-shortcut">{delShortcut}</span>
                    </button>
                    <div className="nc-context-sep" />
                  </>
                );
              })()}

              <button
                type="button"
                className="nc-context-item"
                data-action="open-skill-store"
                onClick={() => {
                  openSkillStore(contextMenu.flowPos);
                  setContextMenu(null);
                }}
              >
                <span className="nc-context-item-main">
                  <Wand2 size={13} /> Skill
                </span>
                <span className="nc-context-shortcut">商店</span>
              </button>
              <button
                type="button"
                className="nc-context-item"
                onClick={() => triggerContextUpload(contextMenu.flowPos)}
              >
                <span className="nc-context-item-main">上传</span>
              </button>
              <button
                type="button"
                className="nc-context-item"
                onClick={() =>
                  setContextMenu((m) => (m ? { ...m, view: 'add-node' } : null))
                }
              >
                <span className="nc-context-item-main">添加节点</span>
                <ChevronRight size={13} className="nc-context-chevron" />
              </button>

              <div className="nc-context-sep" />

              <button
                type="button"
                className="nc-context-item"
                disabled={!canUndo}
                onClick={() => {
                  undo();
                  setContextMenu(null);
                }}
              >
                <span className="nc-context-item-main">撤销</span>
                <span className="nc-context-shortcut">{undoShortcut}</span>
              </button>
              <button
                type="button"
                className="nc-context-item"
                disabled={!canRedo}
                onClick={() => {
                  redo();
                  setContextMenu(null);
                }}
              >
                <span className="nc-context-item-main">重做</span>
                <span className="nc-context-shortcut">{redoShortcut}</span>
              </button>

              <div className="nc-context-sep" />

              <button
                type="button"
                className="nc-context-item"
                onClick={() => void handleContextPaste(contextMenu.flowPos)}
              >
                <span className="nc-context-item-main">粘贴</span>
                <span className="nc-context-shortcut">{pasteShortcut}</span>
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                className="nc-context-header"
                onClick={() =>
                  setContextMenu((m) => (m ? { ...m, view: 'root' } : null))
                }
              >
                <ChevronLeft size={13} />
                <span>添加节点</span>
              </button>

              <button
                type="button"
                className="nc-context-item"
                onClick={() => {
                  addNode('prompt', contextMenu.flowPos);
                  setContextMenu(null);
                }}
              >
                <span className="nc-context-item-main">
                  <Type size={14} /> 提示词
                </span>
              </button>
              <button
                type="button"
                className="nc-context-item"
                onClick={() => {
                  addNode('concat', contextMenu.flowPos);
                  setContextMenu(null);
                }}
              >
                <span className="nc-context-item-main">
                  <Merge size={14} /> 提示词合并
                </span>
              </button>
              <button
                type="button"
                className="nc-context-item"
                onClick={() => {
                  addNode('generate', contextMenu.flowPos, {
                    provider: defaultGen.provider,
                    model: defaultGen.model,
                  });
                  setContextMenu(null);
                }}
              >
                <span className="nc-context-item-main">
                  <ImageIcon size={14} /> 图片
                </span>
              </button>
              <button
                type="button"
                className="nc-context-item"
                onClick={() => {
                  openSkillStore(contextMenu.flowPos);
                  setContextMenu(null);
                }}
              >
                <span className="nc-context-item-main">
                  <Wand2 size={14} /> Skill
                </span>
                <span className="nc-context-shortcut">商店</span>
              </button>

              <div className="nc-context-sep" />
              <div className="nc-context-section">添加资源</div>

              <button
                type="button"
                className="nc-context-item"
                onClick={() => triggerContextUpload(contextMenu.flowPos)}
              >
                <span className="nc-context-item-main">
                  <Upload size={14} /> 上传
                </span>
              </button>
            </>
          )}
        </div>
      )}
    </div>
  );
}

export function CanvasWorkspace() {
  return (
    <ReactFlowProvider>
      <FlowInner />
    </ReactFlowProvider>
  );
}
