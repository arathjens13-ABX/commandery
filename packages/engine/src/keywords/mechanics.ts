// Keyword mechanics implemented by synthesizing Forge script lines, plus the small effects they need (batch 24):
// counters/tokens (Fabricate, Devour, Offspring, Squad, Backup, Mentor, Training, Modular, Graft, Bloodthirst, Sunburst, Vanishing,
// Fading, Level up, Outlast, Unleash, Renown, Exploit), combat (Melee, Flanking, Afflict, Dethrone, Extort), and the triggers and
// abilities of the casting keywords whose costs live in cast.ts (Dash, Warp, Plot, Reconfigure, Transmute, Gift).
import type { ScriptAbility } from '@commandery/shared';
import type { DelayedTrigger } from '../state.js';
import { registerKeyword, registerEffect, registerFilterProp, registerTrigger, registerValue } from '../registry.js';
import { parseInlineScript, chars } from '../characteristics.js';
import { auraLegal } from '../sba.js';
import { emit } from '../events.js';
import { moveObject, loseLife, gainLifeOrInstead } from '../ops.js';
import { chooseCards } from '../effects/util.js';
import { putCountersOn } from '../effects/putCounter.js';
import { counterKey, registerBoolValue } from '../values.js';
import { validCard } from '../triggers/common.js';
import { matchesFilter } from '../filters.js';
import { trigFc } from '../triggers/common.js';

function t(line: string): ScriptAbility {
  const s = parseInlineScript(line, 'T');
  if (!s) throw new Error('bad synthetic trigger ' + line);
  return s;
}
function ab(line: string): ScriptAbility {
  const s = parseInlineScript(line, 'AB');
  if (!s) throw new Error('bad synthetic ability ' + line);
  return s;
}
function st(line: string): ScriptAbility {
  const s = parseInlineScript(line, 'S');
  if (!s) throw new Error('bad synthetic static ' + line);
  return s;
}
const ETB = 'Mode$ ChangesZone | Origin$ Any | Destination$ Battlefield | ValidCard$ Card.Self | TriggerZones$ Battlefield';
const DIES = 'Mode$ ChangesZone | Origin$ Battlefield | Destination$ Graveyard | ValidCard$ Card.Self | TriggerZones$ Battlefield';
const n0 = (arg: string, d = 1) => { const n = parseInt(arg, 10); return Number.isFinite(n) ? n : d; };

/** What was paid as the spell was cast (offspring, squad, gift...): cast.ts castSpell records it on the object. */
export function paidOf(o: { cast?: { paid?: Record<string, number | string | boolean> } } | undefined): Record<string, number | string | boolean> {
  return o?.cast?.paid ?? {};
}

// ----------------------------------------------------------------------------------------------- counters and tokens
// Fabricate N (702.123): when this enters, put N +1/+1 counters on it or create N 1/1 Servos.
registerKeyword('Fabricate', {
  triggers(_g, _o, arg) {
    const n = n0(arg);
    return [{
      trigger: t(`${ETB} | Execute$ KWFabricate${n} | TriggerDescription$ Fabricate ${n}`),
      svars: {
        [`KWFabricate${n}`]: `DB$ GenericChoice | Defined$ You | Choices$ KWFabCounters${n},KWFabServos${n}`,
        [`KWFabCounters${n}`]: `DB$ PutCounter | Defined$ Self | CounterType$ P1P1 | CounterNum$ ${n} | SpellDescription$ Put ${n} +1/+1 counter${n > 1 ? 's' : ''} on it`,
        [`KWFabServos${n}`]: `DB$ Token | TokenAmount$ ${n} | TokenScript$ c_1_1_a_servo | TokenOwner$ You | SpellDescription$ Create ${n} 1/1 Servo${n > 1 ? 's' : ''}`,
      },
    }];
  },
});

// Devour N (702.82): as this enters, you may sacrifice any number of creatures; it enters with N +1/+1 counters for each.
registerKeyword('Devour', {
  replacements(_g, _o, arg) {
    const n = n0(arg);
    return [{
      repl: { kind: 'R', api: 'Moved', params: { ValidCard: 'Card.Self', Destination: 'Battlefield', ReplaceWith: `KWDevour${n}`, Description: `Devour ${n}` }, raw: '' },
      svars: {
        [`KWDevour${n}`]: `DB$ Sacrifice | Defined$ You | SacValid$ Creature.Other | Amount$ 99 | AnyNumber$ True | RememberSacrificed$ True | SubAbility$ KWDevourPut${n}`,
        [`KWDevourPut${n}`]: `DB$ PutCounter | ETB$ True | Defined$ Self | CounterType$ P1P1 | CounterNum$ KWDevourX${n} | SubAbility$ KWDevourNote`,
        [`KWDevourX${n}`]: `Count$RememberedSize/Times.${n}`,
        KWDevourNote: 'DB$ DevourNote',
      },
    }];
  },
});
registerEffect('DevourNote', {
  handledParams: [],
  *resolve(ctx) {
    const me = ctx.source && ctx.g.obj(ctx.source.id);
    // devouring happens as it enters, so the count travels with the entering event to the new permanent
    const entering = ctx.scratch.replacedEvent as Record<string, unknown> | undefined;
    if (entering) entering.devoured = ctx.remembered.length;
    if (me) (me.special ??= {}).devoured = ctx.remembered.length;
    ctx.remembered.length = 0;
    if (me) me.remembered = [];
  },
});
registerValue('Count$Devoured', (ctx) => Number(ctx.source?.special?.devoured ?? 0));

// Offspring {cost} (702.175): if its offspring cost was paid, when it enters create a 1/1 token copy of it.
registerKeyword('Offspring', {
  triggers() {
    return [{
      trigger: t('Mode$ ChangesZone | Origin$ Any | Destination$ Battlefield | ValidCard$ Card.Self+offspringPaid | TriggerZones$ Battlefield | Execute$ KWOffspring | TriggerDescription$ Offspring (create a 1/1 token copy of it)'),
      svars: { KWOffspring: 'DB$ CopyPermanent | Defined$ Self | SetPower$ 1 | SetToughness$ 1' },
    }];
  },
});
registerFilterProp('offspringPaid', (_fc, c) => typeof c !== 'string' && !!paidOf(c).offspring);

