import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  buildCleanChildEnv,
  findExecutableInPath,
  getManagedCliRoot,
  getManagedNpmPrefixDir,
  resolveWindowsShimInvocation,
  stripAnsiControl,
} from './utils.mjs';
import { findDoubaoBinary, probeDoubaoAuth } from './doubao-cli.mjs';

const IS_WIN = process.platform === 'win32';
const IS_MAC = process.platform === 'darwin';

export const PROVIDER_SETUP_META = {
  'antigravity-cli': {
    canAutoInstall: true,
    loginMode: 'browser',
    installSummary: '自动运行官方安装脚本（无需 Node.js）',
    loginSummary: '自动拉起浏览器完成 Google 账号登录',
    docsUrl: 'https://antigravity.google/',
  },
  'codex-cli': {
    canAutoInstall: true,
    loginMode: 'browser',
    installSummary: '自动下载安装 @openai/codex（需本机 Node.js / npm）',
    loginSummary: '自动拉起浏览器完成 ChatGPT 账号登录',
    docsUrl: 'https://github.com/openai/codex',
  },
  'doubao-cli': {
    canAutoInstall: true,
    loginMode: 'qr',
    installSummary: '自动下载官方原生豆包 CLI（免 Node.js、免 API Key）',
    loginSummary: '在窗口内生成二维码，使用手机豆包 App 扫码即接入',
    docsUrl: 'https://www.doubao.com/',
  },
  'claude-cli': {
    canAutoInstall: true,
    loginMode: 'browser',
    installSummary: '自动运行 Claude Code 官方安装脚本',
    loginSummary: '自动拉起浏览器完成 Anthropic 账号登录',
    docsUrl: 'https://docs.anthropic.com/en/docs/claude-code',
  },
  'gemini-cli': {
    canAutoInstall: true,
    loginMode: 'terminal',
    installSummary: '自动下载安装 @google/gemini-cli（需本机 Node.js / npm）',
    loginSummary: '一键拉起终端完成 Google 账号授权后验证接入',
    docsUrl: 'https://github.com/google-gemini/gemini-cli',
  },
};

function killProcessTree(child, sig = 'SIGTERM') {
  if (!child) return;
  try {
    if (IS_WIN && child.pid) {
      spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], {
        stdio: 'ignore',
        windowsHide: true,
      });
    } else if (!IS_WIN && child.pid) {
      try {
        process.kill(-child.pid, sig);
      } catch {
        child.kill(sig);
      }
    } else {
      child.kill(sig);
    }
  } catch {
    // ignore
  }
}

function runExecChecked(command, args, { cwd, env, timeoutMs = 10_000, shell = false } = {}) {
  return new Promise((resolve) => {
    execFile(
      command,
      args,
      {
        cwd,
        env,
        timeout: timeoutMs,
        windowsHide: true,
        shell,
      },
      (err, stdout, stderr) => {
        resolve({
          ok: !err,
          code: err ? (typeof err.code === 'number' ? err.code : 1) : 0,
          stdout: stripAnsiControl(stdout || ''),
          stderr: stripAnsiControl(stderr || ''),
        });
      }
    );
  });
}

