import { chars } from '../characteristics.js';
// Replacement `Event$ Moved`: enters tapped / with counters, destination swaps ("exile instead"), Rest in Peace, ETB
// choices ("as ~ enters, choose a color" -> any sub-ability run against the entering object) and "may pay ... or it enters tapped".
import { registerReplacement, type ReplacementCtx } from '../registry.js';
import type { ObjectId, PlayerId, ScriptAbility } from '@commandery/shared';
import type { GameEvent, GameObject } from '../state.js';
import type { G } from '../core.js';
import type { Gen } from '../util.js';
import { svarAbility } from '../abilities.js';
import { filterCtxFor, matchesFilter, withRemembered } from '../filters.js';
import { counterKey, evalNum, ctxForSource, conditionOk } from '../values.js';
import { ctxFor, runChain, offerUnlessCost, resolveDefinedPlayers, hasConditionParams } from '../resolve.js';
import type { MoveOpts } from '../ops.js';
import { applyReplacements } from '../replace.js';
import { cleanText } from '../sanitize.js';

function fc(rc: ReplacementCtx, ev: GameEvent) {
  const f = withRemembered(filterCtxFor(rc.g, rc.controller, rc.source, rc.svars), rc.remembered);
  f.selfIds = [rc.source.id];
  void ev;
  return f;
}