// Squad {cost} (702.157): pay it any number of times as you cast it; when it enters, create that many token copies.
registerKeyword('Squad', {
  triggers() {
    return [{
      trigger: t('Mode$ ChangesZone | Origin$ Any | Destination$ Battlefield | ValidCard$ Card.Self+squadPaid | TriggerZones$ Battlefield | Execute$ KWSquad | TriggerDescription$ Squad (create a token copy for each time its squad cost was paid)'),
      svars: { KWSquad: 'DB$ CopyPermanent | Defined$ Self | NumCopies$ KWSquadN', KWSquadN: 'Count$SquadPaid' },
    }];
  },
});
registerFilterProp('squadPaid', (_fc, c) => typeof c !== 'string' && Number(paidOf(c).squad ?? 0) > 0);
registerValue('Count$SquadPaid', (ctx) => Number(paidOf(ctx.source).squad ?? 0));

// Backup N (702.165): when this enters, put N +1/+1 counters on target creature; if that's another creature, it gains this
// creature's listed abilities until end of turn ("K:Backup:N:<SVar>" names a Pump/Animate line).
registerKeyword('Backup', {
  triggers(g, o, arg) {
    const [ns, svar] = arg.split(':');
    const n = n0(ns);
    const svars: Record<string, string> = {
      [`KWBackup${n}`]: `DB$ PutCounter | ValidTgts$ Creature | TgtPrompt$ Select target creature | CounterType$ P1P1 | CounterNum$ ${n} | OfKeyword$ Backup${svar ? ' | SubAbility$ KWBackupGrant' : ''}`,
    };
    const line = svar ? g.face(o)?.svars?.[svar] : undefined;
    if (line) svars.KWBackupGrant = `${line} | Defined$ Targeted | ConditionDefined$ Targeted | ConditionPresent$ Card.Other | ConditionCompare$ GE1`;
    return [{ trigger: t(`${ETB} | Execute$ KWBackup${n} | TriggerDescription$ Backup ${n}`), svars }];
  },
});

// Mentor (702.134): whenever this attacks, put a +1/+1 counter on target attacking creature with lesser power.
registerKeyword('Mentor', {
  triggers() {
    return [{
      trigger: t('Mode$ Attacks | ValidCard$ Card.Self | TriggerZones$ Battlefield | Execute$ KWMentor | TriggerDescription$ Mentor'),
      svars: { KWMentor: 'DB$ PutCounter | ValidTgts$ Creature.attacking+powerLTKWMentorX | TgtPrompt$ Select target attacking creature with lesser power | CounterType$ P1P1 | CounterNum$ 1 | Mentoring$ True', KWMentorX: 'Count$CardPower' },
    }];
  },
});

// Training (702.149): whenever this attacks with another creature with greater power, put a +1/+1 counter on it.
registerKeyword('Training', {
  triggers() {
    return [{
      trigger: t('Mode$ Attacks | ValidCard$ Card.Self | TriggerZones$ Battlefield | IsPresent$ Creature.attacking+Other+powerGTKWTrainX | Execute$ KWTraining | TriggerDescription$ Training'),
      svars: { KWTraining: 'DB$ PutCounter | Defined$ Self | CounterType$ P1P1 | CounterNum$ 1 | SubAbility$ KWTrains', KWTrains: 'DB$ KWTrains', KWTrainX: 'Count$CardPower' },
    }];
  },
});
registerEffect('KWTrains', {
  handledParams: [],
  *resolve(ctx) { if (ctx.source) emit(ctx.g, { type: 'Trains', card: ctx.source.id, player: ctx.controller }); },
});
registerTrigger('Trains', { handledParams: ['ValidCard'], events: ['Trains'], matches(tc, ev) { return validCard(tc, ev); } });

// Modular N (702.43): enters with N +1/+1 counters; when it dies, you may put its +1/+1 counters on target artifact creature.
registerKeyword('Modular', {
  replacements(_g, _o, arg) {
    const n = /Sunburst/.test(arg) ? 'KWSunburstX' : String(n0(arg));
    return [{
      repl: { kind: 'R', api: 'Moved', params: { ValidCard: 'Card.Self', Destination: 'Battlefield', ReplaceWith: 'KWModularETB', Description: `Modular ${n}` }, raw: '' },
      svars: { KWModularETB: `DB$ PutCounter | ETB$ True | Defined$ Self | CounterType$ P1P1 | CounterNum$ ${n}`, KWSunburstX: 'Count$KWSunburst' },
    }];
  },
  triggers() {
    return [{
      trigger: t(`${DIES} | OptionalDecider$ You | Execute$ KWModular | TriggerDescription$ Modular (you may put its +1/+1 counters on target artifact creature)`),
      svars: { KWModular: 'DB$ PutCounter | ValidTgts$ Artifact.Creature | TgtPrompt$ Select target artifact creature | CounterType$ P1P1 | CounterNum$ KWModularX | OfKeyword$ Modular', KWModularX: 'TriggeredCard$CardCounters.P1P1' },
    }];
  },
});

// Graft N (702.58): enters with N +1/+1 counters; whenever another creature enters, you may move a +1/+1 counter from this onto it.
registerKeyword('Graft', {
  replacements(_g, _o, arg) {
    return [{
      repl: { kind: 'R', api: 'Moved', params: { ValidCard: 'Card.Self', Destination: 'Battlefield', ReplaceWith: 'KWGraftETB', Description: `Graft ${n0(arg)}` }, raw: '' },
      svars: { KWGraftETB: `DB$ PutCounter | ETB$ True | Defined$ Self | CounterType$ P1P1 | CounterNum$ ${n0(arg)}` },
    }];
  },
  triggers() {
    return [{
      trigger: t('Mode$ ChangesZone | Origin$ Any | Destination$ Battlefield | ValidCard$ Creature.Other | TriggerZones$ Battlefield | IsPresent$ Card.Self+counters_GE1_P1P1 | OptionalDecider$ You | Execute$ KWGraft | TriggerDescription$ Graft (you may move a +1/+1 counter from this onto the entering creature)'),
      svars: { KWGraft: 'DB$ MoveCounter | Source$ Self | Defined$ TriggeredCard | CounterType$ P1P1 | CounterNum$ 1' },
    }];
  },
});

