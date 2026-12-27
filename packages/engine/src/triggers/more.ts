import { alwaysKey } from '../events.js';
// More trigger modes: ChangesZoneAll (batched "one or more"), Cycled, AttackerBlockedByCreature, Always (state triggers),
// CounterAddedOnce, AttackersDeclaredOneTarget, Exerted, Surveil-like simple events.
import { registerTrigger, type TrigCtx } from '../registry.js';
import type { GameEvent } from '../state.js';
import { matchesFilter } from '../filters.js';
import { trigFc, validCard, validPlayer, zoneMatch, eventCard } from './common.js';

/** Is an identical trigger from this source already waiting / on the stack? (batching and state-trigger rules 603.8) */
function alreadyQueued(tc: TrigCtx, onStack: boolean): boolean {
  const g = tc.g;
  if (g.s.pending.some((t) => t.source === tc.source.id && t.trigger.raw === tc.trig.raw && t.trigger.params.Execute === tc.trig.params.Execute)) return true;
  if (onStack && g.s.stack.some((i) => i.kind === 'triggered' && i.sourceId === tc.source.id && i.trigger?.raw === tc.trig.raw)) return true;
  return false;
}

// "Whenever one or more creatures enter / die ...": triggers once for the batch of moves made while resolving one effect.
registerTrigger('ChangesZoneAll', {
  handledParams: ['ValidCards', 'Origin', 'Destination', 'ExcludedDestinations', 'ExcludedOrigins', 'ValidCause', 'InvertValidCause'],
  events: ['ChangesZone'],
  matches(tc, ev) {
    const p = tc.trig.params;
    if (!zoneMatch(p.Origin, ev.from) && p.Origin !== 'Any') return false;
    if (!zoneMatch(p.Destination, ev.to)) return false;
    if (p.ExcludedDestinations && zoneMatch(p.ExcludedDestinations, ev.to)) return false;
    if (p.ExcludedOrigins && zoneMatch(p.ExcludedOrigins, ev.from)) return false;
    if (!validCard(tc, ev, 'ValidCards')) return false;
    // "if it wasn't put onto the battlefield with a land play" (Deep Gnome Terramancer)
    const ex = ev.extra as { cause?: string; byCtrl?: string } | undefined;
    if (p.ValidCause === 'LandAbility') {
      const played = ex?.cause === 'landPlay';
      if (played === (p.InvertValidCause === 'True')) return false;
    } else if (p.ValidCause === 'SpellAbility.YouCtrl') {
      // "Whenever one or more cards are put into exile by a spell or ability you control" (The Madcap Jester, Ranar)
      if (ex?.byCtrl !== tc.controller) return false;
    } else if (p.ValidCause === 'SpellAbility.OppCtrl') {
      if (!ex?.byCtrl || !tc.g.opponents(tc.controller).includes(ex.byCtrl as never)) return false;
    }
    // "put that many counters" (TriggerCount$Amount) and "those cards" (TriggeredCards) cover the whole batch
    const id = ev.card ?? '';
    const queued = tc.g.s.pending.filter((t) => t.source === tc.source.id && t.trigger.raw === tc.trig.raw && t.trigger.params.Execute === p.Execute);
    if (queued.length) {
      for (const t of queued) {
        const cards = (t.event.extra?.cards as string[] | undefined) ?? [];
        const old = (t.event.extra?.oldCards as string[] | undefined) ?? [];
        if (!cards.includes(id)) t.event = { ...t.event, amount: cards.length + 1, extra: { ...t.event.extra, cards: [...cards, id], oldCards: [...old, ev.oldId ?? id] } };
      }
      return false;
    }
    tc.event = { ...ev, amount: 1, extra: { ...ev.extra, cards: [id], oldCards: [ev.oldId ?? id] } };
    return true;
  },
});

registerTrigger('Cycled', {
  handledParams: ['ValidCard', 'ValidPlayer'],
  events: ['Cycled'],
  matches(tc, ev) { return validCard(tc, ev) && validPlayer(tc, ev, 'ValidPlayer', ev.player); },
});

