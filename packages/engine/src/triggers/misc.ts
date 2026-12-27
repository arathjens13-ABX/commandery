import { stepMatches } from '../phases.js';
import type { TrigCtx } from '../registry.js';
import type { GameEvent, StackItem } from '../state.js';
import type { PlayerId } from '@commandery/shared';
import type { ObjectId } from '@commandery/shared';
// Smaller trigger modes sharing the same matcher shape.
import { registerTrigger } from '../registry.js';
import { validCard, validPlayer } from './common.js';
import { matchesFilter } from '../filters.js';
import { trigFc } from './common.js';
import { spellSaMatches } from './spellCast.js';

registerTrigger('Sacrificed', { handledParams: ['ValidCard', 'ValidPlayer', 'WhileKeyword'], events: ['Sacrificed'], matches(tc, ev) {
  // "When you sacrifice CARDNAME while casting a spell with emerge" (Foul Emissary)
  if (tc.trig.params.WhileKeyword && !(tc.trig.params.WhileKeyword === 'Spell.withEmerge' && ev.extra?.emerge)) return false;
  return validCard(tc, ev) && validPlayer(tc, ev, 'ValidPlayer', ev.player); } });
// "When a spell or ability an opponent controls causes you to discard it" (ValidCause$ SpellAbility.OppCtrl): this was ignored
const causedByOpponent = (tc: TrigCtx, ev: GameEvent): boolean => tc.trig.params.ValidCause !== 'SpellAbility.OppCtrl'
  || (!ev.extra?.asCost && !!tc.g.resolvingCtrl && !!ev.player && tc.g.opponents(ev.player).includes(tc.g.resolvingCtrl as PlayerId));
registerTrigger('Discarded', { handledParams: ['ValidCard', 'ValidPlayer', 'ValidCause'], events: ['Discarded'], matches(tc, ev) { return validCard(tc, ev) && validPlayer(tc, ev, 'ValidPlayer', ev.player) && causedByOpponent(tc, ev); } });
// "Whenever you discard one or more cards": once per batch; ValidCard keeps only matching cards and TriggerCount$Amount counts them
registerTrigger('DiscardedAll', {
  handledParams: ['ValidCard', 'ValidPlayer', 'ValidCause'],
  events: ['DiscardedAll'],
  matches(tc, ev) {
    if (!validPlayer(tc, ev, 'ValidPlayer', ev.player) || !causedByOpponent(tc, ev)) return false;
    const vc = tc.trig.params.ValidCard;
    if (!vc) return true;
    const fc = trigFc(tc, ev);
    const ids = ((ev.extra?.cards as string[] | undefined) ?? []).filter((id) => { const o = tc.g.s.objects[id]; return !!o && matchesFilter(fc, vc, o); });
    if (!ids.length) return false;
    tc.event = { ...ev, amount: ids.length, extra: { ...ev.extra, cards: ids } };
    return true;
  },
});
// "Whenever you scry / surveil": once per scry; ToBottom$ only when cards went to the bottom (amount = that many)
registerTrigger('Scry', {
  handledParams: ['ValidPlayer', 'ToBottom'],
  events: ['Scry'],
  matches(tc, ev) { return validPlayer(tc, ev, 'ValidPlayer', ev.player) && (tc.trig.params.ToBottom !== 'True' || ((ev.extra?.bottom as number | undefined) ?? 0) > 0); },
});
registerTrigger('Surveil', {
  handledParams: ['ValidPlayer'],
  events: ['Surveil'],
  matches(tc, ev) { return validPlayer(tc, ev, 'ValidPlayer', ev.player); },
});
// "Whenever you commit a crime" (700.13): emitted by announceTargets
registerTrigger('CommitCrime', {
  handledParams: ['ValidPlayer'],
  events: ['CommitCrime'],
  matches(tc, ev) { return validPlayer(tc, ev, 'ValidPlayer', ev.player); },
});
registerTrigger('LifeGained', {
  handledParams: ['ValidPlayer', 'Spell', 'FirstTime', 'ValidSource'],
  events: ['LifeGained'],
  matches(tc, ev) { return validPlayer(tc, ev, 'ValidPlayer', ev.player); },
});
registerTrigger('LifeLost', { handledParams: ['ValidPlayer', 'ValidSource'], events: ['LifeLost'], matches(tc, ev) { return validPlayer(tc, ev, 'ValidPlayer', ev.player); } });
registerTrigger('CounterAdded', {
  handledParams: ['ValidCard', 'CounterType', 'ValidPlayer', 'ChapterNum', 'LastChapter', 'CounterAmount', 'ValidSource'],
  events: ['CounterAdded'],
  matches(tc, ev) {
    // "Whenever you put a counter on ..." (ValidSource$ You): counters an opponent puts there do not count
    if (tc.trig.params.ValidSource === 'You' && ev.extra?.placer !== tc.controller) return false;
    const t = tc.trig.params.CounterType;
    if (t && (ev.extra?.counter as string | undefined) !== t) return false;
    const ch = tc.trig.params.ChapterNum;
    if (ch !== undefined) {
      // Saga chapter: lore counters went from below the chapter number to at least that number (714.2b)
      const n = parseInt(ch, 10);
      const before = (ev.extra?.old as number | undefined) ?? 0;
      const after = (ev.extra?.new as number | undefined) ?? before + (ev.amount ?? 0);
      if (!(before < n && after >= n)) return false;
    }
    if (tc.trig.params.ValidPlayer) { if (!validPlayer(tc, ev, 'ValidPlayer', ev.player)) return false; }
    // "when the fourth time counter is put on it" (CounterAmount$ EQ4): the count reached exactly that number with this event
    const ca = tc.trig.params.CounterAmount ? /^EQ(\d+)$/.exec(tc.trig.params.CounterAmount) : null;
    if (tc.trig.params.CounterAmount) {
      if (!ca) return false;
      const n = +ca[1];
      const before = (ev.extra?.old as number | undefined) ?? 0;
      const after = (ev.extra?.new as number | undefined) ?? before + (ev.amount ?? 0);
      if (!(before < n && after >= n)) return false;
    }
    return validCard(tc, ev);
  },
});
// Attacker$ True/False: "becomes tapped, if it isn't being declared as an attacker" (Verity Circle, Rhoda)
registerTrigger('Taps', { handledParams: ['ValidCard', 'Attacker', 'ValidPlayer', 'Teamwork'], events: ['Taps'], matches(tc, ev) {
  // "Whenever you tap a creature an opponent controls": by your spell or ability, not their own attack or cost
  if (tc.trig.params.ValidPlayer === 'You' && tc.g.resolvingCtrl !== tc.controller) return false;
  if (tc.trig.params.Teamwork === 'True' && !ev.extra?.teamwork) return false;
  const a = tc.trig.params.Attacker; if (a && (a === 'True') !== !!ev.extra?.attacker) return false; return validCard(tc, ev); } });