// Bloodthirst N (702.54): if an opponent was dealt damage this turn, this enters with N +1/+1 counters.
registerKeyword('Bloodthirst', {
  replacements(_g, _o, arg) {
    const n = arg.startsWith('X') ? 'Count$xPaid' : String(n0(arg));
    return [{
      repl: { kind: 'R', api: 'Moved', params: { ValidCard: 'Card.Self', Destination: 'Battlefield', ReplaceWith: 'KWBloodthirst', CheckSVar: 'KWBloodthirstX', SVarCompare: 'GE1', Description: `Bloodthirst ${arg}` }, raw: '' },
      svars: { KWBloodthirst: `DB$ PutCounter | ETB$ True | Defined$ Self | CounterType$ P1P1 | CounterNum$ ${n}`, KWBloodthirstX: 'Count$KWOppDamagedThisTurn' },
    }];
  },
});
registerValue('Count$KWOppDamagedThisTurn', (ctx) => {
  const dealt = ctx.g.s.turnInfo.damageDealtToPlayers ?? {};
  return ctx.g.opponents(ctx.controller).some((p) => (dealt[p] ?? 0) > 0) ? 1 : 0;
});

// Sunburst (702.44): enters with a +1/+1 counter (a creature) or a charge counter (otherwise) for each color of mana spent to cast it.
registerKeyword('Sunburst', {
  replacements() {
    return [{
      repl: { kind: 'R', api: 'Moved', params: { ValidCard: 'Card.Self', Destination: 'Battlefield', ReplaceWith: 'KWSunburst', Description: 'Sunburst' }, raw: '' },
      svars: { KWSunburst: 'DB$ KWSunburstCounters' },
    }];
  },
});
registerValue('Count$KWSunburst', (ctx) => new Set(ctx.source?.cast?.colorsSpent ?? []).size);
registerEffect('KWSunburstCounters', {
  handledParams: [],
  *resolve(ctx) {
    const me = ctx.source && ctx.g.obj(ctx.source.id);
    if (!me) return;
    const n = new Set(me.cast?.colorsSpent ?? []).size;
    if (!n) return;
    const type = chars(ctx.g, me).types.includes('creature') ? 'P1P1' : 'CHARGE';
    yield* putCountersOn(ctx, { kind: 'object', id: me.id }, type, n);
  },
});

// Amplify N (702.38): as it enters, reveal creature cards in hand sharing a creature type; it enters with N +1/+1 counters for each.
// (Revealing every eligible card is never worse for the player, so all of them are revealed.)
registerKeyword('Amplify', {
  replacements(_g, _o, arg) {
    const n = n0(arg, 1);
    return [{
      repl: { kind: 'R', api: 'Moved', params: { ValidCard: 'Card.Self', Destination: 'Battlefield', ReplaceWith: 'KWAmplifyETB', Description: `Amplify ${n}` }, raw: '' },
      svars: { KWAmplifyETB: `DB$ KWAmplify | Amount$ ${n}` },
    }];
  },
});
registerEffect('KWAmplify', {
  handledParams: ['Amount'],
  *resolve(ctx, ab) {
    const me = ctx.source && ctx.g.obj(ctx.source.id);
    if (!me) return;
    const mine = new Set(chars(ctx.g, me).subtypes);
    const hand = ctx.g.s.lists[me.controller].hand.map((id) => ctx.g.obj(id)).filter((o): o is NonNullable<typeof o> => !!o && o.id !== me.id);
    const shared = hand.filter((o) => { const c = chars(ctx.g, o); return c.types.includes('creature') && c.subtypes.some((x) => mine.has(x)); });
    if (!shared.length) return;
    const n = (parseInt(ab.params.Amount ?? '1', 10) || 1) * shared.length;
    ctx.g.log(`${ctx.g.pn(me.controller)} reveals ${shared.map((o) => ctx.g.r(o)).join(', ')} for amplify.`);
    // ETB replacement: the counters are put on it as it enters (it may not be on the battlefield yet)
    yield* putCountersOn(ctx, { kind: 'object', id: me.id }, 'P1P1', n);
  },
});

// Increment: whenever you cast a spell, if the mana spent is greater than this creature's power or toughness, put a +1/+1 counter on it.
registerKeyword('Increment', {
  triggers() {
    return [{
      trigger: t('Mode$ SpellCast | ValidCard$ Card | ValidActivatingPlayer$ You | TriggerZones$ Battlefield | Execute$ KWInc | TriggerDescription$ Increment'),
      svars: { KWInc: 'DB$ KWIncrement' },
    }];
  },
});
// the "Whenever CARDNAME evolves" event (Watchful Radstag), fired after Evolve's counter was placed
registerEffect('EvolvedEvent', {
  handledParams: [],
  *resolve(ctx) {
    const me = ctx.source && ctx.g.obj(ctx.source.id);
    if (me && me.zone === 'battlefield') emit(ctx.g, { type: 'Evolved', card: me.id, player: me.controller });
  },
});
registerEffect('KWIncrement', {
  handledParams: [],
  *resolve(ctx) {
    const sp = ctx.event?.card ? ctx.g.obj(ctx.event.card) : undefined;
    const spent = sp?.cast?.manaSpent ?? 0;
    const me = ctx.source && ctx.g.obj(ctx.source.id);
    if (!me || me.zone !== 'battlefield') return;
    const c = chars(ctx.g, me);
    if (spent > Math.min(c.power ?? 0, c.toughness ?? 0)) yield* putCountersOn(ctx, { kind: 'object', id: me.id }, 'P1P1', 1);
  },
});

// Vanishing N (702.63): enters with N time counters; at your upkeep remove one; when the last is removed, sacrifice it.
registerKeyword('Vanishing', {
  replacements(_g, _o, arg) {
    const n = n0(arg, 0);
    if (!n) return [];
    return [{
      repl: { kind: 'R', api: 'Moved', params: { ValidCard: 'Card.Self', Destination: 'Battlefield', ReplaceWith: 'KWVanishingETB', Description: `Vanishing ${n}` }, raw: '' },
      svars: { KWVanishingETB: `DB$ PutCounter | ETB$ True | Defined$ Self | CounterType$ TIME | CounterNum$ ${n}` },
    }];
  },
  triggers() {
    return [{
      trigger: t('Mode$ Phase | Phase$ Upkeep | ValidPlayer$ You | TriggerZones$ Battlefield | IsPresent$ Card.Self+counters_GE1_TIME | Execute$ KWVanishing | TriggerDescription$ Vanishing (remove a time counter; when the last is removed, sacrifice it)'),
      svars: {
        KWVanishing: 'DB$ RemoveCounter | Defined$ Self | CounterType$ TIME | CounterNum$ 1 | SubAbility$ KWVanishingSac',
        KWVanishingSac: 'DB$ Sacrifice | Defined$ You | SacValid$ Self | ConditionDefined$ Self | ConditionPresent$ Card.counters_EQ0_TIME | ConditionCompare$ GE1',
      },
    }];
  },
});
registerKeyword('Impending', {
  replacements(_g, _o, arg) {
    return [{
      repl: { kind: 'R', api: 'Moved', params: { ValidCard: 'Card.Self+impended', Destination: 'Battlefield', ReplaceWith: 'KWImpendingETB', Description: 'Impending' }, raw: '' },
      svars: { KWImpendingETB: `DB$ PutCounter | ETB$ True | Defined$ Self | CounterType$ TIME | CounterNum$ ${parseInt(arg, 10) || 0}` },
    }];
  },
  triggers() {
    return [{
      trigger: t('Mode$ Phase | Phase$ End of Turn | ValidPlayer$ You | TriggerZones$ Battlefield | IsPresent$ Card.Self+impended+counters_GE1_TIME | Execute$ KWImpending | TriggerDescription$ Impending (remove a time counter)'),
      svars: { KWImpending: 'DB$ RemoveCounter | Defined$ Self | CounterType$ TIME | CounterNum$ 1' },
    }];
  },
});
registerFilterProp('impended', (_fc, c) => typeof c !== 'string' && c.cast?.alt === 'impending');

