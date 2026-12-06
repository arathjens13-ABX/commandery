// Event recap ("what happened since your last decision") built from the game log, plus view diffs for brief highlights.
import type { GameView, LogEntry, ObjectId, PlayerId } from '@commandery/shared';
import { plainLog } from './log';
import { classifyLog, friendlyLog } from './logview';

export type RecapKind = 'turn' | 'cast' | 'resolve' | 'attack' | 'damage' | 'death' | 'life' | 'other';

export interface RecapItem {
  seq: number;
  turn: number;
  kind: RecapKind;
  text: string;
  /** Consecutive identical lines collapse into one with a count. */
  count: number;
  /** The line is about me (I did it or it targets me). */
  mine: boolean;
}

const RE_TURN = /^Turn \d+:/;
const RE_CAST = /\b(?:casts?|plays?|activates?|cycles?|triggers?|puts? .* on the stack)\b/i;
const RE_RESOLVE = /\bresolves?\b|\bis created\b|\bcreates?\b|\benters\b|\bis attached\b|\bsearches\b/i;
const RE_ATTACK = /\battacks?\b|\bblocks?\b|\bis blocked\b|\bunblocked\b/i;
const RE_NOISE = /^Auto: |\bdraws? (?:a|\d+) cards?\b|\bshuffles?\b|\bpasses? priority\b|\bkeeps? (?:their|a) hand\b|\bmulligan/i;

export function classifyRecap(plain: string): RecapKind {
  if (RE_TURN.test(plain)) return 'turn';
  const c = classifyLog(plain);
  if (c === 'damage') return 'damage';
  if (c === 'death') return 'death';
  if (c === 'life') return 'life';
  if (RE_ATTACK.test(plain)) return 'attack';
  if (RE_RESOLVE.test(plain)) return 'resolve';
  if (RE_CAST.test(plain)) return 'cast';
  return 'other';
}

/** Recap items for log entries with seq > sinceSeq (oldest first). Chat, private lines and routine noise are dropped. */
export function buildRecap(log: LogEntry[], sinceSeq: number, nameOf: (id: PlayerId) => string, you: PlayerId | null, max = 40): RecapItem[] {
  const out: RecapItem[] = [];
  for (const e of log) {
    if (e.seq <= sinceSeq) continue;
    if (e.kind === 'chat' || e.kind === 'private') continue;
    const plain = friendlyLog(plainLog(e.text, e.refs, nameOf)).trim();
    if (!plain || RE_NOISE.test(plain)) continue;
    const kind = classifyRecap(plain);
    const mine = !!you && (e.player === you || e.text.includes(`[[p:${you}]]`));
    const last = out[out.length - 1];
    if (last && last.text === plain && last.kind !== 'turn') {
      last.count++;
      continue;
    }
    out.push({ seq: e.seq, turn: e.turn, kind, text: plain, count: 1, mine });
  }
  return out.length > max ? out.slice(out.length - max) : out;
}

// ---- window tracking -------------------------------------------------------------------------
export interface RecapMark {
  /** Entries after this seq belong to the recap shown now. */
  shownBase: number;
  /** Log seq at the moment of my most recent decision. */
  latest: number;
  lastId: number | null;
}

export function initMark(maxSeq: number): RecapMark {
  return { shownBase: maxSeq, latest: maxSeq, lastId: null };
}

/** Advance after each view. A new decision of mine closes the previous window; while I wait the window stays open. */
export function advanceMark(m: RecapMark, mineDecisionId: number | null, maxSeq: number): RecapMark {
  if (mineDecisionId != null && mineDecisionId !== m.lastId) return { shownBase: m.latest, latest: maxSeq, lastId: mineDecisionId };
  if (mineDecisionId == null && m.shownBase !== m.latest) return { ...m, shownBase: m.latest };
  return m;
}

// ---- view diff -----------------------------------------------------------------------------
export interface ViewDiff {
  changed: ObjectId[];
  life: Record<PlayerId, number>;
}

/** Permanents that appeared or visibly changed between two views, and per-player life deltas. */
export function diffViews(prev: GameView | null, next: GameView): ViewDiff {
  const changed: ObjectId[] = [];
  const life: Record<PlayerId, number> = {};
  if (!prev || prev.gameId !== next.gameId) return { changed, life };
  for (const p of next.players) {
    const before = prev.players.find((x) => x.id === p.id);
    if (before && before.life !== p.life) life[p.id] = p.life - before.life;
  }
  for (const [id, o] of Object.entries(next.objects)) {
    if (o.zone !== 'battlefield') continue;
    const b = prev.objects[id];
    if (!b || b.zone !== 'battlefield') {
      changed.push(id);
      continue;
    }
    const land = !!o.types?.includes('land');
    if (
      o.power !== b.power ||
      o.toughness !== b.toughness ||
      o.damage !== b.damage ||
      (!land && o.tapped !== b.tapped) ||
      JSON.stringify(o.counters) !== JSON.stringify(b.counters) ||
      JSON.stringify(o.attacking ?? null) !== JSON.stringify(b.attacking ?? null) ||
      (o.attachedTo ?? null) !== (b.attachedTo ?? null) ||
      (o.blocking?.length ?? 0) !== (b.blocking?.length ?? 0)
    )
      changed.push(id);
  }
  return { changed, life };
}

export function maxSeq(log: LogEntry[]): number {
  let m = 0;
  for (const e of log) if (e.seq > m) m = e.seq;
  return m;
}
