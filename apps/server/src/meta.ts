import { slugify, type FormatId, type MetaGames, type MetaStats, type UsageRow } from '@commandery/shared';
import type { Db, StoredSeat } from './db.js';
import type { CardStore } from './cards/store.js';

const BASICS = new Set(['plains', 'island', 'swamp', 'mountain', 'forest', 'wastes']);
const isBasic = (n: string): boolean => BASICS.has(n.toLowerCase()) || /^snow-covered (plains|island|swamp|mountain|forest|wastes)$/i.test(n);

interface Agg { name: string; games: number; wins: number; exp: number }
const bump = (m: Map<string, Agg>, key: string, name: string, win: boolean, exp: number) => {
  let a = m.get(key);
  if (!a) m.set(key, (a = { name, games: 0, wins: 0, exp: 0 }));
  a.games++;
  if (win) a.wins++;
  a.exp += exp;
};
const r2 = (n: number) => Math.round(n * 100) / 100;

export function periodRange(period: string): { from: number | null; to: number | null } | null {
  if (period === 'all') return { from: null, to: null };
  const m = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(period);
  if (!m) return null;
  const y = Number(m[1]), mo = Number(m[2]);
  return { from: Date.UTC(y, mo - 1, 1), to: Date.UTC(y, mo, 1) };
}

/** PLAN §5.4 tiers: Bayesian win rate (prior = expected, weight 20) x ln(1+games), percentile cuts 5/15/30/30/rest. */
export function assignTiers(rows: (UsageRow & { _exp: number })[]): void {
  const eligible = rows.filter((r) => r.games >= 10);
  const scored = eligible
    .map((r) => {
      const prior = r._exp / 100;
      const bayes = (r.wins + 20 * prior) / (r.games + 20);
      return { r, score: bayes * Math.log(1 + r.games) };
    })
    .sort((a, b) => b.score - a.score);
  const n = scored.length;
  const cuts = [0.05, 0.2, 0.5, 0.8].map((f) => Math.ceil(f * n));
  scored.forEach((s, i) => {
    s.r.tier = i < cuts[0]! ? 'S' : i < cuts[1]! ? 'A' : i < cuts[2]! ? 'B' : i < cuts[3]! ? 'C' : 'D';
  });
}

export function computeMeta(db: Db, store: CardStore, format: FormatId, period: string, bracket: number | null, games: MetaGames = 'people'): MetaStats {
  const range = periodRange(period) ?? { from: null, to: null };
  const cmd = new Map<string, Agg>();
  const cards = new Map<string, Agg>();
  const ids = new Map<string, Agg>();
  let totalGames = 0;
  let totalDecks = 0;
  let simulated = false;
  for (const g of db.finishedGames(format, range.from, range.to, bracket, games === 'bots')) {
    totalGames++;
    const seats = JSON.parse(g.seats) as StoredSeat[];
    if (g.simulated) simulated = true;
    const exp = 1 / Math.max(2, seats.length);
    for (const s of seats) {
      totalDecks++;
      const win = s.id === g.winner;
      const cnames = store.commanderNames({ ...s.deck, format: s.deck.format }).slice().sort();
      bump(cmd, cnames.join(' + '), cnames.join(' + '), win, exp);
      bump(ids, store.identityOf(s.deck.commanders), store.identityOf(s.deck.commanders), win, exp);
      const seen = new Set<string>();
      for (const c of s.deck.cards) {
        if (c.count <= 0) continue;
        const canon = store.lookup(c.name)?.name ?? c.name;
        if (isBasic(canon) || seen.has(canon)) continue;
        seen.add(canon);
        bump(cards, canon, canon, win, exp);
      }
    }
  }
  const toRows = (m: Map<string, Agg>, limit: number): (UsageRow & { _exp: number })[] =>
    [...m.values()]
      .sort((a, b) => b.games - a.games || a.name.localeCompare(b.name))
      .slice(0, limit)
      .map((a) => {
        const winPct = (a.wins / a.games) * 100;
        const expPct = (a.exp / a.games) * 100;
        return {
          name: a.name, cardId: slugify(a.name), games: a.games, usagePct: r2(totalDecks ? (a.games / totalDecks) * 100 : 0),
          wins: a.wins, winPct: r2(winPct), winDeltaPts: r2(winPct - expPct), _exp: expPct,
        };
      });
  const commanders = toRows(cmd, 300);
  assignTiers(commanders);
  const cardRows = toRows(cards, 500);
  const strip = <T extends { _exp: number }>(r: T): Omit<T, '_exp'> => {
    const { _exp, ...rest } = r;
    void _exp;
    return rest;
  };
  return {
    format, period, bracket, games, totalGames, totalDecks,
    commanders: commanders.map(strip) as UsageRow[],
    cards: cardRows.map(strip) as UsageRow[],
    colorIdentities: [...ids.values()]
      .sort((a, b) => b.games - a.games)
      .map((a) => ({ identity: a.name, usagePct: r2(totalDecks ? (a.games / totalDecks) * 100 : 0), winPct: r2((a.wins / a.games) * 100) })),
    generatedAt: new Date().toISOString(),
    simulated,
  };
}

export class MetaService {
  private cache = new Map<string, { at: number; stats: MetaStats }>();
  constructor(private db: Db, private store: CardStore, private ttlMs: number) {}
  get(format: FormatId, period: string, bracket: number | null, games: MetaGames): MetaStats {
    const key = `${format}|${period}|${bracket}|${games}`;
    const hit = this.cache.get(key);
    if (hit && Date.now() - hit.at < this.ttlMs) return hit.stats;
    const stats = computeMeta(this.db, this.store, format, period, bracket, games);
    this.cache.set(key, { at: Date.now(), stats });
    if (this.cache.size > 200) this.cache.delete(this.cache.keys().next().value as string);
    return stats;
  }
  clear(): void { this.cache.clear(); }
}
