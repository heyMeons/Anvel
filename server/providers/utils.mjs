import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { isValidImageFile } from '../storage.mjs';

const IS_WIN = process.platform === 'win32';

export function buildAugmentedPath() {
  const home = os.homedir();
  const extra = IS_WIN
    ? [
        process.env.APPDATA ? path.join(process.env.APPDATA, 'npm') : '',
        process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, 'Programs') : '',
        process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, 'Microsoft', 'WindowsApps') : '',
        process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, 'pnpm') : '',
        path.join(home, '.local', 'bin'),
        path.join(home, '.bun', 'bin'),
        path.join(home, '.cargo', 'bin'),
        process.env.ProgramFiles ? path.join(process.env.ProgramFiles, 'nodejs') : '',
        'C:\\Program Files\\nodejs',
      ].filter(Boolean)
    : [
        path.join(home, '.local', 'bin'),
        path.join(home, '.npm-global', 'bin'),
        path.join(home, '.bun', 'bin'),
        path.join(home, '.nvm', 'current', 'bin'),
        '/opt/homebrew/bin',
        '/usr/local/bin',
        '/usr/bin',
        '/bin',
      ];
  const existing = (process.env.PATH || '').split(path.delimiter).filter(Boolean);
  return Array.from(new Set([...extra, ...existing])).join(path.delimiter);
}

function isFileSafe(candidate) {
  if (!candidate) return false;
  try {
    return fs.existsSync(candidate) && fs.statSync(candidate).isFile();
  } catch {
    return false;
  }
}

export function findExecutableInPath(names = []) {
  const pathDirs = buildAugmentedPath().split(path.delimiter).filter(Boolean);
  const exts = IS_WIN ? ['.exe', '.cmd', '.bat', ''] : [''];

  for (const name of names) {
    if (!name) continue;
    const hasExt = path.extname(name) !== '';
    for (const dir of pathDirs) {
      if (hasExt) {
        const direct = path.join(dir, name);
        if (isFileSafe(direct)) return direct;
        continue;
      }
      for (const ext of exts) {
        const candidate = path.join(dir, `${name}${ext}`);
        if (isFileSafe(candidate)) return candidate;
      }
    }
  }
  return null;
}

export function resolveBinary(candidates = [], pathNames = []) {
  for (const candidate of candidates) {
    if (!candidate) continue;
    if (isFileSafe(candidate)) {
      return candidate;
    }
  }
  if (Array.isArray(pathNames) && pathNames.length > 0) {
    return findExecutableInPath(pathNames);
  }
  return null;
}

/**
 * Resolve Windows npm .cmd/.bat shim to its underlying node script so prompts with
 * newlines / quotes / unicode aren't mangled by cmd.exe parsing.
 */
function resolveWindowsShimInvocation(bin, args) {
  if (!IS_WIN || !/\.(cmd|bat)$/i.test(bin)) {
    return { command: bin, args, shell: false };
  }
  try {
    const content = fs.readFileSync(bin, 'utf8');
    const dir = path.dirname(bin);
    // Standard npm .cmd shim: "%dp0%\node_modules\pkg\bin.js" %* or "%~dp0\..."
    const match = content.match(/"%(?:~?dp0)%?\\?([^"]+\.(?:m?js|cjs))"\s+%\*/i);
    if (match?.[1]) {
      const targetScript = path.resolve(dir, match[1]);
      if (isFileSafe(targetScript)) {
        return {
          command: process.execPath,
          args: [targetScript, ...args],
          shell: false,
          electronRunAsNode: Boolean(process.versions?.electron),
        };
      }
    }
  } catch {
    // fallback below
  }
  return { command: bin, args, shell: true };
}

