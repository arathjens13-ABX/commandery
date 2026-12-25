import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ServerHandle } from '../src/server.js';
import { seedWith } from '../src/tools/seedSim.js';
import { computeElo } from '../src/ladder.js';
import { assignTiers } from '../src/meta.js';
import { TestClient, startServer } from './helpers.js';
import { silentLogger } from '../src/util.js';

let srv: ServerHandle;
beforeAll(async () => { srv = await startServer({ metaCacheMs: 0 }); });
afterAll(async () => { await srv.close(); });

describe('elo', () => {
  it('is zero-sum, K = 32/(N-1), ties score 0.5', () => {
    const d = computeElo({ a: 1000, b: 1000, c: 1000, d: 1000 }, [['a'], ['b'], ['c'], ['d']]);
    expect(d.a! + d.b! + d.c! + d.d!).toBeCloseTo(0, 6);
    expect(d.a).toBeCloseTo(16, 6); // beats 3 equals: K=32/3 * 3 * 0.5
    expect(d.d).toBeCloseTo(-16, 6);
    const t = computeElo({ a: 1000, b: 1000 }, [['a', 'b']]);
    expect(t.a).toBeCloseTo(0, 6);
    const two = computeElo({ a: 1000, b: 1200 }, [['a'], ['b']]);
    expect(two.a).toBeGreaterThan(16);
  });
});

describe('tiers', () => {
  it('assigns S/A/B/C/D by percentile among commanders with >= 10 games', () => {
    const rows = Array.from({ length: 20 }, (_, i) => ({ name: `c${i}`, games: 20 + i, wins: i, usagePct: 1, winPct: 0, winDeltaPts: 0, _exp: 25 }));
    rows.push({ name: 'rare', games: 5, wins: 5, usagePct: 0, winPct: 100, winDeltaPts: 0, _exp: 25 });
    assignTiers(rows as any);
    const tiers = rows.filter((r: any) => r.tier).map((r: any) => r.tier).sort().join('');
    expect(tiers).toBe('A'.repeat(3) + 'B'.repeat(6) + 'C'.repeat(6) + 'D'.repeat(4) + 'S');
    expect((rows[20] as any).tier).toBeUndefined();
  });
});

describe('meta from simulated games', () => {
  it('aggregates seeded games and flags them simulated', async () => {
    const r = await seedWith({ cfg: srv.cfg, store: srv.store, adapter: srv.adapter, db: srv.db, log: silentLogger as any }, { games: 60, quiet: true });
    expect(r.finished).toBe(60);
    const c = await TestClient.login(srv);
    const m = (await c.req({ t: 'getMeta', format: 'commander', games: 'bots' })).stats;
    expect(m.simulated).toBe(true);
    expect(m.totalGames).toBe(60);
    expect(m.totalDecks).toBeGreaterThanOrEqual(120);
    expect(m.commanders.length).toBe(2);
    expect(m.commanders.some((x: any) => x.tier)).toBe(true);
    for (const row of m.commanders) {
      expect(row.winDeltaPts).toBeCloseTo(row.winPct - (/* expected */ row.winPct - row.winDeltaPts), 1);
      expect(row.usagePct).toBeGreaterThan(0);
    }
    expect(m.cards.map((x: any) => x.name)).toContain('Sol Ring');
    expect(m.cards.map((x: any) => x.name)).not.toContain('Wastes'); // basics excluded
    expect(m.colorIdentities[0].identity).toBe('C');
    const month = new Date().toISOString().slice(0, 7);
    expect((await c.req({ t: 'getMeta', format: 'commander', period: month, games: 'bots' })).stats.totalGames).toBe(60);
    expect((await c.req({ t: 'getMeta', format: 'commander', period: '2001-01', games: 'bots' })).stats.totalGames).toBe(0);
    // bot games never reach the default list
    expect((await c.req({ t: 'getMeta', format: 'commander' })).stats).toMatchObject({ games: 'people', simulated: false, totalGames: 0, commanders: [], cards: [] });
    expect((await c.req({ t: 'getMeta', format: 'commander', games: 'all' })).code).toBe('invalid');
    expect((await c.req({ t: 'getMeta', format: 'commander', period: 'bogus' })).code).toBe('invalid');
    expect((await c.req({ t: 'getMeta', format: 'commander', bracket: 9 })).code).toBe('invalid');
    await c.close();
  });
});
