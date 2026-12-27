// The big moments between two views, for their animations (momentFx.ts, played by BoardMotion): a commander
// arriving, a spell countered, cards drawn or milled, tokens pouring in, equipment attaching, a card transforming,
// and a player knocked out of the game. Read from the views (and, for counters, the log line the engine writes).
import type { GameView, ObjectId, PlayerId, StackItemView } from '@commandery/shared';

export interface Moments {
  /** Commanders that arrived on the battlefield. */
  commanders: ObjectId[];
  /** Spells and abilities countered: the stack item that left, with its name. */
  countered: { stackId: ObjectId; name: string; owner: PlayerId }[];
  /** Spells and abilities that left the stack without being countered (they resolved): what flies to their targets. */
  resolved: StackItemView[];
  /** Cards drawn (hand up, library down) per player. */
  draws: { player: PlayerId; n: number }[];
  /** Cards milled straight from the library into the graveyard, per player (newest graveyard cards). */
  mills: { player: PlayerId; ids: ObjectId[] }[];
  /** Tokens that arrived, in board order. */
  tokens: ObjectId[];
  /** Auras and equipment that became attached to something new. */
  attached: { id: ObjectId; to: ObjectId }[];
  /** Permanents that turned to another face (transform, flip). */
  flipped: ObjectId[];
  /** Players knocked out of the game, with why. */
  knockouts: { player: PlayerId; reason: string; conceded: boolean }[];
}

const COUNTERED = /^\[\[([^\]]+)\]\] is countered\.$/;
const ABILITY_COUNTERED = /^(.+?)'s (?:activated|triggered) ability is countered\.$|^(.+?) is countered by ward\.$/;

export function momentsBetween(prev: GameView | null, next: GameView, sinceSeq?: number): Moments {
  const out: Moments = { commanders: [], countered: [], resolved: [], draws: [], mills: [], tokens: [], attached: [], flipped: [], knockouts: [] };
  if (!prev || prev.gameId !== next.gameId) return out;
  const onBf = (v: GameView) => new Set(Object.values(v.zones).flatMap((z) => z.battlefield));
  const before = onBf(prev);

  for (const z of Object.values(next.zones)) {
    for (const id of z.battlefield) {
      const o = next.objects[id];
      if (!o) continue;
      if (!before.has(id)) {
        if (o.isCommander) out.commanders.push(id);
        else if (o.isToken) out.tokens.push(id);
        continue;
      }
      const was = prev.objects[id];
      if (!was) continue;
      if (o.attachedTo && o.attachedTo !== was.attachedTo && next.objects[o.attachedTo]) out.attached.push({ id, to: o.attachedTo });
      if (o.faceIndex !== was.faceIndex && !o.faceDown && !was.faceDown) out.flipped.push(id);
    }
  }

  // countered: the engine's log line names the card (now in a graveyard or exile) or the ability's source
  const last = sinceSeq ?? prev.log.reduce((m, e) => Math.max(m, e.seq), 0);
  const left = prev.stack.filter((s) => !next.stack.some((t) => t.id === s.id));
  const used = new Set<ObjectId>();
  for (const e of next.log) {
    if (e.seq <= last) continue;
    const m = COUNTERED.exec(e.text);
    const a = m ? null : ABILITY_COUNTERED.exec(e.text);
    const name = m ? next.objects[m[1]!]?.name : a ? (a[1] ?? a[2]) : undefined;
    if (!name) continue;
    const s = left.find((x) => !used.has(x.id) && x.name === name) ?? (m ? left.find((x) => !used.has(x.id) && x.kind === 'spell' && x.sourceId && prev.objects[x.sourceId]?.cardId && prev.objects[x.sourceId]?.cardId === next.objects[m[1]!]?.cardId) : undefined);
    if (!s) continue;
    used.add(s.id);
    out.countered.push({ stackId: s.id, name: s.name, owner: s.controller });
  }
  for (const s of left) if (!used.has(s.id)) out.resolved.push(s);

  for (const p of next.players) {
    const q = prev.players.find((x) => x.id === p.id);
    if (!q) continue;
    if (q.status === 'playing' && p.status !== 'playing' && p.status !== 'won') out.knockouts.push({ player: p.id, reason: p.lossReason ?? '', conceded: p.status === 'conceded' });
    const libDrop = Math.max(0, q.libraryCount - p.libraryCount);
    if (!libDrop) continue;
    const n = Math.min(libDrop, Math.max(0, p.handCount - q.handCount));
    if (n) out.draws.push({ player: p.id, n });
    // milled: new graveyard cards that were not on the battlefield, the stack or in hand a moment ago
    const rest = libDrop - n;
    if (rest <= 0) continue;
    const seen = new Set<string>();
    for (const id of [...(prev.zones[p.id]?.battlefield ?? []), ...(prev.zones[p.id]?.hand ?? [])]) {
      const c = prev.objects[id]?.cardId;
      if (c) seen.add(c);
    }
    for (const s of prev.stack) {
      const c = s.sourceId ? prev.objects[s.sourceId]?.cardId : s.cardId;
      if (c) seen.add(c);
    }
    const had = new Set(prev.zones[p.id]?.graveyard ?? []);
    const fresh = (next.zones[p.id]?.graveyard ?? []).filter((id) => !had.has(id) && !(next.objects[id]?.cardId && seen.has(next.objects[id]!.cardId!)));
    const ids = fresh.slice(-rest);
    if (ids.length) out.mills.push({ player: p.id, ids });
  }
  return out;
}

/** "life total 0 or less" and friends, said the way a player would. */
export function knockoutWords(reason: string, conceded: boolean): string {
  if (conceded) return 'Conceded';
  if (/life total/.test(reason)) return 'Life total hit 0';
  if (/poison/.test(reason)) return '10 poison counters';
  const cmd = /^(\d+) combat damage from commander/.exec(reason);
  if (cmd) return `${cmd[1]} commander damage`;
  if (/empty library/.test(reason)) return 'Drew from an empty library';
  return reason ? reason[0]!.toUpperCase() + reason.slice(1) : 'Out of the game';
}
