import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { WebSocketServer } from 'ws';
import { loadConfig, type Config } from './config.js';
import { CardStore } from './cards/store.js';
import { loadEngine, type EngineAdapter } from './engine/adapter.js';
import { Db } from './db.js';
import { Hub } from './hub.js';
import { HttpHandler } from './http.js';
import { clientIp } from './ip.js';
import { consoleLogger, type Logger } from './util.js';

export interface ServerHandle {
  port: number;
  url: string;
  wsUrl: string;
  cfg: Config;
  hub: Hub;
  db: Db;
  adapter: EngineAdapter;
  store: CardStore;
  close(): Promise<void>;
}

export function originAllowed(origin: string | undefined, host: string | undefined, cfg: Config): boolean {
  if (!origin) return true; // non-browser clients send no Origin
  let u: URL;
  try { u = new URL(origin); } catch { return false; }
  if (host && u.host.toLowerCase() === host.toLowerCase()) return true;
  if (cfg.allowedOrigins.some((o) => o === origin || o === u.host)) return true;
  if (cfg.dev && ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname)) return true;
  return false;
}

export async function createServer(overrides: Partial<Config> = {}, logger: Logger = consoleLogger, env: NodeJS.ProcessEnv = process.env): Promise<ServerHandle> {
  const cfg = loadConfig(env, overrides);
  const store = await CardStore.load(cfg.dataDir, logger);
  const adapter = await loadEngine(cfg, store, logger);
  const db = new Db(cfg.dbPath);
  const hub = new Hub({ cfg, db, store, adapter, log: logger });
  const handler = new HttpHandler(cfg, store, () => ({
    ok: true, engine: adapter.name, engineVersion: adapter.version, cardDbVersion: store.version, cardFixture: store.fixture,
    uptimeSec: Math.round(process.uptime()), ...hub.stats(),
  }), db);
  await handler.init();

  const server = http.createServer((req, res) => handler.handle(req, res));
  const wss = new WebSocketServer({ noServer: true, maxPayload: cfg.maxPayload, perMessageDeflate: false });
  server.on('upgrade', (req, socket, head) => {
    const pathname = (req.url ?? '').split('?')[0];
    if (pathname !== '/ws') { socket.write('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n'); socket.destroy(); return; }
    if (!originAllowed(req.headers.origin, req.headers.host, cfg)) {
      logger.warn(`rejected ws upgrade from origin ${req.headers.origin}`);
      socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }
    const ip = clientIp(req, cfg);
    if (!hub.canAccept(ip)) { socket.write('HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\n\r\n'); socket.destroy(); return; }
    wss.handleUpgrade(req, socket, head, (ws) => hub.attach(ws, req));
  });
  server.on('clientError', (_e, socket) => { try { socket.end('HTTP/1.1 400 Bad Request\r\n\r\n'); } catch { /* ignore */ } });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(cfg.port, cfg.host, () => resolve());
  });
  const port = (server.address() as AddressInfo).port;
  logger.info(`listening on http://${cfg.host}:${port} (engine=${adapter.name}, cards=${store.fixture ? 'fixture' : store.cards.length}, db=${cfg.dbPath})`);

  let closing: Promise<void> | null = null;
  const close = (): Promise<void> => (closing ??= (async () => {
    await hub.shutdown();
    wss.close();
    await new Promise<void>((r) => { server.close(() => r()); server.closeAllConnections?.(); });
    db.close();
  })());
  return { port, url: `http://127.0.0.1:${port}`, wsUrl: `ws://127.0.0.1:${port}/ws`, cfg, hub, db, adapter, store, close };
}
