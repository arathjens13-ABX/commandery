// Blocks and combat damage often reach the browser in one update (nobody had anything to do in between), so the table would
// jump from "choosing blocks" to the dead creatures. This rebuilds the moment in between: every blocker standing in front of
// its attacker, before any damage. The pacer and the replay viewer show it for a moment first.
import type { CardView, GameView, ObjectId } from '@commandery/shared';

const BLOCKED = /^\[\[(o\d+)\]\] is blocked by (.+)\.$/;
const REFS = /\[\[(o\d+)\]\]/g;
const DAMAGE = /^(?:First-strike combat damage|Combat damage): /;

/** The table with the blocks in place, or null when `next` shows them itself or there were none. */
export function blockBeat(prev: GameView | null, next: GameView): GameView | null {
  if (!prev?.combat || prev.step !== 'declareBlockers' || prev.gameId !== next.gameId) return null;
  const seen = prev.log.at(-1)?.seq ?? 0;
  const fresh = next.log.filter((e) => e.seq > seen);
  const by = new Map<ObjectId, ObjectId[]>();
  let last = 0;
  for (const e of fresh) {
    if (DAMAGE.test(e.text)) break;
    const m = BLOCKED.exec(e.text);
    // tokens can be gone from the new view, so the creatures are looked up in the old one
    const blockers = m ? [...m[2]!.matchAll(REFS)].map((x) => x[1]!).filter((id) => prev.objects[id]) : [];
    if (!m || !blockers.length || !prev.combat.attackers.some((a) => a.id === m[1])) continue;
    by.set(m[1]!, blockers);
    last = e.seq;
  }
  if (!by.size) return null;
  const dealt = fresh.some((e) => e.seq > last && DAMAGE.test(e.text));
  if (!dealt && next.turn === prev.turn && next.combat && [...by.keys()].every((id) => next.combat!.attackers.some((a) => a.id === id && a.blockedBy.length))) return null;
  const objects: Record<ObjectId, CardView> = { ...prev.objects };
  for (const [attacker, blockers] of by) {
    if (objects[attacker]) objects[attacker] = { ...objects[attacker]!, blockedBy: blockers };
    for (const b of blockers) objects[b] = { ...objects[b]!, blocking: [...(objects[b]!.blocking ?? []), attacker] };
  }
  return {
    ...prev,
    objects,
    combat: { ...prev.combat, attackers: prev.combat.attackers.map((a) => (by.has(a.id) ? { ...a, blockedBy: by.get(a.id)! } : a)) },
    log: next.log.filter((e) => e.seq <= last),
    pending: null,
  };
}

/** A replay's frames with those moments added. */
export function withBlockBeats(frames: readonly GameView[]): GameView[] {
  return frames.flatMap((f, i) => {
    const b = i ? blockBeat(frames[i - 1]!, f) : null;
    return b ? [b, f] : [f];
  });
}

/** The blocks are in: every defender has chosen, so an attacker without blockers is unblocked for good. */
export function blocksAreIn(v: GameView): boolean {
  if (!v.combat?.attackers.length) return false;
  if (v.step === 'declareBlockers') return (v.pending?.mine ? v.pending.decision.kind : v.pending?.kind) !== 'declareBlockers';
  return v.step === 'firstStrikeDamage' || v.step === 'combatDamage' || v.step === 'endCombat';
}
