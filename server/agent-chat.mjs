import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveGenerateInputs } from './dag.mjs';
import { summarizeCanvasGraph } from './graph-mutations.mjs';
import { runClaudePrint } from './providers/claude-cli.mjs';
import { runGeminiPrint } from './providers/gemini-cli.mjs';
import { getProviderCatalog, pickConnectedProvider, pickRecommendedModel } from './providers/index.mjs';
import { findExecutableInPath, spawnCliProcess } from './providers/utils.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
// Electron asar unpacks canvas-bridge-cli.mjs so external CLI child processes can execute it directly
function resolveBridgeCliPath() {
  const raw = path.join(__dirname, 'canvas-bridge-cli.mjs');
  if (raw.includes(`app.asar${path.sep}`)) {
    const unpacked = raw.replace(`app.asar${path.sep}`, `app.asar.unpacked${path.sep}`);
    if (fs.existsSync(unpacked)) return unpacked;
  }
  return raw;
}

const BRIDGE_CLI_PATH = resolveBridgeCliPath();

function resolveBridgeCommand() {
  const systemNode = findExecutableInPath(process.platform === 'win32' ? ['node.exe', 'node'] : ['node']);
  if (systemNode) {
    return `"${systemNode}" "${BRIDGE_CLI_PATH}"`;
  }
  if (process.versions?.electron) {
    return process.platform === 'win32'
      ? `set "ELECTRON_RUN_AS_NODE=1" && "${process.execPath}" "${BRIDGE_CLI_PATH}"`
      : `ELECTRON_RUN_AS_NODE=1 "${process.execPath}" "${BRIDGE_CLI_PATH}"`;
  }
  return `"${process.execPath}" "${BRIDGE_CLI_PATH}"`;
}

export class AgentChatRunner {
  constructor({
    storage,
    httpOrigin,
    token,
    broadcast,
    formatAssetUrl,
    boardPath = '',
    configStore = null,
    getCatalog = null,
  }) {
    this.storage = storage;
    this.httpOrigin = httpOrigin;
    this.token = token;
    this.broadcast = broadcast;
    this.formatAssetUrl = formatAssetUrl;
    this.boardPath = boardPath;
    this.configStore = configStore;
    this.getCatalog = getCatalog || (() => getProviderCatalog(this.configStore));
    this.activeTurn = null; // { controller, assistantMsgId }
    this.disposed = false;
  }

  isStreaming() {
    return Boolean(this.activeTurn);
  }

  abortAll() {
    this.disposed = true;
    if (this.activeTurn) {
      this.activeTurn.controller.abort();
      this.activeTurn = null;
    }
  }

  getSession() {
    const session = this.storage.loadChatSession();
    const messages = (session.messages || []).map((msg) => ({
      ...msg,
      attachedNodes: Array.isArray(msg.attachedNodes)
        ? msg.attachedNodes.map((n) => {
            const refId = n?.file || n?.assetId;
            return {
              ...n,
              ...(refId ? { assetId: refId, file: refId, url: this.formatAssetUrl(refId) } : {}),
            };
          })
        : msg.attachedNodes,
      generatedImages: (msg.generatedImages || []).map((img) => {
        const refId = img?.file || img?.assetId;
        return {
          ...img,
          ...(refId ? { assetId: refId, file: refId, url: this.formatAssetUrl(refId) } : {}),
        };
      }),
    }));
    return {
      ...session,
      boardPath: this.boardPath,
      messages,
    };
  }

