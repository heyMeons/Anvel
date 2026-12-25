import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import assert from 'node:assert/strict';

const execFileAsync = promisify(execFile);
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { startDesktopServer } from '../server/desktop-server.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(__dirname, '..');

// Valid 1x1 transparent PNG
const SAMPLE_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
  'base64'
);

async function apiJson(origin, token, method, pathname, body = null) {
  const res = await fetch(`${origin}${pathname}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      'X-Canvas-Token': token,
    },
    body: method === 'POST' ? JSON.stringify(body || {}) : undefined,
  });
  const json = await res.json();
  return { status: res.status, json };
}

function openSseClient(url) {
  const events = [];
  let req = null;

  const ready = new Promise((resolve, reject) => {
    req = http.get(url, (res) => {
      assert.equal(res.statusCode, 200);
      let buf = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => {
        buf += chunk;
        const blocks = buf.split('\n\n');
        buf = blocks.pop() ?? '';
        for (const block of blocks) {
          if (!block.trim() || block.startsWith(':')) continue;
          let eventName = 'message';
          let dataRaw = '';
          for (const line of block.split('\n')) {
            if (line.startsWith('event:')) eventName = line.slice(6).trim();
            if (line.startsWith('data:')) dataRaw += line.slice(5).trim();
          }
          if (dataRaw) {
            events.push({ event: eventName, data: JSON.parse(dataRaw) });
            if (eventName === 'connected') resolve();
          }
        }
      });
    });
    req.on('error', reject);
  });

  return {
    ready,
    events,
    close: () => req?.destroy(),
  };
}

test('desktop server manages folder-based projects, 0-node blank canvases, multi-canvas, CLI integrations, SSE, and delete-to-reset', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'meon-canvas-test-'));
  const sampleImgPath = path.join(tmpDir, 'sample.png');
  fs.writeFileSync(sampleImgPath, SAMPLE_PNG);

  const server = await startDesktopServer({
    workspaceDir: tmpDir,
    port: 0,
    persistPointer: false,
    htmlPath: path.join(PROJECT_ROOT, 'dist', 'app.html'),
  });

  let sse = null;
  try {
    // 1. Fresh empty workspace: 0 projects, all CLIs disconnected initially
    const initRes = await apiJson(server.origin, server.token, 'GET', '/api/projects');
    assert.equal(initRes.status, 200);
    assert.equal(initRes.json.projects.length, 0);
    assert.equal(initRes.json.providers.length, 4);
    assert.ok(initRes.json.providers.every((p) => p.connected === false));

    // 2. Unauthorized API request is rejected
    const unauth = await fetch(`${server.origin}/api/projects`);
    assert.equal(unauth.status, 401);

    // 3. Create first project -> real folder created & starts with 0-node blank canvas
    const created = await apiJson(server.origin, server.token, 'POST', '/api/projects/create', {
      name: '海边海报',
    });
    assert.equal(created.status, 200);
    const project = created.json.project;
    assert.equal(project.name, '海边海报');
    assert.ok(fs.existsSync(project.dirPath), 'project folder should exist on disk');
    assert.equal(created.json.canvas.nodes.length, 0, 'new project canvas must start with 0 nodes');
    assert.equal(created.json.canvas.edges.length, 0, 'new project canvas must start with 0 edges');
    assert.equal(created.json.canvases.length, 1);

    // 4. Create second sub-canvas inside the same project -> also 0 nodes
    const subCanvas = await apiJson(server.origin, server.token, 'POST', '/api/canvas/create', {
      projectId: project.id,
      name: '方案二',
    });
    assert.equal(subCanvas.status, 200);
    assert.equal(subCanvas.json.canvases.length, 2);
    assert.equal(subCanvas.json.canvas.nodes.length, 0);
    const canvasId = subCanvas.json.activeCanvasId;

    // 5. Connect SSE
    sse = openSseClient(`${server.origin}/api/events?token=${encodeURIComponent(server.token)}`);
    await sse.ready;

    // 6. Upload image -> asset served + shows up as project cover
    const uploadRes = await fetch(
      `${server.origin}/api/assets/upload?token=${encodeURIComponent(server.token)}&projectId=${encodeURIComponent(project.id)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'image/png', 'X-File-Name': 'cover.png' },
        body: SAMPLE_PNG,
      }
    );
    assert.equal(uploadRes.status, 200);
    const uploaded = await uploadRes.json();
    assert.ok(uploaded.assetId);

    const assetFetch = await fetch(uploaded.url);
    assert.equal(assetFetch.status, 200);
    assert.deepEqual(Buffer.from(await assetFetch.arrayBuffer()), SAMPLE_PNG);

    const listAfterUpload = await apiJson(server.origin, server.token, 'GET', '/api/projects');
    assert.equal(listAfterUpload.json.projects.length, 1);
    assert.equal(listAfterUpload.json.projects[0].imageCount, 1);
    assert.ok(listAfterUpload.json.projects[0].coverUrl);

    // 7. Test canvas-bridge-cli.mjs mutation + attach-image & SSE delivery
    const bridgePath = path.join(PROJECT_ROOT, 'server', 'canvas-bridge-cli.mjs');
    const bridgeEnv = {
      ...process.env,
      NC_ORIGIN: server.origin,
      NC_TOKEN: server.token,
      NC_CANVAS_ID: canvasId,
    };
    const { stdout: mutateOut } = await execFileAsync(
      process.execPath,
      [
        bridgePath,
        'mutate',
        '--json',
        JSON.stringify([{ op: 'add_node', id: 'p-1', type: 'prompt', data: { title: '主提示词', text: '海岸日落' } }]),
      ],
      { env: bridgeEnv, encoding: 'utf8' }
    );
    assert.equal(JSON.parse(mutateOut).nodeCount, 1);

    const { stdout: attachOut } = await execFileAsync(
      process.execPath,
      [bridgePath, 'attach-image', '--file', sampleImgPath, '--title', '测试图'],
      { env: bridgeEnv, encoding: 'utf8' }
    );
    assert.ok(JSON.parse(attachOut).assetId);

    await new Promise((r) => setTimeout(r, 80));
    assert.ok(sse.events.some((e) => e.event === 'canvas:updated'));

    // 8. CLI connect/disconnect persistence + delete config.json resets to fresh state
    const providersRes = await apiJson(server.origin, server.token, 'POST', '/api/providers/refresh');
    const installedCli = providersRes.json.providers.find((p) => p.installed);
    if (installedCli) {
      const conn = await apiJson(server.origin, server.token, 'POST', '/api/providers/connect', {
        providerId: installedCli.id,
      });
      assert.equal(conn.status, 200);
      assert.equal(conn.json.providers.find((p) => p.id === installedCli.id).connected, true);

      // Delete config.json -> immediately behaves as brand-new app
      fs.rmSync(path.join(tmpDir, 'config.json'), { force: true });
      const fresh = await apiJson(server.origin, server.token, 'GET', '/api/projects');
      assert.equal(fresh.json.providers.find((p) => p.id === installedCli.id).connected, false);
    }

    // 9. Rename project & delete folder directly from disk -> project disappears immediately
    const renamed = await apiJson(server.origin, server.token, 'POST', '/api/projects/rename', {
      projectId: project.id,
      name: '海边海报-改',
    });
    assert.equal(renamed.status, 200);
    assert.equal(renamed.json.project.name, '海边海报-改');

    fs.rmSync(renamed.json.project.dirPath, { recursive: true, force: true });
    const afterDiskDelete = await apiJson(server.origin, server.token, 'GET', '/api/projects');
    assert.equal(afterDiskDelete.json.projects.length, 0);

    // 10. Standalone browser preview injects __MEON_CANVAS_BOOT__
    const htmlRes = await fetch(`${server.origin}/`);
    assert.equal(htmlRes.status, 200);
    const html = await htmlRes.text();
    assert.ok(html.includes('__MEON_CANVAS_BOOT__'));
  } finally {
    sse?.close();
    await server.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
