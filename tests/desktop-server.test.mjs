import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { ConfigStore, writeWorkspacePointer } from '../server/config-store.mjs';
import {
  isReadablePermissionError,
  moveDirSafeSync,
} from '../server/fs-utils.mjs';
import { appendVersionWithNumber } from '../server/graph-mutations.mjs';
import { startDesktopServer } from '../server/desktop-server.mjs';
import { BoardStorage, readBoardAsset } from '../server/storage.mjs';
import { sanitizeSegmentName } from '../server/workspace-fs.mjs';

const execFileAsync = promisify(execFile);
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

test('nested folders & board-is-a-folder lifecycle with projects.json root registry', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'meon-folder-board-test-'));
  const extImgPath = path.join(tmpDir, 'external-output.png');
  fs.writeFileSync(extImgPath, SAMPLE_PNG);

  const server = await startDesktopServer({
    workspaceDir: tmpDir,
    port: 0,
    persistPointer: false,
    htmlPath: path.join(PROJECT_ROOT, 'dist', 'app.html'),
  });

  let sse = null;
  try {
    // 1. Fresh empty root
    const initRes = await apiJson(server.origin, server.token, 'GET', '/api/fs/list?path=');
    assert.equal(initRes.status, 200);
    assert.equal(initRes.json.folders.length, 0);
    assert.equal(initRes.json.boards.length, 0);
    assert.deepEqual(initRes.json.breadcrumbs, [{ name: '全部项目', path: '' }]);
    assert.equal(initRes.json.runtimeInfo.projectsRegistryPath, path.join(tmpDir, 'projects.json'));
    assert.ok(initRes.json.providers.every((p) => p.connected === false));

    // Auth guard
    const unauth = await fetch(`${server.origin}/api/fs/list`);
    assert.equal(unauth.status, 401);

    // 2. Create top-level folder -> registered in projects.json with stable rootId
    const f1 = await apiJson(server.origin, server.token, 'POST', '/api/fs/create-folder', {
      parentPath: '',
      name: '品牌升级',
    });
    assert.equal(f1.status, 200);
    assert.equal(f1.json.created.kind, 'folder');
    assert.equal(f1.json.created.isRoot, true);
    const rootId = f1.json.created.path;
    assert.ok(rootId.startsWith('root-'));
    assert.ok(fs.existsSync(path.join(tmpDir, 'projects.json')));

    // Nested subfolder inside rootId
    const f2 = await apiJson(server.origin, server.token, 'POST', '/api/fs/create-folder', {
      parentPath: rootId,
      name: '视觉探索',
    });
    assert.equal(f2.status, 200);
    assert.equal(f2.json.created.isRoot, false);
    assert.equal(f2.json.created.path, `${rootId}/视觉探索`);
    assert.deepEqual(f2.json.breadcrumbs, [
      { name: '全部项目', path: '' },
      { name: '品牌升级', path: rootId },
    ]);

    // 3. Create 0-node blank board inside <rootId>/视觉探索
    const createdBoard = await apiJson(server.origin, server.token, 'POST', '/api/fs/create-board', {
      parentPath: `${rootId}/视觉探索`,
      name: '海报方案 A',
    });
    assert.equal(createdBoard.status, 200);
    const boardPath = createdBoard.json.board.path;
    const boardDir = createdBoard.json.board.dirPath;
    assert.equal(boardPath, `${rootId}/视觉探索/海报方案 A`);
    assert.ok(fs.existsSync(path.join(boardDir, 'canvas.json')));
    assert.ok(fs.existsSync(path.join(boardDir, 'uploads')));
    assert.ok(fs.existsSync(path.join(boardDir, 'outputs')));
    assert.ok(fs.existsSync(path.join(boardDir, '.meon')));
    assert.equal(createdBoard.json.canvas.nodes.length, 0);
    assert.equal(createdBoard.json.canvas.edges.length, 0);
    assert.equal(createdBoard.json.runtimeInfo.boardPath, boardPath);

    // 4. Upload image -> stored under uploads/ with readable filename (duplicate gets -2)
    sse = openSseClient(`${server.origin}/api/events?token=${encodeURIComponent(server.token)}`);
    await sse.ready;

    const up1 = await fetch(
      `${server.origin}/api/board/upload?board=${encodeURIComponent(boardPath)}&token=${encodeURIComponent(server.token)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'image/png', 'X-File-Name': encodeURIComponent('主图.png') },
        body: SAMPLE_PNG,
      }
    );
    assert.equal(up1.status, 200);
    const up1Json = await up1.json();
    assert.equal(up1Json.file, 'uploads/主图.png');

    const up2 = await fetch(
      `${server.origin}/api/board/upload?board=${encodeURIComponent(boardPath)}&token=${encodeURIComponent(server.token)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'image/png', 'X-File-Name': encodeURIComponent('主图.png') },
        body: SAMPLE_PNG,
      }
    );
    const up2Json = await up2.json();
    assert.equal(up2Json.file, 'uploads/主图-2.png');

    const dlRes = await fetch(`${up1Json.url}&download=1&name=${encodeURIComponent('导出海报.png')}`);
    assert.equal(dlRes.status, 200);
    assert.deepEqual(Buffer.from(await dlRes.arrayBuffer()), SAMPLE_PNG);
    assert.ok((dlRes.headers.get('content-disposition') || '').startsWith('attachment;'));

    // 5. canvas-bridge-cli.mjs mutate + attach-image (outputs/) & SSE delivery
    const bridgePath = path.join(PROJECT_ROOT, 'server', 'canvas-bridge-cli.mjs');
    const bridgeEnv = {
      ...process.env,
      MEON_ORIGIN: server.origin,
      MEON_TOKEN: server.token,
      MEON_BOARD_PATH: boardPath,
    };
    const { stdout: mutateOut } = await execFileAsync(
      process.execPath,
      [
        bridgePath,
        'mutate',
        '--json',
        JSON.stringify([{ op: 'add_node', id: 'p-1', type: 'prompt', data: { title: '主提示词', text: '极简海浪' } }]),
      ],
      { env: bridgeEnv, encoding: 'utf8' }
    );
    assert.equal(JSON.parse(mutateOut).nodeCount, 1);

    const { stdout: attachOut } = await execFileAsync(
      process.execPath,
      [bridgePath, 'attach-image', '--file', extImgPath, '--title', 'AI出图'],
      { env: bridgeEnv, encoding: 'utf8' }
    );
    const attached = JSON.parse(attachOut);
    assert.ok(attached.file.startsWith('outputs/'));
    assert.ok(fs.existsSync(path.join(boardDir, attached.file)));

    await new Promise((r) => setTimeout(r, 80));
    assert.ok(sse.events.some((e) => e.event === 'canvas:updated'));

    // 6. Copy loose PNG straight into board root -> auto-imports as node
    fs.writeFileSync(path.join(boardDir, '手动参考图.png'), SAMPLE_PNG);
    const syncRes = await apiJson(server.origin, server.token, 'POST', '/api/board/sync-files', {
      path: boardPath,
    });
    assert.equal(syncRes.status, 200);
    assert.ok(syncRes.json.newlyImportedCount >= 1);
    const importedNode = syncRes.json.canvas.nodes.find((n) =>
      n.data?.versions?.some((v) => v.file === '手动参考图.png')
    );
    assert.ok(importedNode);

    // 7. Delete external image node & record in dismissedFiles -> must NOT resurrect on re-sync
    const remainingNodes = syncRes.json.canvas.nodes.filter((n) => n.id !== importedNode.id);
    await apiJson(server.origin, server.token, 'POST', '/api/board/save', {
      path: boardPath,
      nodes: remainingNodes,
      edges: syncRes.json.canvas.edges,
      viewport: syncRes.json.canvas.viewport,
      dismissedFiles: ['手动参考图.png'],
    });
    assert.ok(fs.existsSync(path.join(boardDir, '手动参考图.png')));

    const resync = await apiJson(server.origin, server.token, 'POST', '/api/board/sync-files', {
      path: boardPath,
    });
    assert.equal(resync.json.newlyImportedCount, 0);

    // 8. Parent folder previewUrls bubbles up board cover thumbnails
    const rootList = await apiJson(server.origin, server.token, 'GET', '/api/fs/list?path=');
    const brandFolder = rootList.json.folders.find((f) => f.path === rootId);
    assert.ok(brandFolder);
    assert.ok(brandFolder.previewUrls.length >= 1);

    // 9. Loose-image subfolder -> convert-to-board imports loose PNGs immediately
    const looseDir = path.join(f1.json.created.dirPath, '素材袋');
    fs.mkdirSync(looseDir, { recursive: true });
    fs.writeFileSync(path.join(looseDir, '灵感1.png'), SAMPLE_PNG);
    fs.writeFileSync(path.join(looseDir, '灵感2.png'), SAMPLE_PNG);
    const converted = await apiJson(server.origin, server.token, 'POST', '/api/fs/convert-to-board', {
      path: `${rootId}/素材袋`,
    });
    assert.equal(converted.status, 200);
    assert.equal(converted.json.newlyImportedCount, 2);
    assert.equal(converted.json.canvas.nodes.length, 2);

    // 10. Rename top-level root keeps rootId, updates projects.json dirPath & name, rebuilds active runner
    await apiJson(server.origin, server.token, 'POST', '/api/board/open', { path: boardPath });
    const renameRoot = await apiJson(server.origin, server.token, 'POST', '/api/fs/rename', {
      path: rootId,
      name: '品牌升级-2026',
    });
    assert.equal(renameRoot.status, 200);
    assert.equal(renameRoot.json.folderRenamed, true);
    assert.equal(renameRoot.json.nextPath, rootId, 'rootId must remain stable after top-level rename');
    const regAfterRename = JSON.parse(fs.readFileSync(path.join(tmpDir, 'projects.json'), 'utf8'));
    const renamedEntry = regAfterRename.roots.find((r) => r.id === rootId);
    assert.equal(renamedEntry.name, '品牌升级-2026');
    assert.equal(path.basename(renamedEntry.dirPath), '品牌升级-2026');
    assert.equal(fs.existsSync(path.join(tmpDir, '品牌升级')), false);

    // Active child board runner still works after ancestor rename
    const graphAfterRename = await apiJson(server.origin, server.token, 'GET', '/api/agent/graph');
    assert.equal(graphAfterRename.status, 200);
    assert.equal(graphAfterRename.json.boardPath, boardPath);

    // 11. Rename active board directly
    const renameBoard = await apiJson(server.origin, server.token, 'POST', '/api/fs/rename', {
      path: boardPath,
      name: '海报终稿',
    });
    assert.equal(renameBoard.status, 200);
    assert.equal(renameBoard.json.folderRenamed, true);
    assert.equal(renameBoard.json.nextPath, `${rootId}/视觉探索/海报终稿`);

    // 12. Delete config.json resets CLI links
    fs.rmSync(path.join(tmpDir, 'config.json'), { force: true });
    const afterDelCfg = await apiJson(server.origin, server.token, 'GET', '/api/config');
    assert.equal(afterDelCfg.status, 200);
    assert.ok(afterDelCfg.json.providers.every((p) => !p.connected));
  } finally {
    sse?.close();
    await server.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('projects.json arbitrary baseDir creation, zero-copy import-root, idempotency, safe unmount vs deleteFromDisk, registry reset & auto-prune', async () => {
  const workspaceDir = fs.mkdtempSync(path.join(os.tmpdir(), 'meon-ws-'));
  const externalBase = fs.mkdtempSync(path.join(os.tmpdir(), 'meon-ext-base-'));
  const sharedRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'meon-shared-pack-'));

  const server = await startDesktopServer({
    workspaceDir,
    port: 0,
    persistPointer: false,
    htmlPath: path.join(PROJECT_ROOT, 'dist', 'app.html'),
  });

  try {
    // 1. Create top-level folder & board in arbitrary external baseDir
    const extFolder = await apiJson(server.origin, server.token, 'POST', '/api/fs/create-folder', {
      parentPath: '',
      name: '外置项目',
      baseDir: externalBase,
    });
    assert.equal(extFolder.status, 200);
    const extFolderDir = path.join(externalBase, '外置项目');
    assert.ok(fs.existsSync(extFolderDir));
    assert.equal(extFolder.json.created.dirPath, extFolderDir);
    assert.equal(extFolder.json.created.isRoot, true);

    const extBoard = await apiJson(server.origin, server.token, 'POST', '/api/fs/create-board', {
      parentPath: '',
      name: '外置独立画板',
      baseDir: externalBase,
    });
    assert.equal(extBoard.status, 200);
    const extBoardDir = path.join(externalBase, '外置独立画板');
    assert.ok(fs.existsSync(path.join(extBoardDir, 'canvas.json')));
    assert.equal(extBoard.json.board.isRoot, true);

    // 2. Simulate a shared folder from someone else (nested dir + board + image + prompt)
    const sharedBoardDir = path.join(sharedRoot, '分镜', '第一幕');
    fs.mkdirSync(path.join(sharedBoardDir, 'uploads'), { recursive: true });
    fs.writeFileSync(path.join(sharedBoardDir, 'uploads', '角色设定.png'), SAMPLE_PNG);
    fs.writeFileSync(
      path.join(sharedBoardDir, 'canvas.json'),
      JSON.stringify({
        version: 1,
        name: '第一幕',
        nodes: [
          { id: 'p1', type: 'prompt', position: { x: 0, y: 0 }, data: { title: '剧情', text: '雨夜重逢' } },
          {
            id: 'g1',
            type: 'generate',
            position: { x: 300, y: 0 },
            data: {
              title: '角色',
              versions: [{ id: 'v1', file: 'uploads/角色设定.png', assetId: 'uploads/角色设定.png' }],
              activeVersionId: 'v1',
            },
          },
        ],
        edges: [],
        dismissedFiles: [],
      }),
      'utf8'
    );

    const imp1 = await apiJson(server.origin, server.token, 'POST', '/api/fs/import-root', {
      dirPath: sharedRoot,
    });
    assert.equal(imp1.status, 200);
    assert.equal(imp1.json.alreadyExisted, false);
    assert.equal(imp1.json.imported.dirPath, sharedRoot);
    const sharedRootId = imp1.json.imported.path;

    // Duplicate import is idempotent
    const imp2 = await apiJson(server.origin, server.token, 'POST', '/api/fs/import-root', {
      dirPath: sharedRoot,
    });
    assert.equal(imp2.status, 200);
    assert.equal(imp2.json.alreadyExisted, true);
    assert.equal(imp2.json.imported.path, sharedRootId);

    // Zero-copy read of nested board, prompt, and image asset
    const openedShared = await apiJson(server.origin, server.token, 'POST', '/api/board/open', {
      path: `${sharedRootId}/分镜/第一幕`,
    });
    assert.equal(openedShared.status, 200);
    assert.equal(openedShared.json.canvas.nodes.find((n) => n.id === 'p1').data.text, '雨夜重逢');
    const sharedImgUrl = openedShared.json.canvas.nodes.find((n) => n.id === 'g1').data.versions[0].url;
    const imgFetch = await fetch(sharedImgUrl);
    assert.equal(imgFetch.status, 200);
    assert.deepEqual(Buffer.from(await imgFetch.arrayBuffer()), SAMPLE_PNG);

    // Invalid import-root returns 400
    const badImp = await apiJson(server.origin, server.token, 'POST', '/api/fs/import-root', {
      dirPath: path.join(workspaceDir, 'does-not-exist'),
    });
    assert.equal(badImp.status, 400);

    // 3. Default top-level delete unmounts from projects.json WITHOUT deleting disk files
    const unmount = await apiJson(server.origin, server.token, 'POST', '/api/fs/delete', {
      path: sharedRootId,
    });
    assert.equal(unmount.status, 200);
    assert.equal(unmount.json.deletedFromDisk, false);
    assert.ok(fs.existsSync(sharedRoot), 'default top-level remove must preserve disk folder');
    assert.ok(!unmount.json.folders.some((f) => f.path === sharedRootId));

    // 4. Explicit deleteFromDisk: true removes disk directory too
    const delHard = await apiJson(server.origin, server.token, 'POST', '/api/fs/delete', {
      path: extFolder.json.created.path,
      deleteFromDisk: true,
    });
    assert.equal(delHard.status, 200);
    assert.equal(delHard.json.deletedFromDisk, true);
    assert.equal(fs.existsSync(extFolderDir), false);

    // 5. Removing a mounted folder directly from OS auto-prunes it on next list
    fs.rmSync(extBoardDir, { recursive: true, force: true });
    const afterOsDelete = await apiJson(server.origin, server.token, 'GET', '/api/fs/list?path=');
    assert.equal(afterOsDelete.status, 200);
    assert.equal(afterOsDelete.json.boards.length, 0);

    // 6. Deleting projects.json resets top-level list to completely empty without harming disk
    await apiJson(server.origin, server.token, 'POST', '/api/fs/import-root', { dirPath: sharedRoot });
    fs.rmSync(path.join(workspaceDir, 'projects.json'), { force: true });
    const afterDelReg = await apiJson(server.origin, server.token, 'GET', '/api/fs/list?path=');
    assert.equal(afterDelReg.status, 200);
    assert.equal(afterDelReg.json.folders.length, 0);
    assert.equal(afterDelReg.json.boards.length, 0);
    assert.ok(fs.existsSync(sharedRoot), 'deleting projects.json must leave original folders intact');
  } finally {
    await server.close();
    fs.rmSync(workspaceDir, { recursive: true, force: true });
    fs.rmSync(externalBase, { recursive: true, force: true });
    fs.rmSync(sharedRoot, { recursive: true, force: true });
  }
});

