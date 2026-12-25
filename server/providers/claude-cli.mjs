import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { probeCliVersion, resolveBinary, spawnCliProcess } from './utils.mjs';

export const CLAUDE_CLI_MODELS = [
  { id: 'sonnet', label: 'Claude Sonnet (默认)' },
  { id: 'opus', label: 'Claude Opus' },
  { id: 'haiku', label: 'Claude Haiku' },
];

export function findClaudeBinary(customPath = null) {
  const home = os.homedir();
  const candidates = [customPath, process.env.CLAUDE_BIN];
  if (process.platform === 'win32') {
    if (process.env.APPDATA) {
      candidates.push(
        path.join(process.env.APPDATA, 'npm', 'claude.cmd'),
        path.join(process.env.APPDATA, 'npm', 'claude.exe')
      );
    }
    if (process.env.LOCALAPPDATA) {
      candidates.push(
        path.join(process.env.LOCALAPPDATA, 'Programs', 'claude', 'claude.exe'),
        path.join(process.env.LOCALAPPDATA, 'claude', 'claude.exe')
      );
    }
    candidates.push(path.join(home, '.local', 'bin', 'claude.exe'));
  } else {
    candidates.push(
      path.join(home, '.local', 'bin', 'claude'),
      path.join(home, '.npm-global', 'bin', 'claude'),
      '/opt/homebrew/bin/claude',
      '/usr/local/bin/claude'
    );
  }
  return resolveBinary(candidates, ['claude']);
}

export function discoverClaudeModels() {
  const settingsPath = path.join(os.homedir(), '.claude', 'settings.json');
  try {
    if (fs.existsSync(settingsPath)) {
      const parsed = JSON.parse(fs.readFileSync(settingsPath, 'utf8'));
      const defaultModel = typeof parsed?.model === 'string' ? parsed.model.trim() : '';
      if (defaultModel && CLAUDE_CLI_MODELS.every((m) => m.id !== defaultModel)) {
        return [{ id: defaultModel, label: `${defaultModel} (默认)` }, ...CLAUDE_CLI_MODELS];
      }
    }
  } catch {
    // ignore optional settings hint
  }
  return CLAUDE_CLI_MODELS;
}

export async function probeClaudeVersion(bin = findClaudeBinary()) {
  return probeCliVersion(bin, ['--version'], 3_500);
}

export async function runClaudePrint({
  bin,
  prompt,
  cwd,
  assetsDir,
  model,
  resumeSessionId,
  env,
  signal,
  onDelta,
  onStatus,
  timeoutMs = 240_000,
}) {
  const resolvedBin = bin || findClaudeBinary();
  if (!resolvedBin) throw new Error('未找到本地 claude CLI 可执行文件');
  fs.mkdirSync(cwd, { recursive: true });

  const args = [
    '-p',
    prompt,
    '--dangerously-skip-permissions',
    '--disable-slash-commands',
    '--output-format',
    'stream-json',
    '--verbose',
    '--add-dir',
    cwd,
  ];
  if (assetsDir && fs.existsSync(assetsDir)) {
    args.push('--add-dir', assetsDir);
  }
  if (model) {
    args.push('--model', model);
  }
  if (resumeSessionId) {
    args.push('--resume', resumeSessionId);
  }

  let streamedText = '';
  let finalResponse = '';
  let capturedSessionId = resumeSessionId || null;

  onStatus?.('正在连接 Claude Code...');

  const { code, stdout, stderr } = await spawnCliProcess(resolvedBin, args, {
    cwd,
    env,
    timeoutMs,
    signal,
    onLine: (line) => {
      try {
        const evt = JSON.parse(line);
        if (evt.session_id && !capturedSessionId) {
          capturedSessionId = String(evt.session_id);
        }
        if (evt.type === 'assistant' && Array.isArray(evt.message?.content)) {
          for (const item of evt.message.content) {
            if (item.type === 'text' && item.text) {
              streamedText += (streamedText ? '\n' : '') + String(item.text);
              onDelta?.(streamedText);
            } else if (item.type === 'tool_use') {
              onStatus?.('Claude Code 正在执行工具操作...');
            }
          }
        } else if (evt.type === 'content_block_delta' && evt.delta?.text) {
          streamedText += String(evt.delta.text);
          onDelta?.(streamedText);
        } else if (evt.type === 'result' && evt.result) {
          finalResponse = String(evt.result);
          if (evt.session_id) capturedSessionId = String(evt.session_id);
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
    text: (finalResponse || streamedText).trim(),
    sessionId: capturedSessionId,
  };
}
