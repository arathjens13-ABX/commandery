import { registerTrigger } from '../registry.js';
import { validCard, validPlayer } from './common.js';
import { matchesFilter } from '../filters.js';
import { trigFc } from './common.js';

registerTrigger('Attacks', {
  handledParams: ['ValidCard', 'Attacked', 'AttackedTarget', 'Alone', 'ValidAttackedBy', 'NotFirstCombat', 'FirstCombat', 'ValidDefender', 'FirstAttack'],
  events: ['Attacks'],
  matches(tc, ev) {
    const p = tc.trig.params;
    if (!validCard(tc, ev)) return false;
    if (p.Alone === 'True' && (ev.attackers?.length ?? 0) !== 1) return false;
    // "attacks for the first time each turn" (Godo, Scourge of the Throne): counted when attackers are declared
    const combats = tc.g.s.turnInfo.tally?.combats ?? 1;
    if (p.FirstCombat === 'True' && combats > 1) return false;
    if (p.NotFirstCombat === 'True' && combats <= 1) return false;
    if (p.FirstAttack === 'True' && ev.card && (tc.g.s.turnInfo.tally?.[`atkcount:${ev.card}`] ?? 0) > 1) return false;
    const spec = p.Attacked ?? p.AttackedTarget ?? p.ValidDefender;
    if (spec && ev.defender) {
      const fc = trigFc(tc, ev);
      const cand = ev.defender.kind === 'player' ? ev.defender.id : tc.g.obj(ev.defender.id);
      if (!cand || !matchesFilter(fc, spec, cand)) return false;
    }
    return true;
  },
});

registerTrigger('AttackersDeclared', {
  handledParams: ['AttackingPlayer', 'AttackedTarget', 'ValidAttackers', 'AttackedPlayer', 'ValidAttackersAmount', 'FirstCombat', 'NotFirstCombat'],
  events: ['AttackersDeclared'],
  matches(tc, ev) {
    const p = tc.trig.params;
    if (!validPlayer(tc, ev, 'AttackingPlayer', ev.player)) return false;
    // "Whenever you attack, if it's the first combat phase of the turn" (Karlach): additional combats must not retrigger it
    const combats = tc.g.s.turnInfo.tally?.combats ?? 1;
    if (p.FirstCombat === 'True' && combats > 1) return false;
    if (p.NotFirstCombat === 'True' && combats <= 1) return false;
    const fc = trigFc(tc, ev);
    const atk = (ev.attackers ?? []).filter((id) => { const o = tc.g.obj(id); return !!o && (!p.ValidAttackers || matchesFilter(fc, p.ValidAttackers, o)); });
    if (p.ValidAttackers && !atk.length) return false;
    // "Whenever enchanted player is attacked" (curses: AttackedTarget$ Player.EnchantedBy): some attacker must attack a matching player / permanent
    const spec = p.AttackedTarget ?? p.AttackedPlayer;
    if (spec) {
      const targets = (tc.g.s.combat?.attackers ?? []).filter((a) => (ev.attackers ?? []).includes(a.id)).map((a) => a.target);
      if (!targets.some((t) => { const cand = t.kind === 'player' ? t.id : tc.g.obj(t.id); return !!cand && matchesFilter(fc, spec, cand); })) return false;
    }
    // "Whenever you attack with two or more creatures" (Argent Dais, Legion's Landing): this was ignored, so any attack triggered it
    const m = p.ValidAttackersAmount ? /^(EQ|GE|LE|GT|LT)(\d+)$/.exec(p.ValidAttackersAmount) : null;
    if (m) {
      const n = atk.length, k = +m[2];
      if (!(m[1] === 'EQ' ? n === k : m[1] === 'GE' ? n >= k : m[1] === 'LE' ? n <= k : m[1] === 'GT' ? n > k : n < k)) return false;
    }
    return true;
  },
});

registerTrigger('Blocks', {
  handledParams: ['ValidCard', 'ValidBlocked'],
  events: ['Blocks'],
  matches(tc, ev) {
    if (!validCard(tc, ev)) return false;
    const spec = tc.trig.params.ValidBlocked;
    if (spec) { const fc = trigFc(tc, ev); if (!(ev.attackers ?? []).some((id) => { const o = tc.g.obj(id); return o && matchesFilter(fc, spec, o); })) return false; }
    return true;
  },
});
registerTrigger('AttackerBlocked', {
  handledParams: ['ValidCard', 'ValidBlocker', 'ValidBlockerAmount'],
  events: ['AttackerBlocked'],
  matches(tc, ev) {
    if (!validCard(tc, ev)) return false;
    // "becomes blocked by two or more creatures" (Seifer)
    const many = /^GE(\d+)$/.exec(tc.trig.params.ValidBlockerAmount ?? '');
    if (many && (ev.blockers?.length ?? 0) < +many[1]) return false;
    const spec = tc.trig.params.ValidBlocker;
    if (spec) { const fc = trigFc(tc, ev); if (!(ev.blockers ?? []).some((id) => { const o = tc.g.obj(id); return o && matchesFilter(fc, spec, o); })) return false; }
    return true;
  },
});
registerTrigger('AttackerUnblocked', { handledParams: ['ValidCard'], events: ['AttackerUnblocked'], matches(tc, ev) { return validCard(tc, ev); } });

registerTrigger('AttackerUnblockedOnce', {
  handledParams: ['ValidAttackingPlayer', 'ValidDefenders'],
  events: ['AttackerUnblockedOnce'],
  matches(tc, ev) {
    if (!validPlayer(tc, ev, 'ValidAttackingPlayer', ev.player)) return false;
    const spec = tc.trig.params.ValidDefenders;
    if (spec && ev.defender && !matchesFilter(trigFc(tc, ev), spec, ev.defender.id)) return false;
    return true;
  },
});

// Whenever [you] create a token / one or more tokens (Mahadi? Tireless Provisioner-likes, Akim, Staff of the Storyteller)
registerTrigger('TokenCreated', {
  handledParams: ['ValidPlayer', 'ValidToken'],
  events: ['TokenCreated'],
  matches(tc, ev) {
    if (!validPlayer(tc, ev, 'ValidPlayer', ev.player)) return false;
    const o = ev.card ? tc.g.obj(ev.card) : undefined;
    return !!o && (!tc.trig.params.ValidToken || matchesFilter(trigFc(tc, ev), tc.trig.params.ValidToken, o));
  },
});
registerTrigger('TokenCreatedOnce', {
  handledParams: ['ValidPlayer', 'ValidToken', 'OnlyFirst'],
  events: ['TokenCreatedOnce'],
  matches(tc, ev) {
    const p = tc.trig.params;
    if (!validPlayer(tc, ev, 'ValidPlayer', ev.player)) return false;
    if (p.OnlyFirst) { if (!(ev.extra as { firstThisTurn?: boolean })?.firstThisTurn) return false; if (p.OnlyFirst === 'You' && ev.player !== tc.controller) return false; }
    if (!p.ValidToken) return !p.OnlyFirst || ev.player === tc.controller;
    const fc = trigFc(tc, ev);
    return (ev.attackers ?? []).some((id) => { const o = tc.g.obj(id); return !!o && matchesFilter(fc, p.ValidToken!, o); });
  },
});
