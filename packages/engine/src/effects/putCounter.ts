import { queryStatic } from '../statics.js';
import { registerEffect, getEffect } from '../registry.js';
import { chars } from '../characteristics.js';
import { addCounters, removeCounters } from '../ops.js';
import { subjects, num, remember, rememberNumber, chooseCards, chooserOf, onlyTargetedPlayers } from './util.js';
import { counterKey, evalNum } from '../values.js';
import { emit } from '../events.js';
import { resolveDefined } from '../defined.js';
import { registerFilterProp } from '../registry.js';
registerFilterProp('IsMonstrous', (_fc, c) => typeof c !== 'string' && !!c.special?.monstrous);
import { matchesFilter, filterCtxFor, filterCtxOf } from '../filters.js';
import { applyReplacements } from '../replace.js';
import type { Ctx } from '../registry.js';
import type { ScriptAbility, TargetRef } from '@commandery/shared';
import type { Gen } from '../util.js';

export function* putCountersOn(ctx: Ctx, ref: TargetRef, type: string, n: number): Gen<number> {
  const rep = yield* applyReplacements(ctx.g, { type: 'AddCounter', target: ref, amount: n, extra: { counter: type, placer: ctx.controller } });
  if (rep.prevented) return 0;
  const k = rep.ev.amount ?? n;
  const added = addCounters(ctx.g, ref, type, k, ctx.controller);
  // "whenever a creature mentors a creature" (Aegis of the Legion)
  if (ctx.scratch.mentoring && ref.kind === 'object') emit(ctx.g, { type: 'Mentored', card: ref.id, source: ctx.source?.id ?? ctx.sourceLki?.obj.id, player: ctx.controller });
  // RemovePhase$ Cleanup (Bounty of the Hunt): these counters come off again in the cleanup step
  if (ctx.scratch.removeAtCleanup && added > 0 && ref.kind === 'object') {
    const o = ctx.g.obj(ref.id);
    if (o) { const s = (o.special ??= {}); s.tempCounters = [String(s.tempCounters ?? ''), ...Array<string>(added).fill(type)].filter(Boolean).join(','); }
  }
  return added;
}

