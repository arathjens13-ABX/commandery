import type { GameView, LogEntry, ObjectId, PlayerId } from '@commandery/shared';
import { damageDeltas } from './motion';

/** Where a hit comes from */
export type HitSource = { kind: 'object'; id: ObjectId } | { kind: 'name'; name: string };
export type HitTarget = { kind: 'player'; id: PlayerId } | { kind: 'object'; id: ObjectId };

export interface Hit {
  kind: 'damage' | 'loss' | 'gain';
  amount: number;
  to: HitTarget;
  src?: HitSource;
  combat?: boolean;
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
  return undefined;
}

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

export function hitsBetween(prev: GameView | null, next: GameView, sinceSeq: number): Hit[] {
  if (!prev || prev.gameId !== next.gameId) return [];
  const players = new Map(next.players.map((p) => [p.name, p.id] as [string, PlayerId]));
  const fresh: LogEntry[] = next.log.filter((e) => e.seq > sinceSeq && (e.kind === 'game' || e.kind === 'action' || e.kind === 'manual'));
  const hits: Hit[] = [];
  for (const e of fresh) hits.push(...hitsFromLine(e.text, players));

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

  const dd = damageDeltas(prev, next);
  for (const [id, n] of Object.entries(dd)) {
    const told = hits.filter((h) => h.to.kind === 'object' && h.to.id === id).reduce((s, h) => s + h.amount, 0);
    if (n > told) hits.push({ kind: 'damage', amount: n - told, to: { kind: 'object', id }, life: 0 });
  }
  return hits;
}

/** How long to wait between beats */
export function beatGap(queued: number): number {
  if (queued <= 2) return 380;
  if (queued <= 6) return 260;
  return 150;
}

export const MAX_QUEUE = 14;