registerReplacement('Moved', {
  // Params that are NOT understood (ValidCause, ValidStackSa, ValidLKI with relational props...) stay out of this list on
  // purpose: a card using them is reported partial instead of being applied too broadly.
  handledParams: ['ValidCard', 'Destination', 'Origin', 'ReplaceWith', 'ReplacementResult', 'ActiveZones', 'Description', 'ValidLKI', 'ExcludeDestination', 'Optional', 'EffectOnly', 'Secondary', 'Discard', 'Layer', 'Condition', 'CheckSVar', 'SVarCompare', 'IsPresent', 'PresentCompare', 'PresentZone', 'PresentPlayer', 'DayTime', 'Cycling', 'Prevent', 'FoundSearchingLibrary'],
  applies(rc, ev) {
    const p = rc.repl.params;
    if (!ev.card) return false;
    // only what a search turns up, never a draw or a mill (Opposition Agent)
    if (p.FoundSearchingLibrary === 'True' && !(ev.extra?.opts as MoveOpts | undefined)?.foundSearching) return false;
    if (p.DayTime === 'Neither' && rc.g.s.dayNight) return false;
    const obj = rc.g.obj(ev.card);
    if (!obj) return false;
    if (p.Destination && p.Destination !== 'Any' && !p.Destination.toLowerCase().split(',').includes(ev.to ?? '')) return false;
    if (p.ExcludeDestination && p.ExcludeDestination.toLowerCase().split(',').includes(ev.to ?? '')) return false;
    if (p.Origin && p.Origin !== 'Any' && p.Origin !== 'All' && !p.Origin.toLowerCase().split(',').includes(ev.from ?? '')) return false;
    const spec = p.ValidCard ?? p.ValidLKI;
    if (spec && !matchesFilter(fc(rc, ev), spec.replace(/\+inZone\w+/g, ''), obj)) return false;
    if (p.Discard === 'True' && (ev.extra?.opts as MoveOpts | undefined)?.cause !== 'discard') return false;
    // "If a spell or ability an opponent controls causes you to discard it" (Loxodon Smiter): not a cost, not the cleanup step
    if (p.ValidCause === 'SpellAbility.OppCtrl') {
      const by = rc.g.resolvingCtrl;
      if (!by || (ev.extra?.opts as MoveOpts | undefined)?.asCost || !rc.g.opponents(obj.controller).includes(by as PlayerId)) return false;
    }
    // "if it would be put into your graveyard from anywhere and it wasn't cycled" (Abandoned Sarcophagus)
    if (p.Cycling !== undefined && !!(ev.extra?.opts as MoveOpts | undefined)?.cycling !== (p.Cycling === 'True')) return false;
    // "Creature cards in graveyards and libraries can't enter the battlefield" (Grafdigger's Cage, Worms of the Earth)
    if (p.Prevent === 'True' && p.Layer === 'CantHappen') return true;
    if (!p.ReplaceWith) return false;
    return true;
  },
  *apply(rc, ev) {
    const g = rc.g;
    if (rc.repl.params.Prevent === 'True' && rc.repl.params.Layer === 'CantHappen') return { ev, prevented: true };
    const sub = svarAbility(rc.svars, rc.repl.params.ReplaceWith);
    const out: GameEvent = { ...ev, extra: { ...(ev.extra ?? {}) } };
    if (!sub) return { ev: out };
    const x = out.extra as Record<string, unknown>;
    const eo = ev.card ? g.obj(ev.card) : undefined;
    if (rc.repl.params.Optional === 'True') {
      const who = eo?.controller ?? rc.controller;
      const resp = yield {
        kind: 'chooseOption', purpose: 'optional', player: who, sourceId: rc.source.id, prompt: `${g.nameOf(rc.source)}: ${cleanText(rc.repl.params.Description ?? sub.params.SpellDescription ?? 'apply this replacement effect?', { name: g.nameOf(rc.source) })}`,
        options: [{ id: 'yes', label: 'Yes' }, { id: 'no', label: 'No' }], min: 1, max: 1, cancellable: false,
      };
      if (!(resp.kind === 'options' && resp.ids[0] === 'yes')) return { ev: out };
    }
    // "enters tapped with two charge counters" (Vivid lands): Tap$ with a PutCounter ETB sub-ability, applied in order
    const chain = [sub];
    // (any other first step runs its whole chain below, so its counters must not be added a second time: Dralnu's Pet)
    const inOrder = sub.api === 'Tap' || sub.api === 'Untap' || (sub.api === 'PutCounter' && sub.params.ETB === 'True');
    for (let nx = sub; inOrder && nx.params.SubAbility; ) {
      const n2 = svarAbility(rc.svars, nx.params.SubAbility);
      if (!n2 || !(n2.api === 'Tap' || (n2.api === 'PutCounter' && n2.params.ETB === 'True'))) break;
      chain.push(n2); nx = n2;
    }
    // what follows the taps and counters ("... and it has haste", "when it enters this way, ...") still happens
    const rest = inOrder ? svarAbility(rc.svars, chain[chain.length - 1].params.SubAbility) : undefined;
    for (const sub of chain) {
    // "enters untapped" (Gond Gate, Archelos): the affected player orders replacements (616.1), so untapped wins over tapped
    if (sub.api === 'Untap' && sub.params.ETB === 'True') {
      x.tapped = false; x.forceUntapped = true;
    } else if (sub.api === 'Tap') {
      if (x.forceUntapped) continue;
      // "enters tapped unless you control two or more basic lands" (check lands, fast lands, ...): the Tap only happens if its
      // Condition holds, judged before the land is on the battlefield
      const cctx = ctxFor(g, { controller: eo?.controller ?? rc.controller, source: eo ?? rc.source, svars: rc.svars });
      if (hasConditionParams(sub.params) && !conditionOk(cctx, sub.params, 'Condition')) return { ev: out };
      if (sub.params.UnlessCost) {
        const ctx = ctxFor(g, { controller: eo?.controller ?? rc.controller, source: eo ?? rc.source, svars: rc.svars });
        const payers = resolveDefinedPlayers(ctx, sub.params.UnlessPayer ?? 'You');
        let paid = false;
        for (const payer of payers) paid = (yield* offerUnlessCost(ctx, payer, sub.params.UnlessCost)) || paid;
        if (!paid) x.tapped = true;
      } else x.tapped = true;
    } else if (sub.api === 'PutCounter' && sub.params.ETB === 'True') {
      const choices = (sub.params.CounterType ?? 'P1P1').split(',').map((c) => c.trim()).filter(Boolean);
      let ct = counterKey(choices[0]);
      // "your choice of two different counters on it" (Grimdancer): the first ones go on here, the last one below
      const several = sub.params.ChooseDifferent ? Math.min(choices.length, parseInt(sub.params.ChooseDifferent, 10) || 1) : 0;
      if (several > 1 && eo) {
        const resp = yield { kind: 'chooseOption', purpose: 'other', player: eo.controller, sourceId: eo.id, prompt: `${g.nameOf(eo)} enters with your choice of ${several} different counters`, options: choices.map((c) => ({ id: c, label: `${c} counter` })), min: several, max: several, cancellable: false };
        const got = [...new Set([...(resp.kind === 'options' ? resp.ids.filter((c) => choices.includes(c)) : []), ...choices])].slice(0, several);
        const counters = { ...((x.counters as Record<string, number>) ?? {}) };
        for (const c of got.slice(1)) counters[counterKey(c)] = (counters[counterKey(c)] ?? 0) + 1;
        x.counters = counters;
        ct = counterKey(got[0]);
      } else if (choices.length > 1) {
        // "enters with your choice of a flying counter or a hexproof counter"
        const who = eo?.controller ?? rc.source?.controller ?? g.s.activePlayer;
        const resp = yield { kind: 'chooseOption', purpose: 'other', player: who, sourceId: eo?.id, prompt: `${eo ? g.nameOf(eo) : 'It'} enters with your choice of counter`, options: choices.map((c) => ({ id: c, label: `${c} counter` })), min: 1, max: 1, cancellable: false };
        if (resp.kind === 'options' && choices.includes(resp.ids[0])) ct = counterKey(resp.ids[0]);
      }
      const vctx = ctxForSource(g, eo ?? rc.source, rc.svars);
      vctx.x = eo?.cast?.x ?? 0;
      // "a +1/+1 counter if it's a creature, a loyalty counter if it's a planeswalker" (Spark Double)
      const only = /^ReplacedNewCard\.(Creature|Planeswalker)$/.exec(sub.params.Defined ?? '')?.[1];
      if (only && eo && !chars(g, eo).types.includes(only.toLowerCase())) continue;
      // "enters with a counter if ..." (raid, revolt, adamant, morbid...)
      if ((hasConditionParams(sub.params) || sub.params.Adamant) && !conditionOk(vctx, sub.params, 'Condition')) continue;
      let n = 1;
      try { n = evalNum(vctx, sub.params.CounterNum ?? '1'); } catch { n = 1; }
      n = Math.max(0, n); // "mana value minus 4" counters (Runadi) never go negative
      // Read ahead (714.3c): choose the chapter the Saga enters on; earlier chapters don't trigger (ops.moveObject)
      if (eo && ct === 'LORE' && g.face(eo).keywords.includes('Read ahead')) {
        const chap = g.face(eo).keywords.find((k) => k.startsWith('Chapter:'));
        const fin = chap ? parseInt(chap.split(':')[1], 10) || 1 : 1;
        if (fin > 1) {
          const resp = yield { kind: 'chooseOption', purpose: 'other', player: eo.controller, sourceId: eo.id, prompt: `Read ahead: choose the chapter ${g.nameOf(eo)} starts on`, options: Array.from({ length: fin }, (_, i) => ({ id: String(i + 1), label: `Chapter ${i + 1}` })), min: 1, max: 1, cancellable: false };
          n = resp.kind === 'options' ? Math.max(1, Math.min(fin, parseInt(resp.ids[0], 10) || 1)) : 1;
        }
      }
      // "enters with N counters" is affected by counter replacements too (Hardened Scales, Doubling Season: 122.6, 614.1c)
      if (eo && n > 0) {
        const rep = yield* applyReplacements(g, { type: 'AddCounter', target: { kind: 'object', id: eo.id }, amount: n, extra: { counter: ct, placer: eo.controller, entering: true } });
        n = rep.prevented ? 0 : rep.ev.amount ?? n;
      }
      const counters = { ...((x.counters as Record<string, number>) ?? {}) };
      counters[ct] = (counters[ct] ?? 0) + n;
      x.counters = counters;
    // (with ChangeType$ it moves some other card instead, as Dermotaxi's imprint does: that runs below as the card enters)
    } else if (sub.api === 'ChangeZone' && sub.params.Destination && (sub.params.ChangeType === undefined || ev.to !== 'battlefield')) {
      out.to = sub.params.Destination.toLowerCase() as GameEvent['to'];
      // "exile it with a void counter on it instead" (Dauthi Voidwalker)
      if (sub.params.WithCountersType) { const ct = sub.params.WithCountersType.toUpperCase(); x.counters = { ...((x.counters as Record<string, number>) ?? {}), [ct]: Number(sub.params.WithCountersAmount ?? 1) || 1 }; }
      // "exile it instead" by a permanent: the card is exiled with it (Gisa brings them back)
      if (out.to === 'exile' && rc.source.id !== ev.card) x.exiledWith = rc.source.id;
      // "reveal it and shuffle it into its owner's library instead" (Blightsteel Colossus)
      if (sub.params.Shuffle === 'True') x.shuffleIn = true;
      // "exile it instead. When you do / If you do, ..." (Kalitas's Zombie, The Darkness Crystal's life): the rest of the chain
      // happens once the card is where it was sent (ops.moveObject)
      const next = svarAbility(rc.svars, sub.params.SubAbility);
      if (next && !chain.some((c) => c.raw === next.raw)) x.after = { sub: next, svars: rc.svars, source: rc.source.id, controller: rc.controller, remember: sub.params.RememberChanged === 'True', event: ev } satisfies AfterMove;
    } else if (eo) {
      // "As ~ enters, choose a color / enter as a copy of ..." etc.: run the sub-ability with the entering object as its source.
      // Choices land on `eo.chosen` / `eo.copyFace`, which moveObject carries over to the new object.
      const ctx = ctxFor(g, { controller: eo.controller, source: eo, svars: rc.svars });
      ctx.scratch.replacedCard = eo;
      ctx.scratch.replacedEvent = x;
      const before = { ...eo.counters };
      yield* runChain(ctx, sub);
      takeCounters(g, eo.id, before, x);
      // "as this enters, exile a card ... the exiled card" (Living Lore): the permanent goes on knowing which
      if (ctx.remembered.length) x.remember = [...ctx.remembered];
      // "as this enters, exile a creature card" (Dermotaxi): what it imprinted stays with the permanent
      if (eo.imprinted.length) x.imprint = [...eo.imprinted];
    }
    }
    if (rest && eo) {
      // a one-shot effect exiling itself ("Defined$ Self") means the effect, not the creature that is entering
      const self = rest.api === 'ChangeZone' && rc.source.zone === 'command' ? rc.source : eo;
      const ctx = ctxFor(g, { controller: eo.controller, source: self, svars: rc.svars });
      ctx.scratch.replacedCard = eo;
      ctx.scratch.replacedEvent = x;
      const before = { ...eo.counters };
      yield* runChain(ctx, rest);
      takeCounters(g, eo.id, before, x);
    }
    return { ev: out };
  },
});

