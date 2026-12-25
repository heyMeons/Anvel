#!/usr/bin/env node
import fs from 'node:fs';

const origin = process.env.MEON_ORIGIN || process.env.NC_ORIGIN;
const token = process.env.MEON_TOKEN || process.env.NC_TOKEN;
const defaultBoardPath =
  process.env.MEON_BOARD_PATH || process.env.MEON_CANVAS_ID || process.env.NC_CANVAS_ID || '';

if (!origin || !token) {
  console.error('Missing MEON_ORIGIN/NC_ORIGIN or MEON_TOKEN/NC_TOKEN environment variables.');
  process.exit(1);
}

const args = process.argv.slice(2);
const cmd = args[0];

function getFlag(name, fallback = '') {
  const eq = args.find((a) => a.startsWith(`--${name}=`));
  if (eq) return eq.slice(name.length + 3);
  const idx = args.indexOf(`--${name}`);
  if (idx >= 0 && args[idx + 1]) return args[idx + 1];
  return fallback;
}

async function readStdinIfPiped() {
  if (process.stdin.isTTY) return '';
  const chunks = [];
  for await (const chunk of process.stdin) {
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8').trim();
}

async function request(method, pathStr, body = null) {
  const res = await fetch(`${origin}${pathStr}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      'X-Canvas-Token': token,
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    json = { raw: text };
  }
  if (!res.ok) {
    console.error(`HTTP ${res.status}:`, JSON.stringify(json));
    process.exit(1);
  }
  return json;
}

const boardPath = getFlag('board', getFlag('canvas', defaultBoardPath));

if (cmd === 'get-graph') {
  const q = boardPath ? `?path=${encodeURIComponent(boardPath)}` : '';
  const data = await request('GET', `/api/agent/graph${q}`);
  console.log(JSON.stringify(data, null, 2));
} else if (cmd === 'mutate') {
  let opsRaw = getFlag('json', '');
  const opsFile = getFlag('file', '');
  if (!opsRaw && opsFile) {
    opsRaw = fs.readFileSync(opsFile, 'utf8');
  }
  if (!opsRaw) {
    opsRaw = await readStdinIfPiped();
  }
  if (!opsRaw) {
    console.error('Provide operations via --json, --file, or stdin.');
    process.exit(1);
  }
  const parsed = JSON.parse(opsRaw);
  const operations = Array.isArray(parsed) ? parsed : parsed.operations;
  if (!Array.isArray(operations)) {
    console.error('Operations payload must be a JSON array or { operations: [...] }.');
    process.exit(1);
  }
  const data = await request('POST', '/api/agent/mutate', {
    path: boardPath || undefined,
    operations,
  });
  console.log(JSON.stringify(data, null, 2));
} else if (cmd === 'attach-image') {
  const filePath = getFlag('file', '');
  if (!filePath) {
    console.error('Missing --file <absPath>');
    process.exit(1);
  }
  const data = await request('POST', '/api/agent/attach-image', {
    path: boardPath || undefined,
    nodeId: getFlag('node', '') || null,
    imagePath: filePath,
    summary: getFlag('summary', ''),
    promptSnapshot: getFlag('prompt', ''),
    modelLabel: getFlag('model', 'Meon Agent'),
    title: getFlag('title', 'Agent 生成图'),
  });
  console.log(JSON.stringify(data, null, 2));
} else {
  console.error('Usage: canvas-bridge-cli.mjs <get-graph|mutate|attach-image> [flags]');
  process.exit(1);
}
