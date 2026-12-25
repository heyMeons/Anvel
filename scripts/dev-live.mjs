#!/usr/bin/env node
/**
 * One-command live HMR development launcher for Meon Canvas:
 * 1. Starts Vite dev server on 127.0.0.1:5173 (React/CSS millisecond HMR)
 * 2. Launches Electron shell pointed at Vite HMR + local server/ directory
 * 3. Cleans up Vite when Electron exits
 */
import { spawn, spawnSync } from 'node:child_process';
import http from 'node:http';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const PORT = Number(process.env.MEON_VITE_PORT || 5173);
const DEV_URL = `http://127.0.0.1:${PORT}/app.html`;
const require = createRequire(import.meta.url);
const isWin = process.platform === 'win32';

const viteEntry = path.join(ROOT, 'node_modules', 'vite', 'bin', 'vite.js');
const electronBin = require('electron');

function waitForServer(url, timeoutMs = 15_000) {
  const start = Date.now();
  return new Promise((resolve, reject) => {
    const check = () => {
      const req = http.get(url, (res) => {
        res.resume();
        if (res.statusCode && res.statusCode < 500) {
          resolve();
        } else {
          retry();
        }
      });
      req.on('error', retry);
      req.setTimeout(500, () => {
        req.destroy();
        retry();
      });
    };
    const retry = () => {
      if (Date.now() - start > timeoutMs) {
        reject(new Error(`Vite dev server did not start within ${timeoutMs}ms`));
        return;
      }
      setTimeout(check, 150);
    };
    check();
  });
}

function terminateChild(proc) {
  if (!proc || proc.exitCode !== null || proc.killed) return;
  try {
    if (isWin && proc.pid) {
      spawnSync('taskkill', ['/pid', String(proc.pid), '/T', '/F'], {
        stdio: 'ignore',
        windowsHide: true,
      });
    } else {
      proc.kill('SIGTERM');
    }
  } catch {
    // ignore
  }
}

const viteProc = spawn(
  process.execPath,
  [viteEntry, '--host', '127.0.0.1', '--port', String(PORT), '--strictPort'],
  {
    cwd: ROOT,
    stdio: 'inherit',
    shell: false,
    windowsHide: true,
  }
);

let electronProc = null;
let shuttingDown = false;

function shutdown(exitCode = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  terminateChild(electronProc);
  terminateChild(viteProc);
  process.exit(exitCode);
}

viteProc.on('error', (err) => {
  console.error('[dev:live] Failed to start Vite:', err instanceof Error ? err.message : String(err));
  shutdown(1);
});

process.on('SIGINT', () => shutdown(130));
process.on('SIGTERM', () => shutdown(143));

try {
  await waitForServer(DEV_URL);
  console.log(`[dev:live] Vite HMR ready at ${DEV_URL}`);
  const electronEnv = { ...process.env };
  delete electronEnv.ELECTRON_RUN_AS_NODE;
  electronProc = spawn(electronBin, ['.'], {
    cwd: ROOT,
    stdio: 'inherit',
    shell: false,
    env: {
      ...electronEnv,
      MEON_DEV: '1',
      MEON_DEV_URL: DEV_URL,
      MEON_DEV_DIR: ROOT,
    },
  });
  electronProc.on('error', (err) => {
    console.error('[dev:live] Failed to start Electron:', err instanceof Error ? err.message : String(err));
    shutdown(1);
  });
  electronProc.on('exit', (code) => shutdown(code ?? 0));
  viteProc.on('exit', (code) => {
    if (electronProc && electronProc.exitCode === null && !electronProc.killed) {
      console.error(`[dev:live] Vite exited unexpectedly (code=${code})`);
      shutdown(code ?? 1);
    }
  });
} catch (err) {
  console.error('[dev:live]', err instanceof Error ? err.message : String(err));
  shutdown(1);
}
