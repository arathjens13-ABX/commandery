import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { createHash } from 'node:crypto';
import { promisify } from 'node:util';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Config } from './config.js';
import { DATA_FILES, type CardStore } from './cards/store.js';
import { ART_FILE_RE } from './cards/art.js';
import { ImportService } from './import/index.js';
import { gunzip, parseReportsKey, readerAllowed } from './reports.js';
import type { Db } from './db.js';

const gzip = promisify(zlib.gzip);

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif', '.ico': 'image/x-icon',
  '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf', '.txt': 'text/plain; charset=utf-8', '.map': 'application/json',
  '.webmanifest': 'application/manifest+json', '.wasm': 'application/wasm',
};
const COMPRESSIBLE = new Set(['.html', '.js', '.mjs', '.css', '.json', '.svg', '.txt', '.map', '.webmanifest']);

interface Blob { raw: Buffer; gz: Buffer | null; etag: string; type: string }

function etagOf(b: Buffer): string {
  return `"${createHash('sha1').update(b).digest('base64url').slice(0, 27)}"`;
}

export const runtime: { draining: boolean; lastBackupAt: number | null; lastBackupFile: string | null } = {
  draining: false, lastBackupAt: null, lastBackupFile: null,
};

export class HttpHandler {
  private data = new Map<string, Blob>();
  private staticCache = new Map<string, { mtimeMs: number; blob: Blob }>();
  private indexCache: { mtimeMs: number; blob: Blob } | null = null;

  private importer: ImportService;

  private reportsKey: ReturnType<typeof parseReportsKey>;

  constructor(private cfg: Config, private store: CardStore, private health: () => unknown, private db: Db) {
    this.importer = new ImportService(cfg);
    this.reportsKey = parseReportsKey(cfg.reportsPublicKey);
  }

  async init(): Promise<void> {
    await Promise.all(
      [...this.store.files.entries()].map(async ([name, raw]) => {
        const gz = raw.length > 512 ? await gzip(raw, { level: 6 }) : null;
        this.data.set(name, { raw, gz, etag: etagOf(raw), type: MIME['.json']! });
      }),
    );
  }

  handle(req: IncomingMessage, res: ServerResponse): void {
    try {
      this.route(req, res);
    } catch (e) {
      console.error('http error', e);
      if (!res.headersSent) res.writeHead(500, { 'content-type': 'text/plain' });
      res.end('Internal error');
    }
  }

