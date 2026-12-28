import type { PlayerId } from '@commandery/shared';
import type { G } from './core.js';
import type { Gen } from './util.js';
import type { ContEffect } from './state.js';
import type { Ctx } from './registry.js';
import { getEffect } from './registry.js';
import { parseCosts, canPayParts, payParts } from './costs.js';
import { canAffordSlots, payManaSlots, type ActionAux } from './cast.js';
import { restoreSnapshot } from './core.js';

const nameOf = (e: ContEffect) => e.abilities!.sourceName;

function mayUse(g: G, e: ContEffect, activator: string | undefined, player: PlayerId): boolean {
  if (!activator) return e.controller === player;
  return e.abilities!.remembered.some((r) => {
    if (r.startsWith('p:')) return r.slice(2) === player;
    const o = g.obj(r);
    return !!o && (activator === 'RememberedOwner' ? o.owner : o.controller) === player;
  });
}

/** Quenchable Fire */
const spent = (g: G, e: ContEffect) => !!e.abilities!.delayed?.length && !g.s.delayed.some((d) => e.abilities!.delayed!.includes(d.id));

const stillThere = (g: G, e: ContEffect) => !e.abilities!.forgetMoved || e.abilities!.remembered.some((r) => g.obj(r)?.zone === e.abilities!.forgetMoved);

export function effectAbilityActions(g: G, player: PlayerId, nextId: () => string): ActionAux[] {
  const out: ActionAux[] = [];
  for (const e of g.s.effects) {
    if (!e.abilities || !stillThere(g, e) || spent(g, e)) continue;
    for (let i = 0; i < e.abilities.list.length; i++) {
      const ab = e.abilities.list[i];
      if (!mayUse(g, e, ab.params.Activator, player)) continue;
      const pc = parseCosts(ab.params.Cost);
      if (pc.unsupported.length || !canPayParts(g, player, undefined, pc, 0) || (pc.slots.length && !canAffordSlots(g, player, pc.slots))) continue;
      const cost = [pc.manaText, ...pc.parts.map((p) => (p.t === 'life' ? `pay ${p.n} life` : p.t))].filter(Boolean).join(', ');
      const text = (ab.params.SpellDescription ?? 'use its ability').replace(/CARDNAME/g, nameOf(e));
      out.push({ kind: 'special', abIdx: i, effectId: e.id, action: { id: nextId(), type: 'special', special: 'other', card: e.source ?? '', label: `${nameOf(e)}: ${text.length > 70 ? `${text.slice(0, 67).replace(/\{[^}]*$/, '')}...` : text}`, costText: cost || 'Free' } });
    }
  }
  return out;
}

export function* performEffectAbility(g: G, player: PlayerId, effectId: number, index: number): Gen<boolean> {
  const e = g.s.effects.find((x) => x.id === effectId);
  const ab = e?.abilities?.list[index];
  if (!e || !ab || !mayUse(g, e, ab.params.Activator, player) || !stillThere(g, e) || spent(g, e)) return false;
  const pc = parseCosts(ab.params.Cost);
  const snap = structuredClone(g.s);
  if (pc.slots.length && (yield* payManaSlots(g, player, pc.slots, undefined, true, nameOf(e))) === null) { restoreSnapshot(g, snap); return false; }
  const scratch: Record<string, unknown> = {};
  if (!(yield* payParts(g, player, undefined, pc, 0, undefined, scratch, true))) { restoreSnapshot(g, snap); return false; }
  g.log(`${g.pn(player)} uses ${nameOf(e)}'s ability.`);
  const drop = () => {
    g.s.effects = g.s.effects.filter((x) => x.id !== effectId);
    const gone = new Set(e.abilities!.delayed ?? []);
    g.s.delayed = g.s.delayed.filter((d) => !gone.has(d.id));
  };
  if (ab.api === 'Mana') {
    const colour = (ab.params.Produced ?? 'C') as 'C';
    g.player(player).mana[colour] += Number(ab.params.Amount ?? 1) || 1;
  } else if (ab.api === 'ChangeZone' && ab.params.Defined === 'Self') {
    drop();
  } else if (ab.api === 'DealDamage' || ab.api === 'GainLife') {
    // Karn
    const source = e.source ?? '';
    const svars = { ...e.abilities!.svars };
    if (svars.X === 'Sacrificed$CardPower') svars.X = `Number$${((scratch.sacrificed as { id: string }[] | undefined) ?? []).reduce((n, o) => n + (g.s.lki[o.id]?.chars.power ?? 0), 0)}`;
    const { Cost: _paid, ...rest } = ab.params;
    g.s.pending.push({
      id: ++g.s.nextMisc, source, lki: g.s.lki[source], controller: player, ability: { ...ab, params: rest },
      trigger: { kind: 'T', api: 'Immediate', params: {}, raw: '' }, svars, event: { type: 'Immediate' },
      isDelayed: true, remembered: [], desc: ab.params.SpellDescription ?? `${nameOf(e)}'s ability`,
    });
  } else {
    const ctx = { g, controller: e.controller, sourceName: nameOf(e), svars: e.abilities!.svars, targets: [], allTargets: {}, x: 0, remembered: [...e.abilities!.remembered], imprinted: [], abKey: '', scratch: {}, depth: 0 } as unknown as Ctx;
    yield* getEffect(ab.api)!.resolve(ctx, ab);
    if (ab.api === 'ChangeZone') drop();
  }
  g.touch();
  return true;
}
