import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import type { DatabaseSync } from 'node:sqlite';
import type { Logger } from './util.js';

const require_ = createRequire(import.meta.url);
const sqlite = require_('node:sqlite') as typeof import('node:sqlite') & {
  backup?: (src: DatabaseSync, dest: string) => Promise<number>;
};

const NAME_RE = /^commandery-\d{8}T\d{6}Z\.db$/;

export interface BackupResult { file: string; bytes: number; pruned: number }

/** Timestamped file name, sortable lexicographically. */
export function backupName(now = new Date()): string {
  return `commandery-${now.toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z')}.db`;
}

/**
 * Online, consistent snapshot of a live database (safe while the server is writing, WAL mode).
 * Uses node:sqlite `backup()` (Node >= 22.16) and falls back to `VACUUM INTO`. Writes to a .tmp file and renames,
 * so a crash never leaves a half-written file that looks like a backup. Keeps the newest `keep` snapshots.
 */
export async function backupDatabase(db: DatabaseSync, dir: string, keep: number, now = new Date()): Promise<BackupResult> {
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, backupName(now));
  const tmp = `${file}.tmp`;
  fs.rmSync(tmp, { force: true });
  if (typeof sqlite.backup === 'function') await sqlite.backup(db, tmp);
  else db.exec(`VACUUM INTO '${tmp.replace(/'/g, "''")}'`);
  fs.renameSync(tmp, file);
  const all = fs.readdirSync(dir).filter((f) => NAME_RE.test(f)).sort();
  const old = all.slice(0, Math.max(0, all.length - Math.max(1, keep)));
  for (const f of old) fs.rmSync(path.join(dir, f), { force: true });
  return { file, bytes: fs.statSync(file).size, pruned: old.length };
}

/** Starts the periodic backup loop; returns a stop function. First run 30 s after boot, then every `everyMs` (0 = disabled). */
export function startBackups(
  db: DatabaseSync, opts: { dir: string; everyMs: number; keep: number }, log: Logger, onDone?: (r: BackupResult) => void,
): () => void {
  if (opts.everyMs <= 0) { log.info('database backups disabled (BACKUP_EVERY_MS=0)'); return () => {}; }
  let running = false;
  const run = async () => {
    if (running) return;
    running = true;
    try {
      const r = await backupDatabase(db, opts.dir, opts.keep);
      log.info(`database backup written: ${r.file} (${r.bytes} bytes, pruned ${r.pruned})`);
      onDone?.(r);
    } catch (e) {
      log.error('database backup failed', e instanceof Error ? e.message : String(e));
    } finally { running = false; }
  };
  const first = setTimeout(run, Math.min(30_000, opts.everyMs));
  const timer = setInterval(run, opts.everyMs);
  first.unref?.(); timer.unref?.();
  return () => { clearTimeout(first); clearInterval(timer); };
}