registerEffect('PutCounter', {
  handledParams: ['SharedKeywords', 'SharedKeywordsDefined', 'SharedKeywordsZone', 'SharedRestrictions', 'CounterType', 'CounterNum', 'Defined', 'ValidTgts', 'Placer', 'ETB', 'SpellDescription', 'RememberAmount', 'CounterTypePerDefined', 'Monstrosity', 'UpTo', 'MaxFromEffect', 'Choices', 'ChoiceAmount', 'MinChoiceAmount', 'ChoiceTitle', 'DividedAsYouChoose', 'DividedUpTo', 'Bolster', 'Adapt', 'Support', 'EachFromSource', 'CounterTypes', 'AltChoiceForEach', 'SpecifyCounter', 'ChoiceOptional', 'CounterNumPerDefined', 'TriggeredCounterMap', 'CounterMapValues', 'TypeList', 'UniqueType', 'RememberCards', 'RandomType', 'PutOnDefined', 'OnlyNewKind', 'PutOnEachOther', 'EachExistingCounter', 'RemovePhase', 'ForColor', 'Mentoring', 'ChooseDifferent', 'SplitAmount'],
  aiKind: 'counters',
  *resolve(ctx, ab) {
    if (ab.params.Mentoring === 'True') ctx.scratch.mentoring = true;
    ctx.scratch.removeAtCleanup = ab.params.RemovePhase === 'Cleanup';
    // "put a flying counter on any creature you control if a creature card in your graveyard has flying. Repeat for ..." (Kathril)
    if (ab.params.SharedKeywords) {
      const g = ctx.g;
      const fc = filterCtxOf(ctx);
      const have = new Set<string>();
      // "a flying counter if a card discarded this way has flying" (Indominus Rex)
      const among = ab.params.SharedKeywordsDefined ? resolveDefined(ctx, ab.params.SharedKeywordsDefined).objects : undefined;
      for (const o of among ?? g.inZone((ab.params.SharedKeywordsZone ?? 'Graveyard').toLowerCase() as never)) {
        if (matchesFilter(fc, ab.params.SharedRestrictions ?? 'Card', o)) for (const k of chars(g, o).keywords) have.add(k.toLowerCase());
      }
      let total = 0;
      for (const kw of ab.params.SharedKeywords.split(/\s*&\s*/)) {
        if (!have.has(kw.toLowerCase())) continue;
        const kind = kw.toUpperCase().replace(/\s+/g, '');
        let onto = ab.params.Choices ? g.inZone('battlefield').filter((o) => matchesFilter(fc, ab.params.Choices, o)) : subjects(ctx, ab, 'Self').objects.filter((o) => o.zone === 'battlefield' || (ctx.scratch.replacedCard as { id: string } | undefined)?.id === o.id);
        if (ab.params.Choices && onto.length > 1) onto = yield* chooseCards(ctx, ctx.controller, onto, 1, 1, `${ctx.sourceName}: choose a creature for a ${kw.toLowerCase()} counter`);
        for (const o of onto) total += yield* putCountersOn(ctx, { kind: 'object', id: o.id }, kind, num(ctx, ab, 'CounterNum', 1));
      }
      rememberNumber(ctx, ab, total);
      return;
    }
    // "Choose a kind of counter on a permanent you control. Put a counter of that kind on target permanent" (Aven Courier) /
    // "... on each other creature you control" (Contractual Safeguard)
    if (ab.params.CounterType === 'ExistingCounter' && (ab.params.PutOnDefined || ab.params.PutOnEachOther)) {
      const g = ctx.g;
      const fc = filterCtxOf(ctx);
      const pool = g.inZone('battlefield').filter((o) => Object.values(o.counters).some((n) => n > 0) && (!ab.params.Choices || matchesFilter(fc, ab.params.Choices, o)));
      if (!pool.length) return;
      const from = pool.length > 1 ? (yield* chooseCards(ctx, ctx.controller, pool, 1, 1, `${ctx.sourceName}: choose a permanent with the kind of counter you want`))[0] : pool[0];
      if (!from) return;
      const kinds = Object.keys(from.counters).filter((k) => (from.counters[k] ?? 0) > 0);
      let kind = kinds[0];
      if (kinds.length > 1) {
        const resp = yield { kind: 'chooseOption', purpose: 'other', player: ctx.controller, sourceId: ctx.source?.id, prompt: `${ctx.sourceName}: choose a kind of counter`, options: kinds.map((k) => ({ id: k, label: k })), min: 1, max: 1, cancellable: false };
        if (resp.kind === 'options' && kinds.includes(resp.ids[0])) kind = resp.ids[0];
      }
      const onto = ab.params.PutOnDefined
        ? resolveDefined(ctx, ab.params.PutOnDefined).objects.map((r) => g.obj(r.id)).filter((o) => o && o.zone === 'battlefield')
        : g.inZone('battlefield').filter((o) => o.id !== from.id && matchesFilter(fc, ab.params.PutOnEachOther!, o));
      for (const o of onto) {
        if (!o) continue;
        if (ab.params.OnlyNewKind === 'True' && (o.counters[kind] ?? 0) > 0) continue;
        yield* putCountersOn(ctx, { kind: 'object', id: o.id }, kind, 1);
      }
      g.log(`${ctx.sourceName}: ${kind} counter on ${onto.filter(Boolean).map((o) => g.r(o!)).join(', ') || 'nothing'}.`);
      return;
    }
    // "give it another counter of each kind already there" (Maulfist Revolutionary, Powerful Broker)
    if (ab.params.CounterType === 'ExistingCounter' && ab.params.EachExistingCounter === 'True') {
      const g = ctx.g;
      const n = num(ctx, ab, 'CounterNum', 1);
      const s = subjects(ctx, ab, 'Self');
      for (const o0 of s.objects) {
        const o = g.obj(o0.id);
        if (o) for (const k of Object.keys(o.counters).filter((k) => (o.counters[k] ?? 0) > 0)) yield* putCountersOn(ctx, { kind: 'object', id: o.id }, k, n);
      }
      for (const pid of s.players) {
        const pl = g.player(pid);
        if (pl.poison > 0) yield* putCountersOn(ctx, { kind: 'player', id: pid }, 'POISON', n);
        for (const k of Object.keys(pl.counters).filter((k) => (pl.counters[k] ?? 0) > 0)) yield* putCountersOn(ctx, { kind: 'player', id: pid }, k, n);
      }
      return;
    }
    // Monstrosity N (701.37): "if this creature isn't monstrous, put N +1/+1 counters on it and it becomes monstrous"
    if (ab.params.Monstrosity !== undefined) {
      const g = ctx.g;
      const me = ctx.source && g.obj(ctx.source.id);
      if (!me || me.zone !== 'battlefield' || me.special?.monstrous) return;
      const n = Math.max(0, evalNum(ctx, ab.params.Monstrosity));
      const k = yield* putCountersOn(ctx, { kind: 'object', id: me.id }, counterKey('P1P1'), n);
      if (k) g.log(`${ctx.sourceName} puts ${k} +1/+1 counter${k > 1 ? 's' : ''} on ${g.r(me.id)}.`);
      (me.special ??= {}).monstrous = true;
      g.log(`${g.r(me.id)} becomes monstrous.`);
      emit(g, { type: 'BecomeMonstrous', card: me.id, player: me.controller, amount: n });
      return;
    }
    // Bolster N (701.39): N +1/+1 counters on the creature you control with the least toughness (you choose among ties).
    // Adapt N (701.46): if this has no +1/+1 counters, put N on it. Support N (701.40 in the rules text): a +1/+1 counter on each of
    // up to N other target creatures (here: chosen as it resolves).
    if (ab.params.Bolster !== undefined || ab.params.Adapt !== undefined || ab.params.Support !== undefined) {
      const g = ctx.g;
      if (ab.params.Adapt !== undefined) {
        const me = ctx.source && g.obj(ctx.source.id);
        if (!me || me.zone !== 'battlefield' || ((me.counters.P1P1 ?? 0) > 0 && !queryStatic(g, 'CanAdapt', me))) return;
        const n = Math.max(0, evalNum(ctx, ab.params.Adapt));
        yield* putCountersOn(ctx, { kind: 'object', id: me.id }, 'P1P1', n);
        g.log(`${g.r(me)} adapts ${n}.`);
        return;
      }
      if (ab.params.Bolster !== undefined) {
        const n = Math.max(0, evalNum(ctx, ab.params.Bolster));
        const mine = g.battlefieldOf(ctx.controller).filter((o) => chars(g, o).types.includes('creature'));
        if (!mine.length) return;
        const least = Math.min(...mine.map((o) => chars(g, o).toughness ?? 0));
        const tied = mine.filter((o) => (chars(g, o).toughness ?? 0) === least);
        const pick = tied.length > 1 ? (yield* chooseCards(ctx, ctx.controller, tied, 1, 1, `${ctx.sourceName}: bolster ${n} — choose a creature with the least toughness`))[0] : tied[0];
        if (!pick) return;
        const k = yield* putCountersOn(ctx, { kind: 'object', id: pick.id }, 'P1P1', n);
        if (k) g.log(`${g.pn(ctx.controller)} bolsters ${n}: ${g.r(pick)} gets ${k} +1/+1 counter${k > 1 ? 's' : ''}.`);
        return;
      }
      const n = Math.max(0, evalNum(ctx, ab.params.Support!));
      const self = ctx.source && g.obj(ctx.source.id);
      const pool = g.inZone('battlefield').filter((o) => chars(g, o).types.includes('creature') && (!self || self.zone !== 'battlefield' || o.id !== self.id));
      const picked = yield* chooseCards(ctx, ctx.controller, pool, 0, Math.min(n, pool.length), `${ctx.sourceName}: support ${n} — choose up to ${n} other creature${n > 1 ? 's' : ''}`);
      for (const o of picked) yield* putCountersOn(ctx, { kind: 'object', id: o.id }, 'P1P1', 1);
      if (picked.length) g.log(`${ctx.sourceName} supports ${picked.map((o) => g.r(o)).join(', ')}.`);
      return;
    }
    // CounterType$ EachFromSource: "put its counters on target creature" (The Ozolith, Bred for the Hunt-likes): each kind of counter the
    // EachFromSource$ card has; CounterNum$ given = that many of each kind, else as many as it had
    if (ab.params.CounterType === 'EachFromSource') {
      const g = ctx.g;
      const from = resolveDefined(ctx, ab.params.EachFromSource ?? 'Self').objects;
      const kinds: Record<string, number> = {};
      for (const f of from) for (const [k, v] of Object.entries(f.counters ?? {})) if (v > 0) kinds[k] = (kinds[k] ?? 0) + v;
      const fixed = ab.params.CounterNum !== undefined ? num(ctx, ab, 'CounterNum', 1) : undefined;
      for (const o of subjects(ctx, ab, 'Self').objects) {
        if (!g.obj(o.id)) continue;
        for (const [k, v] of Object.entries(kinds)) {
          const got = yield* putCountersOn(ctx, { kind: 'object', id: o.id }, k, fixed ?? v);
          if (got) g.log(`${ctx.sourceName} puts ${got} ${k} counter${got > 1 ? 's' : ''} on ${g.r(o.id)}.`);
        }
      }
      return;
    }
    // CounterTypes$ EachType_<filter>: "for each kind of counter on permanents you control ..."
    if (ab.params.CounterTypes?.startsWith('EachType_')) {
      const g = ctx.g;
      const fc = filterCtxFor(g, ctx.controller, ctx.source ?? ctx.sourceLki?.obj, ctx.svars);
      fc.remembered = ctx.remembered;
      const spec = ab.params.CounterTypes.slice('EachType_'.length);
      const kinds = [...new Set(g.inZone('battlefield').filter((o) => matchesFilter(fc, spec, o)).flatMap((o) => Object.entries(o.counters).filter(([, v]) => v > 0).map(([k]) => k)))];
      const alt = ab.params.AltChoiceForEach ? counterKey(ab.params.AltChoiceForEach) : undefined;
      for (const kind of kinds) {
        if (alt) {
          // "you may put your choice of a +1/+1 counter or a counter of that kind on it" (Bribe Taker)
          const target = subjects(ctx, ab, 'Self').objects.map((o) => g.obj(o.id)).find((o) => o && o.zone === 'battlefield');
          if (!target) return;
          const opts = [...new Set([alt, kind])].map((k) => ({ id: k, label: `${k} counter` })).concat({ id: 'none', label: 'No counter' });
          const resp = yield { kind: 'chooseOption', purpose: 'other', player: ctx.controller, sourceId: ctx.source?.id, prompt: `${ctx.sourceName}: a counter for the ${kind} on your permanents`, options: opts, min: 1, max: 1, cancellable: false };
          const pick = resp.kind === 'options' ? resp.ids[0] : opts[0].id;
          if (pick !== 'none' && (yield* putCountersOn(ctx, { kind: 'object', id: target.id }, pick, 1))) g.log(`${ctx.sourceName} gets a ${pick} counter.`);
          continue;
        }
        // "put a counter of that kind on either of those Fish": one of the offered creatures, your choice
        const pool = g.inZone('battlefield').filter((o) => matchesFilter(fc, ab.params.Choices ?? 'Card.Self', o));
        if (!pool.length) return;
        const [o] = pool.length === 1 ? pool : yield* chooseCards(ctx, ctx.controller, pool, 1, 1, `${ctx.sourceName}: which gets the ${kind} counter?`);
        if (o && (yield* putCountersOn(ctx, { kind: 'object', id: o.id }, kind, 1))) g.log(`${ctx.sourceName} puts a ${kind} counter on ${g.r(o.id)}.`);
      }
      return;
    }
    // CounterTypes$ P1P1,Double Strike: "put a +1/+1 counter and a double strike counter on it" (one of each, CounterNum$ each)
    if (ab.params.CounterTypes && !ab.params.CounterTypes.startsWith('EachType') && ab.params.CounterTypes !== 'True') {
      const g = ctx.g;
      const n = num(ctx, ab, 'CounterNum', 1);
      const kinds = ab.params.CounterTypes.split(',').map((x) => x.trim()).filter((x) => x && x !== 'ChosenFromList').map(counterKey);
      const onto = subjects(ctx, ab, 'Self').objects.filter((o) => g.obj(o.id));
      // "and a counter from among flying, first strike, lifelink, or vigilance" (Elspeth Resplendent: TypeList$)
      if (ab.params.CounterTypes.includes('ChosenFromList') && onto.length) {
        const list = (ab.params.TypeList ?? '').split(',').map((x) => x.trim()).filter(Boolean);
        const resp = yield { kind: 'chooseOption', purpose: 'other', player: ctx.controller, sourceId: ctx.source?.id, prompt: `${ctx.sourceName}: choose a counter`, options: list.map((k) => ({ id: k, label: `${k} counter` })), min: 1, max: 1, cancellable: false };
        kinds.push(counterKey(resp.kind === 'options' && list.includes(resp.ids[0]) ? resp.ids[0] : list[0]));
      }
      // "for each, a +2/+0, +1/+1 or +0/+2 counter" (Frankenstein's Monster): n counters in all, each of a kind you pick
      if (ab.params.SplitAmount === 'True') {
        for (const o of onto) {
          const split: Record<string, number> = {};
          for (let i = 0; i < n; i++) {
            const resp = yield { kind: 'chooseOption', purpose: 'other', player: ctx.controller, sourceId: ctx.source?.id, prompt: `${ctx.sourceName}: counter ${i + 1} of ${n}`, options: kinds.map((k) => ({ id: k, label: `${k} counter` })), min: 1, max: 1, cancellable: false };
            const k = resp.kind === 'options' && kinds.includes(resp.ids[0]) ? resp.ids[0] : kinds[0];
            split[k] = (split[k] ?? 0) + 1;
          }
          for (const [k, v] of Object.entries(split)) { const got = yield* putCountersOn(ctx, { kind: 'object', id: o.id }, k, v); if (got) g.log(`${ctx.sourceName} puts ${got} ${k} counter${got > 1 ? 's' : ''} on ${g.r(o.id)}.`); }
        }
        return;
      }
      for (const o of subjects(ctx, ab, 'Self').objects) {
        if (!g.obj(o.id)) continue;
        for (const k of kinds) { const got = yield* putCountersOn(ctx, { kind: 'object', id: o.id }, k, n); if (got) g.log(`${ctx.sourceName} puts ${got} ${k} counter${got > 1 ? 's' : ''} on ${g.r(o.id)}.`); }
      }
      return;
    }
    // "put that many of each of those kinds of counters on CARDNAME" (Bold Plagiarist, Captain Marvel): copies the triggering counters
    if (ab.params.TriggeredCounterMap === 'True') {
      const g = ctx.g;
      const kind = ctx.event?.extra?.counter as string | undefined;
      const amt = ab.params.CounterMapValues ? num(ctx, ab, 'CounterMapValues', 1) : ctx.event?.amount ?? 0;
      if (!kind || amt <= 0) return;
      for (const o of subjects(ctx, ab, 'Self').objects) {
        if (!g.obj(o.id)) continue;
        const got = yield* putCountersOn(ctx, { kind: 'object', id: o.id }, kind, amt);
        if (got) g.log(`${ctx.sourceName} puts ${got} ${kind} counter${got > 1 ? 's' : ''} on ${g.r(o.id)}.`);
      }
      return;
    }
    // "a number of +1/+1 counters on each other creature you control equal to that creature's toughness" (Canopy Gargantuan):
    // the amount is worked out for each object, with that object as the one counted
    if (ab.params.CounterNumPerDefined !== undefined) {
      const g = ctx.g;
      const kind = counterKey((ab.params.CounterType ?? 'P1P1').split(',')[0].trim());
      for (const o of subjects(ctx, ab, 'Self').objects) {
        if (!g.obj(o.id)) continue;
        const n = Math.max(0, evalNum({ ...ctx, source: g.obj(o.id) }, ab.params.CounterNumPerDefined));
        if (!n) continue;
        const got = yield* putCountersOn(ctx, { kind: 'object', id: o.id }, kind, n);
        if (got) g.log(`${ctx.sourceName} puts ${got} ${kind} counter${got > 1 ? 's' : ''} on ${g.r(o.id)}.`);
      }
      return;
    }
    // "for each of them, put your choice of a vigilance, reach or trample counter on it" (Invoke the Ancients)
    if (ab.params.CounterTypePerDefined === 'True' && ab.params.CounterType?.includes(',')) {
      const g = ctx.g;
      const kinds = ab.params.CounterType.split(',').map((x) => x.trim());
      const n = num(ctx, ab, 'CounterNum', 1);
      for (const o of subjects(ctx, ab, 'Self').objects) {
        const live = g.obj(o.id);
        if (!live) continue;
        const resp = yield { kind: 'chooseOption', purpose: 'other', player: ctx.controller, sourceId: ctx.source?.id, prompt: `${ctx.sourceName}: which counter for ${g.nameOf(live)}?`, options: kinds.map((k) => ({ id: k, label: k })), min: 1, max: 1, cancellable: false };
        const kind = counterKey(resp.kind === 'options' && kinds.includes(resp.ids[0]) ? resp.ids[0] : kinds[0]);
        const got = yield* putCountersOn(ctx, { kind: 'object', id: live.id }, kind, n);
        if (got) g.log(`${ctx.sourceName} puts ${got} ${kind} counter${got > 1 ? 's' : ''} on ${g.r(live.id)}.`);
      }
      return;
    }
    // "a kind of counter chosen at random that it doesn't already have" (Crystalline Giant)
    if (ab.params.RandomType === 'True' && ab.params.CounterType) {
      const g = ctx.g;
      for (const o of subjects(ctx, ab, 'Self').objects) {
        const live = g.obj(o.id);
        if (!live) continue;
        let kinds = ab.params.CounterType.split(',').map((x) => counterKey(x.trim())).filter(Boolean);
        if (ab.params.UniqueType === 'True') kinds = kinds.filter((k) => !(live.counters[k] > 0));
        if (!kinds.length) continue;
        const k = g.shuffleArr([...kinds])[0];
        const got = yield* putCountersOn(ctx, { kind: 'object', id: o.id }, k, num(ctx, ab, 'CounterNum', 1));
        if (got) g.log(`${ctx.sourceName} puts a ${k} counter on ${g.r(o.id)}.`);
      }
      return;
    }
    // "your choice of two different counters on it from among menace, deathtouch, and lifelink" (Grimdancer)
    if (ab.params.ChooseDifferent && ab.params.CounterType) {
      const kinds = ab.params.CounterType.split(',').map((x) => x.trim()).filter(Boolean);
      const k = Math.min(kinds.length, parseInt(ab.params.ChooseDifferent, 10) || 1);
      const resp = yield { kind: 'chooseOption', purpose: 'other', player: ctx.controller, sourceId: ctx.source?.id, prompt: `${ctx.sourceName}: choose ${k} different counters`, options: kinds.map((x) => ({ id: x, label: x })), min: k, max: k, cancellable: false };
      let got = resp.kind === 'options' ? [...new Set(resp.ids)].filter((x) => kinds.includes(x)).slice(0, k) : [];
      if (got.length < k) got = [...got, ...kinds.filter((x) => !got.includes(x))].slice(0, k);
      const { ChooseDifferent: _d, ...rest } = ab.params;
      for (const kind of got) yield* getEffect('PutCounter')!.resolve(ctx, { ...ab, params: { ...rest, CounterType: kind } });
      return;
    }
    const raw = ab.params.CounterType ?? 'P1P1';
    const choices = raw.split(',').map((x) => x.trim()).filter(Boolean);
    let type = counterKey(choices[0]);
    let n = num(ctx, ab, 'CounterNum', 1);
    const g = ctx.g;
    const p = ab.params;
    // "for each color, put a +1/+1 counter on a Dragon you control of that color" (Call the Spirit Dragons): one choice per
    // color, and what counts afterwards is how many different permanents got one
    if (p.ForColor === 'True' && p.Choices) {
      const source = ctx.source ?? ctx.sourceLki?.obj;
      for (const [color, word] of [['W', 'white'], ['U', 'blue'], ['B', 'black'], ['R', 'red'], ['G', 'green']] as const) {
        const fc = filterCtxFor(g, ctx.controller, source ? { ...source, chosen: { ...source.chosen, color } } : undefined, ctx.svars);
        const pool = g.inZone('battlefield').filter((o) => matchesFilter(fc, p.Choices!, o));
        if (!pool.length) continue;
        // the ones without a counter from this yet come first, so the default choice spreads them out
        pool.sort((a, b) => Number(ctx.remembered.includes(a.id)) - Number(ctx.remembered.includes(b.id)));
        const given = ctx.remembered.map((id) => (g.obj(id) ? g.nameOf(g.obj(id)!) : '')).filter(Boolean);
        const prompt = `${ctx.sourceName}: choose a ${word} one for a counter${given.length ? ` (already given: ${given.join(', ')})` : ''}`;
        const who = chooserOf(ctx, ab);
        // a bot always spreads them when it can: five different ones is what counts
        const fresh = g.cfg.seats.find((x) => x.id === who)?.bot ? pool.filter((c) => !ctx.remembered.includes(c.id)) : [];
        const offer = fresh.length ? fresh : pool;
        const [o] = offer.length === 1 ? offer : yield* chooseCards(ctx, who, offer, 1, 1, prompt);
        if (!o) continue;
        const k = yield* putCountersOn(ctx, { kind: 'object', id: o.id }, type, n);
        if (!k) continue;
        if (p.RememberPut === 'True') remember(ctx, [o.id]);
        g.log(`${ctx.sourceName} puts ${k} ${type} counter${k > 1 ? 's' : ''} on ${g.r(o.id)} (${word}).`);
      }
      return;
    }
    // "Distribute N +1/+1 counters among any number of creatures you control" / "put a counter on each of up to N creatures"
    if (p.Choices) {
      const who = chooserOf(ctx, ab);
      const fc = filterCtxFor(g, ctx.controller, ctx.source ?? ctx.sourceLki?.obj, ctx.svars); fc.event = ctx.event;
      fc.remembered = ctx.remembered; fc.imprinted ??= ctx.imprinted; fc.targets = ctx.targets; fc.x = ctx.x; fc.scratch = ctx.scratch;
      const pool = g.inZone('battlefield').filter((o) => matchesFilter(fc, p.Choices!, o));
      const max = p.ChoiceAmount !== undefined ? (p.ChoiceAmount === 'Any' ? pool.length : evalNum(ctx, p.ChoiceAmount)) : 1;
      // "You may put two +1/+1 counters on a creature you control" (Find // Finality): ChoiceOptional allows none
      const min = p.ChoiceOptional === 'True' ? 0 : p.MinChoiceAmount !== undefined ? evalNum(ctx, p.MinChoiceAmount) : max;
      const picked = yield* chooseCards(ctx, who, pool, Math.min(min, pool.length), Math.min(max, pool.length), p.ChoiceTitle ?? `${ctx.sourceName}: choose where to put the counters`);
      if (!picked.length) return;
      const amounts = new Map<string, number>();
      if (p.DividedAsYouChoose !== undefined && picked.length > n) {
        picked.forEach((o, i) => amounts.set(o.id, i < n ? 1 : 0));
      } else if (p.DividedAsYouChoose !== undefined && picked.length > 1) {
        const resp = yield { kind: 'distribute', player: who, sourceId: ctx.source?.id, prompt: `${ctx.sourceName}: divide ${n} counters`, total: n, targets: picked.map((o) => ({ ref: { kind: 'object', id: o.id } as TargetRef, min: Math.min(1, n) })) } as never;
        const r = resp as { kind: string; amounts?: { ref: TargetRef; amount: number }[] };
        if (r.kind === 'distribute' && r.amounts) for (const x of r.amounts) amounts.set(x.ref.id, Math.max(0, x.amount));
        else { let rest = n; for (const o of picked) { const k = Math.min(1, rest); amounts.set(o.id, k); rest -= k; } amounts.set(picked[0].id, (amounts.get(picked[0].id) ?? 0) + rest); }
      } else for (const o of picked) amounts.set(o.id, n);
      for (const o of picked) {
        const k0 = amounts.get(o.id) ?? 0;
        if (k0 <= 0 || !g.obj(o.id)) continue;
        const k = yield* putCountersOn(ctx, { kind: 'object', id: o.id }, type, k0);
        rememberNumber(ctx, ab, k); if (k && ab.params.RememberCards === 'True') remember(ctx, [o.id]);
        if (k) g.log(`${ctx.sourceName} puts ${k} ${type} counter${k > 1 ? 's' : ''} on ${g.r(o.id)}.`);
      }
      return;
    }
    // "Put up to X +1/+0 counters ... can't cause the total to be greater than seven" (Clockwork Beast)
    if (p.MaxFromEffect !== undefined && ctx.source) n = Math.max(0, Math.min(n, evalNum(ctx, p.MaxFromEffect) - (g.obj(ctx.source.id)?.counters[type] ?? 0)));
    if (p.UpTo === 'True' && n > 0) {
      const resp = yield { kind: 'chooseNumber', purpose: 'other', player: ctx.controller, sourceId: ctx.source?.id, prompt: `${ctx.sourceName}: how many ${type} counters? (up to ${n})`, min: 0, max: n, cancellable: false };
      n = resp.kind === 'number' ? Math.max(0, Math.min(n, resp.value)) : n;
    }
    // "distribute four +1/+1 counters among any number of target creatures": the total is shared out, not put on each
    if (p.DividedAsYouChoose !== undefined && p.ValidTgts !== undefined) {
      let total = num(ctx, ab, 'DividedAsYouChoose', n);
      const live = subjects(ctx, ab, 'Self').objects.filter((o) => g.obj(o.id));
      if (!live.length || total <= 0) return;
      // "up to that many" (Lathiel)
      if (p.DividedUpTo === 'True') {
        const low = Math.min(live.length, total);
        const resp = yield { kind: 'chooseNumber', purpose: 'other', player: ctx.controller, sourceId: ctx.source?.id, prompt: `${ctx.sourceName}: how many ${type} counters in total? (up to ${total})`, min: low, max: total, cancellable: false };
        total = resp.kind === 'number' ? Math.max(low, Math.min(total, resp.value)) : total;
      }
      const amounts = new Map<string, number>(live.map((o, i) => [o.id, i === 0 ? Math.max(1, total - live.length + 1) : i < total ? 1 : 0]));
      if (live.length > 1 && total > live.length) {
        const resp = yield { kind: 'distribute', player: ctx.controller, sourceId: ctx.source?.id, prompt: `${ctx.sourceName}: divide ${total} counters`, total, targets: live.map((o) => ({ ref: { kind: 'object', id: o.id } as TargetRef, min: 1 })) } as never;
        const r = resp as { kind: string; amounts?: { ref: TargetRef; amount: number }[] };
        if (r.kind === 'distribute' && r.amounts) for (const x of r.amounts) amounts.set(x.ref.id, Math.max(0, x.amount));
      }
      for (const o of live) {
        const k0 = amounts.get(o.id) ?? 0;
        if (k0 <= 0) continue;
        const k = yield* putCountersOn(ctx, { kind: 'object', id: o.id }, type, k0);
        rememberNumber(ctx, ab, k); if (k && ab.params.RememberCards === 'True') remember(ctx, [o.id]);
        if (k) g.log(`${ctx.sourceName} puts ${k} ${type} counter${k > 1 ? 's' : ''} on ${g.r(o.id)}.`);
      }
      return;
    }
    const sub = subjects(ctx, ab, 'Self');
    // "put your choice of a vigilance, reach or trample counter on it" (CounterType$ A,B,C: chosen for each object)
    const pick = function* (label: string): Gen<string> {
      if (choices.length < 2) return type;
      const resp = yield { kind: 'chooseOption', purpose: 'other', player: ctx.controller, sourceId: ctx.source?.id, prompt: `${ctx.sourceName}: choose a counter to put on ${label}`, options: choices.map((c) => ({ id: c, label: `${c} counter` })), min: 1, max: 1, cancellable: false };
      return counterKey(resp.kind === 'options' && choices.includes(resp.ids[0]) ? resp.ids[0] : choices[0]);
    };
    for (const o of sub.objects) if (ctx.g.obj(o.id)) { type = yield* pick(ctx.g.nameOf(o)); const k = yield* putCountersOn(ctx, { kind: 'object', id: o.id }, type, n); rememberNumber(ctx, ab, k); if (k && ab.params.RememberCards === 'True') remember(ctx, [o.id]); if (k) ctx.g.log(`${ctx.sourceName} puts ${k} ${type} counter${k > 1 ? 's' : ''} on ${ctx.g.r(o.id)}.`); }
    for (const p of sub.players) rememberNumber(ctx, ab, yield* putCountersOn(ctx, { kind: 'player', id: p }, type, n));
  },
});

