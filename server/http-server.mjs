import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { URL } from 'node:url';

function setSecurityAndCorsHeaders(res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-Canvas-Token, X-File-Name');
  res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
}

function sendJson(res, statusCode, payload) {
  setSecurityAndCorsHeaders(res);
  res.writeHead(statusCode, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(payload));
}

function readRawBody(req, maxBytes = 26 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(new Error('Request body too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

export async function startLocalHttpServer({
  storage,
  port = Number(process.env.NODE_CANVAS_PORT || 0),
  token = crypto.randomBytes(24).toString('hex'),
  htmlPath = null,
  onDevAction = null,
  onAgentAction = null,
}) {
  const sseClients = new Set();

  function broadcast(event, data) {
    const line = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const res of sseClients) {
      try {
        res.write(line);
      } catch {
        sseClients.delete(res);
      }
    }
  }

  function formatAssetUrl(origin, assetId) {
    return `${origin}/api/assets/${encodeURIComponent(assetId)}?token=${encodeURIComponent(token)}`;
  }

  function authorize(req, parsedUrl) {
    const qToken = parsedUrl.searchParams.get('token');
    const hToken = req.headers['x-canvas-token'];
    return qToken === token || hToken === token;
  }

  let origin = '';

  const server = http.createServer(async (req, res) => {
    try {
      setSecurityAndCorsHeaders(res);
      if (req.method === 'OPTIONS') {
        res.writeHead(204);
        res.end();
        return;
      }

      const parsedUrl = new URL(req.url || '/', 'http://127.0.0.1');
      const pathname = parsedUrl.pathname;

      // Optional standalone browser preview shell (for local visual QA only)
      if (req.method === 'GET' && pathname === '/' && htmlPath && fs.existsSync(htmlPath)) {
        let html = fs.readFileSync(htmlPath, 'utf8');
        const devBootScript = `<script>window.__NODE_CANVAS_DEV__=${JSON.stringify({
          httpOrigin: origin,
          token,
        })};</script>`;
        html = html.replace('</head>', `${devBootScript}</head>`);
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(html);
        return;
      }

      if (pathname === '/api/health') {
        sendJson(res, 200, { ok: true });
        return;
      }

      if (pathname.startsWith('/api/')) {
        if (!authorize(req, parsedUrl)) {
          sendJson(res, 401, { error: 'Unauthorized' });
          return;
        }
      }

      if (req.method === 'GET' && pathname === '/api/events') {
        res.writeHead(200, {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache, no-transform',
          Connection: 'keep-alive',
        });
        res.write(`event: connected\ndata: ${JSON.stringify({ ok: true })}\n\n`);
        sseClients.add(res);
        req.on('close', () => {
          sseClients.delete(res);
        });
        return;
      }

      if (req.method === 'GET' && pathname.startsWith('/api/assets/')) {
        const assetId = decodeURIComponent(pathname.slice('/api/assets/'.length));
        const asset = storage.getAsset(assetId);
        if (!asset) {
          sendJson(res, 404, { error: 'Asset not found' });
          return;
        }
        res.writeHead(200, {
          'Content-Type': asset.mimeType || 'image/png',
          'Content-Length': asset.size,
          'Cache-Control': 'public, max-age=31536000, immutable',
        });
        fs.createReadStream(asset.filePath).pipe(res);
        return;
      }

      if (req.method === 'POST' && pathname === '/api/assets/upload') {
        const raw = await readRawBody(req);
        const contentType = String(req.headers['content-type'] || '').toLowerCase();
        let buffer = raw;
        let filename = decodeURIComponent(String(req.headers['x-file-name'] || 'upload.png'));
        let mimeType = contentType.startsWith('image/') ? contentType.split(';')[0] : null;

        if (contentType.includes('application/json')) {
          const body = JSON.parse(raw.toString('utf8'));
          filename = body.filename || filename;
          const dataUrl = String(body.dataUrl || '');
          const match = /^data:([^;]+);base64,(.+)$/i.exec(dataUrl);
          if (!match) {
            sendJson(res, 400, { error: 'Invalid dataUrl payload' });
            return;
          }
          mimeType = match[1];
          buffer = Buffer.from(match[2], 'base64');
        }

        const saved = storage.saveAssetFromBuffer(buffer, {
          filename,
          mimeType,
          source: 'upload',
        });
        sendJson(res, 200, {
          assetId: saved.assetId,
          url: formatAssetUrl(origin, saved.assetId),
          filePath: saved.filePath,
          filename: saved.filename,
          mimeType: saved.mimeType,
          size: saved.size,
        });
        return;
      }

      if (pathname.startsWith('/api/agent/') && typeof onAgentAction === 'function') {
        const action = pathname.slice('/api/agent/'.length);
        let body = {};
        if (req.method === 'POST') {
          const raw = await readRawBody(req, 4 * 1024 * 1024);
          body = raw.length > 0 ? JSON.parse(raw.toString('utf8')) : {};
        } else {
          body = Object.fromEntries(parsedUrl.searchParams.entries());
        }
        const result = await onAgentAction(action, body);
        sendJson(res, 200, result);
        return;
      }

      if (pathname.startsWith('/api/dev/') && typeof onDevAction === 'function') {
        const action = pathname.slice('/api/dev/'.length);
        let body = {};
        if (req.method === 'POST') {
          const raw = await readRawBody(req, 4 * 1024 * 1024);
          body = raw.length > 0 ? JSON.parse(raw.toString('utf8')) : {};
        } else {
          body = Object.fromEntries(parsedUrl.searchParams.entries());
        }
        const result = await onDevAction(action, body);
        sendJson(res, 200, result);
        return;
      }

      sendJson(res, 404, { error: 'Not found' });
    } catch (err) {
      sendJson(res, 500, {
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });

  const heartbeat = setInterval(() => {
    for (const res of sseClients) {
      try {
        res.write(': ping\n\n');
      } catch {
        sseClients.delete(res);
      }
    }
  }, 15_000);
  heartbeat.unref?.();

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => resolve());
  });

  const addr = server.address();
  const actualPort = typeof addr === 'object' && addr ? addr.port : port;
  origin = `http://127.0.0.1:${actualPort}`;

  return {
    server,
    port: actualPort,
    origin,
    token,
    broadcast,
    formatAssetUrl: (assetId) => formatAssetUrl(origin, assetId),
    close: async () => {
      clearInterval(heartbeat);
      for (const res of sseClients) {
        try {
          res.end();
        } catch {
          // ignore
        }
      }
      sseClients.clear();
      await new Promise((resolve) => server.close(() => resolve()));
    },
  };
}
