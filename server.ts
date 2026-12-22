import express from 'express';
import http from 'node:http';
import path from 'node:path';
import fs from 'node:fs';
import { WebSocketServer } from 'ws';
import { RoomManager } from './server/rooms/RoomManager.ts';
import { SlidingWindowLimiter, sanitizeUsername } from './server/validation/security.ts';

const PORT = Number(process.env.PORT || 3000);
const isProduction = process.env.NODE_ENV === 'production';

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '64kb' }));

  const server = http.createServer(app);
  const wss = new WebSocketServer({ noServer: true });
  const roomManager = new RoomManager();
  const apiLimiter = new SlidingWindowLimiter();

  wss.on('connection', (ws) => {
    roomManager.handleConnection(ws);
  });

  app.use('/api', (req, res, next) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });

  server.on('upgrade', (req, socket, head) => {
    socket.on('error', () => {});
    try {
      const pathname = new URL(req.url || '/', 'http://localhost').pathname;
      if (pathname === '/ws') {
        wss.handleUpgrade(req, socket, head, (ws) => {
          wss.emit('connection', ws, req);
        });
      } else if (process.env.DISABLE_HMR === 'true') {
        socket.destroy();
      }
    } catch {
      socket.destroy();
    }
  });

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      service: 'valence-multiplayer',
      protocolVersion: 2,
      onlinePlayers: roomManager.getOnlineCount(),
      activeRooms: roomManager.getRoomSummaries().length,
      timestamp: Date.now(),
    });
  });

  app.get('/api/rooms', (_req, res) => {
    res.json({ rooms: roomManager.getRoomSummaries() });
  });

  app.post('/api/reports', (req, res) => {
    const ip = req.ip || 'unknown';
    if (!apiLimiter.allow(`report:${ip}`, 5, 60_000)) {
      res.status(429).json({ error: 'Too many reports submitted. Please wait.' });
      return;
    }
    const body = req.body as Record<string, unknown>;
    const targetName = sanitizeUsername(body?.targetName, 'Unknown');
    const reason = typeof body?.reason === 'string' ? body.reason : 'toxicity';
    if (!['cheating', 'toxicity', 'griefing', 'exploiting'].includes(reason)) {
      res.status(400).json({ error: 'Invalid report reason.' });
      return;
    }
    res.json({
      accepted: true,
      reportId: `rep_${Date.now()}`,
      targetName,
      reason,
    });
  });

  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        allowedHosts: true,
        hmr: process.env.DISABLE_HMR === 'true'
          ? false
          : {
              server,
              path: '/vite-hmr',
            },
        watch: process.env.DISABLE_HMR === 'true' ? null : {},
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`VALENCE authoritative server + client listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start VALENCE server:', err);
  process.exit(1);
});
