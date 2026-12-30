'use strict';

/**
 * ═══════════════════════════════════════════════════════════════════════════════
 * STREMIO ROPHIM — VERCEL SERVERLESS & LOCAL MEDIA STREAMING GATEWAY
 * ─────────────────────────────────────────────────────────────────────────────
 * • Engine: Hardened Serverless Edge Addon & On-The-Fly Decryption Engine
 * • UI: RoPhim Direct Stream & Stremio Addon (Landing Page with HLS Tester)
 * • Protocol: Stremio v3 Manifest, Catalog, Meta, Stream, Subtitles
 * • Decryption: AES-256-GCM Master & Variant M3U8 Decrypter
 * • TS Segments: 70-Byte PNG Header Stripping (MPEG-TS Sync Byte 0x47)
 * • Audio: Multi-Audio Track HLS Remapping
 * • Deployment: Vercel Serverless (sin1 - Singapore Edge / AWS Lambda)
 * ═══════════════════════════════════════════════════════════════════════════════
 */

const express = require('express');
const { Readable } = require('stream');

let workerModule = null;
async function getWorker() {
  if (!workerModule) {
    const mod = await import('./cloudflare-worker/worker.js');
    workerModule = mod.default || mod;
  }
  return workerModule;
}

const PORT = process.env.PORT || 7090;
const app = express();
app.disable('x-powered-by');

// ── Vercel & Node Gateway Request Dispatcher ────────────────────────────────
app.use(async (req, res) => {
  try {
    const worker = await getWorker();

    const proto = req.headers['x-forwarded-proto'] || (req.socket && req.socket.encrypted ? 'https' : 'http');
    const host = req.headers['x-forwarded-host'] || req.headers.host || `localhost:${PORT}`;
    const fullUrl = new URL(req.originalUrl || req.url, `${proto}://${host}`);

    const headers = new Headers();
    for (const [key, val] of Object.entries(req.headers)) {
      if (Array.isArray(val)) {
        for (const item of val) headers.append(key, item);
      } else if (val !== undefined) {
        headers.set(key, val);
      }
    }

    const init = {
      method: req.method,
      headers
    };

    if (req.method !== 'GET' && req.method !== 'HEAD') {
      const chunks = [];
      for await (const chunk of req) {
        chunks.push(chunk);
      }
      init.body = Buffer.concat(chunks);
    }

    const webRequest = new Request(fullUrl.toString(), init);
    const response = await worker.fetch(webRequest, process.env, {});

    res.statusCode = response.status;
    for (const [k, v] of response.headers.entries()) {
      if (k.toLowerCase() === 'set-cookie') {
        const cookies = response.headers.getSetCookie ? response.headers.getSetCookie() : [v];
        res.setHeader('Set-Cookie', cookies);
      } else {
        res.setHeader(k, v);
      }
    }

    if (response.body) {
      const reader = response.body.getReader();
      const nodeStream = new Readable({
        async read() {
          try {
            const { done, value } = await reader.read();
            if (done) {
              this.push(null);
            } else {
              this.push(Buffer.from(value));
            }
          } catch (e) {
            this.destroy(e);
          }
        }
      });
      nodeStream.pipe(res);
    } else {
      res.end();
    }
  } catch (err) {
    console.error('[RoPhim Vercel Gateway Error]', err);
    if (!res.headersSent) {
      res.status(500).type('text/plain; charset=utf-8').send('Gateway Error: ' + err.message);
    }
  }
});

let server = null;
function startServer(listenPort = PORT) {
  server = app.listen(listenPort, '0.0.0.0', () => {
    console.log(`\n======================================================`);
    console.log(`🚀 [RoPhim Streaming Gateway] Đang hoạt động!`);
    console.log(`📡 URL Landing Page & Test Player: http://localhost:${listenPort}`);
    console.log(`📦 Stremio Manifest URL:           http://localhost:${listenPort}/manifest.json`);
    console.log(`⚡ Direct Link Mẫu (4K UHD):         http://localhost:${listenPort}/stream/play/EgZK2KWx/1/1/4k/playlist.m3u8`);
    console.log(`======================================================\n`);
  });
  return server;
}

if (require.main === module) {
  startServer(PORT);
}

// Graceful Shutdown
function handleShutdown(signal) {
  console.log(`\n[RoPhim] Nhận tín hiệu ${signal}. Đang đóng server gracefully...`);
  if (server) {
    server.close(() => {
      console.log('[RoPhim] Server đã đóng hoàn tất. Tạm biệt!');
      process.exit(0);
    });
  } else {
    process.exit(0);
  }
}
process.on('SIGINT', () => handleShutdown('SIGINT'));
process.on('SIGTERM', () => handleShutdown('SIGTERM'));

app.app = app;
app.startServer = startServer;
module.exports = app;