registerEffect('PutCounterAll', {
  handledParams: ['CounterType', 'CounterNum', 'ValidCards', 'ValidDescription', 'RememberAmount', 'CounterType2', 'CounterNum2', 'ValidCards2', 'Placer', 'RememberPut'],
  aiKind: 'counters',
  *resolve(ctx, ab) {
    const type = counterKey(ab.params.CounterType ?? 'P1P1');
    const n = num(ctx, ab, 'CounterNum', 1);
    const fc = filterCtxOf(ctx);
    fc.x = ctx.x; fc.scratch = ctx.scratch;
    if (!fc.targets) fc.targets = ctx.targets;
    fc.imprinted ??= ctx.imprinted;
    if (!fc.remembered) fc.remembered = ctx.remembered;
    const objs = onlyTargetedPlayers(ctx, ab, ctx.g.inZone('battlefield').filter((o) => matchesFilter(fc, ab.params.ValidCards ?? 'Creature', o)));
    for (const o of objs) {
      // Placer$ Controller / Owner: each permanent's controller (owner) puts the counters on it
      const pctx = ab.params.Placer === 'Controller' ? { ...ctx, controller: o.controller } : ab.params.Placer === 'Owner' ? { ...ctx, controller: o.owner } : ctx;
      const put = yield* putCountersOn(pctx, { kind: 'object', id: o.id }, type, n);
      rememberNumber(ctx, ab, put);
      if (put > 0 && ab.params.RememberPut === 'True' && !ctx.remembered.includes(o.id)) ctx.remembered.push(o.id);
    }
    // a second kind of counter: on the same cards (CounterType2$) or on ValidCards2$ ("and a loyalty counter on each planeswalker you control")
    if (ab.params.CounterType2) {
      const t2 = counterKey(ab.params.CounterType2);
      const n2 = ab.params.CounterNum2 !== undefined ? num(ctx, ab, 'CounterNum2', 1) : n;
      const objs2 = ab.params.ValidCards2 ? ctx.g.inZone('battlefield').filter((o) => matchesFilter(fc, ab.params.ValidCards2!, o)) : objs;
      for (const o of objs2) if (ctx.g.obj(o.id)) yield* putCountersOn(ctx, { kind: 'object', id: o.id }, t2, n2);
    }
  },
});

