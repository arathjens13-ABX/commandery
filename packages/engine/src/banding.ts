// Banding (CR 702.22) and "bands with other [quality]". Attacking bands are formed right after attackers are declared (asked as
// a follow-up prompt, so the declaration itself is unchanged); a band is blocked as a group; and damage assignment changes hands.
import type { ObjectId, PlayerId } from '@commandery/shared';
import type { G } from './core.js';
import type { CombatAttacker, GameObject } from './state.js';
import type { Gen } from './util.js';
import { chars } from './characteristics.js';
import { filterCtxFor, matchesFilter } from './filters.js';

const keywordsOf = (g: G, o: GameObject) => chars(g, o).keywords;
export const hasBanding = (g: G, o: GameObject) => keywordsOf(g, o).some((k) => /^banding$/i.test(k));
/** The qualities of its "bands with other [quality]" abilities. */
const qualities = (g: G, o: GameObject) => keywordsOf(g, o).flatMap((k) => { const m = /^bands with other:([^:]+)/i.exec(k); return m ? [m[1]] : []; });
export const bands = (g: G, o: GameObject) => hasBanding(g, o) || qualities(g, o).length > 0;
const fits = (g: G, o: GameObject, quality: string) => matchesFilter(filterCtxFor(g, o.controller, o), quality, o);

/** 702.22c: creatures with banding and up to one without; or creatures that all have a quality one of them "bands with other"s. */
export function legalBand(g: G, members: GameObject[]): boolean {
  if (members.length < 2) return false;
  const without = members.filter((o) => !hasBanding(g, o)).length;
  if (without <= 1 && without < members.length) return true;
  return members.some((o) => qualities(g, o).some((q) => members.every((x) => fits(g, x, q))));
}

export function* formBands(g: G, chooser: PlayerId, declared: CombatAttacker[]): Gen<void> {
  let next = 0;
  for (const lead of declared) {
    const o = g.obj(lead.id);
    if (!o || lead.band !== undefined || !bands(g, o)) continue;
    const same = declared.filter((a) => a !== lead && a.band === undefined && a.target.kind === lead.target.kind && a.target.id === lead.target.id);
    const cands = same.map((a) => g.obj(a.id)).filter((x): x is GameObject => !!x && legalBand(g, [o, x]));
    if (!cands.length) continue;
    const resp = yield {
      kind: 'chooseCards', purpose: 'other', player: chooser, sourceId: o.id, prompt: `Banding: choose creatures to attack in a band with ${g.nameOf(o)} (none for no band)`,
      from: cands.map((x) => x.id), min: 0, max: cands.length, cancellable: false,
    };
    const members = [o];
    for (const id of resp.kind === 'cards' ? resp.cards : []) {
      const x = cands.find((c) => c.id === id);
      if (x && !members.includes(x) && legalBand(g, [...members, x])) members.push(x);
    }
    if (members.length < 2) continue;
    next++;
    for (const a of declared) if (members.some((m) => m.id === a.id)) a.band = next;
    g.log(`${members.map((m) => g.r(m.id)).join(', ')} attack in a band.`, { kind: 'game' });
  }
}

/** 702.22h: a blocker of one creature in a band blocks every creature in it. */
export function spreadBlocks(g: G, attackers: CombatAttacker[], blocks: Record<ObjectId, ObjectId[]>): void {
  for (const n of new Set(attackers.flatMap((a) => (a.band !== undefined ? [a.band] : [])))) {
    const members = attackers.filter((a) => a.band === n && !!g.obj(a.id));
    if (!members.some((a) => a.blocked)) continue;
    const all = [...new Set(members.flatMap((a) => a.blockedBy))];
    for (const a of members) {
      a.blocked = true;
      for (const b of all) {
        if (a.blockedBy.includes(b)) continue;
        a.blockedBy.push(b);
        (blocks[b] ??= []).push(a.id);
      }
    }
  }
}

/** 702.22j: blocked by a creature with banding (or a "bands with other" pair), the defending player assigns the attacker's damage. */
export function defenderAssigns(g: G, blockers: GameObject[]): boolean {
  if (blockers.some((b) => hasBanding(g, b))) return true;
  return blockers.some((b) => qualities(g, b).some((q) => fits(g, b, q) && blockers.some((x) => x !== b && fits(g, x, q))));
}
