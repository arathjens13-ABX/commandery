// A short fingerprint of the game state. The server stores one with every input; when it rebuilds a game from its inputs after a
// restart, a different fingerprint shows the exact input from which the (since updated) engine plays the game differently.
//
// It covers what decides how the game goes on: random numbers, zones, life, counters. Texts, the log and the version are left out, so
// an update that only rewords something does not count as a change. Change VERSION when this list changes: fingerprints of different
// versions are not comparable.
import type { GameState } from './state.js';

const VERSION = 1;

export function stateDigest(s: GameState): string {
  let h1 = 0x811c9dc5, h2 = 0x1b873593;
  const add = (v: string | number | null | undefined): void => {
    const t = `${v}|`;
    for (let i = 0; i < t.length; i++) {
      const c = t.charCodeAt(i);
      h1 = Math.imul(h1 ^ c, 0x01000193);
      h2 = Math.imul(h2 ^ c, 0x5bd1e995);
      h2 ^= h2 >>> 15;
    }
  };
  const counters = (c: Record<string, number>): void => { for (const k of Object.keys(c).sort()) if (c[k]) { add(k); add(c[k]); } };
  for (const v of [s.status, s.turn, s.activePlayer, s.step, s.priority, s.nextDecision, s.nextObj, s.stack.length, ...s.rng]) add(v);
  for (const p of s.players) {
    add(p.id); add(p.status); add(p.life); add(p.poison);
    counters(p.counters);
    for (const k of Object.keys(p.mana).sort()) add((p.mana as unknown as Record<string, number>)[k]);
    const z = s.lists[p.id];
    for (const list of [z.library, z.hand, z.graveyard, z.exile, z.command]) { add(list.length); for (const id of list) add(id); }
  }
  for (const id of s.battlefield) {
    const o = s.objects[id];
    add(id); add(o.cardId); add(o.controller); add(o.tapped ? 1 : 0); add(o.damage);
    counters(o.counters);
  }
  return `${VERSION}:${(h1 >>> 0).toString(36)}${(h2 >>> 0).toString(36)}`;
}