registerEffect('RemoveCounter', {
  handledParams: ['CounterType', 'CounterNum', 'Defined', 'ValidTgts', 'RememberAmount', 'RememberRemoved', 'Choices', 'ChoiceZone', 'ChoiceOptional', 'UpTo', 'ChoiceNum'],
  *resolve(ctx, ab) {
    // "Remove a loyalty counter from each of any number of permanents you control" (Chandra), "any number of counters from
    // among permanents" (Eventide's Shadow), "X time counters from a suspended card you own" (Amy Pond)
    if (ab.params.Choices) { yield* removeChosen(ctx, ab); return; }
    // "remove any number of counters of any kind from it" (Rhys, the Evermore): how many of each kind it has
    if (ab.params.CounterType === 'Any' && ab.params.CounterNum === 'Any') {
      for (const o of subjects(ctx, ab, 'Self').objects) {
        for (const [kind, have] of Object.entries(ctx.g.obj(o.id)?.counters ?? {})) {
          if (have <= 0) continue;
          const resp = yield { kind: 'chooseNumber', purpose: 'other', player: ctx.controller, sourceId: ctx.source?.id, prompt: `${ctx.sourceName}: remove how many ${kind} counters from ${ctx.g.nameOf(o)}? (up to ${have})`, min: 0, max: have, cancellable: false };
          const k = resp.kind === 'number' ? Math.max(0, Math.min(have, resp.value)) : 0;
          if (k) rememberNumber(ctx, ab, removeCounters(ctx.g, { kind: 'object', id: o.id }, kind, k));
        }
      }
      return;
    }
    // "remove up to three counters" of whatever kinds it has (Mabel, Hex Parasite)
    if (ab.params.CounterType === 'Any') { yield* removeAnyKind(ctx, ab); return; }
    const type = counterKey(ab.params.CounterType ?? 'P1P1');
    // "remove all +1/+1 counters from it" (CounterNum$ All)
    let n = ab.params.CounterNum === 'All' ? 1e9 : num(ctx, ab, 'CounterNum', 1);
    const sub = subjects(ctx, ab, 'Self');
    // "remove up to N counters" (the chooser picks how many, capped by what's there)
    if (ab.params.UpTo === 'True') {
      const have = Math.max(0, ...sub.objects.map((o) => ctx.g.obj(o.id)?.counters[type] ?? 0), ...sub.players.map((p) => ctx.g.player(p).counters?.[type] ?? 0));
      const max = Math.min(n, have);
      if (max > 0) {
        const resp = yield { kind: 'chooseNumber', purpose: 'other', player: ctx.controller, sourceId: ctx.source?.id, prompt: `${ctx.sourceName}: remove how many ${type} counters? (up to ${max})`, min: 0, max, cancellable: false };
        n = resp.kind === 'number' ? Math.max(0, Math.min(max, resp.value)) : max;
      } else n = 0;
    }
    for (const o of sub.objects) rememberNumber(ctx, ab, removeCounters(ctx.g, { kind: 'object', id: o.id }, type, n));
    for (const p of sub.players) rememberNumber(ctx, ab, removeCounters(ctx.g, { kind: 'player', id: p }, type, n));
  },
});