function spawnStreamingProcess(
  command,
  args,
  { cwd, env, shell = false, timeoutMs = 240_000, signal, onLine } = {}
) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd,
      shell,
      detached: !IS_WIN,
      windowsHide: true,
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    let stdoutAll = '';
    let stderrAll = '';
    let outBuf = '';
    let errBuf = '';
    let settled = false;
    let killTimer = null;

    const cleanup = () => {
      clearTimeout(timeoutHandle);
      if (killTimer) clearTimeout(killTimer);
      if (signal) signal.removeEventListener('abort', onAbort);
    };

    const stopChild = (reason) => {
      if (settled) return;
      killProcessTree(child, 'SIGTERM');
      killTimer = setTimeout(() => killProcessTree(child, 'SIGKILL'), 2500);
      killTimer.unref?.();
      if (reason === 'aborted') {
        settled = true;
        cleanup();
        reject(Object.assign(new Error('已取消当前接入流程'), { code: 'ABORTED' }));
      }
    };

    const onAbort = () => stopChild('aborted');
    if (signal) {
      if (signal.aborted) {
        stopChild('aborted');
        return;
      }
      signal.addEventListener('abort', onAbort, { once: true });
    }

    const timeoutHandle = setTimeout(() => {
      if (settled) return;
      settled = true;
      stopChild('timeout');
      reject(new Error(`操作超时（>${Math.round(timeoutMs / 1000)}s），请检查网络后重试`));
    }, timeoutMs);
    timeoutHandle.unref?.();

    const pump = (chunk, isErr) => {
      const str = chunk.toString('utf8');
      if (isErr) {
        stderrAll += str;
        errBuf += str;
        const lines = errBuf.split(/\r?\n/);
        errBuf = lines.pop() ?? '';
        for (const l of lines) {
          const clean = stripAnsiControl(l).trim();
          if (clean) onLine?.(clean, 'stderr');
        }
      } else {
        stdoutAll += str;
        outBuf += str;
        const lines = outBuf.split(/\r?\n/);
        outBuf = lines.pop() ?? '';
        for (const l of lines) {
          const clean = stripAnsiControl(l).trim();
          if (clean) onLine?.(clean, 'stdout');
        }
      }
    };

    child.stdout?.on('data', (c) => pump(c, false));
    child.stderr?.on('data', (c) => pump(c, true));

    child.on('error', (err) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(err);
    });

    child.on('close', (code) => {
      const tailOut = stripAnsiControl(outBuf).trim();
      const tailErr = stripAnsiControl(errBuf).trim();
      if (tailOut) onLine?.(tailOut, 'stdout');
      if (tailErr) onLine?.(tailErr, 'stderr');
      if (settled) return;
      settled = true;
      cleanup();
      resolve({
        code: code ?? 1,
        stdout: stripAnsiControl(stdoutAll),
        stderr: stripAnsiControl(stderrAll),
      });
    });
  });
}

