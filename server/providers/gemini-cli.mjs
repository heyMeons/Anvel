import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { probeCliVersion, resolveBinary, spawnCliProcess, stripAnsiControl } from './utils.mjs';

export const GEMINI_CLI_MODELS = [
  { id: 'gemini-2.5-pro', label: 'Gemini 2.5 Pro (默认)' },
  { id: 'gemini-2.5-flash', label: 'Gemini 2.5 Flash' },
];

export function findGeminiBinary(customPath = null) {
  const home = os.homedir();
  const candidates = [customPath, process.env.GEMINI_BIN];
  if (process.platform === 'win32') {
    if (process.env.APPDATA) {
      candidates.push(
        path.join(process.env.APPDATA, 'npm', 'gemini.cmd'),
        path.join(process.env.APPDATA, 'npm', 'gemini.exe')
      );
    }
    if (process.env.LOCALAPPDATA) {
      candidates.push(
        path.join(process.env.LOCALAPPDATA, 'Programs', 'gemini', 'gemini.exe')
      );
    }
    candidates.push(path.join(home, '.local', 'bin', 'gemini.exe'));
  } else {
    candidates.push(
      path.join(home, '.local', 'bin', 'gemini'),
      path.join(home, '.npm-global', 'bin', 'gemini'),
      '/opt/homebrew/bin/gemini',
      '/usr/local/bin/gemini'
    );
  }
  return resolveBinary(candidates, ['gemini']);
}

export function discoverGeminiModels() {
  const settingsPath = path.join(os.homedir(), '.gemini', 'settings.json');
  try {
    if (fs.existsSync(settingsPath)) {
      const parsed = JSON.parse(fs.readFileSync(settingsPath, 'utf8'));
      const defaultModel = typeof parsed?.model === 'string' ? parsed.model.trim() : '';
      if (defaultModel && GEMINI_CLI_MODELS.every((m) => m.id !== defaultModel)) {
        return [{ id: defaultModel, label: `${defaultModel} (默认)` }, ...GEMINI_CLI_MODELS];
      }
    }
  } catch {
    // ignore optional settings hint
  }
  return GEMINI_CLI_MODELS;
}

export async function probeGeminiVersion(bin = findGeminiBinary()) {
  return probeCliVersion(bin, ['--version'], 3_500);
}

export async function runGeminiPrint({
  bin,
  prompt,
  cwd,
  assetsDir,
  model,
  env,
  signal,
  onDelta,
  onStatus,
  timeoutMs = 240_000,
}) {
  const resolvedBin = bin || findGeminiBinary();
  if (!resolvedBin) throw new Error('未找到本地 gemini CLI 可执行文件');
  fs.mkdirSync(cwd, { recursive: true });

  const args = ['-p', prompt, '--yolo'];
  if (assetsDir && fs.existsSync(assetsDir)) {
    args.push('--include-directories', assetsDir);
  }
  if (model) {
    args.push('-m', model);
  }

  let text = '';
  onStatus?.('正在连接 Gemini CLI...');

  const { code, stdout, stderr } = await spawnCliProcess(resolvedBin, args, {
    cwd,
    env,
    timeoutMs,
    signal,
    onLine: (line) => {
      const clean = stripAnsiControl(line);
      if (!clean) return;
      text += (text ? '\n' : '') + clean;
      onDelta?.(text);
    },
  });

  return {
    code,
    stdout,
    stderr,
    text: (text || stripAnsiControl(stdout)).trim(),
  };
}
