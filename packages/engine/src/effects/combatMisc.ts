// RemoveFromCombat (506.4): the creature stops being an attacking / blocking creature.
import { registerEffect } from '../registry.js';
import { emit } from '../events.js';
import { subjects, playersOf } from './util.js';
import { attackTargetsFor } from '../combat.js';
import { EngineUnsupported } from '../resolve.js';
import { addEffect, durationFromForge } from '../effectsUtil.js';
import type { ScriptAbility } from '@commandery/shared';
import type { DelayedTrigger } from '../state.js';

registerEffect('RemoveFromCombat', {
  handledParams: ['Defined', 'ValidTgts', 'TgtPrompt', 'UnblockCreaturesBlockedOnlyBy', 'RememberRemovedFromCombat'],
  *resolve(ctx, ab) {
    const g = ctx.g;
    const cb = g.s.combat;
    if (!cb) return;
    const ids = new Set(subjects(ctx, ab, 'Self').objects.map((o) => o.id));
    // "Creatures blocked only by it become unblocked" (the param names the removed blockers)
    const unblockBy = ab.params.UnblockCreaturesBlockedOnlyBy ? new Set(subjects(ctx, { ...ab, params: { Defined: ab.params.UnblockCreaturesBlockedOnlyBy } }, 'Self').objects.map((o) => o.id)) : undefined;
    for (const id of ids) {
      const wasIn = cb.attackers.some((a) => a.id === id) || !!cb.blocks[id];
      if (!wasIn) continue;
      cb.attackers = cb.attackers.filter((a) => a.id !== id);
      delete cb.blocks[id];
      for (const b of Object.keys(cb.blocks)) cb.blocks[b] = cb.blocks[b].filter((x) => x !== id);
      for (const a of cb.attackers) {
        if (!a.blockedBy.includes(id)) continue;
        a.blockedBy = a.blockedBy.filter((b) => b !== id);
        if (unblockBy?.has(id) && a.blockedBy.length === 0) a.blocked = false;
      }
      if (ab.params.RememberRemovedFromCombat === 'True') ctx.remembered.push(id);
      g.log(`${g.r(id)} is removed from combat.`);
    }
    g.touch();
  },
});

// SkipPhase: "target player skips their next untap step / combat phase [this turn] / all combat phases of their next turn"
registerEffect('SkipPhase', {
  handledParams: ['Defined', 'ValidTgts', 'Step', 'Phase', 'Duration', 'Start', 'IsCurse', 'TgtPrompt'],
  *resolve(ctx, ab) {
    const g = ctx.g;
    const p = ab.params;
    const raw = (p.Step ?? p.Phase ?? '').toLowerCase();
    const what = raw === 'begincombat' || raw === 'combat' ? 'combat' : raw === 'main' || raw === 'main1' || raw === 'main2' ? 'main' : raw;
    if (!['untap', 'upkeep', 'draw', 'combat', 'main', 'end'].includes(what)) throw new EngineUnsupported(`SkipPhase ${raw}`);
    const dur = p.Duration ?? '';
    for (const pid of playersOf(ctx, ab, 'You')) {
      const pl = g.player(pid);
      const e = { what, once: true, since: g.s.turn } as NonNullable<typeof pl.skipSteps>[number];
      if (dur === 'NextThisTurn') e.turn = g.s.turn;
      else if (dur === 'EndOfTurn') { e.turn = g.s.turn; e.once = false; }
      else if (dur === 'UntilTheEndOfTargetedNextTurn' || p.Start === 'FromNext') { e.nextTurn = true; e.once = false; }
      else if (dur) throw new EngineUnsupported(`SkipPhase Duration ${dur}`);
      (pl.skipSteps ??= []).push(e);
      g.log(`${g.pn(pid)} will skip ${e.once ? 'their next' : e.nextTurn ? 'every' : 'each'} ${what === 'combat' ? 'combat phase' : what === 'main' ? 'main phase' : `${what} step`}${e.nextTurn ? ' of their next turn' : e.turn ? ' this turn' : ''}.`);
    }
    g.touch();
  },
});

