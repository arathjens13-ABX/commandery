import type { TargetRef } from '@commandery/shared';
import { registerEffect } from '../registry.js';
import { dealDamage } from '../ops.js';
import { subjects, num, markExileIfDies } from './util.js';
import { resolveDefined } from '../defined.js';
import { evalNum , conditionOk } from '../values.js';
import { chars } from '../characteristics.js';
import { filterCtxOf, matchesFilter } from '../filters.js';
import type { GameObject } from '../state.js';

registerEffect('DealDamage', {
  handledParams: ['XColor', 'NumDmg', 'Defined', 'ValidTgts', 'DamageSource', 'DividedAsYouChoose', 'ReplaceDyingDefined', 'ReplaceDyingCondition', 'NoPrevention', 'RememberDamaged', 'ExcessSVar', 'DivideEvenly', 'GameActivationLimit', 'ExcessSVarCondition', 'ExcessDamage', 'RememberRedirectedExcess', 'ExcessDamageCondition', 'XAnnounceTitle', 'RelativeTarget'],
  aiKind: 'damage',
  *resolve(ctx, ab) {
    const g = ctx.g;
    const n = num(ctx, ab, 'NumDmg', 1);
    let src = ctx.source ?? null;
    // "each enchantment deals 2 damage to its controller" (Aura Barbs): Defined$ is read from each damage source in turn
    if (ab.params.RelativeTarget === 'True' && ab.params.DamageSource?.startsWith('Valid ')) {
      for (const s of resolveDefined(ctx, ab.params.DamageSource).objects) {
        const each = resolveDefined({ ...ctx, source: s, sourceLki: undefined }, ab.params.Defined ?? 'Self');
        for (const ref of [...each.players.map((id) => ({ kind: 'player', id }) as TargetRef), ...each.objects.map((o) => ({ kind: 'object', id: o.id }) as TargetRef)]) {
          const d = g.obj(s.id);
          if (!d || n <= 0) continue;
          const dealt = yield* dealDamage(g, d, ref, n);
          if (dealt > 0) g.log(`${g.r(d.id)} deals ${dealt} damage to ${ref.kind === 'player' ? g.pn(ref.id) : g.r(ref.id)}.`);
        }
      }
      return;
    }
    if (ab.params.DamageSource) {
      const r = resolveDefined(ctx, ab.params.DamageSource);
      src = r.objects[0] ?? src;
    }
    const sub = subjects(ctx, ab, 'You');
    const refs: TargetRef[] = [...sub.players.map((id) => ({ kind: 'player', id }) as TargetRef), ...sub.objects.map((o) => ({ kind: 'object', id: o.id }) as TargetRef)];
    // "N damage divided as you choose among any number of targets" (601.2d): each target gets at least 1
    const amounts = new Map<string, number>();
    if (ab.params.DividedAsYouChoose !== undefined && refs.length > n) {
      // more targets than points (a copy of a bigger spell, or an unpaid X): the first ones get one each, there is nothing to choose
      refs.forEach((ref, i) => amounts.set(ref.kind + ':' + ref.id, i < n ? 1 : 0));
    } else if (ab.params.DividedAsYouChoose !== undefined && refs.length > 1) {
      const resp = yield { kind: 'distribute', player: ctx.controller, sourceId: ctx.source?.id, prompt: `${ctx.sourceName}: divide ${n} damage`, total: n, targets: refs.map((ref) => ({ ref, min: Math.min(1, n) })) } as never;
      const r = resp as { kind: string; amounts?: { ref: TargetRef; amount: number }[] };
      if (r.kind === 'distribute' && r.amounts) for (const x of r.amounts) amounts.set(x.ref.kind + ':' + x.ref.id, Math.max(0, x.amount));
      else { let rest = n; for (const ref of refs) { const k = Math.min(1, rest); amounts.set(ref.kind + ':' + ref.id, k); rest -= k; } if (rest > 0) amounts.set(refs[0].kind + ':' + refs[0].id, (amounts.get(refs[0].kind + ':' + refs[0].id) ?? 0) + rest); }
    } else if (ab.params.DividedAsYouChoose !== undefined) for (const ref of refs) amounts.set(ref.kind + ':' + ref.id, n);
    // "X damage divided evenly, rounded down, among any number of targets" (Fireball): split by the number of targets chosen (608.2b: a
    // target that became illegal still counts)
    if (ab.params.DivideEvenly !== undefined && refs.length) {
      const chosen = Math.max(refs.length, ctx.item?.targets?.[ctx.abKey]?.length ?? 0);
      for (const ref of refs) amounts.set(ref.kind + ':' + ref.id, Math.floor(n / chosen));
    }
    if (ab.params.ExcessSVar) ctx.svars[ab.params.ExcessSVar] = '0';
    for (const ref of refs) {
      let amt = amounts.size ? amounts.get(ref.kind + ':' + ref.id) ?? 0 : n;
      if (amt <= 0) continue;
      // ExcessDamage$ Defined: "excess damage is dealt to that creature's controller instead" (Flame Spill): the creature takes only lethal damage
      let redirected = 0;
      // ExcessDamageCondition$: only if the damage's source qualifies ("if the creature you control has trample": Ram Through)
      const excessOk = !ab.params.ExcessDamageCondition || (!!src && !!g.obj(src.id) && matchesFilter(filterCtxOf(ctx), ab.params.ExcessDamageCondition, g.obj(src.id)!));
      if (ab.params.ExcessDamage && excessOk && ref.kind === 'object') {
        const t0 = g.obj(ref.id);
        if (t0) {
          const c0 = chars(g, t0);
          const lethal0 = c0.types.includes('creature') ? Math.max(0, (c0.toughness ?? 0) - t0.damage) : c0.types.includes('planeswalker') ? t0.counters.LOYALTY ?? 0 : undefined;
          if (lethal0 !== undefined && amt > lethal0) { redirected = amt - lethal0; amt = lethal0; }
        }
      }
      // ExcessSVar$: "excess damage" (120.4a) = damage beyond lethal for a creature, beyond loyalty for a planeswalker
      let lethal: number | undefined;
      if (ref.kind === 'object' && ab.params.ExcessSVar) {
        const t = g.obj(ref.id);
        // ExcessSVarCondition$: only damage to a target matching the filter counts (Card.targetedBy)
        const condOk = !ab.params.ExcessSVarCondition || (t !== undefined && matchesFilter(filterCtxOf(ctx), ab.params.ExcessSVarCondition, t));
        if (t && condOk) { const c = chars(g, t); lethal = c.types.includes('creature') ? Math.max(0, (c.toughness ?? 0) - t.damage) : c.types.includes('planeswalker') ? t.counters.LOYALTY ?? 0 : undefined; }
      }
      const dealt = yield* dealDamage(g, src && g.obj(src.id) ? g.obj(src.id)! : null, ref, amt, { sourceLki: ctx.sourceLki, noPrevention: ab.params.NoPrevention === 'True' });
      if (ab.params.ExcessSVar && lethal !== undefined) ctx.svars[ab.params.ExcessSVar] = String(Math.max(0, dealt - lethal));
      if (redirected > 0) {
        for (const pid of resolveDefined(ctx, ab.params.ExcessDamage!).players) {
          const d2 = yield* dealDamage(g, src && g.obj(src.id) ? g.obj(src.id)! : null, { kind: 'player', id: pid }, redirected, { sourceLki: ctx.sourceLki, noPrevention: ab.params.NoPrevention === 'True' });
          if (d2 > 0) g.log(`${ctx.sourceName} deals ${d2} excess damage to ${g.pn(pid)} instead.`);
        }
      }
      if (dealt > 0 && ref.kind === 'object' && ab.params.RememberDamaged === 'True' && !ctx.remembered.includes(ref.id)) ctx.remembered.push(ref.id);
      if (dealt > 0) g.log(`${src && src !== ctx.source ? g.r(src.id) : ctx.sourceName} deals ${dealt} damage to ${ref.kind === 'player' ? g.pn(ref.id) : g.r(ref.id)}.`);
    }
    if (!ab.params.ReplaceDyingCondition || conditionOk(ctx, { Condition: ab.params.ReplaceDyingCondition })) markExileIfDies(ctx, ab.params.ReplaceDyingDefined);
  },
});