  private route(req: IncomingMessage, res: ServerResponse): void {
    res.setHeader('x-content-type-options', 'nosniff');
    res.setHeader('referrer-policy', 'same-origin');
    res.setHeader('x-frame-options', 'DENY');
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, { allow: 'GET, HEAD' });
      return void res.end();
    }
    const url = new URL(req.url ?? '/', 'http://x');
    let pathname: string;
    try { pathname = decodeURIComponent(url.pathname); } catch { res.writeHead(400); return void res.end(); }

    // Behind a trusted TLS-terminating proxy
    if (this.cfg.trustProxy && String(req.headers['x-forwarded-proto'] ?? '').split(',')[0]?.trim() === 'https') {
      res.setHeader('strict-transport-security', 'max-age=15552000');
    }
    if (pathname === '/health') {
      const body = Buffer.from(JSON.stringify({
        ...(this.health() as object), version: this.cfg.serverVersion, commit: this.cfg.buildSha, draining: runtime.draining,
        lastBackupAt: runtime.lastBackupAt,
      }));
      res.writeHead(runtime.draining ? 503 : 200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
      return void res.end(req.method === 'HEAD' ? undefined : body);
    }
    const dataName = pathname.startsWith('/data/') ? pathname.slice(6) : pathname.slice(1);
    if ((DATA_FILES as readonly string[]).includes(dataName)) {
      const blob = this.data.get(dataName);
      if (!blob) {
        res.writeHead(404, { 'content-type': 'application/json' });
        return void res.end('{"error":"not generated"}');
      }
      const versioned = url.searchParams.has('v');
      return this.send(req, res, blob, versioned ? 'public, max-age=31536000, immutable' : 'public, max-age=3600, must-revalidate');
    }
    const artFile = ART_FILE_RE.exec(pathname);
    if (artFile) {
      const blob = this.blobOf(path.join(this.cfg.dataDir, 'art', artFile[1]!));
      if (blob) return this.send(req, res, blob, 'public, max-age=3600, must-revalidate');
    }
    if (pathname === '/api/art') {
      const body = Buffer.from(JSON.stringify(this.store.art.lookUp(url.searchParams.get('want') ?? '')));
      res.writeHead(200, { 'content-type': MIME['.json']!, 'cache-control': 'no-store', 'content-length': body.length });
      return void res.end(req.method === 'HEAD' ? undefined : body);
    }
    if (pathname === '/api/import') return void this.importer.handle(req, res, url);
    if (pathname === '/api/reports' && this.reportsKey) {
      if (!readerAllowed(this.reportsKey, `${url.pathname}${url.search}`, req.headers['x-reports-time'], req.headers['x-reports-signature'])) {
        res.writeHead(403, { 'content-type': 'text/plain', 'cache-control': 'no-store' });
        return void res.end('Forbidden');
      }
      return void this.sendReports(res, url).catch(() => { if (!res.headersSent) res.writeHead(500); res.end(); });
    }
    if (pathname === '/ws' || pathname.startsWith('/data/') || pathname.startsWith('/api/')) {
      res.writeHead(404, { 'content-type': 'text/plain' });
      return void res.end('Not found');
    }
    this.serveStatic(req, res, pathname);
  }

  private async sendReports(res: ServerResponse, url: URL): Promise<void> {
    const after = Math.max(0, Math.trunc(Number(url.searchParams.get('after')) || 0));
    const PAGE = 10;
    const rows = this.db.cardReportsAfter(after, PAGE + 1);
    const reports = await Promise.all(rows.slice(0, PAGE).map(async (r) => ({ number: r.id, report: JSON.parse(String(await gunzip(r.data))) as unknown })));
    const body = await gzip(JSON.stringify({ reports, more: rows.length > PAGE }));
    res.writeHead(200, { 'content-type': MIME['.json']!, 'content-encoding': 'gzip', 'cache-control': 'no-store', 'content-length': body.length });
    res.end(body);
  }

  private blobOf(file: string): Blob | null {
    let st: fs.Stats | null = null;
    try { st = fs.statSync(file); } catch {}
    if (!st?.isFile()) return null;
    const cached = this.staticCache.get(file);
    if (cached && cached.mtimeMs === st.mtimeMs) return cached.blob;
    const ext = path.extname(file).toLowerCase();
    const raw = fs.readFileSync(file);
    const blob: Blob = { raw, gz: COMPRESSIBLE.has(ext) && raw.length > 512 ? zlib.gzipSync(raw, { level: 6 }) : null, etag: etagOf(raw), type: MIME[ext] ?? 'application/octet-stream' };
    if (raw.length < 5 * 1024 * 1024) {
      this.staticCache.set(file, { mtimeMs: st.mtimeMs, blob });
      if (this.staticCache.size > 500) this.staticCache.delete(this.staticCache.keys().next().value as string);
    }
    return blob;
  }

  private serveStatic(req: IncomingMessage, res: ServerResponse, pathname: string): void {
    const root = path.resolve(this.cfg.webDist);
    const rel = pathname.replace(/^\/+/, '');
    const file = path.resolve(root, rel);
    if (file !== root && !file.startsWith(root + path.sep)) { res.writeHead(403); return void res.end(); }
    const blob = this.blobOf(file);
    if (blob) {
      const hashed = /\/assets\//.test(pathname) || /[.-][A-Za-z0-9_-]{8,}\.(js|css|woff2?)$/.test(pathname);
      return this.send(req, res, blob, hashed ? 'public, max-age=31536000, immutable' : 'public, max-age=300');
    }
    if (path.extname(rel) && path.extname(rel) !== '.html') { res.writeHead(404, { 'content-type': 'text/plain' }); return void res.end('Not found'); }
    const index = path.join(root, 'index.html');
    let ist: fs.Stats;
    try { ist = fs.statSync(index); } catch {
      res.writeHead(404, { 'content-type': 'text/plain' });
      return void res.end('Web app not built (apps/web/dist/index.html missing). Run: npm run build -w @commandery/web');
    }
    if (!this.indexCache || this.indexCache.mtimeMs !== ist.mtimeMs) {
      const raw = fs.readFileSync(index);
      this.indexCache = { mtimeMs: ist.mtimeMs, blob: { raw, gz: raw.length > 512 ? zlib.gzipSync(raw) : null, etag: etagOf(raw), type: MIME['.html']! } };
    }
    this.send(req, res, this.indexCache.blob, 'no-cache');
  }

  private send(req: IncomingMessage, res: ServerResponse, blob: Blob, cacheControl: string): void {
    const headers: Record<string, string | number> = { 'content-type': blob.type, etag: blob.etag, 'cache-control': cacheControl, vary: 'Accept-Encoding' };
    if (req.headers['if-none-match'] === blob.etag) {
      res.writeHead(304, headers);
      return void res.end();
    }
    const wantsGzip = blob.gz !== null && /\bgzip\b/.test(String(req.headers['accept-encoding'] ?? ''));
    const body = wantsGzip ? blob.gz! : blob.raw;
    if (wantsGzip) headers['content-encoding'] = 'gzip';
    headers['content-length'] = body.length;
    res.writeHead(200, headers);
    res.end(req.method === 'HEAD' ? undefined : body);
  }
}