// EndOfTurn: "sacrifice / exile it at the beginning of the next end step" (Ball Lightning style delayed cleanup)
registerEffect('EndOfTurn', {
  handledParams: ['Defined', 'AtEOT'],
  *resolve(ctx, ab) {
    const g = ctx.g;
    const ids = subjects(ctx, ab, 'Self').objects.map((o) => o.id);
    if (!ids.length) return;
    atNextEndStep(ctx, ids, ab.params.AtEOT ?? 'Sacrifice');
  },
});

/** "Sacrifice / exile / return it to hand at the beginning of the next end step" for `ids` (AtEOT$ on EndOfTurn, Animate ...). */
// AtEOT$ values name the action, optionally whose turn ("Your...") and when ("...Combat", "...Upkeep"; else the end step)
export function atNextEndStep(ctx: import('../registry.js').Ctx, ids: string[], how0: string, unless?: string): void {
    const g = ctx.g;
    const m = /^(Your)?(Sacrifice|Exile|Hand|Destroy|Library)(Ctrl|Combat|Upkeep)?$/.exec(how0);
    if (!m) throw new EngineUnsupported(`AtEOT ${how0}`);
    const how = m[2], Phase = m[3] === 'Combat' ? 'EndCombat' : m[3] === 'Upkeep' ? 'Upkeep' : 'End of Turn';
    const params: Record<string, string> = how === 'Sacrifice' ? { SacValid: 'DelayTriggerRememberedLKI', Defined: 'You' }
      : how === 'Destroy' ? { Defined: 'DelayTriggerRememberedLKI' }
      : { Defined: 'DelayTriggerRememberedLKI', Origin: 'Battlefield', Destination: how === 'Exile' ? 'Exile' : how === 'Library' ? 'Library' : 'Hand' };
    const exec: ScriptAbility = { kind: 'DB', api: how === 'Sacrifice' ? 'Sacrifice' : how === 'Destroy' ? 'Destroy' : 'ChangeZone', params, raw: '' };
    // AtEOTCondition$: "exile those tokens unless you have the city's blessing", checked as the trigger resolves
    const step = Phase === 'EndCombat' ? 'end of combat' : `the beginning of ${m[1] ? 'your' : 'the'} next ${Phase === 'Upkeep' ? 'upkeep' : 'end step'}`;
    const them = ids.length > 1 ? 'them' : g.obj(ids[0])?.faceDown ? 'that creature' : g.nameOf(g.obj(ids[0])!);
    const verb: Record<string, string> = { Sacrifice: `sacrifice ${them}`, Destroy: `destroy ${them}`, Exile: `exile ${them}`, Hand: `return ${them} to its owner's hand`, Library: `put ${them} into its owner's library` };
    const TriggerDescription = `At ${step}, ${verb[how]}.`;
    if (unless) { params.ConditionCheckSVar = unless; params.ConditionSVarCompare = 'GE1'; }
    const dt: DelayedTrigger = { id: ++g.s.nextMisc, controller: ctx.controller, source: ctx.source?.id, sourceName: ctx.sourceName, mode: 'Phase', params: { Phase, TriggerDescription, ...(m[1] ? { ValidPlayer: 'You' } : {}) }, execute: exec, svars: unless ? ctx.svars : {}, remembered: ids, oneShot: true, turn: g.s.turn };
    g.s.delayed.push(dt);
    g.touch();
}

