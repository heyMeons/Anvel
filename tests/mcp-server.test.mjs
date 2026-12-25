import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(__dirname, '..');

// Valid 1x1 transparent PNG
const SAMPLE_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
  'base64'
);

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

test('MCP server exposes UI resource, tools, HTTP asset upload/fetch, and live SSE updates', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'node-canvas-test-'));
  const sampleImgPath = path.join(tmpDir, 'sample.png');
  fs.writeFileSync(sampleImgPath, SAMPLE_PNG);

  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [path.join(PROJECT_ROOT, 'server', 'index.mjs'), `--data-dir=${tmpDir}`],
    env: {
      ...process.env,
      NODE_CANVAS_HTML: path.join(PROJECT_ROOT, 'dist', 'app.html'),
    },
  });

  const client = new Client({ name: 'test-client', version: '1.0.0' }, {});
  await client.connect(transport);

  let sse = null;
  try {
    // 1. Verify UI resource
    const resources = await client.listResources();
    const uiRes = resources.resources.find((r) => r.uri === 'ui://node-canvas/app.html');
    assert.ok(uiRes, 'UI resource ui://node-canvas/app.html should be registered');
    assert.equal(uiRes.mimeType, 'text/html;profile=mcp-app');

    const readRes = await client.readResource({ uri: 'ui://node-canvas/app.html' });
    const html = readRes.contents[0].text;
    assert.ok(html.includes('<div id="root"></div>'), 'HTML bundle should contain root mount');
    assert.ok(html.length < 5 * 1024 * 1024, 'Bundle should be under 5 MiB');

    // 2. Verify tools & bootstrap
    const tools = await client.listTools();
    const toolNames = tools.tools.map((t) => t.name);
    for (const expected of [
      'open_node_canvas',
      'app_save_graph',
      'app_run_nodes',
      'canvas_get_graph',
      'canvas_mutate_graph',
      'canvas_get_job',
      'canvas_complete_job',
      'app_chat_get',
      'app_chat_send',
      'app_chat_stop',
      'app_chat_reset',
    ]) {
      assert.ok(toolNames.includes(expected), `Missing tool: ${expected}`);
    }

    const openRes = await client.callTool({ name: 'open_node_canvas', arguments: {} });
    const boot = openRes.structuredContent;
    assert.ok(boot.httpOrigin.startsWith('http://127.0.0.1:'));
    assert.ok(boot.token);
    assert.ok(boot.canvas.nodes.length >= 4);

    // 3. Connect SSE
    sse = openSseClient(`${boot.httpOrigin}/api/events?token=${encodeURIComponent(boot.token)}`);
    await sse.ready;

    // 4. Upload asset via HTTP & verify fetch + CORP header
    const uploadRes = await fetch(`${boot.httpOrigin}/api/assets/upload?token=${encodeURIComponent(boot.token)}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'image/png',
        'X-File-Name': 'test-ref.png',
      },
      body: SAMPLE_PNG,
    });
    assert.equal(uploadRes.status, 200);
    const uploaded = await uploadRes.json();
    assert.ok(uploaded.assetId);

    const getAssetRes = await fetch(uploaded.url);
    assert.equal(getAssetRes.status, 200);
    assert.equal(getAssetRes.headers.get('cross-origin-resource-policy'), 'cross-origin');
    const fetchedBuf = Buffer.from(await getAssetRes.arrayBuffer());
    assert.deepEqual(fetchedBuf, SAMPLE_PNG);

    // 5. Mutate graph via Agent tool and confirm SSE broadcast
    const mutateRes = await client.callTool({
      name: 'canvas_mutate_graph',
      arguments: {
        canvasId: boot.activeCanvasId,
        operations: [
          {
            op: 'add_node',
            id: 'p-extra',
            type: 'prompt',
            data: { title: 'Agent补充', role: 'detail', text: '电影级体积光' },
          },
          {
            op: 'connect',
            source: 'p-extra',
            target: 'gen-main',
          },
          {
            op: 'update_node',
            id: 'gen-main',
            data: { provider: 'antigravity-chat' },
          },
        ],
      },
    });
    assert.equal(mutateRes.structuredContent.applied.length, 3);

    // 6. Run antigravity-chat node & complete job with sample PNG
    const runRes = await client.callTool({
      name: 'app_run_nodes',
      arguments: {
        canvasId: boot.activeCanvasId,
        nodeIds: ['gen-main'],
      },
    });
    const job = runRes.structuredContent.awaitingAgentJobs[0];
    assert.ok(job, 'Should create awaiting_agent job');
    assert.match(job.resolved.mergedPrompt, /电影级体积光/);

    const completeRes = await client.callTool({
      name: 'canvas_complete_job',
      arguments: {
        jobId: job.id,
        imagePath: sampleImgPath,
        summary: 'Generated test image',
      },
    });
    assert.equal(completeRes.structuredContent.job.status, 'succeeded');

    // Wait briefly for SSE events to arrive
    await new Promise((r) => setTimeout(r, 100));
    const eventTypes = sse.events.map((e) => e.event);
    assert.ok(eventTypes.includes('canvas:updated'), 'SSE should receive canvas:updated');
    assert.ok(eventTypes.includes('job:updated'), 'SSE should receive job:updated');

    // Confirm canvas persisted version on gen-main
    const graphRes = await client.callTool({
      name: 'canvas_get_graph',
      arguments: { canvasId: boot.activeCanvasId },
    });
    const genNode = graphRes.structuredContent.nodes.find((n) => n.id === 'gen-main');
    assert.equal(genNode.versionCount, 1);
    assert.ok(genNode.activeImageFilePath);

    // 7. Test canvas-bridge-cli.mjs against /api/agent/* and app_chat_get / app_chat_reset
    const bridgePath = path.join(PROJECT_ROOT, 'server', 'canvas-bridge-cli.mjs');
    const bridgeEnv = {
      ...process.env,
      NC_ORIGIN: boot.httpOrigin,
      NC_TOKEN: boot.token,
      NC_CANVAS_ID: boot.activeCanvasId,
    };
    const bridgeGraphOut = execFileSync(process.execPath, [bridgePath, 'get-graph'], {
      env: bridgeEnv,
      encoding: 'utf8',
    });
    assert.match(bridgeGraphOut, /gen-main/);

    const bridgeAttachOut = execFileSync(
      process.execPath,
      [bridgePath, 'attach-image', '--file', sampleImgPath, '--node', 'gen-main', '--summary', 'Bridge attach'],
      { env: bridgeEnv, encoding: 'utf8' }
    );
    const attached = JSON.parse(bridgeAttachOut);
    assert.equal(attached.nodeId, 'gen-main');

    const chatGet = await client.callTool({
      name: 'app_chat_get',
      arguments: { canvasId: boot.activeCanvasId },
    });
    assert.equal(chatGet.structuredContent.session.canvasId, boot.activeCanvasId);

    const chatReset = await client.callTool({
      name: 'app_chat_reset',
      arguments: { canvasId: boot.activeCanvasId },
    });
    assert.deepEqual(chatReset.structuredContent.session.messages, []);
  } finally {
    sse?.close();
    await client.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