// Fading N (702.32): enters with N fade counters; at your upkeep remove one, and if you can't, sacrifice it.
registerKeyword('Fading', {
  replacements(_g, _o, arg) {
    return [{
      repl: { kind: 'R', api: 'Moved', params: { ValidCard: 'Card.Self', Destination: 'Battlefield', ReplaceWith: 'KWFadingETB', Description: `Fading ${n0(arg)}` }, raw: '' },
      svars: { KWFadingETB: `DB$ PutCounter | ETB$ True | Defined$ Self | CounterType$ FADE | CounterNum$ ${n0(arg)}` },
    }];
  },
  triggers() {
    return [{
      trigger: t('Mode$ Phase | Phase$ Upkeep | ValidPlayer$ You | TriggerZones$ Battlefield | Execute$ KWFadingSac | TriggerDescription$ Fading (remove a fade counter; if you can\'t, sacrifice it)'),
      svars: {
        KWFadingSac: 'DB$ Sacrifice | Defined$ You | SacValid$ Self | ConditionDefined$ Self | ConditionPresent$ Card.counters_EQ0_FADE | ConditionCompare$ GE1 | SubAbility$ KWFadingRemove',
        KWFadingRemove: 'DB$ RemoveCounter | Defined$ Self | CounterType$ FADE | CounterNum$ 1',
      },
    }];
  },
});

// Level up {cost} (702.87): {cost}: put a level counter on this. Level up only as a sorcery. (The LEVEL n-m statics are in the script.)
registerKeyword('Level up', {
  abilities(_g, _o, arg) {
    const cost = arg.split(':')[0];
    return [ab(`AB$ PutCounter | Cost$ ${cost} | SorcerySpeed$ True | Defined$ Self | CounterType$ LEVEL | CounterNum$ 1 | SpellDescription$ Level up ${cost}`)];
  },
});
// Outlast {cost} (702.107): {cost}, {T}: put a +1/+1 counter on this. Activate only as a sorcery.
registerKeyword('Outlast', {
  abilities(_g, _o, arg) {
    const cost = arg.split(':')[0];
    return [ab(`AB$ PutCounter | Cost$ ${cost} T | SorcerySpeed$ True | Defined$ Self | CounterType$ P1P1 | CounterNum$ 1 | OfKeyword$ Outlast | SpellDescription$ Outlast ${cost}`)];
  },
});
// Unleash (702.98): you may have it enter with a +1/+1 counter; it can't block as long as it has a +1/+1 counter.
registerKeyword('Unleash', {
  replacements() {
    return [{
      repl: { kind: 'R', api: 'Moved', params: { ValidCard: 'Card.Self', Destination: 'Battlefield', ReplaceWith: 'KWUnleash', Optional: 'True', Description: 'Unleash (you may have it enter with a +1/+1 counter)' }, raw: '' },
      svars: { KWUnleash: 'DB$ PutCounter | ETB$ True | Defined$ Self | CounterType$ P1P1 | CounterNum$ 1' },
    }];
  },
  statics() {
    return [{ st: st('Mode$ Continuous | Affected$ Card.Self+counters_GE1_P1P1 | AddHiddenKeyword$ CARDNAME can\'t block. | Description$ Unleash: it can\'t block as long as it has a +1/+1 counter on it.'), svars: {} }];
  },
});

// Renown N (702.112): when it deals combat damage to a player, if it isn't renowned, put N +1/+1 counters on it; it becomes renowned.
registerKeyword('Renown', {
  triggers(_g, _o, arg) {
    const n = n0(arg);
    return [{
      trigger: t(`Mode$ DamageDone | ValidSource$ Card.Self | ValidTarget$ Player | CombatDamage$ True | TriggerZones$ Battlefield | Execute$ KWRenown${n} | TriggerDescription$ Renown ${n}`),
      svars: { [`KWRenown${n}`]: `DB$ KWRenown | Num$ ${n}` },
    }];
  },
});
registerEffect('KWRenown', {
  handledParams: ['Num'],
  *resolve(ctx, a) {
    const g = ctx.g;
    const me = ctx.source && g.obj(ctx.source.id);
    if (!me || me.zone !== 'battlefield' || me.special?.renowned) return;
    const n = Number(a.params.Num ?? 1);
    yield* putCountersOn(ctx, { kind: 'object', id: me.id }, counterKey('P1P1'), n);
    (me.special ??= {}).renowned = true;
    g.log(`${g.r(me)} becomes renowned.`);
    emit(g, { type: 'BecomeRenowned', card: me.id, player: me.controller });
  },
});
registerFilterProp('IsRenowned', (_fc, c) => typeof c !== 'string' && !!c.special?.renowned);
registerTrigger('BecomeRenowned', { handledParams: ['ValidCard'], events: ['BecomeRenowned'], matches(tc, ev) { return validCard(tc, ev); } });

