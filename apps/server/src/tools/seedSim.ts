// Plays N bot-vs-bot precon games straight through GameRoom (no sockets) and stores them as simulated=1.
//   npm run seed:sim -w @commandery/server -- 300
import { loadConfig } from '../config.js';
import { preconToDeck } from '@commandery/shared';
import { CardStore } from '../cards/store.js';
import { loadEngine } from '../engine/adapter.js';
import { Db } from '../db.js';
import { GameRoom, type RoomSeat } from '../gameRoom.js';
import { consoleLogger, errMsg, pick, rint, shuffle, silentLogger } from '../util.js';

export interface SeedOptions { games: number; maxInputs?: number; quiet?: boolean }

export async function seedSim(opts: SeedOptions, cfgOverrides = {}): Promise<{ finished: number; discarded: number; failed: number }> {
  const cfg = loadConfig(process.env, cfgOverrides);
  const log = opts.quiet ? silentLogger : consoleLogger;
  const store = await CardStore.load(cfg.dataDir, log);
  const adapter = await loadEngine(cfg, store, log);
  const db = new Db(cfg.dbPath);
  return seedWith({ cfg, store, adapter, db, log }, opts);
}

export async function seedWith(
  ctx: { cfg: ReturnType<typeof loadConfig>; store: CardStore; adapter: Awaited<ReturnType<typeof loadEngine>>; db: Db; log: typeof consoleLogger },
  opts: SeedOptions,
): Promise<{ finished: number; discarded: number; failed: number }> {
  const { cfg, store, adapter, db, log } = ctx;
  const pool = store.botPrecons();
  if (pool.length < 2) throw new Error('Need at least 2 precon decks to simulate games.');
  const bracketOf = new Map<string, number>();
  const brk = (id: string) => {
    let b = bracketOf.get(id);
    if (b === undefined) {
      b = store.validate(preconToDeck(store.precon(id)!, 'commander')!).bracket.bracket;
      bracketOf.set(id, b);
    }
    return b;
  };
  const cap = opts.maxInputs ?? (adapter.name === 'mock' ? 40 : 8000);
  let finished = 0, discarded = 0, failed = 0;
  const deps = {
    cfg, adapter, db, store, log: silentLogger,
    send: () => {}, isOnline: () => false, onChange: () => {}, onFinished: () => {},
  };
  for (let i = 0; i < opts.games; i++) {
    const pod = rint(2, 4);
    const picks = shuffle(pool).slice(0, pod);
    const seats: RoomSeat[] = picks.map((p, k) => ({ id: `bot${k + 1}`, name: `Bot ${k + 1}`, bot: true, deck: preconToDeck(p, 'commander')!, preconId: p.id }));
    const bracket = Math.max(...picks.map((p) => brk(p.id)));
    try {
      const room = GameRoom.create(deps, { format: 'commander', rated: false, bracket: bracket as 1 | 2 | 3 | 4 | 5, seats, source: 'sim', simulated: true });
      const out = room.runSync(cap, adapter.name === 'mock');
      if (out === 'finished') finished++; else discarded++;
    } catch (e) {
      failed++;
      log.warn(`sim game ${i + 1} failed: ${errMsg(e)}`);
    }
    if (!opts.quiet && (i + 1) % 25 === 0) log.info(`seed:sim ${i + 1}/${opts.games} (finished ${finished}, discarded ${discarded}, failed ${failed})`);
  }
  void pick;
  if (!opts.quiet) log.info(`seed:sim done: finished ${finished}, discarded ${discarded}, failed ${failed} (engine=${adapter.name}, db=${cfg.dbPath})`);
  return { finished, discarded, failed };
}

const isMain = /seedSim\.(ts|js)$/.test(process.argv[1] ?? '');
if (isMain) {
  const n = Number(process.argv[2] ?? 300);
  seedSim({ games: Number.isFinite(n) && n > 0 ? n : 300 })
    .then((r) => process.exit(r.failed > 0 && r.finished === 0 ? 1 : 0))
    .catch((e) => { consoleLogger.error('seed:sim failed', e); process.exit(1); });
}