/** Remove N counters (or up to N) from each subject, the remover choosing how many of each kind. */
function* removeAnyKind(ctx: Ctx, ab: ScriptAbility): Gen<void> {
  const g = ctx.g;
  const upTo = ab.params.UpTo === 'True';
  const sub = subjects(ctx, ab, 'Self');
  const targets: { ref: TargetRef; name: string; have: [string, number][] }[] = [
    ...sub.objects.map((o) => ({ ref: { kind: 'object' as const, id: o.id }, name: g.nameOf(o), have: Object.entries(g.obj(o.id)?.counters ?? {}) })),
    ...sub.players.map((p) => ({ ref: { kind: 'player' as const, id: p }, name: g.pn(p), have: [...Object.entries(g.player(p).counters ?? {}), ...(g.player(p).poison ? [['POISON', g.player(p).poison] as [string, number]] : [])] })),
  ];
  for (const t of targets) {
    const have = t.have.filter(([, n]) => n > 0);
    let left = ab.params.CounterNum === 'All' ? 1e9 : num(ctx, ab, 'CounterNum', 1);
    let later = have.reduce((n, [, k]) => n + k, 0);
    for (const [kind, count] of have) {
      later -= count;
      const max = Math.min(count, left);
      const min = upTo ? 0 : Math.max(0, Math.min(max, left - later)); // must take here what the other kinds cannot make up
      let k = max;
      if (min < max) {
        const resp = yield { kind: 'chooseNumber', purpose: 'other', player: ctx.controller, sourceId: ctx.source?.id, prompt: `${ctx.sourceName}: remove how many ${kind} counters from ${t.name}? (up to ${max})`, min, max, cancellable: false };
        k = resp.kind === 'number' ? Math.max(min, Math.min(max, resp.value)) : max;
      }
      if (k > 0) { rememberNumber(ctx, ab, removeCounters(g, t.ref, kind, k)); left -= k; }
    }
  }
}