// Exploit (702.110): when this enters, you may sacrifice a creature ("When ~ exploits a creature" = Mode$ Exploited).
registerKeyword('Exploit', {
  triggers() {
    return [{ trigger: t(`${ETB} | Execute$ KWExploit | TriggerDescription$ Exploit (you may sacrifice a creature)`), svars: { KWExploit: 'DB$ KWExploit' } }];
  },
});
registerEffect('KWExploit', {
  handledParams: [],
  *resolve(ctx) {
    const g = ctx.g;
    const me = ctx.source;
    const cands = g.battlefieldOf(ctx.controller).filter((o) => chars(g, o).types.includes('creature'));
    const pick = yield* chooseCards(ctx, ctx.controller, cands, 0, 1, `${ctx.sourceName}: exploit — you may sacrifice a creature`);
    const o = pick[0];
    if (!o) return;
    const lki = structuredClone(o);
    const moved = yield* moveObject(g, o.id, 'graveyard', { cause: 'sacrifice' });
    g.log(`${g.pn(ctx.controller)} sacrifices ${g.r(moved ?? o.id)} (exploit).`);
    emit(g, { type: 'Sacrificed', card: moved?.id, oldId: o.id, player: ctx.controller, cardLki: g.s.lki[o.id] });
    emit(g, { type: 'Exploited', card: moved?.id ?? o.id, oldId: o.id, cardLki: g.s.lki[o.id] ?? { obj: lki, chars: chars(g, lki), from: 'battlefield' }, source: me?.id, player: ctx.controller });
  },
});
registerTrigger('Exploited', {
  handledParams: ['ValidCard', 'ValidSource'],
  events: ['Exploited'],
  matches(tc, ev) {
    const p = tc.trig.params;
    if (p.ValidSource === 'Card.Self' && ev.source !== tc.source.id) return false;
    const card = ev.cardLki?.obj ?? (ev.card ? tc.g.obj(ev.card) : undefined);
    if (p.ValidCard && card && !matchesFilter(trigFc(tc, ev), p.ValidCard, card)) return false;
    return true;
  },
});

// ----------------------------------------------------------------------------------------------- combat
// Melee (702.121): whenever this attacks, it gets +1/+1 until end of turn for each opponent you attacked this combat.
registerKeyword('Melee', {
  triggers() {
    return [{
      trigger: t('Mode$ Attacks | ValidCard$ Card.Self | TriggerZones$ Battlefield | Execute$ KWMelee | TriggerDescription$ Melee'),
      svars: { KWMelee: 'DB$ Pump | Defined$ Self | NumAtt$ +KWMeleeX | NumDef$ +KWMeleeX', KWMeleeX: 'Count$KWMeleeOpponents' },
    }];
  },
});
registerValue('Count$KWMeleeOpponents', (ctx) => {
  const g = ctx.g;
  const cb = g.s.combat;
  if (!cb) return 0;
  const opps = new Set(g.opponents(ctx.controller));
  return new Set(cb.attackers.filter((a) => g.obj(a.id)?.controller === ctx.controller && a.target.kind === 'player' && opps.has(a.target.id)).map((a) => a.target.id)).size;
});
// Flanking (702.25): whenever a creature without flanking blocks this, the blocker gets -1/-1 until end of turn.
registerKeyword('Flanking', {
  triggers() {
    return [{
      trigger: t('Mode$ AttackerBlockedByCreature | ValidCard$ Card.Self | ValidBlocker$ Creature.withoutFlanking | TriggerZones$ Battlefield | Execute$ KWFlanking | TriggerDescription$ Flanking'),
      svars: { KWFlanking: 'DB$ Pump | Defined$ TriggeredBlocker | NumAtt$ -1 | NumDef$ -1 | IsCurse$ True' },
    }];
  },
});
// Afflict N (702.130): whenever this becomes blocked, defending player loses N life.
registerKeyword('Afflict', {
  triggers(_g, _o, arg) {
    const n = n0(arg);
    return [{
      trigger: t(`Mode$ AttackerBlocked | ValidCard$ Card.Self | TriggerZones$ Battlefield | Execute$ KWAfflict${n} | TriggerDescription$ Afflict ${n}`),
      svars: { [`KWAfflict${n}`]: `DB$ LoseLife | Defined$ TriggeredDefendingPlayer | LifeAmount$ ${n}` },
    }];
  },
});
// Dethrone (702.105): whenever this attacks the player with the most life or tied for most life, put a +1/+1 counter on it.
registerKeyword('Dethrone', {
  triggers() {
    return [{
      trigger: t('Mode$ Attacks | ValidCard$ Card.Self | TriggerZones$ Battlefield | CheckSVar$ KWDethroneX | SVarCompare$ GE1 | Execute$ KWDethrone | TriggerDescription$ Dethrone'),
      svars: { KWDethrone: 'DB$ PutCounter | Defined$ Self | CounterType$ P1P1 | CounterNum$ 1', KWDethroneX: 'Count$KWDethrone' },
    }];
  },
});
registerValue('Count$KWDethrone', (ctx) => {
  const g = ctx.g;
  const a = g.s.combat?.attackers.find((x) => x.id === ctx.source?.id);
  if (!a || a.target.kind !== 'player') return 0;
  const most = Math.max(...g.alivePlayers().map((p) => p.life));
  return g.player(a.target.id).life >= most ? 1 : 0;
});
// Extort (702.101): whenever you cast a spell, you may pay {W/B}; if you do, each opponent loses 1 life and you gain that much life.
registerKeyword('Extort', {
  triggers() {
    return [{
      trigger: t('Mode$ SpellCast | ValidCard$ Card | ValidActivatingPlayer$ You | TriggerZones$ Battlefield | Execute$ KWExtort | TriggerDescription$ Extort (you may pay {W/B}; each opponent loses 1 life and you gain that much)'),
      svars: { KWExtort: 'AB$ KWExtortDrain | Cost$ W/B' },
    }];
  },
});
registerEffect('KWExtortDrain', {
  handledParams: [],
  *resolve(ctx) {
    const g = ctx.g;
    let total = 0;
    for (const p of g.opponents(ctx.controller)) if (g.player(p).status === 'playing') total += loseLife(g, p, 1, ctx.source);
    if (total) yield* gainLifeOrInstead(g, ctx.controller, total, ctx.source);
    g.log(`${ctx.sourceName}: extort drains ${total} life.`);
  },
});