// Debuff: "target creature loses flying until end of turn" / "CARDNAME loses defender"
registerEffect('Debuff', {
  handledParams: ['Defined', 'ValidTgts', 'TgtPrompt', 'Keywords', 'AllSuffixKeywords', 'Duration', 'TargetMin', 'TargetMax'],
  aiKind: 'pump',
  *resolve(ctx, ab) {
    const g = ctx.g;
    const kws = (ab.params.Keywords ?? '').split(/\s*&\s*/).map((k) => k.trim()).filter(Boolean);
    // "loses all landwalk abilities" (Hammerheim: AllSuffixKeywords$ walk)
    if (ab.params.AllSuffixKeywords === 'walk') kws.push('Landwalk');
    if (!kws.length) return;
    const objs = subjects(ctx, ab, 'Self').objects.filter((o) => g.obj(o.id)?.zone === 'battlefield').map((o) => o.id);
    if (!objs.length) return;
    addEffect(g, { controller: ctx.controller, source: ctx.source?.id, duration: durationFromForge(ab.params.Duration), objs, mods: { removeKeywords: kws }, untilPlayer: ctx.controller });
    for (const id of objs) g.log(`${g.r(id)} loses ${kws.join(' and ').toLowerCase()}${ab.params.Duration === 'Permanent' ? '' : ' until end of turn'}.`);
  },
});

// ChangeCombatants (Portal Mage, Gustcloak Cavalier-likes): an attacking creature's controller reselects what it attacks
registerEffect('ChangeCombatants', {
  handledParams: ['Defined', 'ValidTgts', 'TgtPrompt', 'Attacking', 'Optional', 'TargetMin', 'TargetMax', 'TargetsWithDefinedController', 'ValidTgtsDesc'],
  *resolve(ctx, ab) {
    const g = ctx.g;
    const cb = g.s.combat;
    if (!cb) return;
    for (const o of subjects(ctx, ab, 'Self').objects) {
      const a = cb.attackers.find((x) => x.id === o.id);
      if (!a) continue;
      const legal = attackTargetsFor(g, g.mustObj(o.id));
      if (!legal.length) continue;
      const keep = ab.params.Optional === 'True' ? [{ id: '__keep', label: 'Keep attacking the same target' }] : [];
      const resp = yield {
        kind: 'chooseOption', purpose: 'other', player: ctx.controller, sourceId: ctx.source?.id, prompt: `${ctx.sourceName}: choose what ${g.nameOf(o)} attacks`,
        options: [...keep, ...legal.map((t) => ({ id: t.id, label: t.kind === 'player' ? g.pn(t.id) : g.nameOf(g.mustObj(t.id)) }))], min: 1, max: 1, cancellable: false,
      };
      const id = resp.kind === 'options' ? resp.ids[0] : '__keep';
      const t = legal.find((x) => x.id === id);
      if (!t) continue;
      a.target = t;
      a.defender = t.kind === 'player' ? t.id : (g.obj(t.id)?.controller ?? a.defender);
      g.log(`${g.r(o.id)} now attacks ${t.kind === 'player' ? g.pn(t.id) : g.r(t.id)}.`);
    }
    g.touch();
  },
});

// BlankLine (Path of the Animist & co.): a spacer in Forge's text layout, does nothing
registerEffect('BlankLine', { handledParams: [], *resolve() { /* nothing */ } });

// "Target unblocked attacking creature becomes blocked" (Curtain of Light, Fog Patch, Trap Runner): the attacker is blocked
// even though no creature blocks it, so it deals no combat damage unless it tramples
registerEffect('BecomesBlocked', {
  handledParams: ['Defined', 'ValidTgts', 'TgtPrompt', 'TargetMin', 'TargetMax', 'RememberTargets', 'ActivationAfterBlockers'],
  *resolve(ctx, ab) {
    const g = ctx.g;
    const cb = g.s.combat;
    if (!cb) return;
    for (const o of subjects(ctx, ab, 'Self').objects) {
      const a = cb.attackers.find((x) => x.id === o.id);
      if (!a || a.blocked) continue;
      a.blocked = true;
      g.log(`${g.r(a.id)} becomes blocked.`, { kind: 'action' });
      emit(g, { type: 'AttackerBlocked', card: a.id, blockers: [], attackers: [a.id], defender: a.target.kind === 'player' ? a.target : { kind: 'player', id: a.defender } });
    }
  },
});
