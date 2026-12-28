import type { GameView, LogEntry, PlayerId, StackItemView } from '@commandery/shared';

export interface Band {
  lo: number;
  hi: number;
  text: string;
}

export interface Roll {
  seq: number;
  player: PlayerId | null;
  name: string;
  kind: 'dice' | 'coin';
  sides: number;
  dice: number[];
  /** Pixie Guide */
  dropped: number[];
  mod: number;
  total: number;
  /** Coin flips */
  coin?: { face?: 'heads' | 'tails'; won?: boolean; forName?: string };
  source?: string;
  bands?: Band[];
}

const ROLL = /^(.+?) rolls (?:a d(\d+)|(\d+)d(\d+)): (\d+(?: [+-] \d+)*)(?: \(ignoring ([\d, ]+)\))?((?: [+-] \d+)?)(?: = (-?\d+))?\.$/;
const COIN_FACE = /^(.+?) flips a coin: (heads|tails)\.$/;
const COIN_WIN = /^(.+?) flips a coin(?: for (.+?))? and (wins|loses) the flip\.$/;

export function rollFromLine(e: Pick<LogEntry, 'seq' | 'text'>, players: Map<string, PlayerId>): Roll | null {
  const t = e.text.trim();
  const m = ROLL.exec(t);
  if (m) {
    const name = m[1]!;
    const sides = Number(m[2] ?? m[4]);
    const dropped = m[6] ? m[6].split(',').map((x) => Number(x.trim())).filter((n) => n > 0) : [];
    const count = Math.max(1, (m[3] ? Number(m[3]) : 1) - dropped.length);
    const terms = `${m[5]}${m[7] ?? ''}`.match(/[+-]?\s*\d+/g)!.map((x) => Number(x.replace(/\s/g, '')));
    const dice = terms.slice(0, count).map(Math.abs);
    const mod = terms.slice(count).reduce((a, b) => a + b, 0);
    const total = m[8] !== undefined ? Number(m[8]) : dice.reduce((a, b) => a + b, 0) + mod;
    if (!dice.length || !sides) return null;
    return { seq: e.seq, player: players.get(name) ?? null, name, kind: 'dice', sides, dice, dropped, mod, total };
  }
  const f = COIN_FACE.exec(t);
  if (f) return { seq: e.seq, player: players.get(f[1]!) ?? null, name: f[1]!, kind: 'coin', sides: 2, dice: [], dropped: [], mod: 0, total: 0, coin: { face: f[2] as 'heads' | 'tails' } };
  const w = COIN_WIN.exec(t);
  if (w) return { seq: e.seq, player: players.get(w[1]!) ?? null, name: w[1]!, kind: 'coin', sides: 2, dice: [], dropped: [], mod: 0, total: 0, coin: { won: w[3] === 'wins', forName: w[2] } };
  return null;
}

const TRIGGER = /^\[\[(o\d+)\]\] triggers: (.*)$/s;
const BAND = /(\d+)(?:\s*[—–-]\s*(\d+)|(\+))?\s*\|\s*([^|\n]+?)(?=\s+\d+(?:\s*[—–-]\s*\d+|\+)?\s*\||\n|$)/g;

/** A card's results table */
export function bandsFromText(text: string | undefined): Band[] {
  if (!text || !text.includes('|')) return [];
  const out: Band[] = [];
  for (const m of text.matchAll(BAND)) {
    const lo = Number(m[1]);
    const hi = m[3] ? Infinity : m[2] ? Number(m[2]) : lo;
    out.push({ lo, hi, text: m[4]!.trim() });
  }
  return out.length >= 2 ? out : [];
}

/** The band a total lands in. */
export function bandFor(bands: Band[] | undefined, total: number): number {
  return bands ? bands.findIndex((b) => total >= b.lo && total <= b.hi) : -1;
}

export function rollsBetween(prev: GameView | null, next: GameView, since?: number): Roll[] {
  if (!prev || prev.gameId !== next.gameId) return [];
  const last = since ?? prev.log.reduce((m, e) => Math.max(m, e.seq), 0);
  const fresh = next.log.filter((e) => e.seq > last && e.kind !== 'chat' && e.kind !== 'private');
  if (!fresh.length) return [];
  const players = new Map(next.players.map((p) => [p.name, p.id] as [string, PlayerId]));
  const left = prev.stack.filter((s) => !next.stack.some((t) => t.id === s.id));
  const out: Roll[] = [];
  let trig: { name: string; text: string } | undefined;
  for (const e of fresh) {
    const t = TRIGGER.exec(e.text);
    if (t) {
      trig = { name: next.objects[t[1]!]?.name ?? prev.objects[t[1]!]?.name ?? '', text: t[2]! };
      continue;
    }
    const r = rollFromLine(e, players);
    if (!r) continue;
    if (!left.length && trig?.name && e.kind !== 'manual') {
      r.source = trig.name;
      const bands = r.kind === 'dice' ? bandsFromText(trig.text) : [];
      if (bands.length) r.bands = bands;
      out.push(r);
      continue;
    }
    const src: StackItemView | undefined = [...left].reverse().find((s) => s.controller === r.player) ?? left.at(-1) ?? (e.kind === 'manual' ? undefined : next.stack.at(-1));
    if (src && e.kind !== 'manual') {
      r.source = src.name;
      if (r.kind === 'dice') {
        const bands = bandsFromText(src.text);
        if (bands.length) r.bands = bands;
      }
    }
    out.push(r);
  }
  return out;
}