// ----------------------------------------------------------------------------------------------- casting keywords
// Costs and casting live in cast.ts (castOptionsFor / castSpell / totalCastSlots / splitSecondActive) and stack.ts (Rebound, Gift).
for (const k of ['Buyback', 'Rebound', 'Split second', 'Entwine', 'Replicate', 'Strive', 'Escalate', 'Casualty', 'Spectacle', 'Surge', 'Prowl', 'Emerge', 'Offering', 'Undaunted', 'MayFlashCost', 'MayFlashSac', 'Spree', 'Tiered', 'Teamwork', 'Bargain', 'CARDNAME must be blocked if able.', 'CARDNAME must be blocked by exactly one creature if able.', 'Compleated', "CARDNAME can't attack alone.", "CARDNAME can't attack or block alone.", "CARDNAME can't block alone.", 'Prototype', 'Umbra armor', 'Awaken', 'Freerunning', 'Phasing', 'Enlist', 'Sneak', 'Web-slinging', 'Beam me up', 'Splice', 'Fuse', 'Cipher', 'Conspire', 'Read ahead', 'Demonstrate', 'You may have CARDNAME assign its combat damage as though it weren\'t blocked.', 'Paradigm', 'Epic', 'Prevent all damage that would be dealt to CARDNAME.', 'Prevent all damage that would be dealt by CARDNAME.', 'Prevent all combat damage that would be dealt to CARDNAME.', 'Prevent all combat damage that would be dealt to and dealt by CARDNAME.', 'All creatures able to block CARDNAME do so.', "CARDNAME can't attack or block.", 'MustBeBlockedByAll', 'As an additional cost to cast creature spells, you may pay any amount of mana. If you do, that creature enters with that many additional +1/+1 counters on it.', 'A deck can have any number of cards named CARDNAME.', 'CARDNAME can only attack alone.', 'CARDNAME must be blocked by two or more creatures if able.', "CARDNAME can't attack unless a black or green creature also attacks.", "CARDNAME can't attack unless a creature with greater power also attacks.", "CARDNAME can't block unless a creature with greater power also blocks.", "CARDNAME can't attack unless at least two other creatures attack.", "CARDNAME can't block unless at least two other creatures block.", 'If CARDNAME is unblocked, you may have it assign its combat damage to a creature defending player controls.']) registerKeyword(k, { passive: true });
// Assist only lets another player help pay the generic cost; cast alone, the card plays exactly as printed.
registerKeyword('Assist', { passive: true });

// Gift (702.174): a permanent spell's gift is given when it enters; an instant or sorcery's as it resolves (stack.ts).
registerKeyword('Gift', {
  triggers(g, o) {
    const d = g.def(o);
    if (!d || d.faces[0]?.types.cardTypes.some((x) => x === 'Instant' || x === 'Sorcery')) return [];
    return [{ trigger: t(`Mode$ ChangesZone | Origin$ Any | Destination$ Battlefield | ValidCard$ Card.Self+PromisedGift | TriggerZones$ Battlefield | Execute$ GiftAbility | TriggerDescription$ Gift (the promised opponent gets the gift)`), svars: {} }];
  },
});
const promisedOf = (o: { cast?: { paid?: Record<string, number | string | boolean> } } | undefined) => { const p = paidOf(o).promised; return typeof p === 'string' ? p : undefined; };
registerFilterProp('PromisedGift', (_fc, c) => typeof c !== 'string' && !!promisedOf(c));
registerBoolValue('Count$PromisedGift', (ctx) => ((typeof ctx.item?.paid?.promised === 'string' ? ctx.item.paid.promised : undefined) ?? promisedOf(ctx.source) ?? promisedOf(ctx.sourceLki?.obj)) !== undefined);

// Dash {cost} (702.109): cast for its dash cost, it gains haste and returns to its owner's hand at the beginning of the next end step.
registerKeyword('Dash', {
  statics() {
    return [{ st: st('Mode$ Continuous | Affected$ Card.Self+dashed | AddKeyword$ Haste | Description$ Dash: it has haste.'), svars: {} }];
  },
  triggers() {
    return [{ trigger: t('Mode$ ChangesZone | Origin$ Any | Destination$ Battlefield | ValidCard$ Card.Self+dashed | TriggerZones$ Battlefield | Static$ True | Execute$ KWDashReturn | TriggerDescription$ Dash'), svars: { KWDashReturn: 'DB$ KWAtNextEnd | Mode$ Hand' } }];
  },
});
registerFilterProp('dashed', (_fc, c) => typeof c !== 'string' && c.cast?.alt === 'dash');
// Warp {cost} (702.185): cast for its warp cost from hand, it's exiled at the beginning of the next end step; you may cast it
// from exile on a later turn (cast.ts castOptionsFor, special.warpedTurn).
registerKeyword('Warp', {
  triggers() {
    return [{ trigger: t('Mode$ ChangesZone | Origin$ Any | Destination$ Battlefield | ValidCard$ Card.Self+warped | TriggerZones$ Battlefield | Static$ True | Execute$ KWWarpExile | TriggerDescription$ Warp'), svars: { KWWarpExile: 'DB$ KWAtNextEnd | Mode$ Warp' } }];
  },
});
registerFilterProp('warped', (_fc, c) => typeof c !== 'string' && c.cast?.alt === 'warp');
registerFilterProp('Warped', (_fc, c) => typeof c !== 'string' && (c.cast?.alt === 'warp' || typeof c.special?.warpedTurn === 'number'));
registerEffect('KWAtNextEnd', {
  handledParams: ['Mode'],
  *resolve(ctx, a) {
    const g = ctx.g;
    const src = ctx.source && g.obj(ctx.source.id);
    if (!src || src.zone !== 'battlefield') return;
    const warp = a.params.Mode === 'Warp';
    const exec: ScriptAbility = { kind: 'DB', api: 'KWEndStepMove', params: { Mode: warp ? 'Warp' : 'Hand' }, raw: '' };
    g.s.delayed.push({ id: ++g.s.nextMisc, controller: ctx.controller, source: src.id, sourceName: ctx.sourceName, mode: 'Phase', params: { Phase: 'End of Turn', TriggerDescription: warp ? 'Warp: exile it at the beginning of the next end step.' : 'Dash: return it to its owner\'s hand at the beginning of the next end step.' }, execute: exec, svars: {}, remembered: [src.id], oneShot: true, turn: g.s.turn } as DelayedTrigger);
    g.touch();
  },
});
registerEffect('KWEndStepMove', {
  handledParams: ['Mode'],
  *resolve(ctx, a) {
    const g = ctx.g;
    for (const id of ctx.remembered) {
      const o = g.obj(id);
      if (!o || o.zone !== 'battlefield') continue;
      const moved = yield* moveObject(g, id, a.params.Mode === 'Warp' ? 'exile' : 'hand', {});
      if (moved && a.params.Mode === 'Warp') (moved.special ??= {}).warpedTurn = g.s.turn;
      if (moved) g.log(`${g.r(moved)} ${a.params.Mode === 'Warp' ? 'is exiled (warp)' : 'returns to its owner\'s hand (dash)'}.`);
    }
  },
});