  stopTurn() {
    if (this.activeTurn) {
      this.activeTurn.controller.abort();
      this.activeTurn = null;
    }
    const session = this.storage.loadChatSession();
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
      this.storage.saveChatSession({ ...session, messages });
      this.broadcast('chat:updated', this.getSession());
    }
    return this.getSession();
  }

  resetSession() {
    if (this.activeTurn) {
      this.activeTurn.controller.abort();
      this.activeTurn = null;
    }
    const prev = this.storage.loadChatSession();
    this.storage.saveChatSession({
      ...prev,
      agyConversationId: null,
      cliSessionIds: {},
      messages: [],
    });
    const hydrated = this.getSession();
    this.broadcast('chat:updated', hydrated);
    return hydrated;
  }

  recordAttachedImage({ nodeId, assetId, file, url, versionId, filename }) {
    if (!this.activeTurn) return;
    const refId = file || assetId;
    const session = this.storage.loadChatSession();
    const messages = session.messages.map((m) => {
      if (m.id !== this.activeTurn.assistantMsgId) return m;
      const list = Array.isArray(m.generatedImages) ? [...m.generatedImages] : [];
      if (!list.some((item) => (item.file || item.assetId) === refId && item.nodeId === nodeId)) {
        list.push({ nodeId, assetId: refId, file: refId, url, versionId, filename });
      }
      return { ...m, generatedImages: list };
    });
    this.storage.saveChatSession({ ...session, messages });
    this.broadcast('chat:updated', this.getSession());
  }

  #buildFocusedContext(canvas, focusedNodeIds) {
    if (!Array.isArray(focusedNodeIds) || focusedNodeIds.length === 0) return [];
    const attached = [];
    for (const nid of focusedNodeIds) {
      const node = (canvas.nodes || []).find((n) => n.id === nid);
      if (!node) continue;
      if (node.type === 'image') {
        const refId = node.data?.file || node.data?.assetId || null;
        const asset = refId ? this.storage.getAsset(refId) : null;
        attached.push({
          nodeId: node.id,
          type: 'image',
          title: node.data?.title || '参考图',
          role: node.data?.role || 'reference',
          assetId: asset?.assetId || refId,
          file: asset?.file || refId,
          filePath: asset?.filePath || null,
          url: asset ? this.formatAssetUrl(asset.assetId) : null,
        });
      } else if (node.type === 'generate') {
        const resolved = resolveGenerateInputs(canvas.nodes, canvas.edges, node.id, (aid) => {
          const rec = this.storage.getAsset(aid);
          return rec ? { ...rec, url: this.formatAssetUrl(rec.file || aid) } : null;
        });
        const activeVer =
          (node.data?.versions || []).find((v) => v.id === node.data?.activeVersionId) ||
          (node.data?.versions || []).at(-1);
        const activeRef = activeVer?.file || activeVer?.assetId || null;
        const activeAsset = activeRef ? this.storage.getAsset(activeRef) : null;
        attached.push({
          nodeId: node.id,
          type: 'generate',
          title: node.data?.title || '图片节点',
          mergedPrompt: resolved.mergedPrompt,
          negativePrompt: resolved.negativePrompt,
          aspectRatio: resolved.aspectRatio,
          referenceImages: resolved.referenceImages.map((r) => ({
            title: r.title,
            role: r.role,
            filePath: r.filePath,
          })),
          assetId: activeAsset?.assetId || activeRef,
          file: activeAsset?.file || activeRef,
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
    const graphSummary = summarizeCanvasGraph(canvas, this.storage, this.formatAssetUrl, this.boardPath);
    const bridgeCmd = resolveBridgeCommand();
    const lines = [
      '你是嵌入在 Meon Canvas（纯本地桌面端文件夹画板）右侧面板里的 AI 视觉与创作协作者。请使用简洁清晰的中文回复用户。',
      '',
      `当前画板文件夹：${this.storage.dataDir}（相对路径: ${this.boardPath || canvas.name}；uploads/ 存上传图，outputs/ 存产出图，canvas.json 存节点与提示词）`,
      '',
      '你可以通过终端工具 `canvas-bridge-cli.mjs` 实时读写当前画板（环境变量 `MEON_ORIGIN`、`MEON_TOKEN`、`MEON_BOARD_PATH` 已自动注入，兼容旧名 `NC_*`，直接运行即可）：',
      `1. 查看最新画板节点与图片本地路径：${bridgeCmd} get-graph`,
      '2. 增删改连线节点（支持 add_node, update_node, delete_node, connect, disconnect, auto_layout；推荐先写 JSON 文件再用 --file 传参，兼容 Windows/macOS）：',
      `   ${bridgeCmd} mutate --file "${path.join(turnDir, 'ops.json')}"`,
      '3. 若你具备内置生图能力（image-generator / image_generation）并在生成或修改图片后，写回画板 `outputs/` 与指定节点：',
      `   ${bridgeCmd} attach-image --file "/abs/path/to/image.png" --node "<targetNodeId>" --prompt "<used prompt>" --summary "<1句说明>"`,
      '',
      `本轮临时工作目录: ${turnDir}`,
      '当前画板节点概览：',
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
      '- 如果用户让你基于某张图改图/重绘，先查看对应 `filePath` / `activeImageFilePath` 图片文件，若有生图能力则出图并调用 `canvas-bridge-cli.mjs attach-image` 写回画板。',
      '- 如果用户让你新建或修改提示词、连线节点，务必调用 `canvas-bridge-cli.mjs mutate` 实时更新画板。',
      '- 回复精炼直观，说明你实际修改了哪些节点或生成了什么图。',
      '',
      `用户请求：\n${userText}`
    );

    return lines.join('\n');
  }

  async sendMessage({ text, provider, model, focusedNodeIds = [] }) {
    const cleanText = String(text || '').trim();
    if (!cleanText) throw new Error('请输入对话内容');

    const canvas = this.storage.loadCanvas();
    if (!canvas) throw new Error('找不到当前画板');

    if (this.activeTurn) {
      this.stopTurn();
    }

    const catalog = this.getCatalog();
    const cfg = this.configStore?.getConfig() || null;
    const session = this.storage.loadChatSession();
    const chosen = pickConnectedProvider(
      catalog,
      'chat',
      provider || cfg?.chatProvider || session.engine || null
    );
    if (!chosen) {
      throw new Error('尚未接入可用的本地对话 CLI，请前往设置一键接入');
    }

    const models = Array.isArray(chosen.models) ? chosen.models : [];
    const modelValid = model && models.some((m) => m.id === model);
    const configModelValid =
      chosen.id === cfg?.chatProvider &&
      cfg?.chatModel &&
      models.some((m) => m.id === cfg.chatModel);
    const sessionModelValid =
      chosen.id === session.engine &&
      session.model &&
      models.some((m) => m.id === session.model);
    const selectedModel = modelValid
      ? model
      : configModelValid
        ? cfg.chatModel
        : sessionModelValid
          ? session.model
          : pickRecommendedModel(chosen, 'chat') || models[0]?.id || '';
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
        assetId: n.assetId || null,
        file: n.file || null,
        url: n.url || null,
      })),
      createdAt: new Date().toISOString(),
    };

    const assistantMsg = {
      id: `msg-${crypto.randomUUID().slice(0, 8)}`,
      role: 'assistant',
      text: '',
      status: 'streaming',
      statusNote: `正在连接 ${chosen.name}...`,
      generatedImages: [],
      createdAt: new Date().toISOString(),
    };

    const updatedSession = this.storage.saveChatSession({
      ...session,
      engine: chosen.id,
      model: selectedModel,
      messages: [...session.messages, userMsg, assistantMsg],
    });
    this.broadcast('chat:updated', this.getSession());

    const controller = new AbortController();
    this.activeTurn = { controller, assistantMsgId: assistantMsg.id };

    void this.#runTurn({
      provider: chosen,
      canvas,
      userText: cleanText,
      attachedNodes,
      model: selectedModel,
      resumeSessionId:
        chosen.id === 'antigravity-cli'
          ? updatedSession.agyConversationId
          : updatedSession.cliSessionIds?.[chosen.id] || null,
      assistantMsgId: assistantMsg.id,
      controller,
    });

    return {
      session: this.getSession(),
      userMessageId: userMsg.id,
      assistantMessageId: assistantMsg.id,
    };
  }

  async #runTurn({
    provider,
    canvas,
    userText,
    attachedNodes,
    model,
    resumeSessionId,
    assistantMsgId,
    controller,
  }) {
    const turnDir = path.join(this.storage.logsDir, `chat-${assistantMsgId}`);
    fs.mkdirSync(turnDir, { recursive: true });
    const prompt = this.#buildPrompt({ canvas, userText, attachedNodes, turnDir });
    const bridgeEnv = {
      MEON_ORIGIN: this.httpOrigin,
      MEON_TOKEN: this.token,
      MEON_BOARD_PATH: this.boardPath,
      MEON_CANVAS_ID: this.boardPath || 'board',
      NC_ORIGIN: this.httpOrigin,
      NC_TOKEN: this.token,
      NC_CANVAS_ID: this.boardPath || 'board',
    };

    const isStale = () =>
      this.disposed || controller.signal.aborted || this.activeTurn?.controller !== controller;

    let lastDeltaEmit = 0;
    const emitDelta = (text, force = false) => {
      if (isStale()) return;
      const now = Date.now();
      if (!force && now - lastDeltaEmit < 80) return;
      lastDeltaEmit = now;
      this.broadcast('chat:delta', {
        boardPath: this.boardPath,
        messageId: assistantMsgId,
        text,
      });
    };

    const safeStatus = (note) => {
      if (isStale()) return;
      this.#patchAssistant(assistantMsgId, { statusNote: note });
    };

    try {
      let res;
      if (provider.id === 'antigravity-cli') {
        res = await this.#runAgyTurn({
          bin: provider.binaryPath,
          prompt,
          turnDir,
          model,
          resumeConvId: resumeSessionId,
          bridgeEnv,
          signal: controller.signal,
          onDelta: (t, force) => emitDelta(t, force),
          onStatus: safeStatus,
        });
      } else if (provider.id === 'codex-cli') {
        res = await this.#runCodexTurn({
          bin: provider.binaryPath,
          prompt,
          turnDir,
          model,
          bridgeEnv,
          signal: controller.signal,
          onDelta: (t, force) => emitDelta(t, force),
          onStatus: safeStatus,
        });
      } else if (provider.id === 'claude-cli') {
        res = await runClaudePrint({
          bin: provider.binaryPath,
          prompt,
          cwd: turnDir,
          assetsDir: this.storage.assetsDir,
          model,
          resumeSessionId,
          env: bridgeEnv,
          signal: controller.signal,
          onDelta: (t) => emitDelta(t, false),
          onStatus: safeStatus,
        });
      } else if (provider.id === 'gemini-cli') {
        res = await runGeminiPrint({
          bin: provider.binaryPath,
          prompt,
          cwd: turnDir,
          assetsDir: this.storage.assetsDir,
          model,
          env: bridgeEnv,
          signal: controller.signal,
          onDelta: (t) => emitDelta(t, false),
          onStatus: safeStatus,
        });
      } else {
        throw new Error(`不支持的对话 CLI: ${provider.id}`);
      }

      if (isStale()) return;
      emitDelta(res.text || '', true);

      if (this.activeTurn?.controller === controller) {
        this.activeTurn = null;
      }
      const session = this.storage.loadChatSession();
      const finalText =
        res.text ||
        (res.code === 0
          ? '已完成操作。'
          : `调用 ${provider.name} 失败 (exit=${res.code}): ${(res.stderr || res.stdout || '').trim().slice(-300)}`);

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
      const nextCliSessionIds = { ...(session.cliSessionIds || {}) };
      if (res.sessionId && provider.id !== 'antigravity-cli') {
        nextCliSessionIds[provider.id] = res.sessionId;
      }

      this.storage.saveChatSession({
        ...session,
        engine: provider.id,
        model,
        agyConversationId:
          provider.id === 'antigravity-cli'
            ? res.capturedConvId || session.agyConversationId
            : session.agyConversationId,
        cliSessionIds: nextCliSessionIds,
        messages,
      });
      this.broadcast('chat:updated', this.getSession());
    } catch (err) {
      if (this.activeTurn?.controller === controller) {
        this.activeTurn = null;
      }
      if (isStale()) return;
      const msg = err instanceof Error ? err.message : String(err);
      this.#patchAssistant(assistantMsgId, {
        status: 'error',
        statusNote: undefined,
        text: `执行出错：${msg}`,
      });
    }
  }

  async #runAgyTurn({ bin, prompt, turnDir, model, resumeConvId, bridgeEnv, signal, onDelta, onStatus }) {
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
      ];
      if (model) args.push('--model', model);
      if (convId) args.push('--conversation', convId);

      let streamedText = '';
      let finalResponse = '';
      let capturedConvId = convId || null;

      const { code, stdout, stderr } = await spawnCliProcess(bin, args, {
        cwd: turnDir,
        timeoutMs: 240_000,
        signal,
        env: bridgeEnv,
        onLine: (line) => {
          try {
            const evt = JSON.parse(line);
            if (evt.conversation_id && !capturedConvId) capturedConvId = evt.conversation_id;
            if (evt.event === 'init' && evt.conversation_id) {
              capturedConvId = evt.conversation_id;
              onStatus('正在思考并读取画板...');
            } else if (evt.event === 'step_update' && evt.step_update) {
              const su = evt.step_update;
              if (su.conversation_id && !capturedConvId) capturedConvId = su.conversation_id;
              if (su.text_delta) {
                streamedText += String(su.text_delta);
                onDelta(streamedText, false);
              }
              const stepType = String(su.step_type || '');
              if (stepType && stepType !== 'user_input' && stepType !== 'agent_response') {
                onStatus('正在执行工具或调用生图...');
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
      return {
        code,
        stdout,
        stderr,
        text: (streamedText || finalResponse).trim(),
        capturedConvId,
      };
    };

    let res = await runOnce(resumeConvId);
    if (res.code !== 0 && !res.text && resumeConvId) {
      res = await runOnce(null);
    }
    return res;
  }

  async #runCodexTurn({ bin, prompt, turnDir, model, bridgeEnv, signal, onDelta, onStatus }) {
    const lastMsgPath = path.join(turnDir, 'last_message.txt');
    const args = [
      'exec',
      '--ephemeral',
      '--skip-git-repo-check',
      '--enable',
      'image_generation',
      '-s',
      'workspace-write',
      '--json',
      '-C',
      turnDir,
      '-o',
      lastMsgPath,
    ];
    if (this.storage.assetsDir && fs.existsSync(this.storage.assetsDir)) {
      args.push('--add-dir', this.storage.assetsDir);
    }
    if (model) args.push('-m', model);
    args.push('--', prompt);

    let streamedText = '';
    onStatus('Codex 正在思考并读取画板...');

    const { code, stdout, stderr } = await spawnCliProcess(bin, args, {
      cwd: turnDir,
      timeoutMs: 240_000,
      signal,
      env: bridgeEnv,
      onLine: (line) => {
        try {
          const evt = JSON.parse(line);
          if (evt.type === 'item.started' && evt.item?.type) {
            onStatus(
              String(evt.item.type).includes('image')
                ? 'Codex 正在生成图像...'
                : 'Codex 正在执行工具...'
            );
          } else if (evt.type === 'item.completed' && evt.item?.text) {
            streamedText += (streamedText ? '\n' : '') + String(evt.item.text);
            onDelta(streamedText, false);
          }
        } catch {
          // ignore
        }
      },
    });
    const lastMessage = fs.existsSync(lastMsgPath) ? fs.readFileSync(lastMsgPath, 'utf8') : '';
    return {
      code,
      stdout,
      stderr,
      text: (lastMessage || streamedText).trim(),
    };
  }

  #patchAssistant(assistantMsgId, patch) {
    const session = this.storage.loadChatSession();
    const messages = session.messages.map((m) =>
      m.id === assistantMsgId ? { ...m, ...patch } : m
    );
    this.storage.saveChatSession({ ...session, messages });
    this.broadcast('chat:updated', this.getSession());
  }
}