// RemoveCounterAll: "remove all <type> counters from each <ValidCards>" (AllCounters$ True) or N from each
registerEffect('RemoveCounterAll', {
  handledParams: ['ValidCards', 'CounterType', 'AllCounters', 'CounterNum', 'ValidZone', 'RememberAmount', 'AllCounterTypes'],
  *resolve(ctx, ab) {
    const g = ctx.g;
    const fc = filterCtxFor(g, ctx.controller, ctx.source ?? ctx.sourceLki?.obj, ctx.svars); fc.event = ctx.event;
    fc.remembered = ctx.remembered; fc.imprinted ??= ctx.imprinted; fc.targets = ctx.targets; fc.x = ctx.x; fc.scratch = ctx.scratch;
    const zones = (ab.params.ValidZone ?? 'Battlefield').split(',').map((z) => z.trim().toLowerCase()) as 'battlefield'[];
    // "remove all counters from all permanents" (AllCounterTypes$: Aether Snap)
    const every = ab.params.AllCounterTypes === 'True';
    const type = every || ab.params.CounterType === 'Any' ? undefined : counterKey(ab.params.CounterType ?? 'P1P1');
    const n = every || ab.params.AllCounters === 'True' ? 1e9 : num(ctx, ab, 'CounterNum', 1);
    let total = 0;
    for (const o of zones.flatMap((z) => g.inZone(z)).filter((o) => matchesFilter(fc, ab.params.ValidCards ?? 'Card', o))) {
      for (const t of type ? [type] : Object.keys(o.counters)) total += removeCounters(g, { kind: 'object', id: o.id }, t, n);
    }
    rememberNumber(ctx, ab, total);
  },
});

