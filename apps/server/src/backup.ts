import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { createRequire } from 'node:module';
import { pipeline } from 'node:stream/promises';
import type { DatabaseSync } from 'node:sqlite';
import type { Logger } from './util.js';

const require_ = createRequire(import.meta.url);
const sqlite = require_('node:sqlite') as typeof import('node:sqlite') & {
  backup?: (src: DatabaseSync, dest: string) => Promise<number>;
};

/** Finished backups are gzipped; a plain .db is one that has not been compressed yet (written on shutdown, or by an older version). */
const NAME_RE = /^commandery-(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)Z\.db(\.gz)?$/;
/** Besides the newest `keep`: the last one of each day for a week, and of each week for four weeks. */
const KEEP_DAYS = 7;
const KEEP_WEEKS = 4;
const DAY = 86_400_000;

export interface BackupResult { file: string; bytes: number; pruned: number }

/** Timestamped file name, sortable lexicographically. */
export function backupName(now = new Date()): string {
  return `commandery-${now.toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z')}.db`;
}

function backupTime(name: string): number | null {
  const m = NAME_RE.exec(name);
  return m ? Date.UTC(+m[1]!, +m[2]! - 1, +m[3]!, +m[4]!, +m[5]!, +m[6]!) : null;
}

/** The backups to delete, out of any list of file names. Other files are never named. */
export function backupsToDrop(names: string[], keep: number, now = Date.now()): string[] {
  const all = names.flatMap((name) => { const at = backupTime(name); return at === null ? [] : [{ name, at }]; }).sort((a, b) => b.at - a.at || (a.name < b.name ? 1 : -1));
  const stay = new Set(all.slice(0, Math.max(1, keep)).map((b) => b.name));
  const newestPer = (ms: number, maxAge: number) => {
    const seen = new Set<number>();
    for (const b of all) {
      const slot = Math.floor(b.at / ms);
      if (now - b.at > maxAge || seen.has(slot)) continue;
      seen.add(slot);
      stay.add(b.name);
    }
  };
  newestPer(DAY, KEEP_DAYS * DAY);
  newestPer(7 * DAY, KEEP_WEEKS * 7 * DAY);
  return all.filter((b) => !stay.has(b.name)).map((b) => b.name);
}

/** Replaces a file by its .gz. The .gz appears only once it is complete. */
async function compress(file: string): Promise<string> {
  const tmp = `${file}.gz.tmp`;
  await pipeline(fs.createReadStream(file), zlib.createGzip(), fs.createWriteStream(tmp));
  fs.renameSync(tmp, `${file}.gz`);
  fs.rmSync(file, { force: true });
  return `${file}.gz`;
}

/**
 * Online, consistent snapshot of a live database (safe while the server is writing, WAL mode).
 * Uses node:sqlite `backup()` (Node >= 22.16) and falls back to `VACUUM INTO`. Writes to a .tmp file and renames,
 * so a crash never leaves a half-written file that looks like a backup. Then drops old backups (backupsToDrop) and compresses
 * what is not compressed yet. `quick` leaves compressing to the next run, for a server that is about to be stopped.
 */
export async function backupDatabase(db: DatabaseSync, dir: string, keep: number, now = new Date(), quick = false): Promise<BackupResult> {
  fs.mkdirSync(dir, { recursive: true });
  // left behind by a crash, or by a full disk
  for (const f of fs.readdirSync(dir)) if (/^commandery-.*\.tmp$/.test(f)) fs.rmSync(path.join(dir, f), { force: true });
  let file = path.join(dir, backupName(now));
  const tmp = `${file}.tmp`;
  if (typeof sqlite.backup === 'function') await sqlite.backup(db, tmp);
  else db.exec(`VACUUM INTO '${tmp.replace(/'/g, "''")}'`);
  fs.renameSync(tmp, file);
  const old = backupsToDrop(fs.readdirSync(dir), keep, now.getTime());
  for (const f of old) fs.rmSync(path.join(dir, f), { force: true });
  if (!quick)
    for (const f of fs.readdirSync(dir).filter((x) => NAME_RE.test(x) && x.endsWith('.db'))) {
      const gz = await compress(path.join(dir, f));
      if (path.join(dir, f) === file) file = gz;
    }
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