// Plot {cost} (702.170): any time you could cast a sorcery, pay the cost and exile this card from your hand; cast it without paying
// its mana cost on a later turn, as a sorcery (cast.ts castOptionsFor, special.plotted).
registerKeyword('Plot', {
  abilities(_g, _o, arg) {
    const cost = arg.split(':')[0];
    return [ab(`AB$ KWPlot | Cost$ ${cost} | ActivationZone$ Hand | SorcerySpeed$ True | SpellDescription$ Plot ${cost} (exile it; cast it for free on a later turn as a sorcery)`)];
  },
});
registerEffect('KWPlot', {
  handledParams: [],
  *resolve(ctx) {
    const g = ctx.g;
    const me = ctx.source && g.obj(ctx.source.id);
    if (!me || me.zone !== 'hand') return;
    const moved = yield* moveObject(g, me.id, 'exile', {});
    if (!moved) return;
    (moved.special ??= {}).plotted = g.s.turn;
    g.log(`${g.pn(ctx.controller)} plots ${g.r(moved)}.`);
    emit(g, { type: 'BecomesPlotted', card: moved.id, player: ctx.controller });
  },
});
registerFilterProp('IsPlotted', (_fc, c) => typeof c !== 'string' && c.zone === 'exile' && typeof c.special?.plotted === 'number');
registerTrigger('BecomesPlotted', { handledParams: ['ValidCard'], events: ['BecomesPlotted'], matches(tc, ev) { return validCard(tc, ev); } });

// Bestow {cost} (702.103): cast as an Aura with enchant creature (cast.ts); while bestowed and attached it's an Aura enchantment, not a
// creature. When the creature leaves, it stays on the battlefield as an enchantment creature.
registerKeyword('Bestow', {
  statics() {
    return [{ st: st('Mode$ Continuous | Affected$ Card.Self+bestowAttached | RemoveType$ Creature | RemoveCreatureTypes$ True | AddType$ Aura | AddKeyword$ Enchant:Creature | Description$ Bestowed: it is an Aura with enchant creature.'), svars: {} }];
  },
});
registerFilterProp('bestowAttached', (fc, c) => {
  if (typeof c === 'string' || c.cast?.alt !== 'bestow' || !c.attachedTo || c.zone !== 'battlefield') return false;
  const to = fc.g.obj(c.attachedTo);
  return !!to && to.zone === 'battlefield';
});
registerFilterProp('bestowed', (_fc, c) => typeof c !== 'string' && c.cast?.alt === 'bestow');

// Reconfigure {cost} (702.151): attach to target creature you control / unattach, as a sorcery. While attached it isn't a creature.
registerKeyword('Reconfigure', {
  abilities(_g, _o, arg) {
    const cost = arg.split(':')[0];
    return [
      ab(`AB$ Attach | Cost$ ${cost} | ValidTgts$ Creature.YouCtrl+Other | TgtPrompt$ Select another target creature you control | SorcerySpeed$ True | Reconfigure$ True | SpellDescription$ Reconfigure ${cost}: attach to target creature you control`),
      ab(`AB$ KWUnattachSelf | Cost$ ${cost} | SorcerySpeed$ True | IsPresent$ Card.Self+reconfigured | SpellDescription$ Reconfigure ${cost}: unattach`),
    ];
  },
  statics() {
    return [{ st: st('Mode$ Continuous | Affected$ Card.Self+reconfigured | RemoveType$ Creature | RemoveCreatureTypes$ True | Description$ Reconfigure: while attached, it isn\'t a creature.'), svars: {} }];
  },
});
registerFilterProp('reconfigured', (fc, c) => {
  if (typeof c === 'string' || !c.attachedTo || c.zone !== 'battlefield') return false;
  const to = fc.g.obj(c.attachedTo);
  return !!to && to.zone === 'battlefield';
});
registerEffect('KWUnattachSelf', {
  handledParams: ['IsPresent'],
  *resolve(ctx) {
    const me = ctx.source && ctx.g.obj(ctx.source.id);
    if (!me || !me.attachedTo) return;
    me.attachedTo = undefined;
    ctx.g.touch();
    ctx.g.log(`${ctx.g.r(me)} unattaches (reconfigure).`);
  },
});

// Transfigure {cost} (702.71): {cost}, sacrifice this: search for a creature card with the same mana value and put it onto the battlefield.
registerKeyword('Transfigure', {
  abilities(_g, _o, arg, ch) {
    const cost = arg.split(':')[0];
    return [ab(`AB$ ChangeZone | Cost$ ${cost} Sac<1/CARDNAME> | SorcerySpeed$ True | Origin$ Library | Destination$ Battlefield | ChangeType$ Creature.cmcEQ${ch.cmc ?? 0} | ChangeNum$ 1 | SpellDescription$ Transfigure ${cost}`)];
  },
});

// Transmute {cost} (702.53): {cost}, discard this card: search your library for a card with the same mana value, reveal it, put it
// into your hand, then shuffle. Transmute only as a sorcery.
registerKeyword('Transmute', {
  abilities(_g, _o, arg, ch) {
    const cost = arg.split(':')[0];
    return [ab(`AB$ ChangeZone | Cost$ ${cost} Discard<1/CARDNAME> | ActivationZone$ Hand | SorcerySpeed$ True | Origin$ Library | Destination$ Hand | ChangeType$ Card.cmcEQ${ch.cmc ?? 0} | ChangeNum$ 1 | SpellDescription$ Transmute ${cost}`)];
  },
});

// "If this card is in your opening hand, you may begin the game with it on the battlefield / reveal it for an effect"
// (Leylines, Chancellors, Gemstone Caverns): offered when the game starts (turn.ts openingHandEffects).
registerKeyword('MayEffectFromOpeningHand', { passive: true });