// One trigger per blocking creature; ValidCard = the attacker, ValidBlocker = the blocker.
registerTrigger('AttackerBlockedByCreature', {
  handledParams: ['ValidCard', 'ValidBlocker', 'ValidBlocked'],
  events: ['Blocks'],
  matches(tc, ev) {
    const attacker = ev.attackers?.[0] ? tc.g.obj(ev.attackers[0]) : undefined;
    const blocker = ev.card ? tc.g.obj(ev.card) : undefined;
    if (!attacker || !blocker) return false;
    const fc = trigFc(tc, ev);
    const p = tc.trig.params;
    if (p.ValidCard && !matchesFilter(fc, p.ValidCard, attacker)) return false;
    if (p.ValidBlocker && !matchesFilter(fc, p.ValidBlocker, blocker)) return false;
    // ValidBlocked$ (on this mode) describes the blocking creature too: "becomes blocked by a creature"
    if (p.ValidBlocked && !matchesFilter(fc, p.ValidBlocked, blocker)) return false;
    return true;
  },
});

// State trigger (603.8): checked after every state-based-action pass; does not retrigger while an instance is waiting / on the stack.
// AI-only hint params (LowPriority, MaxRollsPerTurn, ...) carry no rules meaning.
registerTrigger('Always', {
  handledParams: ['LowPriority', 'MaxRollsPerTurn', 'HasAttackableCreature', 'HasValidOpponentTarget', 'HasAvailableInstantSorcery', 'DevotionExceedsRollCost', 'StopIfUnlimitedHandSize'],
  events: ['Always'],
  matches(tc) {
    if (alreadyQueued(tc, true)) return false;
    // a state trigger whose condition stays true after it resolves (e.g. it resolved by hand) would trigger forever: cap it per turn
    // (counted in events.ts when it actually triggers)
    return (tc.g.s.abilityUses[alwaysKey(tc.g.s.turn, tc.source.id, tc.trig)] ?? 0) < 5;
  },
});

registerTrigger('CounterAddedOnce', {
  handledParams: ['ValidCard', 'CounterType', 'ValidPlayer', 'ValidSource'],
  events: ['CounterAdded'],
  matches(tc, ev) {
    if (tc.trig.params.ValidSource === 'You' && ev.extra?.placer !== tc.controller) return false;
    const t = tc.trig.params.CounterType;
    if (t && (ev.extra?.counter as string | undefined) !== t) return false;
    if (tc.trig.params.ValidPlayer && !validPlayer(tc, ev, 'ValidPlayer', ev.player)) return false;
    if (!validCard(tc, ev)) return false;
    // once for each permanent or player, counting every counter it got at the same time
    const queued = tc.g.s.pending.filter((t) => t.source === tc.source.id && t.trigger.raw === tc.trig.raw && t.event.card === ev.card && t.event.player === ev.player);
    for (const t of queued) t.event = { ...t.event, amount: (t.event.amount ?? 0) + (ev.amount ?? 0) };
    return !queued.length;
  },
});

// "Whenever a time counter is removed from CARDNAME while it's exiled" (Aeon Chronicler, suspend payoffs)
registerTrigger('CounterRemoved', {
  handledParams: ['ValidCard', 'CounterType', 'NewCounterAmount'],
  events: ['CounterRemoved'],
  matches(tc, ev) {
    const p = tc.trig.params;
    if (p.CounterType && (ev.extra?.counter as string | undefined) !== p.CounterType) return false;
    if (p.NewCounterAmount !== undefined) {
      const o = ev.card ? tc.g.s.objects[ev.card] : undefined;
      if (!o || (o.counters[p.CounterType ?? ''] ?? 0) !== parseInt(p.NewCounterAmount, 10)) return false;
    }
    return validCard(tc, ev);
  },
});

