import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveGenerateInputs } from './dag.mjs';
import { summarizeCanvasGraph } from './graph-mutations.mjs';
import { findAgyBinary } from './providers/antigravity-cli.mjs';
import { spawnCliProcess } from './providers/utils.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BRIDGE_CLI_PATH = path.join(__dirname, 'canvas-bridge-cli.mjs');

export class AgentChatRunner {
  constructor({ storage, httpOrigin, token, broadcast, formatAssetUrl }) {
    this.storage = storage;
    this.httpOrigin = httpOrigin;
    this.token = token;
    this.broadcast = broadcast;
    this.formatAssetUrl = formatAssetUrl;
    this.activeTurns = new Map(); // canvasId -> { controller, assistantMsgId }
  }

  getSession(canvasId) {
    const session = this.storage.loadChatSession(canvasId);
    const messages = (session.messages || []).map((msg) => ({
      ...msg,
      generatedImages: (msg.generatedImages || []).map((img) => ({
        ...img,
        url: img.assetId ? this.formatAssetUrl(img.assetId) : img.url,
      })),
    }));
    return {
      ...session,
      messages,
    };
  }

  stopTurn(canvasId) {
    const active = this.activeTurns.get(canvasId);
    if (active) {
      active.controller.abort();
      this.activeTurns.delete(canvasId);
    }
    const session = this.storage.loadChatSession(canvasId);
    let changed = false;
    const messages = session.messages.map((m) => {
      if (m.status === 'streaming') {
        changed = true;
        return {
          ...m,
          status: 'cancelled',
          statusNote: '已停止',
          text: m.text || '（已手动停止本轮回复）',
        };
      }
      return m;
    });
    if (changed) {
      const saved = this.storage.saveChatSession(canvasId, { ...session, messages });
      this.broadcast('chat:updated', this.getSession(saved.canvasId));
    }
    return this.getSession(canvasId);
  }

  resetSession(canvasId) {
    const active = this.activeTurns.get(canvasId);
    if (active) {
      active.controller.abort();
      this.activeTurns.delete(canvasId);
    }
    const prev = this.storage.loadChatSession(canvasId);
    const saved = this.storage.saveChatSession(canvasId, {
      ...prev,
      agyConversationId: null,
      messages: [],
    });
    const hydrated = this.getSession(saved.canvasId);
    this.broadcast('chat:updated', hydrated);
    return hydrated;
  }

  recordAttachedImage(canvasId, { nodeId, assetId, url, versionId, filename }) {
    const active = this.activeTurns.get(canvasId);
    if (!active) return;
    const session = this.storage.loadChatSession(canvasId);
    const messages = session.messages.map((m) => {
      if (m.id !== active.assistantMsgId) return m;
      const list = Array.isArray(m.generatedImages) ? [...m.generatedImages] : [];
      if (!list.some((item) => item.assetId === assetId && item.nodeId === nodeId)) {
        list.push({ nodeId, assetId, url, versionId, filename });
      }
      return { ...m, generatedImages: list };
    });
    this.storage.saveChatSession(canvasId, { ...session, messages });
    this.broadcast('chat:updated', this.getSession(canvasId));
  }

