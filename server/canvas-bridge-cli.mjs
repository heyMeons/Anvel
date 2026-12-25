#!/usr/bin/env node
import fs from 'node:fs';

const origin = process.env.NC_ORIGIN;
const token = process.env.NC_TOKEN;
const defaultCanvasId = process.env.NC_CANVAS_ID || '';

if (!origin || !token) {
  console.error('Missing NC_ORIGIN or NC_TOKEN environment variables.');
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

const canvasId = getFlag('canvas', defaultCanvasId);

if (cmd === 'get-graph') {
  const q = canvasId ? `?canvasId=${encodeURIComponent(canvasId)}` : '';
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
    canvasId,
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
    canvasId,
    nodeId: getFlag('node', '') || null,
    imagePath: filePath,
    summary: getFlag('summary', ''),
    promptSnapshot: getFlag('prompt', ''),
    modelLabel: getFlag('model', 'Antigravity Agent'),
    title: getFlag('title', 'Agent 生成图'),
  });
  console.log(JSON.stringify(data, null, 2));
} else {
  console.error('Usage: canvas-bridge-cli.mjs <get-graph|mutate|attach-image> [flags]');
  process.exit(1);
}