// Phase$ Untap: "becomes untapped during your untap step" (The Ninth Doctor)
// "Whenever equipped creature mentors a creature": the card is the one mentored, the source the mentor
registerTrigger('Mentored', { handledParams: ['ValidSource', 'ValidCard'], events: ['Mentored'], matches(tc, ev) { return validCard(tc, ev, 'ValidSource', ev.source ? tc.g.obj(ev.source) : undefined) && validCard(tc, ev); } });
registerTrigger('Untaps', { handledParams: ['ValidCard', 'Phase'], events: ['Untaps'], matches(tc, ev) { return stepMatches(tc.trig.params.Phase, tc.g.s.step) && validCard(tc, ev); } });
registerTrigger('AbilityResolves', {
  handledParams: ['ValidSource', 'ValidSpellAbility'],
  events: ['AbilityResolves'],
  matches(tc, ev) {
    if (!validCard(tc, ev, 'ValidSource')) return false;
    const want = tc.trig.params.ValidSpellAbility;
    if (!want) return true;
    const m = /^(Ability|Triggered)(\.LastChapter)?$/.exec(want);
    if (!m) return false;
    if (m[1] === 'Triggered' && ev.extra?.kind !== 'triggered') return false;
    return !m[2] || ev.extra?.lastChapter === true;
  },
});
registerTrigger('TapsForMana', {
  handledParams: ['ValidCard', 'Produced', 'Static', 'Activator'],
  events: ['TapsForMana'],
  matches(tc, ev) {
    if (!validCard(tc, ev)) return false;
    // "Whenever you tap a land for mana" (Mirari's Wake, Zendikar Resurgent): only the activating player
    if (tc.trig.params.Activator && !validPlayer(tc, ev, 'Activator', ev.player)) return false;
    const want = tc.trig.params.Produced;
    if (want) {
      const prod = (ev.extra?.produced as string[] | undefined) ?? [];
      // "Produced$ G" (tapped for {G}); "Produced$ Any"-style words accept any mana
      if (/^[WUBRGC]$/.test(want.trim()) && !prod.includes(want.trim())) return false;
      if (want === 'ChosenColor' && !(tc.source.chosen.color && prod.includes(tc.source.chosen.color))) return false;
      if (!prod.length) return false;
    }
    return true;
  },
});
// "Whenever a land's ability causes you to add one or more mana of the chosen color" (Caged Sun): lands make mana with mana
// abilities, so this is read from the same event as TapsForMana; the "!ManaAbility" half matches nothing
registerTrigger('ManaAdded', {
  handledParams: ['ValidSource', 'ValidSA', 'Produced', 'Player', 'Static'],
  events: ['TapsForMana'],
  matches(tc, ev) {
    const p = tc.trig.params;
    if (p.ValidSA && p.ValidSA !== 'SpellAbility.ManaAbility') return false;
    if (p.ValidSource && !validCard(tc, ev, 'ValidSource')) return false;
    if (p.Player && !validPlayer(tc, ev, 'Player', ev.player)) return false;
    const prod = (ev.extra?.produced as string[] | undefined) ?? [];
    if (p.Produced === 'ChosenColor') return !!tc.source.chosen.color && prod.includes(tc.source.chosen.color);
    return prod.length > 0;
  },
});
registerTrigger('LandPlayed', { handledParams: ['ValidCard', 'ValidPlayer', 'ValidSA', 'NotFirstLand'], events: ['LandPlayed'], matches(tc, ev) { if (tc.trig.params.NotFirstLand === 'True' && (tc.g.player(ev.player!).landsPlayed ?? 0) < 2) return false; return validCard(tc, ev) && validPlayer(tc, ev, 'ValidPlayer', ev.player) && (!tc.trig.params.ValidSA || spellSaMatches(tc, ev, tc.trig.params.ValidSA)); } });
registerTrigger('RingTemptsYou', { handledParams: ['ValidCard', 'ValidPlayer'], events: ['RingTemptsYou'], matches(tc, ev) { return validCard(tc, ev) && validPlayer(tc, ev, 'ValidPlayer', ev.player); } });
// "Whenever you win a coin flip" (Krark's Thumb, Toothy and Zndrsplt): only called flips have a winner
registerTrigger('FlippedCoin', {
  handledParams: ['ValidPlayer', 'ValidResult'],
  events: ['FlippedCoin'],
  matches(tc, ev) {
    const r = tc.trig.params.ValidResult;
    const won = (ev.extra as { won?: boolean } | undefined)?.won;
    if (r && (won === undefined || (r === 'Win') !== won)) return false;
    return validPlayer(tc, ev, 'ValidPlayer', ev.player);
  },
});
registerTrigger('MadnessExiled', { handledParams: ['ValidCard'], events: ['MadnessExiled'], matches(tc, ev) { return validCard(tc, ev); } });
registerTrigger('Transformed', { handledParams: ['ValidCard'], events: ['Transformed'], matches(tc, ev) { return validCard(tc, ev); } });
registerTrigger('BecomeMonstrous', { handledParams: ['ValidCard'], events: ['BecomeMonstrous'], matches(tc, ev) { return validCard(tc, ev); } });
registerTrigger('TurnFaceUp', { handledParams: ['ValidCard'], events: ['TurnFaceUp'], matches(tc, ev) { return validCard(tc, ev); } });
/** One alternative of BecomesTarget's ValidSource$: what is doing the targeting ("Spell.Aura", "SpellAbility.OppCtrl", "Ability.Land+YouCtrl"). */
function targetedBy(tc: TrigCtx, ev: GameEvent, alt: string, item: StackItem | undefined): boolean {
  const [head, ...props] = alt.split(/[.+]/);
  const spell = item?.kind === 'spell';
  const src = ev.source ? tc.g.obj(ev.source) ?? tc.g.s.lki[ev.source]?.obj : undefined;
  const fc = trigFc(tc, ev);
  if (head === 'Spell') { if (item && !spell) return false; }
  else if (head === 'Ability') { if (item && spell) return false; }
  else if (head === 'Activated' || head === 'Triggered') { if (item && item.kind !== head.toLowerCase()) return false; }
  else if (head !== 'SpellAbility') return (!item || spell) && !!src && matchesFilter(fc, alt, src);
  return props.every((pr) => {
    if (pr === 'OppCtrl') return ev.player !== tc.controller;
    if (pr === 'YouCtrl') return ev.player === tc.controller;
    // "the target of a backup ability" (Mirror-Shield Hoplite)
    if (pr === 'Backup') return item?.ability.params.OfKeyword === 'Backup';
    if (pr.startsWith('numTargets')) return true; // judged by the ability itself
    return !!src && matchesFilter(fc, `Card.${pr}`, src);
  });
}

