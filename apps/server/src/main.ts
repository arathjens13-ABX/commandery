import { createServer } from './server.js';
import { consoleLogger } from './util.js';
import { runtime } from './http.js';
import { backupDatabase, startBackups } from './backup.js';

/** Hub internals main.ts needs for the restart notice (kept structural so hub.ts stays untouched). */
type NoticeTarget = { clients?: Set<{ send(m: unknown): void }> };

async function main(): Promise<void> {
  const srv = await createServer();
  const { cfg } = srv;
  consoleLogger.info(`config: publicOrigin=${cfg.publicOrigin ?? '-'} allowedOrigins=[${cfg.allowedOrigins.join(', ')}] trustProxy=${JSON.stringify(cfg.trustProxy)} dev=${cfg.dev}`);
  if (!cfg.dev && !cfg.allowedOrigins.length) {
    consoleLogger.warn('ALLOWED_ORIGINS / PUBLIC_ORIGIN not set: only same-host WebSocket origins are accepted (fine behind a proxy that preserves Host).');
  }
  const stopBackups = cfg.dbPath === ':memory:' ? () => {} : startBackups(
    srv.db.raw, { dir: cfg.backupDir, everyMs: cfg.backupEveryMs, keep: cfg.backupKeep }, consoleLogger,
    (r) => { runtime.lastBackupAt = Date.now(); runtime.lastBackupFile = r.file; },
  );

  let stopping = false;
  const stop = (sig: string) => {
    if (stopping) return;
    stopping = true;
    runtime.draining = true;
    consoleLogger.info(`${sig} received: draining (notify players, save game inputs, close)`);
    stopBackups();
    // Hard stop well inside typical orchestrator kill timeouts (Fly 5 s default; deploy/fly sets 30 s).
    const t = setTimeout(() => process.exit(1), cfg.shutdownNoticeMs + 10_000);
    t.unref();
    try {
      const text = 'The server is restarting for an update. Running games are saved and go on where they were in a minute or two.';
      const msg = { t: 'chat', room: 'lobby', from: 'System', text, ts: Date.now(), system: true };
      for (const c of (srv.hub as unknown as NoticeTarget).clients ?? []) c.send(msg);
    } catch (e) { consoleLogger.warn('restart notice failed', e); }
    setTimeout(async () => {
      // A final snapshot on every stop means each deploy/restart leaves a pre-upgrade backup behind.
      if (cfg.dbPath !== ':memory:' && cfg.backupEveryMs > 0) {
        try {
          const r = await backupDatabase(srv.db.raw, cfg.backupDir, cfg.backupKeep, new Date(), true);
          consoleLogger.info(`final backup written: ${r.file}`);
        } catch (e) { consoleLogger.warn('final backup failed', e instanceof Error ? e.message : String(e)); }
      }
      srv.close().then(() => process.exit(0), () => process.exit(1));
    }, Math.max(0, cfg.shutdownNoticeMs));
  };
  process.on('SIGINT', () => stop('SIGINT'));
  process.on('SIGTERM', () => stop('SIGTERM'));
}

process.on('unhandledRejection', (e) => consoleLogger.error('unhandledRejection', e));
process.on('uncaughtException', (e) => consoleLogger.error('uncaughtException', e));
main().catch((e) => {
  consoleLogger.error('fatal', e);
  process.exit(1);
});
