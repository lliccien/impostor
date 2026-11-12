import express from 'express';
import http from 'http';
import cors from 'cors';
import path from 'path';
import fs from 'fs';
import { Server } from 'socket.io';
import { initDatabase } from './db';
import { apiRouter } from './routes';
import { setupSocketServer } from './socket';
import { ClientToServerEvents, ServerToClientEvents } from '../../shared/types';

initDatabase();

const app = express();
const server = http.createServer(app);

const io = new Server<ClientToServerEvents, ServerToClientEvents>(server, {
  cors: {
    origin: '*',
    methods: ['GET', 'POST']
  }
});

app.use(cors());
app.use(express.json());

// Request logger middleware
app.use((req, res, next) => {
  const start = Date.now();
  res.on('finish', () => {
    const ms = Date.now() - start;
    console.log(
      `[HTTP] ${new Date().toISOString()} ${req.method} ${req.originalUrl} -> ${res.statusCode} (${ms}ms)`
    );
  });
  next();
});

io.on('connection', (socket) => {
  console.log(`[WS] ${new Date().toISOString()} Cliente conectado: ${socket.id}`);
  socket.onAny((event, ...args) => {
    const payloadPreview =
      args.length > 0 && typeof args[0] === 'object' ? JSON.stringify(args[0]) : '';
    console.log(`[WS] ${new Date().toISOString()} [${socket.id}] Evento "${event}" ${payloadPreview}`);
  });
  socket.on('disconnect', (reason) => {
    console.log(`[WS] ${new Date().toISOString()} Cliente desconectado: ${socket.id} (${reason})`);
  });
});

// REST API routes
app.use('/api', apiRouter);

// Serve static frontend files (built via Vite into dist/client)
const clientDistPath = path.resolve(process.cwd(), 'dist', 'client');
if (fs.existsSync(clientDistPath)) {
  app.use(express.static(clientDistPath));
  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/api') || req.path.startsWith('/socket.io')) {
      next();
      return;
    }
    res.sendFile(path.join(clientDistPath, 'index.html'));
  });
}

setupSocketServer(io);

const PORT = Number(process.env.PORT) || 3000;
server.listen(PORT, () => {
  console.log(`🕵️ Servidor Impostor ejecutándose en http://localhost:${PORT}`);
});
