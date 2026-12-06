import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { loadConfig, parsePublicOrigin } from '../src/config.js';
import { originAllowed } from '../src/server.js';
import { backupDatabase, backupName } from '../src/backup.js';
import { Db } from '../src/db.js';
import { startServer } from './helpers.js';

describe('deploy config', () => {
  it('PUBLIC_ORIGIN is normalised and allowed for websockets', () => {
    expect(parsePublicOrigin('https://Play.Example.com/some/path')).toBe('https://play.example.com');
    expect(parsePublicOrigin('javascript:alert(1)')).toBeNull();
    expect(parsePublicOrigin('')).toBeNull();
    const cfg = loadConfig({ PUBLIC_ORIGIN: 'https://play.example.com', ALLOWED_ORIGINS: 'https://alt.example.com' } as any);
    expect(cfg.allowedOrigins).toEqual(['https://alt.example.com', 'https://play.example.com']);
    expect(originAllowed('https://play.example.com', 'internal:8080', cfg)).toBe(true);
    expect(originAllowed('https://evil.example.com', 'internal:8080', cfg)).toBe(false);
    expect(originAllowed('http://localhost:5173', 'internal:8080', cfg)).toBe(false); // production is strict
  });
  it('backup defaults live next to the DB', () => {
    const cfg = loadConfig({ DB_PATH: '/data/commandery.db' } as any);
    expect(cfg.backupDir).toBe('/data/backups');
    expect(cfg.backupKeep).toBe(14);
  });
});

describe('online backups', () => {
  it('writes a consistent restorable snapshot and keeps only N', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cmdry-bk-'));
    const db = new Db(path.join(dir, 'live.db'));
    db.raw.exec("INSERT INTO users(id,name,name_lower,registered,created_at,last_seen) VALUES ('u1','Ann','ann',1,1,1)");
    const out = path.join(dir, 'backups');
    for (let i = 0; i < 4; i++) await backupDatabase(db.raw, out, 2, new Date(Date.UTC(2026, 0, 1, 0, 0, i)));
    const files = fs.readdirSync(out).sort();
    expect(files).toEqual([backupName(new Date(Date.UTC(2026, 0, 1, 0, 0, 2))), backupName(new Date(Date.UTC(2026, 0, 1, 0, 0, 3)))]);
    const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite') as typeof import('node:sqlite');
    const copy = new DatabaseSync(path.join(out, files[1]!));
    expect((copy.prepare('SELECT name FROM users').get() as any).name).toBe('Ann');
    expect((copy.prepare('PRAGMA integrity_check').get() as any).integrity_check).toBe('ok');
    copy.close(); db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
});

describe('/health', () => {
  it('reports version and draining state', async () => {
    const srv = await startServer();
    const j = await (await fetch(`${srv.url}/health`)).json() as any;
    expect(j.ok).toBe(true);
    expect(j.version).toBeTruthy();
    expect(j.draining).toBe(false);
    await srv.close();
  });
  it('sends HSTS only when a trusted proxy says https', async () => {
    const srv = await startServer({ trustProxy: 1 });
    const a = await fetch(`${srv.url}/health`, { headers: { 'x-forwarded-proto': 'https' } });
    expect(a.headers.get('strict-transport-security')).toMatch(/max-age/);
    const b = await fetch(`${srv.url}/health`);
    expect(b.headers.get('strict-transport-security')).toBeNull();
    await srv.close();
  });
});