registerTrigger('BecomesTarget', {
  handledParams: ['ValidTarget', 'ValidSource', 'SourceType', 'Ward'],
  events: ['BecomesTarget'],
  matches(tc, ev) {
    const p = tc.trig.params;
    if (!validCard(tc, ev, 'ValidTarget')) return false;
    if (p.ValidSource) {
      const item = tc.g.s.stack.find((i) => i.id === (ev.extra as { itemId?: string } | undefined)?.itemId);
      if (!p.ValidSource.split(',').some((alt) => targetedBy(tc, ev, alt.trim(), item))) return false;
    }
    return true;
  },
});

registerTrigger('BecomesTargetOnce', {
  handledParams: ['ValidTarget', 'ValidSource', 'ValidCause'],
  events: ['BecomesTargetOnce'],
  matches(tc, ev) {
    const p = tc.trig.params;
    const ex = (ev.extra ?? {}) as { kind?: string; cards?: string[]; players?: string[]; changedBy?: string };
    if (ex.changedBy && p.ValidCause?.includes(`!named${ex.changedBy}`)) return false;
    const fc = trigFc(tc, ev);
    if (p.ValidTarget) {
      const cands: (string | import('../state.js').GameObject)[] = [...(ex.players ?? []), ...(ex.cards ?? []).map((id) => tc.g.obj(id)).filter((o): o is import('../state.js').GameObject => !!o)];
      if (!cands.some((c) => matchesFilter(fc, p.ValidTarget, c))) return false;
    }
    if (p.ValidSource) {
      const alts = p.ValidSource.split(',').map((x) => x.trim());
      const ok = alts.some((a) => {
        const [head, ...props] = a.split(/[.+]/);
        if (head === 'Activated' && ex.kind !== 'activated') return false;
        if (head === 'Spell' && ex.kind !== 'spell') return false;
        if (head === 'Triggered' && ex.kind !== 'triggered') return false;
        return props.every((pr) => pr === 'OppCtrl' ? tc.g.opponents(tc.controller).includes(ev.player!) : pr === 'YouCtrl' ? ev.player === tc.controller : false);
      });
      if (!ok) return false;
    }
    if (p.ValidCause) {
      const src = ev.source ? tc.g.obj(ev.source) ?? tc.g.s.lki[ev.source]?.obj : undefined;
      if (!src || !matchesFilter(fc, p.ValidCause, src)) return false;
    }
    return true;
  },
});
// Rooms (709.5): "When you unlock this door" (ThisDoor$: only the door the trigger is printed on) and "whenever you fully unlock a Room"
registerTrigger('UnlockDoor', {
  handledParams: ['ValidPlayer', 'ValidCard', 'ThisDoor'],
  events: ['UnlockDoor'],
  matches(tc, ev) {
    if (!validPlayer(tc, ev, 'ValidPlayer', ev.player) || !validCard(tc, ev)) return false;
    if (tc.trig.params.ThisDoor === 'True') {
      const d = tc.g.def(tc.source);
      const door = d?.faces.findIndex((f) => f.triggers.includes(tc.trig));
      if (door === undefined || door < 0 || door !== ev.extra?.door) return false;
    }
    return true;
  },
});
registerTrigger('FullyUnlock', {
  handledParams: ['ValidPlayer', 'ValidCard'],
  events: ['FullyUnlock'],
  matches(tc, ev) { return validPlayer(tc, ev, 'ValidPlayer', ev.player) && validCard(tc, ev); },
});