registerTrigger('AttackersDeclaredOneTarget', {
  handledParams: ['AttackedTarget', 'ValidAttackers', 'AttackingPlayer', 'ValidAttackersAmount'],
  events: ['AttackersDeclared'],
  matches(tc, ev) {
    const p = tc.trig.params;
    if (!validPlayer(tc, ev, 'AttackingPlayer', ev.player)) return false;
    const combat = tc.g.s.combat;
    if (!combat) return false;
    const fc = trigFc(tc, ev);
    const ids = (ev.attackers ?? []).filter((id) => { const o = tc.g.obj(id); return o && (!p.ValidAttackers || matchesFilter(fc, p.ValidAttackers, o)); });
    if (!ids.length) return false;
    const targets = new Set(ids.map((id) => { const a = combat.attackers.find((x) => x.id === id); return a ? `${a.target.kind}:${a.target.id}` : ''; }));
    if (targets.size !== 1) return false;
    const a0 = combat.attackers.find((x) => x.id === ids[0])!;
    // "attacks a player alone" (EQ1) / "two or more creatures attack" (GE2): counted on that one target
    const m = /^(EQ|GE)(\d+)$/.exec(p.ValidAttackersAmount ?? '');
    if (m && !(m[1] === 'EQ' ? ids.length === +m[2] : ids.length >= +m[2])) return false;
    if (!p.AttackedTarget) return true;
    const cand = a0.target.kind === 'player' ? a0.target.id : tc.g.obj(a0.target.id);
    return !!cand && matchesFilter(fc, p.AttackedTarget, cand);
  },
});

export type { GameEvent };
void eventCard;


// "Whenever you exert a creature" (Mode$ Exerted): exerting as an attack cost or as an ability cost
registerTrigger('Exerted', {
  handledParams: ['ValidCard', 'ValidPlayer'],
  events: ['Exerted'],
  matches(tc, ev) {
    return validCard(tc, ev, 'ValidCard');
  },
});

registerTrigger('Connives', {
  handledParams: ['ValidCard'],
  events: ['Connives'],
  matches(tc, ev) {
    return validCard(tc, ev, 'ValidCard');
  },
});

// "Whenever you expend 4": fired once for each total of mana spent on spells this turn (cast.ts)
registerTrigger('ManaExpend', {
  handledParams: ['Amount', 'Player'],
  events: ['ManaExpend'],
  matches(tc, ev) {
    if (tc.trig.params.Amount && Number(tc.trig.params.Amount) !== ev.amount) return false;
    return validPlayer(tc, ev, 'Player', ev.player);
  },
});

// "Whenever you put one or more counters on a creature you don't control" / "whenever an opponent puts counters on a creature
// they control" (Bold Plagiarist): once per batch; ValidObjectToSource reads YouCtrl from the placer's side
registerTrigger('CounterPlayerAddedAll', {
  handledParams: ['ValidSource', 'ValidObject', 'ValidObjectToSource', 'CounterType'],
  events: ['CounterAdded'],
  matches(tc, ev) {
    const placer = ev.extra?.placer as string | undefined;
    if (!placer) return false;
    const p = tc.trig.params;
    if (p.CounterType && ev.extra?.counter !== p.CounterType) return false;
    if (p.ValidSource && !validPlayer(tc, ev, 'ValidSource', placer)) return false;
    if (ev.card) {
      const o = tc.g.obj(ev.card);
      if (!o) return false;
      if (p.ValidObject && !matchesFilter(trigFc(tc, ev), p.ValidObject, o)) return false;
      if (p.ValidObjectToSource) {
        const fc = { ...trigFc(tc, ev), controller: placer };
        if (!matchesFilter(fc, p.ValidObjectToSource, o)) return false;
      }
    } else if (p.ValidObjectToSource || (p.ValidObject && !p.ValidObject.split(',').includes('Player'))) return false; // a player got them
    // once for each permanent or player, counting every counter it got at the same time
    const queued = tc.g.s.pending.filter((t) => t.source === tc.source.id && t.trigger.raw === tc.trig.raw && t.event.card === ev.card && t.event.player === ev.player);
    for (const t of queued) t.event = { ...t.event, amount: (t.event.amount ?? 0) + (ev.amount ?? 0) };
    return !queued.length;
  },
});

