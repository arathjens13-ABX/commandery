// Default (timeout / fallback) responses for every decision kind: always legal by construction.
import { fitPicks, type Decision, type DecisionResponse, type TargetRef } from '@commandery/shared';
import type { ActionAux } from './cast.js';

/** The "minimal" legal response for `d` (pass / keep / no attacks / no blocks / min choice / auto-pay or cancel / done). */
export function defaultResponse(d: Decision, aux?: unknown): DecisionResponse {
  switch (d.kind) {
    case 'mulligan': return { kind: 'mulligan', keep: true };
    case 'priority': {
      const acts = aux as ActionAux[] | undefined;
      const pass = d.actions.find((a) => a.type === 'pass' && !a.until) ?? d.actions[0];
      void acts;
      return { kind: 'action', actionId: pass.id };
    }
    case 'declareAttackers': {
      const must = d.attackers.filter((a) => a.mustAttack);
      return { kind: 'attackers', attacks: must.map((a) => ({ attacker: a.id, target: a.canAttack[0] })) };
    }
    case 'declareBlockers': {
      // blocks required by a "must block" don't exist in v1; menace-satisfying set is the empty set
      return { kind: 'blockers', blocks: [] };
    }
    case 'chooseTargets': {
      if (d.cancellable) return { kind: 'cancel' };
      const targets: Record<string, TargetRef[]> = {};
      for (const s of d.specs) targets[s.id] = s.legal.slice(0, s.min);
      return { kind: 'targets', targets };
    }
    case 'chooseCards': {
      return { kind: 'cards', cards: fitPicks(d.rule, d.from, d.min) };
    }
    case 'arrange': {
      const piles: Record<string, string[]> = {};
      const remaining = [...d.cards];
      for (const p of d.piles) piles[p.id] = [];
      // satisfy minimums first
      for (const p of d.piles) while (piles[p.id].length < p.min && remaining.length) piles[p.id].push(remaining.shift()!);
      // then place the rest where capacity remains (first pile with room)
      const cap = d.piles.reduce((a, p) => a + p.max, 0);
      if (cap >= d.cards.length) {
        for (const p of d.piles) while (piles[p.id].length < p.max && remaining.length) piles[p.id].push(remaining.shift()!);
      }
      return { kind: 'arrange', piles };
    }
    case 'chooseOption': {
      const ok = d.options.filter((o) => !o.disabled);
      // prefer declining optional things / consent requests; accept commander zone
      let prefer: string[] = [];
      if (d.purpose === 'commanderZone') prefer = ['yes'];
      else if (d.purpose === 'manualRequest' || d.purpose === 'optional' || d.purpose === 'optionalTrigger' || d.purpose === 'kicker') prefer = ['no', 'deny'];
      const ids: string[] = [];
      for (const p of prefer) if (ids.length < d.min && ok.some((o) => o.id === p)) ids.push(p);
      for (const o of ok) if (ids.length < d.min && !ids.includes(o.id)) ids.push(o.id);
      return { kind: 'options', ids };
    }
    case 'chooseNumber': return { kind: 'number', value: d.min };
    case 'chooseMana': return { kind: 'mana', mana: Array(d.amount).fill(d.colors[0]) };
    case 'payMana': return d.canAutoPay ? { kind: 'payMana', auto: true } : d.cancellable ? { kind: 'cancel' } : { kind: 'payMana', auto: true };
    case 'distribute': {
      // trample: lethal damage to every blocker first, the rest to the defender (702.19b)
      const tr = aux as { lethal?: Record<string, number>; defender?: { kind: 'player' | 'object'; id: string } } | undefined;
      if (tr?.lethal && tr.defender) {
        let rest = d.total;
        const out: { ref: { kind: 'player' | 'object'; id: string }; amount: number }[] = [];
        for (const t of d.targets) {
          if (t.ref.kind === tr.defender.kind && t.ref.id === tr.defender.id) continue;
          const give = Math.min(rest, tr.lethal[t.ref.id] ?? 0);
          out.push({ ref: t.ref, amount: give });
          rest -= give;
        }
        out.push({ ref: tr.defender, amount: rest });
        return { kind: 'distribute', amounts: out };
      }
      const amounts = d.targets.map((t) => ({ ref: t.ref, amount: t.min }));
      let rest = d.total - amounts.reduce((a, x) => a + x.amount, 0);
      for (const a of amounts) {
        if (rest <= 0) break;
        const t = d.targets.find((x) => x.ref.kind === a.ref.kind && x.ref.id === a.ref.id)!;
        const room = t.max === undefined ? rest : Math.min(rest, t.max - a.amount);
        a.amount += room;
        rest -= room;
      }
      return { kind: 'distribute', amounts };
    }
    case 'manualResolve': return { kind: 'done' };
  }
}