function extractFirstHttpUrl(line) {
  const match = String(line || '').match(/https?:\/\/[^\s"'<>()]+/i);
  if (!match) return null;
  const cleaned = match[0].replace(/[.,;!?]+$/, '');
  try {
    const parsed = new URL(cleaned);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') return parsed.toString();
  } catch {
    // ignore malformed URL
  }
  return null;
}

function sanitizeLogLine(line) {
  return String(line || '')
    .replace(/(bearer\s+|sk-|api[_-]?key[=:]\s*)[A-Za-z0-9._-]{8,}/gi, '$1***')
    .slice(0, 220);
}

/**
 * Probe local authentication status for each supported CLI.
 * Returns `{ authenticated: boolean | null, message: string | null }`.
 */
export async function probeProviderAuth(providerId, bin) {
  if (!bin) {
    return { authenticated: false, message: '未安装 CLI' };
  }

  if (providerId === 'doubao-cli') {
    const res = await probeDoubaoAuth(bin, { timeoutMs: 8_000 });
    return { authenticated: Boolean(res.authenticated), message: res.message || null };
  }

  if (providerId === 'antigravity-cli') {
    const inv = resolveWindowsShimInvocation(bin, ['login', '--status']);
    const res = await runExecChecked(inv.command, inv.args, {
      timeoutMs: 6_000,
      shell: inv.shell,
      env: buildCleanChildEnv(inv),
    });
    if (res.ok) {
      return { authenticated: true, message: 'Antigravity 账号已登录' };
    }
    return {
      authenticated: false,
      message: '尚未登录 Antigravity 账号，点击一键接入可拉起浏览器登录',
    };
  }

  if (providerId === 'codex-cli') {
    const inv = resolveWindowsShimInvocation(bin, ['login', 'status']);
    const res = await runExecChecked(inv.command, inv.args, {
      timeoutMs: 6_000,
      shell: inv.shell,
      env: buildCleanChildEnv(inv),
    });
    const combined = `${res.stdout}\n${res.stderr}`.trim();
    if (res.ok && /logged in/i.test(combined)) {
      return { authenticated: true, message: combined.split(/\r?\n/)[0] || 'Codex 账号已登录' };
    }
    return {
      authenticated: false,
      message: '尚未登录 Codex / ChatGPT 账号，点击一键接入可拉起浏览器登录',
    };
  }

  if (providerId === 'claude-cli') {
    const inv = resolveWindowsShimInvocation(bin, ['auth', 'status']);
    const res = await runExecChecked(inv.command, inv.args, {
      timeoutMs: 6_000,
      shell: inv.shell,
      env: buildCleanChildEnv(inv),
    });
    const combined = `${res.stdout}\n${res.stderr}`.trim();
    try {
      const parsed = JSON.parse(res.stdout.trim());
      if (parsed && typeof parsed.loggedIn === 'boolean') {
        return parsed.loggedIn
          ? { authenticated: true, message: 'Claude 账号已登录' }
          : { authenticated: false, message: '尚未登录 Claude 账号，点击一键接入可拉起浏览器登录' };
      }
    } catch {
      // fall through
    }
    if (res.ok && /"loggedIn"\s*:\s*true|logged in/i.test(combined)) {
      return { authenticated: true, message: 'Claude 账号已登录' };
    }
    return {
      authenticated: false,
      message: '尚未登录 Claude 账号，点击一键接入可拉起浏览器登录',
    };
  }

  if (providerId === 'gemini-cli') {
    const oauthPath = path.join(os.homedir(), '.gemini', 'oauth_creds.json');
    const hasEnv = Boolean(process.env.GEMINI_API_KEY?.trim() || process.env.GOOGLE_API_KEY?.trim());
    const hasOauth = fs.existsSync(oauthPath);
    if (hasEnv || hasOauth) {
      return { authenticated: true, message: hasOauth ? 'Gemini OAuth 凭据已就绪' : '已检测到 Gemini API Key' };
    }
    return {
      authenticated: false,
      message: '尚未检测到 Gemini 登录凭据，请先完成登录授权',
    };
  }

  return { authenticated: null, message: null };
}

/**
 * Download & install official `@bytedance/doubao-cli` WITHOUT requiring Node.js or npm on the user's machine.
 * Uses built-in Node `fetch`, system `tar` (`tar.exe` on Windows), and Electron/Node `process.execPath` to run
 * the official SHA-256 verified `scripts/install.cjs`.
 */
async function installDoubaoCliNative({ signal, onStep, onLog, fetchImpl = globalThis.fetch }) {
  onStep?.('正在获取官方豆包 CLI 最新版本...');
  const metaRes = await fetchImpl('https://registry.npmjs.org/@bytedance/doubao-cli/latest', {
    method: 'GET',
    redirect: 'follow',
    signal,
  });
  if (!metaRes.ok) {
    throw new Error(`获取豆包 CLI 版本清单失败（HTTP ${metaRes.status}）`);
  }
  const meta = await metaRes.json();
  const tarballUrl = meta?.dist?.tarball;
  const version = meta?.version || 'latest';
  if (!tarballUrl || !/^https:\/\//i.test(tarballUrl)) {
    throw new Error('无法从 npm 源解析豆包 CLI 安装包地址');
  }
  onLog?.(`发现官方 @bytedance/doubao-cli v${version}`);

  const managedRoot = path.join(getManagedCliRoot(), 'doubao-cli');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'meon-doubao-install-'));
  const tgzPath = path.join(tmpDir, 'doubao-cli.tgz');
  const extractDir = path.join(tmpDir, 'extracted');
  fs.mkdirSync(extractDir, { recursive: true });

  try {
    onStep?.(`正在下载豆包 CLI 引导包（v${version}）...`);
    const dlRes = await fetchImpl(tarballUrl, {
      method: 'GET',
      redirect: 'follow',
      signal,
    });
    if (!dlRes.ok) {
      throw new Error(`下载豆包 CLI 引导包失败（HTTP ${dlRes.status}）`);
    }
    const buf = Buffer.from(await dlRes.arrayBuffer());
    fs.writeFileSync(tgzPath, buf);

    const tarBin = IS_WIN
      ? path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe')
      : 'tar';
    if (IS_WIN && !fs.existsSync(tarBin)) {
      throw new Error(`当前 Windows 系统缺少 tar.exe（${tarBin}），无法解压安装包`);
    }

    onStep?.('正在解压并安装豆包原生程序（含 SHA-256 校验）...');
    const tarRes = await spawnStreamingProcess(tarBin, ['-xzf', tgzPath, '-C', extractDir], {
      signal,
      timeoutMs: 60_000,
      env: buildCleanChildEnv(null),
      onLine: (l) => onLog?.(l),
    });
    if (tarRes.code !== 0) {
      throw new Error(`解压豆包 CLI 安装包失败（exit=${tarRes.code}）`);
    }

    const pkgDir = path.join(extractDir, 'package');
    const installScript = path.join(pkgDir, 'scripts', 'install.cjs');
    if (!fs.existsSync(installScript)) {
      throw new Error('下载的豆包 CLI 包结构不完整（缺少 scripts/install.cjs）');
    }

    fs.mkdirSync(path.dirname(managedRoot), { recursive: true });
    fs.rmSync(managedRoot, { recursive: true, force: true });
    fs.cpSync(pkgDir, managedRoot, { recursive: true });

    const managedInstallScript = path.join(managedRoot, 'scripts', 'install.cjs');
    const runEnv = buildCleanChildEnv(
      { electronRunAsNode: Boolean(process.versions?.electron) },
      null
    );
    const installRes = await spawnStreamingProcess(process.execPath, [managedInstallScript], {
      cwd: managedRoot,
      env: runEnv,
      signal,
      timeoutMs: 240_000,
      onLine: (l) => onLog?.(l),
    });
    if (installRes.code !== 0) {
      const tail = (installRes.stderr || installRes.stdout || '').trim().slice(-240);
      throw new Error(`豆包原生组件安装失败（exit=${installRes.code}）${tail ? `：${tail}` : ''}`);
    }

    const installedBin = findDoubaoBinary();
    if (!installedBin) {
      throw new Error('豆包 CLI 安装已完成但未定位到可执行文件，请尝试点击扫描或手动指定路径');
    }
    return installedBin;
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

async function installNpmPackageManaged(pkgName, displayName, { signal, onStep, onLog }) {
  const npmBin = findExecutableInPath(['npm']);
  if (!npmBin) {
    throw Object.assign(
      new Error(`自动安装 ${displayName} 需要本机先安装 Node.js（含 npm）。安装 Node.js 后点击重试即可。`),
      { code: 'NODE_REQUIRED', manualUrl: 'https://nodejs.org/' }
    );
  }
  const prefixDir = getManagedNpmPrefixDir();
  fs.mkdirSync(prefixDir, { recursive: true });
  onStep?.(`正在下载并安装 ${pkgName}...`);
  const inv = resolveWindowsShimInvocation(npmBin, [
    'install',
    '--prefix',
    prefixDir,
    pkgName,
    '--no-audit',
    '--no-fund',
    '--loglevel=notice',
  ]);
  const res = await spawnStreamingProcess(inv.command, inv.args, {
    cwd: prefixDir,
    shell: inv.shell,
    env: buildCleanChildEnv(inv),
    signal,
    timeoutMs: 240_000,
    onLine: (l) => onLog?.(l),
  });
  if (res.code !== 0) {
    const tail = (res.stderr || res.stdout || '').trim().slice(-240);
    throw new Error(`安装 ${pkgName} 失败（exit=${res.code}）${tail ? `：${tail}` : ''}`);
  }
}

async function installViaOfficialScript({ macCommand, winCommand, label, signal, onStep, onLog }) {
  onStep?.(`正在下载并安装 ${label}...`);
  const command = IS_WIN ? 'powershell.exe' : 'bash';
  const args = IS_WIN
    ? ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', winCommand]
    : ['-c', macCommand];
  const res = await spawnStreamingProcess(command, args, {
    env: buildCleanChildEnv(null),
    signal,
    timeoutMs: 240_000,
    onLine: (l) => onLog?.(l),
  });
  if (res.code !== 0) {
    const tail = (res.stderr || res.stdout || '').trim().slice(-240);
    throw new Error(`${label} 自动安装失败（exit=${res.code}）${tail ? `：${tail}` : ''}`);
  }
}

async function readQrFileAsDataUrl(filePath, { attempts = 15, delayMs = 120 } = {}) {
  for (let i = 0; i < attempts; i += 1) {
    try {
      if (fs.existsSync(filePath)) {
        const st = fs.statSync(filePath);
        if (st.size > 64) {
          const buf = fs.readFileSync(filePath);
          return `data:image/png;base64,${buf.toString('base64')}`;
        }
      }
    } catch {
      // file may still be flushing
    }
    await new Promise((r) => setTimeout(r, delayMs));
  }
  return null;
}

export function launchInteractiveTerminalForCli(bin) {
  if (!bin) throw new Error('未找到可执行文件路径');
  const env = buildCleanChildEnv(null);
  if (IS_MAC) {
    const escaped = bin.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
    const script = `tell application "Terminal"\nactivate\ndo script "\\"${escaped}\\""\nend tell`;
    const child = spawn('osascript', ['-e', script], { stdio: 'ignore', detached: true, env });
    child.unref?.();
    return;
  }
  if (IS_WIN) {
    const child = spawn('cmd.exe', ['/c', 'start', '""', 'cmd.exe', '/k', `"${bin}"`], {
      stdio: 'ignore',
      detached: true,
      windowsHide: false,
      env,
    });
    child.unref?.();
    return;
  }
  throw new Error(`请手动打开终端并运行：${bin}`);
}

export class CliSetupManager {
  constructor({ configStore, broadcast, getSpec, refreshCatalog }) {
    this.configStore = configStore;
    this.broadcast = broadcast;
    this.getSpec = getSpec;
    this.refreshCatalog = refreshCatalog;
    this.states = new Map();
    this.controllers = new Map();
  }

  getState(providerId) {
    return this.states.get(providerId) || null;
  }

  getAllStates() {
    const result = {};
    for (const [id, st] of this.states.entries()) {
      result[id] = st;
    }
    return result;
  }

  #emit(providerId, patch, { providers = null, config = null } = {}) {
    const prev = this.states.get(providerId) || {
      providerId,
      phase: 'idle',
      stepLabel: '',
      detail: null,
      logs: [],
      qrDataUrl: null,
      loginUrl: null,
      manualUrl: null,
      manualCommand: null,
      updatedAt: new Date().toISOString(),
    };
    const next = {
      ...prev,
      ...patch,
      providerId,
      updatedAt: new Date().toISOString(),
    };
    this.states.set(providerId, next);
    this.broadcast?.('provider:setup', {
      setup: next,
      ...(providers ? { providers } : {}),
      ...(config ? { config } : {}),
    });
    return next;
  }

  #appendLog(providerId, line) {
    const clean = sanitizeLogLine(line);
    if (!clean) return;
    const prev = this.states.get(providerId);
    const logs = [...(prev?.logs || []), clean].slice(-12);
    this.#emit(providerId, { logs });
  }

  cancel(providerId) {
    const ctrl = this.controllers.get(providerId);
    if (ctrl) {
      ctrl.abort();
      this.controllers.delete(providerId);
    }
    const prev = this.states.get(providerId);
    if (prev && prev.phase !== 'idle' && prev.phase !== 'connected') {
      this.#emit(providerId, {
        phase: 'idle',
        stepLabel: '已取消接入',
        detail: null,
        qrDataUrl: null,
        loginUrl: null,
      });
    }
    return this.getState(providerId);
  }

  cancelAll() {
    for (const id of Array.from(this.controllers.keys())) {
      this.cancel(id);
    }
  }

  async start(providerId, { customPath = undefined } = {}) {
    const spec = this.getSpec(providerId);
    if (!spec) {
      throw new Error(`未知 CLI 提供方: ${providerId}`);
    }

    // Cancel any previous running setup for this provider (supports QR refresh / retry)
    const prevCtrl = this.controllers.get(providerId);
    if (prevCtrl) {
      prevCtrl.abort();
      this.controllers.delete(providerId);
    }

    const controller = new AbortController();
    this.controllers.set(providerId, controller);

    const initial = this.#emit(providerId, {
      phase: 'checking',
      stepLabel: `正在检测本机 ${spec.name}...`,
      detail: null,
      logs: [],
      qrDataUrl: null,
      loginUrl: null,
      manualUrl: null,
      manualCommand: null,
    });

    // Run async workflow in background so HTTP responds immediately and UI streams live updates via SSE
    void this.#runSetupFlow(providerId, spec, customPath, controller);
    return initial;
  }

  async verifyAndConnect(providerId, { customPath = undefined } = {}) {
    const spec = this.getSpec(providerId);
    if (!spec) throw new Error(`未知 CLI 提供方: ${providerId}`);

    const integration = this.configStore?.getCliIntegration(providerId);
    const effCustom = customPath !== undefined ? customPath : integration?.customPath || null;
    const bin = spec.findBinary(effCustom);
    if (!bin) {
      return this.#emit(providerId, {
        phase: 'error',
        stepLabel: `未检测到 ${spec.command}`,
        detail: '请先点击一键接入完成自动安装',
        qrDataUrl: null,
      });
    }

    this.#emit(providerId, {
      phase: 'verifying',
      stepLabel: `正在验证 ${spec.name} 登录状态...`,
      detail: null,
    });

    const auth = await probeProviderAuth(providerId, bin);
    if (auth.authenticated === false) {
      return this.#emit(providerId, {
        phase: 'awaiting_login',
        stepLabel: `尚未检测到 ${spec.name} 登录完成`,
        detail: auth.message || '请先完成登录，再点击检查登录状态',
      });
    }

    this.configStore.setCliIntegration(providerId, {
      enabled: true,
      ...(customPath !== undefined ? { customPath } : {}),
    });
    const providers = await this.refreshCatalog({ forceRefresh: true });
    return this.#emit(
      providerId,
      {
        phase: 'connected',
        stepLabel: `已成功接入 ${spec.name}`,
        detail: auth.message || '现在可以在画布中使用该引擎',
        qrDataUrl: null,
        loginUrl: null,
      },
      { providers, config: this.configStore.getConfig() }
    );
  }

  async #runSetupFlow(providerId, spec, customPath, controller) {
    const signal = controller.signal;
    const integration = this.configStore?.getCliIntegration(providerId);
    const effCustom = customPath !== undefined ? customPath : integration?.customPath || null;

    try {
      let bin = spec.findBinary(effCustom);

      // Stage 1: Auto-install if missing
      if (!bin) {
        this.#emit(providerId, {
          phase: 'installing',
          stepLabel: `未检测到 ${spec.name}，正在自动下载安装...`,
          detail: PROVIDER_SETUP_META[providerId]?.installSummary || null,
        });

        const onStep = (stepLabel) => this.#emit(providerId, { phase: 'installing', stepLabel });
        const onLog = (line) => this.#appendLog(providerId, line);

        if (providerId === 'doubao-cli') {
          bin = await installDoubaoCliNative({ signal, onStep, onLog });
        } else if (providerId === 'antigravity-cli') {
          await installViaOfficialScript({
            macCommand: 'curl -fsSL https://antigravity.google/cli/install.sh | bash',
            winCommand: 'irm https://antigravity.google/cli/install.ps1 | iex',
            label: 'Antigravity CLI',
            signal,
            onStep,
            onLog,
          });
          bin = spec.findBinary(effCustom);
        } else if (providerId === 'claude-cli') {
          try {
            await installViaOfficialScript({
              macCommand: 'curl -fsSL https://claude.ai/install.sh | bash',
              winCommand: 'irm https://claude.ai/install.ps1 | iex',
              label: 'Claude Code',
              signal,
              onStep,
              onLog,
            });
          } catch (scriptErr) {
            if (signal.aborted) throw scriptErr;
            onLog(`官方脚本安装未成功，尝试通过 npm 安装：${scriptErr.message}`);
            await installNpmPackageManaged('@anthropic-ai/claude-code', 'Claude Code', {
              signal,
              onStep,
              onLog,
            });
          }
          bin = spec.findBinary(effCustom);
        } else if (providerId === 'codex-cli') {
          await installNpmPackageManaged('@openai/codex', 'Codex CLI', {
            signal,
            onStep,
            onLog,
          });
          bin = spec.findBinary(effCustom);
        } else if (providerId === 'gemini-cli') {
          await installNpmPackageManaged('@google/gemini-cli', 'Gemini CLI', {
            signal,
            onStep,
            onLog,
          });
          bin = spec.findBinary(effCustom);
        }

        if (!bin) {
          throw new Error(`${spec.name} 安装已结束但未找到可执行文件，请点击「扫描」或手动指定路径`);
        }

        // Refresh catalog right after install so UI shows installed version immediately
        const postInstallProviders = await this.refreshCatalog({ forceRefresh: true });
        this.#emit(
          providerId,
          {
            phase: 'verifying',
            stepLabel: `${spec.name} 安装完成，正在检查登录状态...`,
            detail: bin,
          },
          { providers: postInstallProviders, config: this.configStore.getConfig() }
        );
      }

      if (signal.aborted) return;

      // Stage 2: Check authentication status
      this.#emit(providerId, {
        phase: 'verifying',
        stepLabel: `正在检查 ${spec.name} 登录状态...`,
        detail: null,
      });
      const auth = await probeProviderAuth(providerId, bin);
      if (signal.aborted) return;

      // Stage 3: Perform login if not yet authenticated
      if (auth.authenticated === false) {
        if (providerId === 'doubao-cli') {
          await this.#runDoubaoQrLogin(bin, signal);
        } else if (
          providerId === 'antigravity-cli' ||
          providerId === 'codex-cli' ||
          providerId === 'claude-cli'
        ) {
          await this.#runBrowserOAuthLogin(providerId, spec, bin, signal);
        } else if (providerId === 'gemini-cli') {
          this.#emit(providerId, {
            phase: 'awaiting_login',
            stepLabel: '请完成 Gemini CLI 账号授权登录',
            detail: '点击下方「打开终端登录」完成 Google 授权后，再点「检查登录状态」即可自动接入',
            manualCommand: bin,
            manualUrl: PROVIDER_SETUP_META['gemini-cli'].docsUrl,
          });
          return;
        }
      }

      if (signal.aborted) return;

      // Stage 4: Enable integration & refresh catalog
      this.#emit(providerId, {
        phase: 'verifying',
        stepLabel: `登录已确认，正在接入 ${spec.name}...`,
        detail: null,
        qrDataUrl: null,
        loginUrl: null,
      });

      this.configStore.setCliIntegration(providerId, {
        enabled: true,
        ...(customPath !== undefined ? { customPath } : {}),
      });
      const finalProviders = await this.refreshCatalog({ forceRefresh: true });
      this.#emit(
        providerId,
        {
          phase: 'connected',
          stepLabel: `已成功接入 ${spec.name}`,
          detail: '登录验证通过，现在可直接在画布中使用',
          qrDataUrl: null,
          loginUrl: null,
        },
        { providers: finalProviders, config: this.configStore.getConfig() }
      );
    } catch (err) {
      if (signal.aborted || err?.code === 'ABORTED') return;
      this.#emit(providerId, {
        phase: 'error',
        stepLabel: `${spec.name} 接入未完成`,
        detail: err instanceof Error ? err.message : String(err),
        qrDataUrl: null,
        manualUrl: err?.manualUrl || PROVIDER_SETUP_META[providerId]?.docsUrl || null,
      });
    } finally {
      if (this.controllers.get(providerId) === controller) {
        this.controllers.delete(providerId);
      }
    }
  }

  async #runDoubaoQrLogin(bin, signal) {
    this.#emit('doubao-cli', {
      phase: 'awaiting_qr',
      stepLabel: '正在生成豆包登录二维码...',
      detail: '请稍候，二维码生成后使用手机豆包 App 扫码确认',
      qrDataUrl: null,
    });

    const inv = resolveWindowsShimInvocation(bin, ['login', '--qr=png']);
    let qrCaptured = false;

    const res = await spawnStreamingProcess(inv.command, inv.args, {
      shell: inv.shell,
      env: buildCleanChildEnv(inv),
      timeoutMs: 185_000,
      signal,
      onLine: (line) => {
        this.#appendLog('doubao-cli', line);
        const qrMatch = line.match(/^QR_IMAGE=(.+)$/);
        if (qrMatch?.[1] && !qrCaptured) {
          qrCaptured = true;
          const qrPath = qrMatch[1].trim();
          void readQrFileAsDataUrl(qrPath).then((dataUrl) => {
            if (signal.aborted) return;
            if (dataUrl) {
              this.#emit('doubao-cli', {
                phase: 'awaiting_qr',
                stepLabel: '请使用手机豆包 App 扫码登录',
                detail: '打开手机端「豆包」扫一扫并在手机上点击确认，确认后自动完成接入',
                qrDataUrl: dataUrl,
              });
            }
          });
        }
      },
    });

    if (res.code !== 0) {
      const tail = (res.stderr || res.stdout || '').trim().slice(-200);
      throw new Error(
        tail
          ? `豆包扫码登录未完成：${tail}`
          : '二维码已过期或扫码未确认，请点击「刷新二维码」重试'
      );
    }

    const postAuth = await probeDoubaoAuth(bin, { timeoutMs: 8_000 });
    if (!postAuth.authenticated) {
      throw new Error(postAuth.message || '扫码后未检测到有效登录态，请重新扫码');
    }
  }

  async #runBrowserOAuthLogin(providerId, spec, bin, signal) {
    const loginArgs = providerId === 'claude-cli' ? ['auth', 'login'] : ['login'];
    this.#emit(providerId, {
      phase: 'awaiting_login',
      stepLabel: `请在浏览器中完成 ${spec.name} 登录`,
      detail: '已自动拉起系统浏览器；完成账号授权后这里会自动切换为「已接入」',
      loginUrl: null,
    });

    const inv = resolveWindowsShimInvocation(bin, loginArgs);
    let capturedUrl = null;

    const res = await spawnStreamingProcess(inv.command, inv.args, {
      shell: inv.shell,
      env: buildCleanChildEnv(inv),
      timeoutMs: 185_000,
      signal,
      onLine: (line) => {
        this.#appendLog(providerId, line);
        if (!capturedUrl) {
          const url = extractFirstHttpUrl(line);
          if (url) {
            capturedUrl = url;
            this.#emit(providerId, {
              phase: 'awaiting_login',
              loginUrl: capturedUrl,
            });
          }
        }
      },
    });

    if (res.code !== 0) {
      const tail = (res.stderr || res.stdout || '').trim().slice(-220);
      throw new Error(
        tail
          ? `${spec.name} 浏览器登录未完成：${tail}`
          : `${spec.name} 登录未完成，请重试或检查浏览器授权页`
      );
    }

    const postAuth = await probeProviderAuth(providerId, bin);
    if (postAuth.authenticated === false) {
      throw new Error(postAuth.message || `${spec.name} 登录验证未通过，请重试`);
    }
  }
}