export function stripAnsiControl(str) {
  return String(str || '').replace(
    // eslint-disable-next-line no-control-regex
    /\x1B(?:[@-Z\\-_]|\[[0-?]*[ -/]*[@-~])/g,
    ''
  );
}

export function probeCliVersion(bin, args = ['--version'], timeoutMs = 3_500) {
  if (!bin) return Promise.resolve(null);
  const inv = resolveWindowsShimInvocation(bin, args);
  return new Promise((resolve) => {
    execFile(
      inv.command,
      inv.args,
      {
        timeout: timeoutMs,
        windowsHide: true,
        shell: inv.shell,
        env: {
          ...process.env,
          PATH: buildAugmentedPath(),
          ...(inv.electronRunAsNode ? { ELECTRON_RUN_AS_NODE: '1' } : {}),
        },
      },
      (_err, stdout, stderr) => {
        const text = stripAnsiControl(`${stdout || ''}\n${stderr || ''}`);
        const match = text.match(/\b(\d+\.\d+\.\d+(?:-[a-z0-9.]+)?)\b/i);
        resolve(match ? match[1] : null);
      }
    );
  });
}

export function findNewestImageInDir(dirPath, { afterMs = 0, recursive = false } = {}) {
  if (!dirPath || !fs.existsSync(dirPath)) return null;
  let best = null;
  let bestMtime = -1;

  function scan(currentDir) {
    let entries;
    try {
      entries = fs.readdirSync(currentDir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const full = path.join(currentDir, entry.name);
      if (entry.isDirectory()) {
        if (recursive) scan(full);
        continue;
      }
      if (!entry.isFile()) continue;
      try {
        const st = fs.statSync(full);
        if (st.mtimeMs < afterMs) continue;
        if (!isValidImageFile(full)) continue;
        if (st.mtimeMs > bestMtime) {
          bestMtime = st.mtimeMs;
          best = full;
        }
      } catch {
        // ignore
      }
    }
  }

  scan(dirPath);
  return best;
}

export function extractImagePathsFromText(text, { afterMs = 0 } = {}) {
  if (!text) return [];
  const matches = new Set();
  // Match POSIX (/abs/path.png) and Windows (C:\abs\path.png or C:/abs/path.png)
  const regex = /((?:[A-Za-z]:[\\/]|\/)[^\s"'`<>()\[\]]+\.(?:png|jpe?g|webp|gif))/gi;
  let m;
  while ((m = regex.exec(text)) !== null) {
    matches.add(m[1]);
  }
  const valid = [];
  for (const candidate of matches) {
    try {
      if (!fs.existsSync(candidate)) continue;
      const st = fs.statSync(candidate);
      if (afterMs > 0 && st.mtimeMs < afterMs) continue;
      if (isValidImageFile(candidate)) valid.push({ path: candidate, mtimeMs: st.mtimeMs });
    } catch {
      // ignore
    }
  }
  valid.sort((a, b) => b.mtimeMs - a.mtimeMs);
  return valid.map((v) => v.path);
}

function killProcessTree(child) {
  if (!child) return;
  try {
    if (IS_WIN && child.pid) {
      spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], {
        stdio: 'ignore',
        windowsHide: true,
      });
    } else {
      child.kill('SIGTERM');
    }
  } catch {
    // ignore
  }
}

export function spawnCliProcess(
  bin,
  args,
  { cwd, env, timeoutMs = 240_000, signal, onLine, onStderrLine } = {}
) {
  const inv = resolveWindowsShimInvocation(bin, args);
  return new Promise((resolve, reject) => {
    const child = spawn(inv.command, inv.args, {
      cwd,
      shell: inv.shell,
      windowsHide: true,
      env: {
        ...process.env,
        PATH: buildAugmentedPath(),
        ...(inv.electronRunAsNode ? { ELECTRON_RUN_AS_NODE: '1' } : {}),
        ...env,
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    let stdoutAll = '';
    let stderrAll = '';
    let stdoutBuf = '';
    let stderrBuf = '';
    let settled = false;
    let killTimer = null;

    function terminateChild(reason) {
      if (settled) return;
      killProcessTree(child);
      killTimer = setTimeout(() => {
        try {
          child.kill('SIGKILL');
        } catch {
          // ignore
        }
      }, 3000);
      killTimer.unref?.();
      if (reason === 'aborted') {
        settled = true;
        clearTimeout(timeoutHandle);
        reject(new Error('任务已取消'));
      }
    }

    const onAbort = () => terminateChild('aborted');
    if (signal) {
      if (signal.aborted) {
        terminateChild('aborted');
        return;
      }
      signal.addEventListener('abort', onAbort, { once: true });
    }

    const timeoutHandle = setTimeout(() => {
      if (settled) return;
      settled = true;
      terminateChild('timeout');
      reject(new Error(`执行超时（>${Math.round(timeoutMs / 1000)}s）`));
    }, timeoutMs);
    timeoutHandle.unref?.();

    child.stdout.on('data', (chunk) => {
      const str = chunk.toString('utf8');
      stdoutAll += str;
      stdoutBuf += str;
      const lines = stdoutBuf.split(/\r?\n/);
      stdoutBuf = lines.pop() ?? '';
      for (const line of lines) {
        if (line.trim() && onLine) onLine(line);
      }
    });

    child.stderr.on('data', (chunk) => {
      const str = chunk.toString('utf8');
      stderrAll += str;
      stderrBuf += str;
      const lines = stderrBuf.split(/\r?\n/);
      stderrBuf = lines.pop() ?? '';
      for (const line of lines) {
        if (line.trim() && onStderrLine) onStderrLine(line);
      }
    });

    child.on('error', (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeoutHandle);
      if (killTimer) clearTimeout(killTimer);
      if (signal) signal.removeEventListener('abort', onAbort);
      reject(err);
    });

    child.on('close', (code) => {
      if (stdoutBuf.trim() && onLine) onLine(stdoutBuf);
      if (stderrBuf.trim() && onStderrLine) onStderrLine(stderrBuf);
      if (settled) return;
      settled = true;
      clearTimeout(timeoutHandle);
      if (killTimer) clearTimeout(killTimer);
      if (signal) signal.removeEventListener('abort', onAbort);
      resolve({ code, stdout: stdoutAll, stderr: stderrAll });
    });
  });
}

/** Shared generation rule: reference images with role `subject` define the output's main subject. */
export const SUBJECT_REF_RULE =
  'Images marked [subject] define the MAIN SUBJECT: the output must feature that exact subject (keep its identity, species/type and appearance). Apply the text prompt as style, scene, composition, lighting and color around it — never replace the subject with one described in the text.';

const AUX_TAG_RE = /\[[^\]\n]{1,8}参考\]/;

/** Rule for prompts carrying image-analysis tags like `[画风参考]` — attributes, never a subject. */
export function auxReferenceRule(prompt, referenceImages) {
  if (!AUX_TAG_RE.test(String(prompt || ''))) return null;
  const hasRefs = Array.isArray(referenceImages) && referenceImages.length > 0;
  return hasRefs
    ? 'Lines tagged like [动作参考]/[画风参考]/[线条参考]/[构图参考]/[光影参考]/[色彩参考] are transferable ATTRIBUTES extracted from a different image. The main subject comes from the attached reference image(s): keep its identity and appearance, and only apply these attributes (pose, art style, linework, composition, lighting, color) to it. Never introduce a new subject from these lines.'
    : 'Lines tagged like [动作参考]/[画风参考]/[线条参考]/[构图参考]/[光影参考]/[色彩参考] are transferable ATTRIBUTES only (pose, art style, linework, composition, lighting, color); apply them to the subject described by the other prompt lines.';
}
