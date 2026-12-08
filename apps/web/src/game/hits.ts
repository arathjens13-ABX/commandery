// Reading "who hurt whom" out of a view update, so the table can show each hit as its own beat:
// a streak from the source to the target, an impact, and the life total draining.
// The engine has no structured damage events yet, so this reads the public log lines it already writes
// ("X deals 3 damage to Y", "Combat damage: X deals 3 to Y; ...", "Y loses 2 life", "Y gains 3 life
// (lifelink from X)"), then adds a sourceless beat for any life or damage change the log did not explain
// (manual life changes, paying life, prevention that the log does not spell out ...).
import type { GameView, LogEntry, ObjectId, PlayerId } from '@commandery/shared';
import { damageDeltas } from './motion';

/** Where a hit comes from: an object id ([[oN]] in the log), or only a name (a resolved spell is logged by name). */
export type HitSource = { kind: 'object'; id: ObjectId } | { kind: 'name'; name: string };
export type HitTarget = { kind: 'player'; id: PlayerId } | { kind: 'object'; id: ObjectId };

export interface Hit {
  /** damage: dealt by a source; loss / gain: life changes without damage. */
  kind: 'damage' | 'loss' | 'gain';
  amount: number;
  to: HitTarget;
  src?: HitSource;
  combat?: boolean;
  /** Life change the beat shows on a player's total (negative for loss). 0 = no change to show (e.g. infect). */
  life: number;
}

const REF = /^\[\[(o\d+)\]\]$/;

function who(text: string, players: Map<string, PlayerId>): HitTarget | { kind: 'name'; name: string } {
  const t = text.trim();
  const m = REF.exec(t);
  if (m) return { kind: 'object', id: m[1]! };
  const p = players.get(t);
  if (p) return { kind: 'player', id: p };
  return { kind: 'name', name: t };
}

function asSource(w: ReturnType<typeof who>): HitSource | undefined {
  if (w.kind === 'object') return w;
  if (w.kind === 'name') return w;
  return undefined; // a player is never the source of damage in these lines
}

/** The hits one log line describes, in order. Lines that are not about damage or life give []. */
export function hitsFromLine(text: string, players: Map<string, PlayerId>): Hit[] {
  const out: Hit[] = [];
  const combat = /^(?:First-strike combat damage|Combat damage): (.*?)\.(?: Life: .*)?$/.exec(text);
  if (combat) {
    for (const part of combat[1]!.split('; ')) {
      const m = /^(.+?) deals (\d+) to (.+)$/.exec(part);
      if (!m) continue;
      const to = who(m[3]!, players);
      if (to.kind === 'name') continue;
      const n = Number(m[2]);
      out.push({ kind: 'damage', amount: n, to, src: asSource(who(m[1]!, players)), combat: true, life: to.kind === 'player' ? -n : 0 });
    }
    return out;
  }
  const dmg = /^(.+?) deals (\d+) damage to (.+?)\.$/.exec(text);
  if (dmg) {
    const to = who(dmg[3]!, players);
    if (to.kind === 'name') return out;
    const n = Number(dmg[2]);
    out.push({ kind: 'damage', amount: n, to, src: asSource(who(dmg[1]!, players)), life: to.kind === 'player' ? -n : 0 });
    return out;
  }
  const gain = /^(.+?) gains (\d+) life(?: \(lifelink from (.+?)\))?\.$/.exec(text);
  if (gain) {
    const to = who(gain[1]!, players);
    if (to.kind !== 'player') return out;
    const n = Number(gain[2]);
    out.push({ kind: 'gain', amount: n, to, src: gain[3] ? asSource(who(gain[3], players)) : undefined, life: n });
    return out;
  }
  const loss = /^(.+?) loses (\d+) life\b/.exec(text);
  if (loss) {
    const to = who(loss[1]!, players);
    if (to.kind !== 'player') return out;
    const n = Number(loss[2]);
    out.push({ kind: 'loss', amount: n, to, life: -n });
  }
  return out;
}

/**
 * Every hit between two views, in log order, plus sourceless beats for changes the log does not explain.
 * `sinceSeq` is the last log seq already shown.
 */
export function hitsBetween(prev: GameView | null, next: GameView, sinceSeq: number): Hit[] {
  if (!prev || prev.gameId !== next.gameId) return [];
  const players = new Map(next.players.map((p) => [p.name, p.id] as [string, PlayerId]));
  const fresh: LogEntry[] = next.log.filter((e) => e.seq > sinceSeq && (e.kind === 'game' || e.kind === 'action' || e.kind === 'manual'));
  const hits: Hit[] = [];
  for (const e of fresh) hits.push(...hitsFromLine(e.text, players));

  // life: does the log add up to what actually happened? If not, keep the beats but let one
  // sourceless beat carry the real change, so the total never drains to a wrong number.
  for (const p of next.players) {
    const before = prev.players.find((x) => x.id === p.id)?.life;
    if (before === undefined) continue;
    const actual = p.life - before;
    const mine = hits.filter((h) => h.to.kind === 'player' && h.to.id === p.id);
    const told = mine.reduce((s, h) => s + h.life, 0);
    if (told === actual) continue;
    for (const h of mine) h.life = 0;
    if (actual !== 0) hits.push({ kind: actual < 0 ? 'loss' : 'gain', amount: Math.abs(actual), to: { kind: 'player', id: p.id }, life: actual });
  }

  // creature damage the log did not mention (fights, manual damage ...)
  const dd = damageDeltas(prev, next);
  for (const [id, n] of Object.entries(dd)) {
    const told = hits.filter((h) => h.to.kind === 'object' && h.to.id === id).reduce((s, h) => s + h.amount, 0);
    if (n > told) hits.push({ kind: 'damage', amount: n - told, to: { kind: 'object', id }, life: 0 });
  }
  return hits;
}

/** How long to wait between beats: slower when there are only a few, quicker when a big combat queues many. */
export function beatGap(queued: number): number {
  if (queued <= 2) return 380;
  if (queued <= 6) return 260;
  return 150;
}

/** More than this many beats waiting means the table is far behind (bots play fast): skip the oldest. */
export const MAX_QUEUE = 14;