// ----------------------------------------------------------------------------------------------- more keywords
// Afterlife N (702.135): when this dies, create N 1/1 white and black Spirit tokens with flying.
registerKeyword('Afterlife', {
  triggers(_g, _o, arg) {
    const n = n0(arg);
    return [{ trigger: t(`${DIES} | Execute$ KWAfterlife${n} | TriggerDescription$ Afterlife ${n}`), svars: { [`KWAfterlife${n}`]: `DB$ Token | TokenAmount$ ${n} | TokenScript$ wb_1_1_spirit_flying | TokenOwner$ You` } }];
  },
});
// For Mirrodin! (702.163): when this Equipment enters, create a 2/2 red Rebel creature token, then attach this to it.
registerKeyword('For Mirrodin', {
  triggers() {
    return [{
      trigger: t(`${ETB} | Execute$ KWForMirrodin | TriggerDescription$ For Mirrodin! (create a 2/2 red Rebel token, then attach this to it)`),
      svars: {
        KWForMirrodin: 'DB$ Token | TokenScript$ r_2_2_rebel | RememberTokens$ True | SubAbility$ KWForMirrodinAttach',
        KWForMirrodinAttach: 'DB$ Attach | Defined$ Remembered | SubAbility$ KWForMirrodinClean',
        KWForMirrodinClean: 'DB$ Cleanup | ClearRemembered$ True',
      },
    }];
  },
});
// Reinforce N—{cost} (702.77): {cost}, discard this card: put N +1/+1 counters on target creature.
registerKeyword('Reinforce', {
  abilities(_g, _o, arg) {
    const [n, cost] = arg.split(':');
    if (!cost) return [];
    return [ab(`AB$ PutCounter | Cost$ ${cost} Discard<1/CARDNAME> | ActivationZone$ Hand | ValidTgts$ Creature | TgtPrompt$ Select target creature | CounterType$ P1P1 | CounterNum$ ${n0(n)} | SpellDescription$ Reinforce ${n}—${cost}`)];
  },
});
// Rampage N (702.23): whenever this becomes blocked, it gets +N/+N until end of turn for each creature blocking it beyond the first.
registerKeyword('Rampage', {
  triggers(_g, _o, arg) {
    const n = n0(arg);
    return [{
      trigger: t(`Mode$ AttackerBlocked | ValidCard$ Card.Self | TriggerZones$ Battlefield | Execute$ KWRampage${n} | TriggerDescription$ Rampage ${n}`),
      svars: { [`KWRampage${n}`]: `DB$ Pump | Defined$ Self | NumAtt$ +KWRampageX${n} | NumDef$ +KWRampageX${n}`, [`KWRampageX${n}`]: `Count$KWBlockersBeyondFirst/Times.${n}` },
    }];
  },
});
registerValue('Count$KWBlockersBeyondFirst', (ctx) => {
  const a = ctx.g.s.combat?.attackers.find((x) => x.id === ctx.source?.id);
  return Math.max(0, (a?.blockedBy.length ?? 0) - 1);
});
// Ingest (702.115): whenever this deals combat damage to a player, that player exiles the top card of their library.
registerKeyword('Ingest', {
  triggers() {
    return [{
      trigger: t('Mode$ DamageDone | ValidSource$ Card.Self | ValidTarget$ Player | CombatDamage$ True | TriggerZones$ Battlefield | Execute$ KWIngest | TriggerDescription$ Ingest'),
      svars: { KWIngest: 'DB$ Dig | DigNum$ 1 | ChangeNum$ All | DestinationZone$ Exile | Defined$ TriggeredTarget' },
    }];
  },
});
// Mobilize N (702.181): whenever this attacks, create N tapped and attacking 1/1 red Warrior tokens; sacrifice them at the next end step.
registerKeyword('Mobilize', {
  triggers(_g, _o, arg) {
    const n = arg === 'X' ? 'X' : String(n0(arg));
    return [{
      trigger: t(`Mode$ Attacks | ValidCard$ Card.Self | TriggerZones$ Battlefield | Execute$ KWMobilize | TriggerDescription$ Mobilize ${arg}`),
      svars: {
        KWMobilize: `DB$ Token | TokenAmount$ ${n} | TokenScript$ r_1_1_warrior | TokenTapped$ True | TokenAttacking$ True | AtEOT$ Sacrifice`,
      },
    }];
  },
});

// Firebending N (Avatar): "Whenever this creature attacks, add N {R}. This mana lasts until end of combat."
registerKeyword('Firebending', {
  triggers(_g, _o, arg) {
    const n = (arg ?? '1').split(':')[0].trim();
    const amount = n === 'X' ? 'KWFirebendX' : n;
    return [{
      trigger: t(`Mode$ Attacks | ValidCard$ Card.Self | TriggerZones$ Battlefield | Execute$ KWFirebend | TriggerDescription$ Firebending ${n}`),
      svars: { KWFirebend: `DB$ Mana | Produced$ R | Amount$ ${amount} | CombatMana$ True`, KWFirebendX: 'Count$CardPower' },
    }];
  },
});

// "bargained" (cast with its bargain cost paid), "AdventureCard" (a card with an Adventure half: Edgewall Inn, Beluna Grandsquall)
registerFilterProp('Teamwork', (_fc, c) => typeof c !== 'string' && !!paidOf(c).teamwork);
registerFilterProp('bargained', (_fc, c) => typeof c !== 'string' && !!paidOf(c).bargain);
registerFilterProp('AdventureCard', (fc, c) => typeof c !== 'string' && fc.g.def(c)?.layout === 'adventure');

// Small filter properties: "NoAbilities", "firstTurnControlled" (not under its controller's control since their turn began), "CanEnchantSource" (an Aura that could enchant the source)
registerFilterProp('NoAbilities', (fc, c) => { if (typeof c === 'string') return false; const ch = chars(fc.g, c); return ch.keywords.length === 0 && ch.abilities.length === 0 && ch.triggers.length === 0 && ch.statics.length === 0 && ch.replacements.length === 0; });
registerFilterProp('firstTurnControlled', (fc, c) => typeof c !== 'string' && c.ctrlTs > (fc.g.s.turnStartTs[c.controller] ?? 0));
registerFilterProp('CanEnchantSource', (fc, c) => typeof c !== 'string' && !!fc.source && fc.source.zone === 'battlefield' && auraLegal(fc.g, c, fc.source));

// deck construction only: the deck builder reads this text itself (carddb build.ts)
registerKeyword('CARDNAME can be your commander.', { passive: true });

// Banding and "bands with other" (702.22): the rules live in banding.ts and the combat steps.
registerKeyword('Banding', { passive: true });
registerKeyword('Bands with other', { passive: true });
// how many copies a deck may hold is read by the card build (carddb) and the deck check, nothing to do in play
registerKeyword('DeckLimit', { passive: true });