/** Counters a sub-chain put on the entering card (Devour: sacrifice, then "enters with" counters) go onto the new permanent. */
function takeCounters(g: G, id: ObjectId, before: Record<string, number>, x: Record<string, unknown>): void {
  const now = g.obj(id);
  if (!now) return;
  const counters = { ...((x.counters as Record<string, number>) ?? {}) };
  let any = false;
  for (const [ct, n] of Object.entries(now.counters)) {
    const d = n - (before[ct] ?? 0);
    if (d > 0) { counters[ct] = (counters[ct] ?? 0) + d; any = true; }
  }
  if (any) { now.counters = before; x.counters = counters; }
}

/** What a replacement that sends a card elsewhere does next. */
export interface AfterMove { sub: ScriptAbility; svars: Record<string, string>; source: ObjectId; controller: PlayerId; remember: boolean; event: GameEvent }
export function* runAfterMove(g: G, after: AfterMove, old: GameObject, moved: GameObject): Gen<void> {
  const source = g.obj(after.source) ?? g.s.lki[after.source]?.obj ?? moved;
  const ctx = ctxFor(g, { controller: after.controller, source, svars: after.svars, event: after.event, remembered: after.remember ? [moved.id] : undefined });
  ctx.scratch.replacedCard = moved;
  ctx.scratch.replacedOld = old;
  yield* runChain(ctx, after.sub);
}
