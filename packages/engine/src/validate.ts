// Validation of every DecisionResponse against the pending Decision (the decision stays pending on rejection).
import { pickMissing, pickProblem, validManaPick, type Decision, type DecisionResponse, type ManaPool } from '@commandery/shared';
import type { G } from './core.js';
import { solveCost } from './manaSolver.js';
import { MANA_SYMBOLS, emptyPool } from './mana.js';
import type { PaymentAux } from './cast.js';
import type { ActionAux } from './cast.js';

const same = (a: { kind: string; id: string }, b: { kind: string; id: string }) => a.kind === b.kind && a.id === b.id;

export function validateResponse(g: G, d: Decision, aux: unknown, r: DecisionResponse): string | null {
  if (r.kind === 'cancel') {
    const c = (d as { cancellable?: boolean }).cancellable;
    return c ? null : 'this decision cannot be cancelled';
  }
  switch (d.kind) {
    case 'mulligan':
      return r.kind === 'mulligan' ? null : 'expected mulligan response';
    case 'priority': {
      if (r.kind !== 'action') return 'expected action response';
      return d.actions.some((a) => a.id === r.actionId) ? null : 'unknown action id';
    }
    case 'declareAttackers': {
      if (r.kind !== 'attackers') return 'expected attackers response';
      const seen = new Set<string>();
      for (const a of r.attacks) {
        const spec = d.attackers.find((x) => x.id === a.attacker);
        if (!spec) return `${a.attacker} cannot attack`;
        if (seen.has(a.attacker)) return 'duplicate attacker';
        seen.add(a.attacker);
        if (!spec.canAttack.some((t) => same(t, a.target))) return 'illegal attack target';
      }
      for (const x of d.attackers) if (x.mustAttack && !seen.has(x.id)) return `${x.id} must attack`;
      return null;
    }
    case 'declareBlockers': {
      if (r.kind !== 'blockers') return 'expected blockers response';
      const per = new Map<string, number>();
      const byAtt = new Map<string, number>();
      const pairs = new Set<string>();
      for (const b of r.blocks) {
        const spec = d.blockers.find((x) => x.id === b.blocker);
        if (!spec) return `${b.blocker} cannot block`;
        if (!spec.canBlock.includes(b.attacker)) return `${b.blocker} cannot block ${b.attacker}`;
        const key = b.blocker + '>' + b.attacker;
        if (pairs.has(key)) return 'duplicate block';
        pairs.add(key);
        per.set(b.blocker, (per.get(b.blocker) ?? 0) + 1);
        byAtt.set(b.attacker, (byAtt.get(b.attacker) ?? 0) + 1);
      }
      for (const [bl, n] of per) if (n > (d.blockers.find((x) => x.id === bl)?.maxBlocks ?? 1)) return `${bl} blocks too many attackers`;
      for (const [att, n] of byAtt) { const min = d.minBlockers?.[att] ?? 1; if (n < min) return `${att} must be blocked by at least ${min} creatures`; }
      return null;
    }
    case 'chooseTargets': {
      if (r.kind !== 'targets') return 'expected targets response';
      for (const spec of d.specs) {
        const t = r.targets[spec.id] ?? [];
        if (t.length < spec.min || t.length > spec.max) return `${spec.id}: choose between ${spec.min} and ${spec.max} targets`;
        const seen = new Set<string>();
        for (const x of t) {
          if (!spec.legal.some((l) => same(l, x))) return `${spec.id}: illegal target`;
          const k = x.kind + x.id;
          if (seen.has(k)) return `${spec.id}: duplicate target`;
          seen.add(k);
        }
      }
      for (const k of Object.keys(r.targets)) if (!d.specs.some((s) => s.id === k)) return `unknown spec ${k}`;
      return null;
    }
    case 'chooseCards': {
      if (r.kind !== 'cards') return 'expected cards response';
      if (new Set(r.cards).size !== r.cards.length) return 'duplicate cards';
      if (r.cards.length < d.min || r.cards.length > d.max) return `choose between ${d.min} and ${d.max} cards`;
      for (const c of r.cards) if (!d.from.includes(c)) return 'illegal card';
      return pickProblem(d.rule, r.cards) ?? pickMissing(d.rule, d.from, r.cards);
    }
    case 'arrange': {
      if (r.kind !== 'arrange') return 'expected arrange response';
      const all = new Set<string>();
      let total = 0;
      for (const id of Object.keys(r.piles)) if (!d.piles.some((p) => p.id === id)) return `unknown pile ${id}`;
      for (const p of d.piles) {
        const cs = r.piles[p.id] ?? [];
        if (cs.length < p.min || cs.length > p.max) return `pile ${p.id}: needs between ${p.min} and ${p.max} cards`;
        for (const c of cs) {
          if (!d.cards.includes(c)) return 'illegal card in pile';
          if (all.has(c)) return 'card in two piles';
          all.add(c);
        }
        total += cs.length;
      }
      const cap = d.piles.reduce((a, p) => a + p.max, 0);
      if (cap >= d.cards.length && total !== d.cards.length) return 'all cards must be placed';
      return null;
    }
    case 'chooseOption': {
      if (r.kind !== 'options') return 'expected options response';
      if (new Set(r.ids).size !== r.ids.length) return 'duplicate options';
      if (r.ids.length < d.min || r.ids.length > d.max) return `choose between ${d.min} and ${d.max} options`;
      for (const id of r.ids) { const o = d.options.find((x) => x.id === id); if (!o || o.disabled) return 'illegal option'; }
      return null;
    }
    case 'chooseMana': {
      if (r.kind !== 'mana') return 'expected mana response';
      return validManaPick(d, r.mana) ? null : `choose ${d.amount} mana${d.oneColor ? ' of one color' : ''} from ${d.colors.join('')}`;
    }
    case 'chooseNumber': {
      if (r.kind !== 'number') return 'expected number response';
      if (!Number.isInteger(r.value) || r.value < d.min || r.value > d.max) return `number must be between ${d.min} and ${d.max}`;
      return null;
    }
    case 'payMana': {
      if (r.kind !== 'payMana') return 'expected payMana response';
      const pa = aux as PaymentAux | undefined;
      if (r.auto) return d.canAutoPay ? null : 'cannot auto-pay';
      if (!pa) return null;
      const seen = new Set<string>();
      const p = g.player(d.player);
      const avail: ManaPool = emptyPool();
      for (const sy of MANA_SYMBOLS) {
        const use = r.usePool[sy] ?? 0;
        if (use < 0 || use > p.mana[sy]) return 'cannot use more mana than in your pool';
        avail[sy] = use;
      }
      for (const t of r.tap) {
        const src = pa.sources.find((s) => s.obj.id === t.id && s.abIdx === t.ability);
        if (!src) return 'illegal mana source';
        const key = `${t.id}/${t.ability}`;
        if (src.unit) {
          // storage mana: up to one unit per counter, all from one activation
          const n = r.tap.filter((t2) => t2.id === t.id && t2.ability === t.ability).length;
          if (n > src.unit.max) return 'not enough counters';
          if (r.tap.some((t2) => t2.id === t.id && t2.ability !== t.ability)) return 'source tapped twice';
        } else {
          if (seen.has(key)) return 'source tapped twice';
          seen.add(key);
        }
        if (t.mana && src.pick && !src.unit) {
          if (!validManaPick(src.pick, t.mana)) return 'illegal mana split';
          for (const sy of t.mana) avail[sy]++;
          continue;
        }
        const opt = src.options[t.option];
        if (!opt) return 'illegal mana option';
        for (const sy of opt) avail[sy]++;
      }
      if (r.phyrexianLife < 0 || r.phyrexianLife > pa.phyCount) return 'illegal phyrexian life payment';
      const sol = solveCost(pa.slots, avail, [], { life: p.life, allowLife: r.phyrexianLife > 0 });
      if (!sol) return 'that does not pay the cost';
      return null;
    }
    case 'distribute': {
      if (r.kind !== 'distribute') return 'expected distribute response';
      let sum = 0;
      const seen = new Set<string>();
      const amt = new Map<string, number>();
      for (const a of r.amounts) {
        const spec = d.targets.find((t) => same(t.ref, a.ref));
        if (!spec) return 'illegal target';
        const k = a.ref.kind + a.ref.id;
        if (seen.has(k)) return 'duplicate target';
        seen.add(k);
        if (!Number.isInteger(a.amount) || a.amount < 0) return 'illegal amount';
        if (a.amount < spec.min) return `at least ${spec.min} must go to that target`;
        if (spec.max !== undefined && a.amount > spec.max) return `at most ${spec.max} may go to that target`;
        sum += a.amount;
        amt.set(k, a.amount);
      }
      for (const t of d.targets) if (t.min > 0 && !seen.has(t.ref.kind + t.ref.id)) return 'missing required target';
      if (sum !== d.total) return `amounts must sum to ${d.total}`;
      const ax = aux as { lethal: Record<string, number>; defender: { kind: 'player' | 'object'; id: string } } | undefined;
      if (ax) {
        const toDef = amt.get(ax.defender.kind + ax.defender.id) ?? 0;
        if (toDef > 0) for (const [id, need] of Object.entries(ax.lethal)) if ((amt.get('object' + id) ?? 0) < need) return 'assign lethal damage to every blocker before the defender (trample)';
      }
      return null;
    }
    case 'manualResolve':
      return r.kind === 'done' ? null : 'expected done';
  }
  return 'unknown decision';
}

export type { ActionAux };
