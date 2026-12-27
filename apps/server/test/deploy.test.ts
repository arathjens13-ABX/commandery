import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { loadConfig, parsePublicOrigin } from '../src/config.js';
import { originAllowed } from '../src/server.js';
import zlib from 'node:zlib';
import { spawnSync } from 'node:child_process';
import { backupDatabase, backupName, backupsToDrop } from '../src/backup.js';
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
    expect(cfg.backupKeep).toBe(4);
  });
});

describe('online backups', () => {
  it('writes consistent compressed snapshots, also of one left plain at shutdown, and cleans up after a crash', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cmdry-bk-'));
    const db = new Db(path.join(dir, 'live.db'));
    db.raw.exec("INSERT INTO users(id,name,name_lower,registered,created_at,last_seen) VALUES ('u1','Ann','ann',1,1,1)");
    const out = path.join(dir, 'backups');
    const at = (s: number) => new Date(Date.UTC(2026, 0, 1, 0, 0, s));
    await backupDatabase(db.raw, out, 2, at(0));
    expect((await backupDatabase(db.raw, out, 2, at(1), true)).file).toBe(path.join(out, backupName(at(1))));
    expect(fs.readdirSync(out).sort()).toEqual([`${backupName(at(0))}.gz`, backupName(at(1))]);
    fs.writeFileSync(path.join(out, `${backupName(at(1))}.gz.tmp`), 'half');
    fs.writeFileSync(path.join(out, 'notes.txt'), 'mine');
    const last = await backupDatabase(db.raw, out, 2, at(2));
    expect(last).toMatchObject({ file: path.join(out, `${backupName(at(2))}.gz`), pruned: 1 });
    expect(fs.readdirSync(out).sort()).toEqual([`${backupName(at(1))}.gz`, `${backupName(at(2))}.gz`, 'notes.txt']);
    db.close();

    // restore it the way the container does
    const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite') as typeof import('node:sqlite');
    const live = path.join(dir, 'live.db');
    const boot = (from: string) => spawnSync('sh', [path.resolve(import.meta.dirname, '../../../deploy/docker-entrypoint.sh'), 'true'], { env: { ...process.env, DB_PATH: live, RESTORE_FROM: from, PATH: `${dir}/bin:${process.env.PATH}` }, encoding: 'utf8' });
    fs.mkdirSync(path.join(dir, 'bin'));
    for (const tool of ['setpriv', 'chown']) fs.writeFileSync(path.join(dir, 'bin', tool), '#!/bin/sh\n', { mode: 0o755 }); // the test may run as root
    fs.writeFileSync(path.join(out, 'broken.db.gz'), 'not gzip');
    const before = fs.readFileSync(live);
    expect(boot(path.join(out, 'broken.db.gz')).status).not.toBe(0);
    expect(fs.readFileSync(live).equals(before)).toBe(true);
    fs.writeFileSync(live, 'garbage');
    const r = boot(path.join(out, backupName(at(1)))); // its name before it was compressed
    expect(r.stderr).toContain('database replaced');
    expect(fs.readFileSync(live).equals(zlib.gunzipSync(fs.readFileSync(path.join(out, `${backupName(at(1))}.gz`))))).toBe(true);
    const copy = new DatabaseSync(live);
    expect((copy.prepare('SELECT name FROM users').get() as any).name).toBe('Ann');
    expect((copy.prepare('PRAGMA integrity_check').get() as any).integrity_check).toBe('ok');
    copy.close();
    expect(boot(path.join(out, `${backupName(at(1))}.gz`)).stderr).toContain('already restored');
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('thins them: the newest few, one a day for a week, one a week for four weeks', () => {
    const now = Date.UTC(2026, 11, 25, 13);
    const every6h = Array.from({ length: 4 * 90 }, (_, i) => `${backupName(new Date(now - i * 6 * 3600_000))}${i % 3 ? '.gz' : ''}`);
    const drop = new Set(backupsToDrop([...every6h, 'commandery.db', 'x.tmp'], 4, now));
    const age = every6h.flatMap((f, i) => (drop.has(f) ? [] : [i / 4]));
    expect(age.slice(0, 4)).toEqual([0, 0.25, 0.5, 0.75]);
    expect(age.length).toBeLessThanOrEqual(15);
    expect(age.at(-1)).toBeGreaterThan(20);
    for (let day = 0; day < 7; day++) expect(age.some((a) => a >= day && a <= day + 1), `day ${day}`).toBe(true);
    expect(drop.size + age.length).toBe(every6h.length);
    // thinning again right away, or after months without a run, keeps the newest
    expect(backupsToDrop(every6h.filter((f) => !drop.has(f)), 4, now)).toEqual([]);
    expect(backupsToDrop(every6h, 4, now + 300 * 86_400_000)).toHaveLength(every6h.length - 4);
  });
});

describe('/health', () => {
  it('reports version, commit and draining state', async () => {
    const srv = await startServer({ buildSha: 'abc123' });
    const j = await (await fetch(`${srv.url}/health`)).json() as any;
    expect(j.ok).toBe(true);
    expect(j.version).toBeTruthy();
    expect(j.commit).toBe('abc123');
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
