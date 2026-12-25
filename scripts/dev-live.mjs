#!/usr/bin/env node
/**
 * One-command live HMR development launcher for Meon Canvas:
 * 1. Starts Vite dev server on 127.0.0.1:5173 (React/CSS millisecond HMR)
 * 2. Launches Electron shell pointed at Vite HMR + local server/ directory
 * 3. Cleans up Vite when Electron exits
 */
import { spawn } from 'node:child_process';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const PORT = Number(process.env.MEON_VITE_PORT || 5173);
const DEV_URL = `http://127.0.0.1:${PORT}/app.html`;

function binPath(name) {
  const ext = process.platform === 'win32' ? '.cmd' : '';
  return path.join(ROOT, 'node_modules', '.bin', `${name}${ext}`);
}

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

const isWin = process.platform === 'win32';
const viteProc = spawn(
  binPath('vite'),
  ['--host', '127.0.0.1', '--port', String(PORT), '--strictPort'],
  {
    cwd: ROOT,
    stdio: 'inherit',
    shell: isWin,
  }
);

let electronProc = null;

function shutdown(exitCode = 0) {
  if (electronProc && !electronProc.killed) {
    try {
      electronProc.kill('SIGTERM');
    } catch {
      // ignore
    }
  }
  if (viteProc && !viteProc.killed) {
    try {
      viteProc.kill('SIGTERM');
    } catch {
      // ignore
    }
  }
  process.exit(exitCode);
}

process.on('SIGINT', () => shutdown(130));
process.on('SIGTERM', () => shutdown(143));

try {
  await waitForServer(DEV_URL);
  console.log(`[dev:live] Vite HMR ready at ${DEV_URL}`);
  electronProc = spawn(binPath('electron'), ['.'], {
    cwd: ROOT,
    stdio: 'inherit',
    shell: isWin,
    env: {
      ...process.env,
      MEON_DEV: '1',
      MEON_DEV_URL: DEV_URL,
      MEON_DEV_DIR: ROOT,
    },
  });
  electronProc.on('exit', (code) => shutdown(code ?? 0));
  viteProc.on('exit', (code) => {
    if (electronProc && !electronProc.killed) {
      console.error(`[dev:live] Vite exited unexpectedly (code=${code})`);
      shutdown(code ?? 1);
    }
  });
} catch (err) {
  console.error('[dev:live]', err instanceof Error ? err.message : String(err));
  shutdown(1);
}