test('server hardening & port-change URL rehydration for BoardStorage and WorkspaceFs', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'meon-board-hardening-'));
  const origCwdConfig = path.join(process.cwd(), 'config.json');
  const hadCwdConfig = fs.existsSync(origCwdConfig);

  const server = await startDesktopServer({
    workspaceDir: tmpDir,
    port: 0,
    persistPointer: false,
    htmlPath: path.join(PROJECT_ROOT, 'dist', 'app.html'),
  });

  try {
    const healthRes = await fetch(`${server.origin}/api/health`, {
      headers: { Origin: 'https://evil.example' },
    });
    assert.equal(healthRes.status, 200);
    assert.equal(healthRes.headers.get('access-control-allow-origin'), null);
    assert.equal('workspaceDir' in (await healthRes.json()), false);

    const cfgStore = new ConfigStore(tmpDir, { persistPointer: false });
    assert.throws(() => cfgStore.setWorkspaceDir(''), /不能为空/);
    assert.throws(() => cfgStore.setWorkspaceDir('   '), /不能为空/);
    assert.throws(() => writeWorkspacePointer(''), /不能为空/);
    const wsBad = await apiJson(server.origin, server.token, 'POST', '/api/workspace/set', {
      workspaceDir: '   ',
    });
    assert.equal(wsBad.status, 400);
    assert.equal(fs.existsSync(origCwdConfig), hadCwdConfig);

    assert.equal(sanitizeSegmentName('CON'), 'proj-CON');
    assert.equal(sanitizeSegmentName('nul'), 'proj-nul');
    assert.equal(sanitizeSegmentName('PRN.txt'), 'proj-PRN.txt');
    assert.equal(sanitizeSegmentName('COM1'), 'proj-COM1');

    const trav1 = await apiJson(server.origin, server.token, 'GET', '/api/fs/list?path=..%2Fetc');
    assert.equal(trav1.status, 400);
    const trav2 = await apiJson(server.origin, server.token, 'GET', '/api/fs/list?path=.meon');
    assert.equal(trav2.status, 400);
    const badJson = await fetch(`${server.origin}/api/fs/create-folder`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Canvas-Token': server.token },
      body: '{bad',
    });
    assert.equal(badJson.status, 400);

    const b = await apiJson(server.origin, server.token, 'POST', '/api/fs/create-board', {
      parentPath: '',
      name: '安全测试',
    });
    assert.equal(b.status, 200);
    const boardPath = b.json.board.path;
    const boardDir = b.json.board.dirPath;

    const assetHidden = await fetch(
      `${server.origin}/api/board/asset?board=${encodeURIComponent(boardPath)}&file=${encodeURIComponent('.meon/jobs/index.json')}&token=${encodeURIComponent(server.token)}`
    );
    assert.equal(assetHidden.status, 404);
    assert.equal(readBoardAsset(boardDir, 'toString'), null);
    assert.equal(readBoardAsset(boardDir, '../secret.png'), null);

    fs.writeFileSync(
      path.join(boardDir, 'canvas.json'),
      JSON.stringify({ name: '损坏画板', nodes: 'oops', edges: null, dismissedFiles: 'bad' }),
      'utf8'
    );
    const openCorrupt = await apiJson(server.origin, server.token, 'POST', '/api/board/open', {
      path: boardPath,
    });
    assert.equal(openCorrupt.status, 200);
    assert.deepEqual(openCorrupt.json.canvas.nodes, []);
    assert.deepEqual(openCorrupt.json.canvas.edges, []);
    assert.deepEqual(openCorrupt.json.canvas.dismissedFiles, []);

    const storage = new BoardStorage(boardDir);
    const bigFile = path.join(tmpDir, 'huge.png');
    fs.writeFileSync(bigFile, Buffer.alloc(0));
    fs.truncateSync(bigFile, 26 * 1024 * 1024);
    assert.throws(() => storage.importAssetFromFile(bigFile), /25MB/);

    const uploaded = storage.saveAssetFromBuffer(SAMPLE_PNG, { filename: 'rehydrate.png', bucket: 'uploads' });
    storage.saveCanvas({
      name: '安全测试',
      nodes: [
        {
          id: 'g1',
          type: 'generate',
          position: { x: 0, y: 0 },
          data: {
            versions: [{ id: 'v1', file: uploaded.file, assetId: uploaded.file, url: 'http://127.0.0.1:9999/old' }],
            activeVersionId: 'v1',
            inlineRefs: [{ file: uploaded.file, assetId: uploaded.file, url: 'http://127.0.0.1:9999/old-inline' }],
          },
        },
      ],
      edges: [],
    });
    storage.createJobRecord({
      id: 'job-old-port',
      nodeId: 'g1',
      status: 'succeeded',
      resultFile: uploaded.file,
      resultAssetId: uploaded.file,
      resultUrl: 'http://127.0.0.1:9999/old-job',
      resolved: {
        referenceImages: [{ nodeId: 'g1', file: uploaded.file, assetId: uploaded.file, url: 'http://127.0.0.1:9999/old-ref' }],
      },
      createdAt: new Date().toISOString(),
    });
    storage.saveChatSession({
      engine: 'codex-cli',
      model: 'gpt-6-astra',
      messages: [
        {
          id: 'm1',
          role: 'user',
          text: 'hi',
          attachedNodes: [{ nodeId: 'g1', type: 'generate', title: '图', file: uploaded.file, assetId: uploaded.file, url: 'http://127.0.0.1:8888/stale-a' }],
          generatedImages: [{ nodeId: 'g1', file: uploaded.file, assetId: uploaded.file, url: 'http://127.0.0.1:8888/stale-g' }],
        },
      ],
    });

    const restarted = await startDesktopServer({
      workspaceDir: tmpDir,
      port: 0,
      persistPointer: false,
      htmlPath: path.join(PROJECT_ROOT, 'dist', 'app.html'),
    });
    try {
      const reOpen = await apiJson(restarted.origin, restarted.token, 'POST', '/api/board/open', {
        path: boardPath,
      });
      assert.equal(reOpen.status, 200);
      assert.ok(reOpen.json.canvas.nodes[0].data.versions[0].url.startsWith(restarted.origin));
      assert.ok(reOpen.json.canvas.nodes[0].data.inlineRefs[0].url.startsWith(restarted.origin));
      const hydratedJob = reOpen.json.jobs.find((j) => j.id === 'job-old-port');
      assert.ok(hydratedJob.resultUrl.startsWith(restarted.origin));
      assert.ok(hydratedJob.resolved.referenceImages[0].url.startsWith(restarted.origin));
      assert.ok(reOpen.json.chatSession.messages[0].attachedNodes[0].url.startsWith(restarted.origin));
      assert.ok(reOpen.json.chatSession.messages[0].generatedImages[0].url.startsWith(restarted.origin));
    } finally {
      await restarted.close();
    }

    const htmlRes = await fetch(`${server.origin}/`);
    assert.equal(htmlRes.status, 200);
    assert.ok((await htmlRes.text()).includes('__MEON_CANVAS_BOOT__'));
  } finally {
    await server.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('POST /api/config/update persists role-based model selections and GET /api/config returns them', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'meon-role-cfg-srv-'));
  const server = await startDesktopServer({
    workspaceDir: tmpDir,
    port: 0,
    persistPointer: false,
    htmlPath: path.join(PROJECT_ROOT, 'dist', 'app.html'),
  });
  try {
    const updateRes = await apiJson(server.origin, server.token, 'POST', '/api/config/update', {
      defaultProvider: 'codex-cli',
      defaultModel: 'gpt-6.3-astra',
      chatProvider: 'antigravity-cli',
      chatModel: 'gemini-4-neon-high',
      analysisProvider: 'codex-cli',
      analysisModel: 'gpt-6.1-terra',
    });
    assert.equal(updateRes.status, 200);
    assert.equal(updateRes.json.config.defaultProvider, 'codex-cli');
    assert.equal(updateRes.json.config.defaultModel, 'gpt-6.3-astra');
    assert.equal(updateRes.json.config.chatProvider, 'antigravity-cli');
    assert.equal(updateRes.json.config.chatModel, 'gemini-4-neon-high');
    assert.equal(updateRes.json.config.analysisProvider, 'codex-cli');
    assert.equal(updateRes.json.config.analysisModel, 'gpt-6.1-terra');

    const getRes = await apiJson(server.origin, server.token, 'GET', '/api/config');
    assert.equal(getRes.status, 200);
    assert.equal(getRes.json.config.analysisProvider, 'codex-cli');
    assert.equal(getRes.json.config.analysisModel, 'gpt-6.1-terra');
    assert.equal(getRes.json.config.chatProvider, 'antigravity-cli');
    assert.equal(getRes.json.config.chatModel, 'gemini-4-neon-high');
    assert.equal(getRes.json.config.defaultProvider, 'codex-cli');
    assert.equal(getRes.json.config.defaultModel, 'gpt-6.3-astra');
  } finally {
    await server.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('GET /api/activity reports live status and reopening board reconciles interrupted tasks cleanly', async () => {
  const { BoardStorage } = await import('../server/storage.mjs');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'meon-reconcile-test-'));
  const server = await startDesktopServer({
    workspaceDir: tmpDir,
    port: 0,
    persistPointer: false,
    htmlPath: path.join(PROJECT_ROOT, 'dist', 'app.html'),
  });
  try {
    const actIdle = await apiJson(server.origin, server.token, 'GET', '/api/activity');
    assert.equal(actIdle.status, 200);
    assert.equal(actIdle.json.totalActive, 0);

    const created = await apiJson(server.origin, server.token, 'POST', '/api/fs/create-board', {
      parentPath: '',
      name: '中断恢复测试',
    });
    assert.equal(created.status, 200);
    const boardPath = created.json.board.path;
    const boardDir = created.json.board.dirPath;

    // Simulate an abrupt crash leaving orphaned running job, analyzing node, and streaming chat on disk
    const rawStorage = new BoardStorage(boardDir);
    const canvas = rawStorage.loadCanvas();
    rawStorage.saveCanvas({
      ...canvas,
      nodes: [
        {
          id: 'gen-crash',
          type: 'generate',
          position: { x: 0, y: 0 },
          data: {
            title: '中断图',
            versions: [],
            analysis: { status: 'analyzing', expanded: true },
          },
        },
      ],
    });
    rawStorage.createJobRecord({
      id: 'job-crash-1',
      nodeId: 'gen-crash',
      nodeTitle: '中断图',
      status: 'running',
      createdAt: new Date().toISOString(),
    });
    rawStorage.saveChatSession({
      engine: 'codex-cli',
      model: 'gpt-6.3-astra',
      messages: [
        { id: 'u1', role: 'user', text: '帮我改图', status: 'done', createdAt: new Date().toISOString() },
        { id: 'a1', role: 'assistant', text: '', status: 'streaming', statusNote: '生成中', createdAt: new Date().toISOString() },
      ],
    });

    // Simulate reopening in a fresh server instance (cold reopen after crash/quit)
    const freshServer = await startDesktopServer({
      workspaceDir: tmpDir,
      port: 0,
      persistPointer: false,
      htmlPath: path.join(PROJECT_ROOT, 'dist', 'app.html'),
    });
    try {
      const reopened = await apiJson(freshServer.origin, freshServer.token, 'POST', '/api/board/open', {
        path: boardPath,
      });
      assert.equal(reopened.status, 200);
      const node = reopened.json.canvas.nodes.find((n) => n.id === 'gen-crash');
      assert.equal(node.data.analysis.status, 'error');
      assert.match(node.data.analysis.error, /中断/);

      const job = reopened.json.jobs.find((j) => j.id === 'job-crash-1');
      assert.equal(job.status, 'failed');
      assert.match(job.error, /中断/);

      const msg = reopened.json.chatSession.messages.find((m) => m.id === 'a1');
      assert.equal(msg.status, 'cancelled');
      assert.match(msg.text, /中断/);

      const actAfter = await apiJson(freshServer.origin, freshServer.token, 'GET', '/api/activity');
      assert.equal(actAfter.status, 200);
      assert.equal(actAfter.json.totalActive, 0);
    } finally {
      await freshServer.close();
    }
  } finally {
    await server.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('POST /api/board/set-cover and POST /api/fs/set-folder-cover manage up to 3 dynamic board covers cleanly', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'meon-cover-test-'));
  const server = await startDesktopServer({
    workspaceDir: tmpDir,
    port: 0,
    persistPointer: false,
    htmlPath: path.join(PROJECT_ROOT, 'dist', 'app.html'),
  });
  try {
    // 1. Create a root project folder with 4 child boards
    const projRes = await apiJson(server.origin, server.token, 'POST', '/api/fs/create-folder', {
      parentPath: '',
      name: '封面测试项目',
    });
    assert.equal(projRes.status, 200);
    const projPath = projRes.json.created.path;
    const projAbs = projRes.json.created.dirPath;

    const createChildBoard = async (name) => {
      const res = await apiJson(server.origin, server.token, 'POST', '/api/fs/create-board', {
        parentPath: projPath,
        name,
      });
      assert.equal(res.status, 200);
      return res.json.board.path;
    };

    const uploadImg = async (boardPath, filename) => {
      const res = await fetch(
        `${server.origin}/api/board/upload?board=${encodeURIComponent(boardPath)}`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'image/png',
            'X-Canvas-Token': server.token,
            'X-File-Name': encodeURIComponent(filename),
          },
          body: SAMPLE_PNG,
        }
      );
      assert.equal(res.status, 200);
      return res.json();
    };

    const b1Path = await createChildBoard('画板一');
    const b2Path = await createChildBoard('画板二');
    const b3Path = await createChildBoard('画板三');
    const b4Path = await createChildBoard('画板四');

    const imgA = await uploadImg(b1Path, 'cover-a.png');
    await new Promise((r) => setTimeout(r, 25));
    const imgB = await uploadImg(b1Path, 'cover-b.png');
    await new Promise((r) => setTimeout(r, 25));
    const imgC = await uploadImg(b2Path, 'cover-c.png');
    await new Promise((r) => setTimeout(r, 25));
    const imgD = await uploadImg(b3Path, 'cover-d.png');
    await new Promise((r) => setTimeout(r, 25));
    const imgE = await uploadImg(b4Path, 'cover-e.png');

    // 2. Folder has no standalone coverUrl and defaults to the 3 newest boards (b4, b3, b2)
    const defaultRootList = await apiJson(server.origin, server.token, 'GET', '/api/fs/list?path=');
    assert.equal(defaultRootList.status, 200);
    const defaultProj = defaultRootList.json.folders.find((f) => f.path === projPath);
    assert.ok(defaultProj);
    assert.equal(defaultProj.coverUrl, null);
    assert.deepEqual(
      defaultProj.coverPreviews.map((p) => p.path),
      [b4Path, b3Path, b2Path]
    );
    assert.equal(defaultProj.previewUrls.length, 3);

    // 3. Set imgA explicitly as 画板一 cover (even though imgB is newer) & preserve on save
    const setBoardRes = await apiJson(server.origin, server.token, 'POST', '/api/board/set-cover', {
      path: b1Path,
      file: imgA.file,
    });
    assert.equal(setBoardRes.status, 200);
    assert.equal(setBoardRes.json.board.coverFile, imgA.file);
    assert.ok(setBoardRes.json.board.coverUrl.includes(encodeURIComponent(imgA.file)));

    const saveRes = await apiJson(server.origin, server.token, 'POST', '/api/board/save', {
      path: b1Path,
      nodes: [],
      edges: [],
    });
    assert.equal(saveRes.status, 200);
    assert.equal(saveRes.json.board.coverFile, imgA.file);

    // 4. Pin 画板一 as folder cover #1 -> remaining 2 slots auto-fill with newest boards
    const pin1 = await apiJson(server.origin, server.token, 'POST', '/api/fs/set-folder-cover', {
      boardPath: b1Path,
    });
    assert.equal(pin1.status, 200);
    assert.equal(pin1.json.action, 'added');
    assert.deepEqual(pin1.json.folderCoverBoardPaths, [b1Path]);
    assert.equal(pin1.json.folderCoverBoardPath, b1Path);

    const listAfter1 = await apiJson(server.origin, server.token, 'GET', '/api/fs/list?path=');
    const projAfter1 = listAfter1.json.folders.find((f) => f.path === projPath);
    assert.equal(projAfter1.coverUrl, null);
    assert.equal(projAfter1.coverPreviews[0].path, b1Path);
    assert.equal(projAfter1.coverPreviews[0].isPinnedCover, true);
    assert.ok(projAfter1.coverPreviews[0].coverUrl.includes(encodeURIComponent(imgA.file)));
    assert.equal(projAfter1.coverPreviews.length, 3);
    assert.equal(projAfter1.coverPreviews[1].isPinnedCover, false);

    // 5. Dynamic board cover propagation: changing 画板一 cover to imgB immediately updates parent folder
    const swapBoardCover = await apiJson(server.origin, server.token, 'POST', '/api/board/set-cover', {
      path: b1Path,
      file: imgB.file,
    });
    assert.equal(swapBoardCover.status, 200);
    const listAfterSwap = await apiJson(server.origin, server.token, 'GET', '/api/fs/list?path=');
    const projAfterSwap = listAfterSwap.json.folders.find((f) => f.path === projPath);
    assert.ok(projAfterSwap.coverPreviews[0].coverUrl.includes(encodeURIComponent(imgB.file)));

    // 6. Add b2 and b3 -> exact order [b1, b2, b3]
    await apiJson(server.origin, server.token, 'POST', '/api/fs/set-folder-cover', {
      boardPath: b2Path,
    });
    const pin3 = await apiJson(server.origin, server.token, 'POST', '/api/fs/set-folder-cover', {
      boardPath: b3Path,
    });
    assert.deepEqual(pin3.json.folderCoverBoardPaths, [b1Path, b2Path, b3Path]);

    // 7. Adding b4 when 3 already pinned replaces oldest (FIFO -> [b2, b3, b4])
    const pin4 = await apiJson(server.origin, server.token, 'POST', '/api/fs/set-folder-cover', {
      boardPath: b4Path,
    });
    assert.equal(pin4.json.replacedOldest, true);
    assert.deepEqual(pin4.json.folderCoverBoardPaths, [b2Path, b3Path, b4Path]);

    // 8. Promote b4 to slot #1 -> [b4, b2, b3]
    const promote4 = await apiJson(server.origin, server.token, 'POST', '/api/fs/set-folder-cover', {
      boardPath: b4Path,
      mode: 'promote',
    });
    assert.equal(promote4.json.action, 'promoted');
    assert.deepEqual(promote4.json.folderCoverBoardPaths, [b4Path, b2Path, b3Path]);

    // 9. Renaming b2 keeps parent coverBoards pointer synced
    const renameRes = await apiJson(server.origin, server.token, 'POST', '/api/fs/rename', {
      path: b2Path,
      name: '画板二-精选',
    });
    assert.equal(renameRes.status, 200);
    const b2Renamed = renameRes.json.nextPath;
    assert.deepEqual(renameRes.json.folderCoverBoardPaths, [b4Path, b2Renamed, b3Path]);

    // 10. Toggling b4 removes it from coverBoards -> [b2Renamed, b3Path]
    const remove4 = await apiJson(server.origin, server.token, 'POST', '/api/fs/set-folder-cover', {
      boardPath: b4Path,
      mode: 'toggle',
    });
    assert.equal(remove4.json.action, 'removed');
    assert.deepEqual(remove4.json.folderCoverBoardPaths, [b2Renamed, b3Path]);

    // 11. Deleting b3 cleans it from coverBoards -> [b2Renamed]
    const del3 = await apiJson(server.origin, server.token, 'POST', '/api/fs/delete', {
      path: b3Path,
      deleteFromDisk: true,
    });
    assert.equal(del3.status, 200);
    assert.deepEqual(del3.json.folderCoverBoardPaths, [b2Renamed]);

    // 12. Legacy .meon-folder.json ({ cover: { board, file } }) stays backward compatible
    const legacyFolderName = path.basename(b4Path);
    fs.writeFileSync(
      path.join(projAbs, '.meon-folder.json'),
      JSON.stringify({ version: 1, cover: { board: legacyFolderName, file: imgE.file } }),
      'utf8'
    );
    const legacyList = await apiJson(
      server.origin,
      server.token,
      'GET',
      `/api/fs/list?path=${encodeURIComponent(projPath)}`
    );
    assert.equal(legacyList.status, 200);
    assert.deepEqual(legacyList.json.folderCoverBoardPaths, [b4Path]);
    assert.ok(imgC.file && imgD.file && imgE.file);
  } finally {
    await server.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('GET /api/fs/tree, POST /api/fs/toggle-pin sync pinned top-level projects and multi-board operations remain isolated', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'meon-tree-pin-multi-'));
  const server = await startDesktopServer({
    workspaceDir: tmpDir,
    port: 0,
    persistPointer: false,
    htmlPath: path.join(PROJECT_ROOT, 'dist', 'app.html'),
  });

  let sse = null;
  try {
    // 1. Create two top-level projects and nested boards
    const p1 = await apiJson(server.origin, server.token, 'POST', '/api/fs/create-folder', {
      parentPath: '',
      name: '项目甲',
    });
    const p2 = await apiJson(server.origin, server.token, 'POST', '/api/fs/create-folder', {
      parentPath: '',
      name: '项目乙',
    });
    const root1 = p1.json.created.path;
    const root2 = p2.json.created.path;

    const sub = await apiJson(server.origin, server.token, 'POST', '/api/fs/create-folder', {
      parentPath: root1,
      name: '子目录',
    });
    const subPath = sub.json.created.path;

    const b1 = await apiJson(server.origin, server.token, 'POST', '/api/fs/create-board', {
      parentPath: subPath,
      name: '画板 A',
    });
    const b2 = await apiJson(server.origin, server.token, 'POST', '/api/fs/create-board', {
      parentPath: root2,
      name: '画板 B',
    });
    const boardA = b1.json.board.path;
    const boardB = b2.json.board.path;

    // 2. Open SSE stream — must receive initial boards:activity
    sse = openSseClient(`${server.origin}/api/events?token=${encodeURIComponent(server.token)}`);
    await sse.ready;
    await new Promise((r) => setTimeout(r, 40));
    assert.ok(sse.events.some((e) => e.event === 'boards:activity'));

    // 3. Pin 项目甲 -> persisted in projects.json, appears first in listDir and tree
    const pinRes = await apiJson(server.origin, server.token, 'POST', '/api/fs/toggle-pin', {
      path: root1,
      pinned: true,
    });
    assert.equal(pinRes.status, 200);
    assert.equal(pinRes.json.pinned, true);
    assert.ok(pinRes.json.pinnedAt);
    assert.equal(pinRes.json.folders[0].path, root1);
    assert.equal(pinRes.json.folders[0].pinned, true);

    // Non-root folder cannot be pinned
    const invalidPin = await apiJson(server.origin, server.token, 'POST', '/api/fs/toggle-pin', {
      path: subPath,
      pinned: true,
    });
    assert.equal(invalidPin.status, 400);

    // Tree endpoint returns full hierarchy with pinned metadata
    const treeRes = await apiJson(server.origin, server.token, 'GET', '/api/fs/tree');
    assert.equal(treeRes.status, 200);
    assert.equal(treeRes.json.tree[0].path, root1);
    assert.equal(treeRes.json.tree[0].pinned, true);
    assert.equal(treeRes.json.tree[0].children[0].path, subPath);
    assert.equal(treeRes.json.tree[0].children[0].children[0].path, boardA);

    // 4. Multi-board isolation: open boardB, then mutate/save boardA via explicit path without corrupting boardB
    const openB = await apiJson(server.origin, server.token, 'POST', '/api/board/open', {
      path: boardB,
    });
    assert.equal(openB.status, 200);
    assert.equal(openB.json.board.path, boardB);

    const saveA = await apiJson(server.origin, server.token, 'POST', '/api/board/save', {
      path: boardA,
      nodes: [
        {
          id: 'prompt-a1',
          type: 'prompt',
          position: { x: 100, y: 100 },
          data: { title: 'A 的提示词', role: 'main', text: '仅属于画板 A' },
        },
      ],
      edges: [],
    });
    assert.equal(saveA.status, 200);
    assert.equal(saveA.json.board.path, boardA);

    const saveB = await apiJson(server.origin, server.token, 'POST', '/api/board/save', {
      path: boardB,
      nodes: [
        {
          id: 'prompt-b1',
          type: 'prompt',
          position: { x: 200, y: 200 },
          data: { title: 'B 的提示词', role: 'main', text: '仅属于画板 B' },
        },
      ],
      edges: [],
    });
    assert.equal(saveB.status, 200);
    assert.equal(saveB.json.board.path, boardB);

    // Reopen both boards and verify zero cross-contamination
    const checkA = await apiJson(server.origin, server.token, 'POST', '/api/board/open', {
      path: boardA,
    });
    const checkB = await apiJson(server.origin, server.token, 'POST', '/api/board/open', {
      path: boardB,
    });
    assert.equal(checkA.json.canvas.nodes.length, 1);
    assert.equal(checkA.json.canvas.nodes[0].id, 'prompt-a1');
    assert.equal(checkB.json.canvas.nodes.length, 1);
    assert.equal(checkB.json.canvas.nodes[0].id, 'prompt-b1');

    // SSE canvas:updated events include boardPath for client-side isolation
    await new Promise((r) => setTimeout(r, 40));
    const canvasEvs = sse.events.filter((e) => e.event === 'canvas:updated');
    assert.ok(canvasEvs.some((e) => e.data.boardPath === boardA));
    assert.ok(canvasEvs.some((e) => e.data.boardPath === boardB));

    // Toggle pin off
    const unpinRes = await apiJson(server.origin, server.token, 'POST', '/api/fs/toggle-pin', {
      path: root1,
      pinned: false,
    });
    assert.equal(unpinRes.status, 200);
    assert.equal(unpinRes.json.pinned, false);
  } finally {
    sse?.close();
    await server.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('POST /api/fs/move supports moving boards & folders across folders, to/from workspace root, collision handling & cycle guards', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'meon-move-entry-'));
  const server = await startDesktopServer({
    workspaceDir: tmpDir,
    port: 0,
    persistPointer: false,
    htmlPath: path.join(PROJECT_ROOT, 'dist', 'app.html'),
  });

  try {
    // 1. Setup folders & boards
    const fA = await apiJson(server.origin, server.token, 'POST', '/api/fs/create-folder', {
      parentPath: '',
      name: '项目A',
    });
    const fB = await apiJson(server.origin, server.token, 'POST', '/api/fs/create-folder', {
      parentPath: '',
      name: '项目B',
    });
    const rootA = fA.json.created.path;
    const rootB = fB.json.created.path;

    const subA = await apiJson(server.origin, server.token, 'POST', '/api/fs/create-folder', {
      parentPath: rootA,
      name: '分组一',
    });
    const subAPath = subA.json.created.path;

    const b1 = await apiJson(server.origin, server.token, 'POST', '/api/fs/create-board', {
      parentPath: subAPath,
      name: '灵感画板',
    });
    const board1Path = b1.json.board.path;

    // Upload an image into board1 and save a node so we verify asset URLs survive moves
    const uploadRes = await fetch(
      `${server.origin}/api/board/upload?board=${encodeURIComponent(board1Path)}`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'image/png',
          'X-Canvas-Token': server.token,
          'X-File-Name': encodeURIComponent('move-asset.png'),
        },
        body: SAMPLE_PNG,
      }
    );
    assert.equal(uploadRes.status, 200);
    const uploaded = await uploadRes.json();

    await apiJson(server.origin, server.token, 'POST', '/api/board/save', {
      path: board1Path,
      nodes: [
        {
          id: 'img-1',
          type: 'image',
          position: { x: 40, y: 40 },
          data: { title: '移动图', file: uploaded.file, url: uploaded.url },
        },
      ],
      edges: [],
    });

    // Also create a same-named board inside 项目B to test collision disambiguation
    const bCollision = await apiJson(server.origin, server.token, 'POST', '/api/fs/create-board', {
      parentPath: rootB,
      name: '灵感画板',
    });
    const collisionPath = bCollision.json.board.path;

    // 2. Guard checks: cannot move folder into itself, into descendant, or into a board
    const selfMove = await apiJson(server.origin, server.token, 'POST', '/api/fs/move', {
      sourcePath: rootA,
      targetPath: rootA,
    });
    assert.equal(selfMove.status, 400);

    const descMove = await apiJson(server.origin, server.token, 'POST', '/api/fs/move', {
      sourcePath: rootA,
      targetPath: subAPath,
    });
    assert.equal(descMove.status, 400);

    const intoBoard = await apiJson(server.origin, server.token, 'POST', '/api/fs/move', {
      sourcePath: subAPath,
      targetPath: collisionPath,
    });
    assert.equal(intoBoard.status, 400);

    // No-op move into current parent
    const noopMove = await apiJson(server.origin, server.token, 'POST', '/api/fs/move', {
      sourcePath: board1Path,
      targetPath: subAPath,
    });
    assert.equal(noopMove.status, 200);
    assert.equal(noopMove.json.moved, false);
    assert.equal(noopMove.json.nextPath, board1Path);

    // 3. Move nested board1 into 项目B (collides with existing 灵感画板 -> disambiguated -2)
    const moveToB = await apiJson(server.origin, server.token, 'POST', '/api/fs/move', {
      sourcePath: board1Path,
      targetPath: rootB,
      currentDir: subAPath,
    });
    assert.equal(moveToB.status, 200);
    assert.equal(moveToB.json.moved, true);
    assert.ok(moveToB.json.nextPath.startsWith(`${rootB}/`));
    assert.notEqual(moveToB.json.nextPath, collisionPath);
    assert.equal(moveToB.json.boards.length, 0); // removed from subAPath

    // Open moved board and verify node + asset URL rehydrated to new board path
    const movedBoardPath = moveToB.json.nextPath;
    const openedMoved = await apiJson(server.origin, server.token, 'POST', '/api/board/open', {
      path: movedBoardPath,
    });
    assert.equal(openedMoved.status, 200);
    assert.equal(openedMoved.json.canvas.nodes.length, 1);
    const rehydratedUrl = openedMoved.json.canvas.nodes[0].data.url;
    assert.ok(rehydratedUrl.includes(encodeURIComponent(movedBoardPath)));
    const assetFetch = await fetch(rehydratedUrl);
    assert.equal(assetFetch.status, 200);

    // 4. Move nested board OUT to top-level workspace root (targetPath: '')
    const moveToRoot = await apiJson(server.origin, server.token, 'POST', '/api/fs/move', {
      sourcePath: movedBoardPath,
      targetPath: '',
      currentDir: rootB,
    });
    assert.equal(moveToRoot.status, 200);
    assert.equal(moveToRoot.json.moved, true);
    assert.ok(moveToRoot.json.nextPath.startsWith('root-'));
    const promotedRootId = moveToRoot.json.nextPath;

    const rootList = await apiJson(server.origin, server.token, 'GET', '/api/fs/list?path=');
    assert.ok(rootList.json.boards.some((b) => b.path === promotedRootId));

    // 5. Move top-level standalone root board back INTO subAPath (removes root registry entry)
    const moveRootBackIn = await apiJson(server.origin, server.token, 'POST', '/api/fs/move', {
      sourcePath: promotedRootId,
      targetPath: subAPath,
      currentDir: '',
    });
    assert.equal(moveRootBackIn.status, 200);
    assert.equal(moveRootBackIn.json.moved, true);
    assert.ok(moveRootBackIn.json.nextPath.startsWith(`${subAPath}/`));
    assert.ok(!moveRootBackIn.json.boards.some((b) => b.path === promotedRootId));

    // 6. Move entire subfolder (分组一 with board inside) into 项目B
    const moveFolder = await apiJson(server.origin, server.token, 'POST', '/api/fs/move', {
      sourcePath: subAPath,
      targetPath: rootB,
      currentDir: rootA,
    });
    assert.equal(moveFolder.status, 200);
    assert.equal(moveFolder.json.moved, true);
    assert.equal(moveFolder.json.nextPath, `${rootB}/分组一`);

    const subBList = await apiJson(
      server.origin,
      server.token,
      'GET',
      `/api/fs/list?path=${encodeURIComponent(moveFolder.json.nextPath)}`
    );
    assert.equal(subBList.status, 200);
    assert.equal(subBList.json.boards.length, 1);
  } finally {
    await server.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('POST /api/board/save and /api/board/open preserve independent per-version & image-node starred metadata', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'meon-star-persist-'));
  const server = await startDesktopServer({
    workspaceDir: tmpDir,
    port: 0,
    persistPointer: false,
    htmlPath: path.join(PROJECT_ROOT, 'dist', 'app.html'),
  });

  try {
    const created = await apiJson(server.origin, server.token, 'POST', '/api/fs/create-board', {
      parentPath: '',
      name: '星标持久化验证',
    });
    assert.equal(created.status, 200);
    const boardPath = created.json.board.path;

    const upload = async (name) => {
      const res = await fetch(
        `${server.origin}/api/board/upload?board=${encodeURIComponent(boardPath)}`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'image/png',
            'X-Canvas-Token': server.token,
            'X-File-Name': encodeURIComponent(name),
          },
          body: SAMPLE_PNG,
        }
      );
      assert.equal(res.status, 200);
      return res.json();
    };

    const f1 = await upload('v1.png');
    const f2 = await upload('v2.png');
    const f3 = await upload('orig.png');
    const starTime1 = '2026-12-28T10:15:00.000Z';
    const starTime2 = '2026-12-28T10:16:00.000Z';

    const saveRes = await apiJson(server.origin, server.token, 'POST', '/api/board/save', {
      path: boardPath,
      nodes: [
        {
          id: 'gen-multi',
          type: 'generate',
          position: { x: 0, y: 0 },
          data: {
            title: '多版本测试',
            provider: '',
            model: '',
            aspectRatio: '1:1',
            extraPrompt: '',
            activeVersionId: 'ver-2',
            versions: [
              {
                id: 'ver-1',
                assetId: f1.assetId,
                file: f1.file,
                url: f1.url,
                createdAt: '2026-12-28T10:00:00.000Z',
                provider: 'codex-cli',
                model: 'gpt-image-1.5',
                promptSnapshot: 'v1 prompt',
                starred: true,
                starredAt: starTime1,
              },
              {
                id: 'ver-2',
                assetId: f2.assetId,
                file: f2.file,
                url: f2.url,
                createdAt: '2026-12-28T10:05:00.000Z',
                provider: 'codex-cli',
                model: 'gpt-image-1.5',
                promptSnapshot: 'v2 prompt',
                starred: false,
                starredAt: null,
              },
            ],
          },
        },
        {
          id: 'img-single',
          type: 'image',
          position: { x: 400, y: 0 },
          data: {
            title: '参考原图',
            role: 'reference',
            assetId: f3.assetId,
            file: f3.file,
            url: f3.url,
            filename: 'orig.png',
            starred: true,
            starredAt: starTime2,
          },
        },
      ],
      edges: [],
    });
    assert.equal(saveRes.status, 200);

    const reopened = await apiJson(server.origin, server.token, 'POST', '/api/board/open', {
      path: boardPath,
    });
    assert.equal(reopened.status, 200);
    const genNode = reopened.json.canvas.nodes.find((n) => n.id === 'gen-multi');
    const imgNode = reopened.json.canvas.nodes.find((n) => n.id === 'img-single');
    assert.equal(genNode.data.versions[0].starred, true);
    assert.equal(genNode.data.versions[0].starredAt, starTime1);
    assert.equal(genNode.data.versions[1].starred, false);
    assert.equal(imgNode.data.starred, true);
    assert.equal(imgNode.data.starredAt, starTime2);
  } finally {
    await server.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('isReadablePermissionError formats platform-accurate messages for Windows, macOS & Linux', () => {
  const eperm = Object.assign(new Error('operation not permitted'), { code: 'EPERM' });
  const eacces = Object.assign(new Error('permission denied'), { code: 'EACCES' });
  const ebusy = Object.assign(new Error('resource busy'), { code: 'EBUSY' });

  const winEperm = isReadablePermissionError(eperm, 'win32');
  assert.ok(winEperm);
  assert.match(winEperm, /Windows/);
  assert.doesNotMatch(winEperm, /macOS|访达|隐私与安全性|文稿/);

  const winEacces = isReadablePermissionError(eacces, 'win32');
  assert.ok(winEacces);
  assert.match(winEacces, /Windows/);
  assert.doesNotMatch(winEacces, /macOS|隐私与安全性/);

  const winEbusy = isReadablePermissionError(ebusy, 'win32');
  assert.ok(winEbusy);
  assert.match(winEbusy, /EBUSY|资源管理器/);
  assert.doesNotMatch(winEbusy, /macOS/);

  const macEperm = isReadablePermissionError(eperm, 'darwin');
  assert.ok(macEperm);
  assert.match(macEperm, /macOS/);

  const linuxEperm = isReadablePermissionError(eperm, 'linux');
  assert.ok(linuxEperm);
  assert.doesNotMatch(linuxEperm, /macOS|Windows/);
});

test('moveDirSafeSync recovers from Windows transient & persistent EPERM and read-only files without elevation', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'meon-win-move-'));
  try {
    // Case 1: transient EPERM twice then rename succeeds
    const src1 = path.join(tmpDir, 'board-transient');
    const dst1 = path.join(tmpDir, 'moved-transient');
    fs.mkdirSync(src1, { recursive: true });
    fs.writeFileSync(path.join(src1, 'canvas.json'), '{"name":"t1"}', 'utf8');

    let attempts1 = 0;
    const res1 = moveDirSafeSync(src1, dst1, {
      requiredFiles: ['canvas.json'],
      renameImpl: (from, to) => {
        attempts1 += 1;
        if (attempts1 <= 2) {
          throw Object.assign(new Error('EPERM transient'), { code: 'EPERM' });
        }
        fs.renameSync(from, to);
      },
    });
    assert.equal(res1.method, 'rename');
    assert.equal(attempts1, 3);
    assert.equal(fs.existsSync(src1), false);
    assert.equal(fs.readFileSync(path.join(dst1, 'canvas.json'), 'utf8'), '{"name":"t1"}');

    // Case 2: persistent Windows directory-rename EPERM + read-only file -> falls back to copy-verify-remove cleanly
    const src2 = path.join(tmpDir, 'board-persistent');
    const dst2 = path.join(tmpDir, 'moved-persistent');
    fs.mkdirSync(path.join(src2, 'assets'), { recursive: true });
    fs.writeFileSync(path.join(src2, 'canvas.json'), '{"name":"t2"}', 'utf8');
    const roFile = path.join(src2, 'assets', 'img.png');
    fs.writeFileSync(roFile, SAMPLE_PNG);
    fs.chmodSync(roFile, 0o444);

    const res2 = moveDirSafeSync(src2, dst2, {
      requiredFiles: ['canvas.json'],
      renameImpl: () => {
        throw Object.assign(new Error('EPERM locked dir rename'), { code: 'EPERM' });
      },
    });
    assert.equal(res2.method, 'copy-remove');
    assert.equal(fs.existsSync(src2), false);
    assert.equal(fs.readFileSync(path.join(dst2, 'canvas.json'), 'utf8'), '{"name":"t2"}');
    assert.equal(fs.existsSync(path.join(dst2, 'assets', 'img.png')), true);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('HEAD /api/board/asset returns exact size/mime and monotonic versionNumber preserves V1/V3 -> V4 after deleting V2', async () => {
  // Pure monotonic numbering check: V1, V2, V3 -> delete V2 -> V1, V3 (next=4) -> append -> V1, V3, V4 (next=5)
  const legacyV1 = { id: 'ver-1', url: 'u1' };
  const legacyV3 = { id: 'ver-3', url: 'u3', versionNumber: 3 };
  const appended1 = appendVersionWithNumber([legacyV1, legacyV3], { id: 'ver-4', url: 'u4' }, 4);
  assert.deepEqual(
    appended1.versions.map((v) => v.versionNumber),
    [1, 3, 4]
  );
  assert.equal(appended1.appended.versionNumber, 4);
  assert.equal(appended1.nextVersionNumber, 5);

  // Even if V4 (highest) is deleted leaving [V1, V3] with next=5, next generated version is V5
  const afterDel4 = appended1.versions.filter((v) => v.id !== 'ver-4');
  const appended2 = appendVersionWithNumber(
    afterDel4,
    { id: 'ver-5', url: 'u5' },
    appended1.nextVersionNumber
  );
  assert.deepEqual(
    appended2.versions.map((v) => v.versionNumber),
    [1, 3, 5]
  );
  assert.equal(appended2.nextVersionNumber, 6);

  // HTTP HEAD /api/board/asset check
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'meon-head-asset-'));
  const server = await startDesktopServer({
    workspaceDir: tmpDir,
    port: 0,
    persistPointer: false,
    htmlPath: path.join(PROJECT_ROOT, 'dist', 'app.html'),
  });
  try {
    const created = await apiJson(server.origin, server.token, 'POST', '/api/fs/create-board', {
      parentPath: '',
      name: 'HEAD 校验',
    });
    const boardPath = created.json.board.path;
    const uploadRes = await fetch(
      `${server.origin}/api/board/upload?board=${encodeURIComponent(boardPath)}`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'image/png',
          'X-Canvas-Token': server.token,
          'X-File-Name': encodeURIComponent('sample.png'),
        },
        body: SAMPLE_PNG,
      }
    );
    const uploaded = await uploadRes.json();

    const headRes = await fetch(uploaded.url, { method: 'HEAD' });
    assert.equal(headRes.status, 200);
    assert.equal(Number(headRes.headers.get('content-length')), SAMPLE_PNG.length);
    assert.equal(Number(headRes.headers.get('x-asset-size')), SAMPLE_PNG.length);
    assert.match(String(headRes.headers.get('content-type')), /image\/png/i);
    assert.equal((await headRes.arrayBuffer()).byteLength, 0);
  } finally {
    await server.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