// "DamageMap$ True ... DB$ DamageResolve": Forge batches damage and deals it at once. Damage here is dealt as each
// DealDamage resolves (the batching only matters for simultaneity triggers), so there is nothing left to do.
registerEffect('DamageResolve', {
  handledParams: [],
  *resolve() { /* damage already dealt */ },
});

// "Each creature you control deals damage equal to its power to target creature" / "each creature deals damage to itself
// equal to its power": every damager is the source of its own damage, and NumDmg is evaluated with it as the source.
registerEffect('EachDamage', {
  handledParams: ['NumDmg', 'Defined', 'ValidTgts', 'TgtPrompt', 'DefinedDamagers', 'ValidCards', 'EachToItself', 'ValidDescription', 'TargetUnique', 'DamageMap', 'DamageDesc'],
  aiKind: 'damage',
  *resolve(ctx, ab) {
    const g = ctx.g;
    const p = ab.params;
    let damagers: GameObject[];
    const valid = p.DefinedDamagers?.startsWith('Valid ') ? p.DefinedDamagers.slice(6) : p.DefinedDamagers ? undefined : p.ValidCards ?? 'Creature';
    if (valid === undefined) damagers = resolveDefined(ctx, p.DefinedDamagers).objects;
    else {
      // "Valid Creature.Wolf+YouCtrl,Creature.Werewolf+YouCtrl": the comma is a filter alternative, not a Defined list
      const fc = filterCtxOf(ctx);
      damagers = g.inZone('battlefield').filter((o) => matchesFilter(fc, valid, o));
    }
    damagers = damagers.map((o) => g.obj(o.id)).filter((o): o is GameObject => !!o && o.zone === 'battlefield');
    const sub = p.EachToItself === 'True' ? undefined : subjects(ctx, ab, 'Targeted');
    const refs: TargetRef[] = sub ? [...sub.players.map((id) => ({ kind: 'player', id }) as TargetRef), ...sub.objects.map((o) => ({ kind: 'object', id: o.id }) as TargetRef)] : [];
    for (const d of damagers) {
      if (!g.obj(d.id) || g.obj(d.id)!.zone !== 'battlefield') continue;
      const n = Math.max(0, evalNum({ ...ctx, source: d }, p.NumDmg ?? '1'));
      if (n <= 0) continue;
      for (const ref of p.EachToItself === 'True' ? [{ kind: 'object', id: d.id } as TargetRef] : refs) {
        const dealt = yield* dealDamage(g, d, ref, n);
        if (dealt > 0) g.log(`${g.r(d.id)} deals ${dealt} damage to ${ref.kind === 'player' ? g.pn(ref.id) : g.r(ref.id)}.`);
      }
    }
  },
});