registerTrigger('LosesGame', { handledParams: ['ValidPlayer'], events: ['LosesGame'], matches(tc, ev) { return validPlayer(tc, ev, 'ValidPlayer', ev.player); } });

registerTrigger('DamagePreventedOnce', {
  handledParams: ['ValidTarget', 'ValidSource'],
  events: ['DamagePreventedOnce'],
  matches(tc, ev) {
    const t = ev.target;
    if (tc.trig.params.ValidTarget) {
      if (!t) return false;
      if (t.kind === 'player') { if (!validPlayer(tc, ev, 'ValidTarget', t.id)) return false; }
      else { const o = tc.g.obj(t.id); if (!o || !matchesFilter(trigFc(tc, ev), tc.trig.params.ValidTarget, o)) return false; }
    }
    if (tc.trig.params.ValidSource) { const so = ev.source ? tc.g.obj(ev.source) ?? tc.g.s.lki[ev.source]?.obj : undefined; if (!so || !matchesFilter(trigFc(tc, ev), tc.trig.params.ValidSource, so)) return false; }
    return true;
  },
});

// "Whenever day becomes night or night becomes day" (Brimstone Vandal, Celestus Sanctifier)
registerTrigger('DayTimeChanges', {
  handledParams: [],
  events: ['DayTimeChanges'],
  matches() { return true; },
});
// "Whenever an Aura becomes attached to CARDNAME" / "Whenever CARDNAME becomes attached to a creature": ev.card = attachment, ev.target = host
registerTrigger('Attached', {
  handledParams: ['ValidSource', 'ValidTarget'],
  events: ['Attached'],
  matches(tc, ev) {
    const g = tc.g;
    const src = ev.card ? g.obj(ev.card) : undefined;
    const host = ev.target?.kind === 'object' ? g.obj(ev.target.id) : undefined;
    if (!src || !host) return false;
    const fc = trigFc(tc, ev);
    const p = tc.trig.params;
    if (p.ValidSource && !matchesFilter(fc, p.ValidSource, src)) return false;
    if (p.ValidTarget && !matchesFilter(fc, p.ValidTarget, host)) return false;
    return true;
  },
});