// Rad counters (Fallout): "each opponent gets N rad counters" (radiation.ts mills them away at the precombat main phase)
registerEffect('Radiation', {
  handledParams: ['Defined', 'Num', 'ValidTgts'],
  *resolve(ctx, ab) {
    const n = num(ctx, ab, 'Num', 1);
    if (n <= 0) return;
    for (const p of subjects(ctx, ab, 'You').players) {
      const k = yield* putCountersOn(ctx, { kind: 'player', id: p }, 'RAD', n);
      if (k) ctx.g.log(`${ctx.g.pn(p)} gets ${k} rad counter${k === 1 ? '' : 's'}.`);
    }
  },
});

// "Put a <kind> counter on it or remove one from it" (Clockspinning, Aether Snap-likes, battles' Saga boast, Dralnu's Crusade-likes)
registerEffect('AddOrRemoveCounter', {
  handledParams: ['CounterType', 'CounterNum', 'Defined', 'ValidTgts', 'TgtZone', 'EachExistingCounter', 'RemoveConditionSVar', 'Optional', 'DefinedPlayer', 'RememberRemovedCards'],
  *resolve(ctx, ab) {
    const g = ctx.g;
    const p = ab.params;
    const n = num(ctx, ab, 'CounterNum', 1);
    const chooser = p.DefinedPlayer ? (resolveDefined(ctx, p.DefinedPlayer).players[0] ?? ctx.controller) : ctx.controller;
    for (const o of subjects(ctx, ab, 'Self').objects) {
      const cur = g.obj(o.id);
      if (!cur) continue;
      let kinds: string[];
      if (p.CounterType) kinds = [counterKey(p.CounterType)];
      else {
        const have = Object.keys(cur.counters).filter((k) => (cur.counters[k] ?? 0) > 0);
        if (p.EachExistingCounter === 'True' || have.length <= 1) kinds = have;
        else {
          const resp = yield { kind: 'chooseOption', purpose: 'other', player: chooser, sourceId: ctx.source?.id, prompt: `Choose a kind of counter on ${g.nameOf(cur)}`, options: have.map((k) => ({ id: k, label: k })), min: 1, max: 1, cancellable: false };
          kinds = [resp.kind === 'options' && have.includes(resp.ids[0]) ? resp.ids[0] : have[0]];
        }
      }
      for (const k of kinds) {
        const now = g.obj(o.id);
        if (!now) break;
        let mode: 'add' | 'remove' | 'none';
        if (p.RemoveConditionSVar) mode = evalNum(ctx, p.RemoveConditionSVar) > 0 ? 'remove' : 'add';
        else {
          const opts = [{ id: 'add', label: `Put ${n === 1 ? 'a' : n} ${k} counter${n === 1 ? '' : 's'}` }];
          if ((now.counters[k] ?? 0) > 0) opts.push({ id: 'remove', label: `Remove ${n === 1 ? 'a' : n} ${k} counter${n === 1 ? '' : 's'}` });
          if (p.Optional === 'True') opts.push({ id: 'none', label: 'Neither' });
          const resp = yield { kind: 'chooseOption', purpose: 'other', player: chooser, sourceId: ctx.source?.id, prompt: `${g.nameOf(now)}: put or remove a ${k} counter?`, options: opts, min: 1, max: 1, cancellable: false };
          mode = (resp.kind === 'options' ? resp.ids[0] : 'add') as typeof mode;
        }
        if (mode === 'add') yield* putCountersOn(ctx, { kind: 'object', id: now.id }, k, n);
        else if (mode === 'remove') {
          const r = removeCounters(g, { kind: 'object', id: now.id }, k, n);
          if (r > 0 && p.RememberRemovedCards === 'True' && !ctx.remembered.includes(now.id)) ctx.remembered.push(now.id);
        }
      }
    }
  },
});