// "Whenever one or more opponents lose life" (Emet-Selch of the Third Seat): once for the batch of life loss from one event.
registerTrigger('LifeLostAll', {
  handledParams: ['ValidPlayer', 'ValidAmountEach'],
  events: ['LifeLost'],
  matches(tc, ev) {
    if (!validPlayer(tc, ev, 'ValidPlayer', ev.player)) return false;
    // "one or more opponents each lose exactly 1 life" (Ob Nixilis, Captive Kingpin)
    const each = /^EQ(\d+)$/.exec(tc.trig.params.ValidAmountEach ?? '');
    if (each && ev.amount !== +each[1]) return false;
    return !alreadyQueued(tc, false);
  },
});

// "Whenever one or more +1/+1 counters are put on one or more Humans you control" (Cloaked Cadet): once per batch
registerTrigger('CounterAddedAll', {
  handledParams: ['Valid', 'CounterType'],
  events: ['CounterAdded'],
  matches(tc, ev) {
    const p = tc.trig.params;
    if (p.CounterType && (ev.extra?.counter as string | undefined) !== p.CounterType) return false;
    const o = ev.card ? tc.g.obj(ev.card) : ev.target?.kind === 'object' ? tc.g.obj(ev.target.id) : undefined;
    if (!o || (p.Valid && !matchesFilter(trigFc(tc, ev), p.Valid, o))) return false;
    const queued = tc.g.s.pending.filter((t) => t.source === tc.source.id && t.trigger.raw === tc.trig.raw);
    for (const t of queued) t.event = { ...t.event, amount: (t.event.amount ?? 0) + (ev.amount ?? 0) };
    return !queued.length;
  },
});

// "Whenever an opponent shuffles their library" (Cosi's Trickster), "whenever you proliferate" (Ezuri, Stalker of Spheres)
for (const [mode, type] of [['Shuffled', 'Shuffled'], ['Proliferate', 'Proliferated']] as const) {
  registerTrigger(mode, {
    handledParams: ['ValidPlayer'],
    events: [type],
    matches: (tc, ev) => validPlayer(tc, ev, 'ValidPlayer', ev.player),
  });
}

registerTrigger('PhaseOut', {
  handledParams: ['ValidCard'],
  events: ['PhasedOut'],
  matches: (tc, ev) => validCard(tc, ev),
});

// "Whenever one or more other permanents phase out" (The War Doctor): once for the batch
registerTrigger('PhaseOutAll', {
  handledParams: ['ValidCards'],
  events: ['PhasedOut'],
  matches: (tc, ev) => ev.card !== tc.source.id && !alreadyQueued(tc, false),
});

registerTrigger('PhaseIn', {
  handledParams: ['ValidCard'],
  events: ['PhasedIn'],
  matches: (tc, ev) => validCard(tc, ev),
});

// "Whenever one or more loyalty counters are removed": one trigger, TriggerCount$Amount being all of them
registerTrigger('CounterRemovedOnce', {
  handledParams: ['ValidCard', 'CounterType'],
  events: ['CounterRemoved'],
  matches(tc, ev) {
    const t = tc.trig.params.CounterType;
    if ((t && ev.extra?.counter !== t) || !validCard(tc, ev)) return false;
    const queued = tc.g.s.pending.filter((x) => x.source === tc.source.id && x.trigger.raw === tc.trig.raw);
    for (const t of queued) t.event = { ...t.event, amount: (t.event.amount ?? 0) + (ev.amount ?? 0) };
    return !queued.length;
  },
});

// "Whenever one or more Merfolk you control become tapped"
registerTrigger('TapAll', {
  handledParams: ['ValidCards'],
  events: ['Taps'],
  matches: (tc, ev) => validCard(tc, ev, 'ValidCards') && !alreadyQueued(tc, false),
});

registerTrigger('CollectEvidence', {
  handledParams: ['ValidPlayer'],
  events: ['CollectedEvidence'],
  matches: (tc, ev) => validPlayer(tc, ev, 'ValidPlayer', ev.player),
});

// "Whenever one or more creatures you control become blocked": once per declare-blockers
registerTrigger('AttackerBlockedOnce', {
  handledParams: ['ValidCard'],
  events: ['AttackerBlocked'],
  matches: (tc, ev) => validCard(tc, ev) && !alreadyQueued(tc, false),
});
