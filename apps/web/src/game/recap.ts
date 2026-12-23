// Where "since your last move" starts in the game log, plus view diffs for brief highlights.
import type { GameView, LogEntry, ObjectId, PlayerId } from '@commandery/shared';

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