// Endure N (701.63): put N +1/+1 counters on it, or create an N/N white Spirit creature token (always the token if it left the battlefield)
registerEffect('Endure', {
  handledParams: ['Num', 'Defined'],
  *resolve(ctx, ab) {
    const g = ctx.g;
    const n = num(ctx, ab, 'Num', 1);
    if (n <= 0) return;
    const def = ab.params.Defined ?? 'Self';
    const objs = resolveDefined(ctx, def).objects;
    const o = objs[0] ? g.obj(objs[0].id) : undefined;
    let counters = false;
    if (o && o.zone === 'battlefield') {
      const resp = yield { kind: 'chooseOption', purpose: 'other', player: ctx.controller, sourceId: ctx.source?.id, prompt: `${g.nameOf(o)} endures ${n}`, options: [{ id: 'counters', label: `Put ${n} +1/+1 counter${n === 1 ? '' : 's'} on it` }, { id: 'token', label: `Create a ${n}/${n} white Spirit` }], min: 1, max: 1, cancellable: false };
      counters = !(resp.kind === 'options' && resp.ids[0] === 'token');
    }
    if (counters && o) { yield* putCountersOn(ctx, { kind: 'object', id: o.id }, 'P1P1', n); return; }
    const tok = getEffect('Token');
    if (tok) yield* tok.resolve(ctx, { kind: 'DB', api: 'Token', params: { TokenScript: 'w_x_x_spirit', TokenPower: String(n), TokenToughness: String(n), TokenOwner: 'You' }, raw: '' });
  },
});

function* removeChosen(ctx: Ctx, ab: { params: Record<string, string> }): Gen<void> {
  const g = ctx.g;
  const p = ab.params;
  const any = (p.CounterType ?? 'Any') === 'Any';
  const type = any ? '' : counterKey(p.CounterType!);
  const zone = (p.ChoiceZone ?? 'Battlefield').toLowerCase();
  const fc = filterCtxOf(ctx);
  const pool = g.inZone(zone as 'battlefield').filter((o) => matchesFilter(fc, p.Choices, o) && (any ? Object.values(o.counters).some((v) => v > 0) : (o.counters[type] ?? 0) > 0));
  if (!pool.length) return;
  const optional = p.ChoiceOptional === 'True';
  // "remove a +1/+1 counter from each of two creatures" (ChoiceNum$): all of them or nothing
  const each = p.ChoiceNum ? Math.max(1, num(ctx, ab as never, 'ChoiceNum', 1)) : 0;
  if (pool.length < each) return;
  const picked = yield* chooseCards(ctx, ctx.controller, pool, each || (optional ? 0 : 1), each || (optional ? pool.length : 1), `${ctx.sourceName}: choose ${each ? each + ' permanents' : optional ? 'any number of permanents' : 'one'} to remove counters from`);
  let total = 0;
  for (const o of picked) {
    const kinds = any ? Object.entries(o.counters).filter(([, v]) => v > 0).map(([k]) => k) : [type];
    for (const k of kinds) {
      const have = o.counters[k] ?? 0;
      let n = p.CounterNum === 'Any' ? have : p.CounterNum === 'All' ? have : Math.min(have, num(ctx, ab as never, 'CounterNum', 1));
      if (p.CounterNum === 'Any' && have > 0) {
        const max = Math.min(have, 30);
        const resp = yield { kind: 'chooseOption', purpose: 'other', player: ctx.controller, sourceId: ctx.source?.id, prompt: `${ctx.sourceName}: remove how many ${k.toLowerCase()} counters from ${g.nameOf(o)}?`, options: Array.from({ length: max + 1 }, (_, i) => ({ id: String(i), label: String(i) })), min: 1, max: 1, cancellable: false };
        n = resp.kind === 'options' ? Math.min(have, parseInt(resp.ids[0], 10) || 0) : have;
      }
      if (n > 0) total += removeCounters(g, { kind: 'object', id: o.id }, k, n);
    }
  }
  rememberNumber(ctx, ab, total);
}