  #buildFocusedContext(canvas, focusedNodeIds) {
    if (!Array.isArray(focusedNodeIds) || focusedNodeIds.length === 0) {
      return [];
    }
    const attached = [];
    for (const nid of focusedNodeIds) {
      const node = (canvas.nodes || []).find((n) => n.id === nid);
      if (!node) continue;
      if (node.type === 'image') {
        const asset = node.data?.assetId ? this.storage.getAsset(node.data.assetId) : null;
        attached.push({
          nodeId: node.id,
          type: 'image',
          title: node.data?.title || '参考图',
          role: node.data?.role || 'reference',
          filePath: asset?.filePath || null,
          url: asset ? this.formatAssetUrl(asset.assetId) : null,
        });
      } else if (node.type === 'generate') {
        const resolved = resolveGenerateInputs(canvas.nodes, canvas.edges, node.id, (aid) => {
          const rec = this.storage.getAsset(aid);
          return rec ? { ...rec, url: this.formatAssetUrl(aid) } : null;
        });
        const activeVer =
          (node.data?.versions || []).find((v) => v.id === node.data?.activeVersionId) ||
          (node.data?.versions || []).at(-1);
        const activeAsset = activeVer?.assetId ? this.storage.getAsset(activeVer.assetId) : null;
        attached.push({
          nodeId: node.id,
          type: 'generate',
          title: node.data?.title || '生图节点',
          mergedPrompt: resolved.mergedPrompt,
          negativePrompt: resolved.negativePrompt,
          aspectRatio: resolved.aspectRatio,
          referenceImages: resolved.referenceImages.map((r) => ({
            title: r.title,
            role: r.role,
            filePath: r.filePath,
          })),
          activeImageFilePath: activeAsset?.filePath || null,
          url: activeAsset ? this.formatAssetUrl(activeAsset.assetId) : null,
        });
      } else if (node.type === 'prompt') {
        attached.push({
          nodeId: node.id,
          type: 'prompt',
          title: node.data?.title || '提示词',
          role: node.data?.role || 'main',
          text: node.data?.text || '',
        });
      } else {
        attached.push({
          nodeId: node.id,
          type: node.type,
          title: node.data?.title || node.id,
        });
      }
    }
    return attached;
  }

  #buildPrompt({ canvas, userText, attachedNodes, turnDir }) {
    const graphSummary = summarizeCanvasGraph(canvas, this.storage, this.formatAssetUrl);
    const lines = [
      '你是嵌入在 NodeCanvas（节点式无限画布）右侧面板里的 AI 视觉与生图协作者。请使用简洁清晰的中文回复用户。',
      '',
      '你可以通过终端工具 `canvas-bridge-cli.mjs` 实时读写用户眼前的画布（环境变量 `NC_ORIGIN`、`NC_TOKEN`、`NC_CANVAS_ID` 已自动注入，直接运行即可）：',
      `1. 查看最新画布节点与图片本地路径：node "${BRIDGE_CLI_PATH}" get-graph`,
      `2. 增删改连线节点（支持 add_node, update_node, delete_node, connect, disconnect, auto_layout）：`,
      `   echo '[{"op":"update_node","id":"...","data":{"text":"..."}}]' | node "${BRIDGE_CLI_PATH}" mutate`,
      `3. 当你使用内置生图能力（image-generator 子代理或 generate_image）生成/修改图片后，把生成的图片写回指定生图节点（若不传 --node 会自动新建生图节点）：`,
      `   node "${BRIDGE_CLI_PATH}" attach-image --file "/abs/path/to/image.png" --node "<targetNodeId>" --prompt "<used prompt>" --summary "<1句说明>"`,
      '',
      `当前画布 ID: ${canvas.id}（名称: ${canvas.name}），本轮临时工作目录: ${turnDir}`,
      `当前画布节点概览：`,
      JSON.stringify(
        graphSummary.nodes.map((n) => ({
          id: n.id,
          type: n.type,
          title: n.title,
          text: n.text,
          resolvedPrompt: n.resolvedPrompt,
          filePath: n.filePath,
          activeImageFilePath: n.activeImageFilePath,
        })),
        null,
        2
      ),
    ];

    if (attachedNodes.length > 0) {
      lines.push('', '用户本条消息重点引用了以下节点：', JSON.stringify(attachedNodes, null, 2));
    }

    lines.push(
      '',
      '工作准则：',
      '- 如果用户让你基于某张图改图/重绘，先用 `view_file` 查看对应 `filePath` / `activeImageFilePath` 图片文件（如有），再用内置生图能力出图，最后务必调用 `canvas-bridge-cli.mjs attach-image` 把成品写回画布节点。',
      '- 如果用户让你新建或修改提示词、连线节点，务必调用 `canvas-bridge-cli.mjs mutate` 实时更新画布。',
      '- 回复精炼直观，说明你实际修改了哪些节点或生成了什么图。',
      '',
      `用户请求：\n${userText}`
    );

    return lines.join('\n');
  }

  async sendMessage({ canvasId, text, model, focusedNodeIds = [] }) {
    const cleanText = String(text || '').trim();
    if (!cleanText) throw new Error('请输入对话内容');

    const canvas = this.storage.loadCanvas(canvasId);
    if (!canvas) throw new Error(`找不到画布: ${canvasId}`);

    // Cancel any existing turn on this canvas cleanly before starting a new one
    if (this.activeTurns.has(canvasId)) {
      this.stopTurn(canvasId);
    }

    const bin = findAgyBinary();
    if (!bin) {
      throw new Error('未找到本地 agy CLI 可执行文件');
    }

    const session = this.storage.loadChatSession(canvasId);
    const selectedModel = model || session.model || 'gemini-4-carbon-medium';
    const attachedNodes = this.#buildFocusedContext(canvas, focusedNodeIds);

    const userMsg = {
      id: `msg-${crypto.randomUUID().slice(0, 8)}`,
      role: 'user',
      text: cleanText,
      status: 'done',
      attachedNodes: attachedNodes.map((n) => ({
        nodeId: n.nodeId,
        type: n.type,
        title: n.title,
        url: n.url || null,
      })),
      createdAt: new Date().toISOString(),
    };

    const assistantMsg = {
      id: `msg-${crypto.randomUUID().slice(0, 8)}`,
      role: 'assistant',
      text: '',
      status: 'streaming',
      statusNote: '正在连接 Antigravity 助手...',
      generatedImages: [],
      createdAt: new Date().toISOString(),
    };

    const updatedSession = this.storage.saveChatSession(canvasId, {
      ...session,
      model: selectedModel,
      messages: [...session.messages, userMsg, assistantMsg],
    });
    this.broadcast('chat:updated', this.getSession(canvasId));

    const controller = new AbortController();
    this.activeTurns.set(canvasId, { controller, assistantMsgId: assistantMsg.id });

    void this.#runTurn({
      bin,
      canvas,
      userText: cleanText,
      attachedNodes,
      model: selectedModel,
      resumeConversationId: updatedSession.agyConversationId,
      assistantMsgId: assistantMsg.id,
      controller,
    });

    return {
      session: this.getSession(canvasId),
      userMessageId: userMsg.id,
      assistantMessageId: assistantMsg.id,
    };
  }

  async #runTurn({
    bin,
    canvas,
    userText,
    attachedNodes,
    model,
    resumeConversationId,
    assistantMsgId,
    controller,
  }) {
    const turnDir = path.join(this.storage.logsDir, `chat-${assistantMsgId}`);
    fs.mkdirSync(turnDir, { recursive: true });
    const prompt = this.#buildPrompt({ canvas, userText, attachedNodes, turnDir });

    const runOnce = async (convId) => {
      const args = [
        '-p',
        prompt,
        '--dangerously-skip-permissions',
        '--disable-slash-commands',
        '--output-format',
        'stream-json',
        '--add-dir',
        turnDir,
        '--add-dir',
        this.storage.assetsDir,
        '--model',
        model,
      ];
      if (convId) {
        args.push('--conversation', convId);
      }

      let streamedText = '';
      let finalResponse = '';
      let capturedConvId = convId || null;
      let lastDeltaEmit = 0;

      const emitDelta = (force = false) => {
        const now = Date.now();
        if (!force && now - lastDeltaEmit < 80) return;
        lastDeltaEmit = now;
        this.broadcast('chat:delta', {
          canvasId: canvas.id,
          messageId: assistantMsgId,
          text: streamedText,
        });
      };

      const { code, stdout, stderr } = await spawnCliProcess(bin, args, {
        cwd: turnDir,
        timeoutMs: 240_000,
        signal: controller.signal,
        env: {
          NC_ORIGIN: this.httpOrigin,
          NC_TOKEN: this.token,
          NC_CANVAS_ID: canvas.id,
        },
        onLine: (line) => {
          try {
            const evt = JSON.parse(line);
            if (evt.conversation_id && !capturedConvId) {
              capturedConvId = evt.conversation_id;
            }
            if (evt.event === 'init' && evt.conversation_id) {
              capturedConvId = evt.conversation_id;
              this.#patchAssistant(canvas.id, assistantMsgId, {
                statusNote: '正在思考并读取画布...',
              });
            } else if (evt.event === 'step_update' && evt.step_update) {
              const su = evt.step_update;
              if (su.conversation_id && !capturedConvId) capturedConvId = su.conversation_id;
              if (su.text_delta) {
                streamedText += String(su.text_delta);
                emitDelta(false);
              }
              const stepType = String(su.step_type || '');
              if (stepType && stepType !== 'user_input' && stepType !== 'agent_response') {
                this.#patchAssistant(canvas.id, assistantMsgId, {
                  statusNote: '正在执行工具或调用生图...',
                });
              }
            } else if (evt.event === 'result' && evt.result) {
              if (evt.result.conversation_id) capturedConvId = evt.result.conversation_id;
              if (evt.result.response) finalResponse = String(evt.result.response);
            }
          } catch {
            // ignore non-json log lines
          }
        },
      });

      emitDelta(true);
      return {
        code,
        stdout,
        stderr,
        text: (streamedText || finalResponse).trim(),
        capturedConvId,
      };
    };

    try {
      let res = await runOnce(resumeConversationId);
      if (res.code !== 0 && !res.text && resumeConversationId) {
        // Fallback once without stale conversation ID
        res = await runOnce(null);
      }

      if (controller.signal.aborted) return;

      this.activeTurns.delete(canvas.id);
      const session = this.storage.loadChatSession(canvas.id);
      const finalText =
        res.text ||
        (res.code === 0
          ? '已完成操作。'
          : `调用 Antigravity 助手失败 (exit=${res.code}): ${(res.stderr || res.stdout).trim().slice(-300)}`);

      const messages = session.messages.map((m) =>
        m.id === assistantMsgId
          ? {
              ...m,
              text: finalText,
              status: res.code === 0 || res.text ? 'done' : 'error',
              statusNote: undefined,
            }
          : m
      );
      this.storage.saveChatSession(canvas.id, {
        ...session,
        agyConversationId: res.capturedConvId || session.agyConversationId,
        messages,
      });
      this.broadcast('chat:updated', this.getSession(canvas.id));
    } catch (err) {
      this.activeTurns.delete(canvas.id);
      if (controller.signal.aborted) return;
      const msg = err instanceof Error ? err.message : String(err);
      this.#patchAssistant(canvas.id, assistantMsgId, {
        status: 'error',
        statusNote: undefined,
        text: `执行出错：${msg}`,
      });
    }
  }

  #patchAssistant(canvasId, assistantMsgId, patch) {
    const session = this.storage.loadChatSession(canvasId);
    const messages = session.messages.map((m) =>
      m.id === assistantMsgId ? { ...m, ...patch } : m
    );
    this.storage.saveChatSession(canvasId, { ...session, messages });
    this.broadcast('chat:updated', this.getSession(canvasId));
  }
}
