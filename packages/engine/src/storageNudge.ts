// End-of-turn storage nudge: Crucible of the Spirit Dragon, Mercadian Bazaar
import type { PlayerId, ScriptAbility } from '@commandery/shared';
import type { G } from './core.js';
import type { GameObject } from './state.js';
import type { Gen } from './util.js';
import { chars, type Chars } from './characteristics.js';
import { activatedAbilities, activateAbility, canActivate } from './cast.js';
import { parseCosts } from './costs.js';
import { counterKey } from './values.js';
import { slotsToText } from './mana.js';

const nameIn = (list: readonly string[] | undefined, name: string) => !!list?.length && list.some((n) => n.toLowerCase() === name.toLowerCase());

export function isStorageAdder(c: Chars, ab: ScriptAbility): string | null {
  if (ab.api !== 'PutCounter' || ab.params.ValidTgts || (ab.params.Defined && ab.params.Defined !== 'Self') || ab.params.SubAbility) return null;
  const type = (ab.params.CounterType ?? '').toUpperCase();
  if (!type || (ab.params.CounterNum ?? '1') !== '1') return null;
  const pc = parseCosts(ab.params.Cost);
  if (!pc.tap) return null;
  const re = new RegExp(`SubCounter<X/${type}>`, 'i');
  const feeds = activatedAbilities(c).some((m) => m.api === 'Mana' && re.test(m.params.Cost ?? ''));
  return feeds ? type : null;
}

interface Offer { obj: GameObject; idx: number; type: string; cost: string }

function offers(g: G, pid: PlayerId): Offer[] {
  const out: Offer[] = [];
  for (const o of g.battlefieldOf(pid)) {
    if (o.phasedOut || o.tapped) continue;
    const c = chars(g, o);
    const abs = activatedAbilities(c);
    for (let i = 0; i < abs.length; i++) {
      const type = isStorageAdder(c, abs[i]);
      if (!type) continue;
      if (g.s.abilityUses[`store:${o.id}:${i}@${g.s.turn}`]) continue;
      if (!canActivate(g, pid, o, c, abs[i], i)) continue;
      const pc = parseCosts(abs[i].params.Cost);
      out.push({ obj: o, idx: i, type, cost: [slotsToText(pc.slots), '{T}'].filter(Boolean).join(', ') });
      break; // one storage ability per card
    }
  }
  return out;
}

export function* storageNudge(g: G): Gen<boolean> {
  const s = g.s;
  if (s.step !== 'end' || s.stack.length) return false;
  const pid = g.nextPlayer(s.activePlayer);
  if (!pid || pid === s.activePlayer) return false;
  const p = g.player(pid);
  if (p.status !== 'playing' || p.stops.storeNudge === false) return false;
  for (const off of offers(g, pid)) {
    s.abilityUses[`store:${off.obj.id}:${off.idx}@${s.turn}`] = 1;
    const name = g.nameOf(off.obj);
    const have = off.obj.counters[counterKey(off.type)] ?? 0;
    const word = off.type.toLowerCase();
    if (!nameIn(p.stops.autoStore, name)) {
      const resp = yield {
        kind: 'chooseOption', purpose: 'storeCounter', player: pid, sourceId: off.obj.id,
        prompt: `End of turn: put a ${word} counter on ${name}? (${have} → ${have + 1}, costs ${off.cost})`,
        options: [{ id: 'store', label: `Store a counter (${have} → ${have + 1})` }, { id: 'skip', label: 'Not now' }], min: 1, max: 1, cancellable: false,
      };
      if (resp.kind !== 'options' || resp.ids[0] !== 'store') continue;
    }
    const prev = p.stops.autoPay;
    p.stops.autoPay = 'always';
    let ok = false;
    try { ok = yield* activateAbility(g, pid, off.obj.id, off.idx); } finally { p.stops.autoPay = prev; }
    if (ok) {
      g.log(`${g.pn(pid)} stores a ${word} counter on ${g.r(off.obj.id)}.`);
      return true;
    }
  }
  return false;
}