// "Whenever a spell or ability you control counters a spell" (Baral, Lullmage Mentor): ev.player = the controller of the countering ability
registerTrigger('Countered', {
  handledParams: ['ValidCause', 'ValidSA', 'ValidCard'],
  events: ['Countered'],
  matches(tc, ev) {
    const spec = tc.trig.params.ValidCause;
    if (spec) {
      if (/YouCtrl/.test(spec) && ev.player !== tc.controller) return false;
      if (/OppCtrl/.test(spec) && ev.player === tc.controller) return false;
    }
    return validCard(tc, ev);
  },
});
// "Whenever CARDNAME's cumulative upkeep is paid" (Balduvian Fallen, Heart of Bogardan)
registerTrigger('PayCumulativeUpkeep', {
  handledParams: ['ValidCard', 'Paid'],
  events: ['PayCumulativeUpkeep'],
  matches(tc, ev) {
    const want = tc.trig.params.Paid;
    if (want !== undefined && (want === 'True') !== !!ev.extra?.paid) return false;
    return validCard(tc, ev);
  },
});

// "Whenever CARDNAME evolves" (Watchful Radstag): emitted by Evolve's resolution (keywords/mechanics.ts EvolvedEvent)
registerTrigger('Evolved', { handledParams: ['ValidCard'], events: ['Evolved'], matches(tc, ev) { return validCard(tc, ev); } });
// "Whenever a creature is exiled from the battlefield" (Soulherder): any ChangesZone into exile
registerTrigger('Exiled', {
  handledParams: ['ValidCard', 'Origin', 'ValidCause'],
  events: ['ChangesZone'],
  matches(tc, ev) {
    if (ev.to !== 'exile') return false;
    const o = tc.trig.params.Origin;
    if (o && o !== 'Any' && !o.split(',').map((x) => x.trim().toLowerCase()).includes(String(ev.from).toLowerCase())) return false;
    return validCard(tc, ev);
  },
});
// "Whenever you seek one or more cards" (Alchemy): once per seek
registerTrigger('SeekAll', {
  handledParams: ['ValidPlayer'],
  events: ['Seek'],
  matches(tc, ev) { return validPlayer(tc, ev, 'ValidPlayer', ev.player); },
});

// "Whenever CARDNAME becomes unattached from a permanent" (Grafted Exoskeleton). TriggeredObject is the permanent.
registerTrigger('Unattached', {
  handledParams: ['ValidAttachment', 'ValidObject'],
  events: ['Unattached'],
  matches(tc, ev) {
    const att = ev.extra?.attachment ? tc.g.obj(ev.extra.attachment as ObjectId) : undefined;
    const host = ev.card ? tc.g.obj(ev.card) : undefined;
    if (!att || !host) return false;
    const fc = trigFc(tc, ev);
    const p = tc.trig.params;
    return (!p.ValidAttachment || matchesFilter(fc, p.ValidAttachment, att)) && (!p.ValidObject || matchesFilter(fc, p.ValidObject, host));
  },
});

// "Whenever a creature an opponent controls is dealt excess noncombat damage" (Fall of Cair Andros); TriggerCount$Amount is the excess
registerTrigger('ExcessDamage', {
  handledParams: ['ValidTarget', 'CombatDamage'],
  events: ['ExcessDamage'],
  matches(tc, ev) {
    const p = tc.trig.params;
    const o = ev.card ? tc.g.obj(ev.card) : undefined;
    if (!o || (p.CombatDamage !== undefined && (p.CombatDamage === 'True') !== !!ev.isCombat)) return false;
    return !p.ValidTarget || matchesFilter(trigFc(tc, ev), p.ValidTarget, o);
  },
});

// "Whenever one or more creatures block" (Tide of War): combat.ts, once per combat
registerTrigger('BlockersDeclared', { handledParams: [], events: ['BlockersDeclared'], matches: () => true });
