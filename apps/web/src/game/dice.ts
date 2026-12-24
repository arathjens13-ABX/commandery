// Dice rolls and coin flips between two views, for the big number slam (DiceFx.tsx). Read from the log lines the
// engine writes ("Alice rolls a d20: 14.", "Alice rolls 2d20: 16 (ignoring 7) = 16.", "Bob flips a coin: heads.",
// "Bob flips a coin and wins the flip."), with the card it was for taken from the spell or ability that just left
// the stack, and that card's results table ("1—9 | Draw a card.") when it has one.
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
  /** The dice that count, in the order rolled. */
  dice: number[];
  /** Dice a card said to ignore (Pixie Guide and the like). */
  dropped: number[];
  mod: number;
  total: number;
  /** Coin flips: the face, or whether the flip was won. */
  coin?: { face?: 'heads' | 'tails'; won?: boolean; forName?: string };
  /** The card the roll was for, when it came from a spell or ability. */
  source?: string;
  bands?: Band[];
}

const ROLL = /^(.+?) rolls (?:a d(\d+)|(\d+)d(\d+)): (\d+(?: [+-] \d+)*)(?: \(ignoring ([\d, ]+)\))?((?: [+-] \d+)?)(?: = (-?\d+))?\.$/;
const COIN_FACE = /^(.+?) flips a coin: (heads|tails)\.$/;
const COIN_WIN = /^(.+?) flips a coin(?: for (.+?))? and (wins|loses) the flip\.$/;

/** One log line as a roll, or null. */
export function rollFromLine(e: Pick<LogEntry, 'seq' | 'text'>, players: Map<string, PlayerId>): Roll | null {
  const t = e.text.trim();
  const m = ROLL.exec(t);
  if (m) {
    const name = m[1]!;
    const sides = Number(m[2] ?? m[4]);
    const dropped = m[6] ? m[6].split(',').map((x) => Number(x.trim())).filter((n) => n > 0) : [];
    // "9 + 1": the dice come first, then the modifier (written the same way): the count says which is which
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

/** A card's results table: "1—9 | Draw a card." lines (or the same run together on one line). */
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

/** Rolls and flips that happened between two views, in log order. */
export function rollsBetween(prev: GameView | null, next: GameView, since?: number): Roll[] {
  if (!prev || prev.gameId !== next.gameId) return [];
  const last = since ?? prev.log.reduce((m, e) => Math.max(m, e.seq), 0);
  const fresh = next.log.filter((e) => e.seq > last && e.kind !== 'chat' && e.kind !== 'private');
  if (!fresh.length) return [];
  const players = new Map(next.players.map((p) => [p.name, p.id] as [string, PlayerId]));
  const left = prev.stack.filter((s) => !next.stack.some((t) => t.id === s.id));
  const out: Roll[] = [];
  // a trigger that went on the stack and resolved within this update never shows on the stack: its
  // "[[o12]] triggers: ..." line names the card and holds the text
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
    // the spell or ability it was for: what left the stack (the roller's own, if several), else what is resolving now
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
