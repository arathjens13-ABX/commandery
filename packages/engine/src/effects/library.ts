import { resolveDefined } from '../defined.js';
import { topSlice } from '../util.js';
import { chars } from '../characteristics.js';
import { enterAttacking } from '../combat.js';
// Library effects added in the Dec 2026 hardening pass:
import { emit } from '../events.js';
// PeekAndReveal ("look at / reveal the top card of your library"), DigUntil ("reveal cards until you reveal a creature card"),
// Poison ("target player gets a poison counter"), RollDice ("roll a d20; 1-9 | ...").
import type { PlayerId, ZoneName } from '@commandery/shared';
import { registerEffect } from '../registry.js';
import type { Ctx } from '../registry.js';
import type { GameObject } from '../state.js';
import { moveObject, shuffleLibrary } from '../ops.js';
import { applyVarReplacements } from '../replacements/lifeGain.js';
import { filterCtxOf, matchesFilter } from '../filters.js';
import { svarAbility } from '../abilities.js';
import { runChain, EngineUnsupported } from '../resolve.js';
import { evalNum } from '../values.js';
import { playersOf, num, yesNo } from './util.js';

const ZONES: Record<string, ZoneName> = { battlefield: 'battlefield', hand: 'hand', graveyard: 'graveyard', library: 'library', exile: 'exile' };
const topN = (ctx: Ctx, p: PlayerId, n: number): GameObject[] => topSlice(ctx.g.s.lists[p].library, n).reverse().map((id) => ctx.g.mustObj(id));

registerEffect('PeekAndReveal', {
  handledParams: ['Defined', 'ValidTgts', 'TgtPrompt', 'PeekAmount', 'NoPeek', 'NoReveal', 'RevealValid', 'RevealOptional', 'RememberRevealed', 'RememberPeeked', 'ImprintRevealed', 'AILogic'],
  *resolve(ctx, ab) {
    const g = ctx.g;
    const p = ab.params;
    const n = p.PeekAmount !== undefined ? num(ctx, ab, 'PeekAmount', 1) : 1;
    for (const pl of playersOf(ctx, ab, 'You')) {
      const cards = topN(ctx, pl, n);
      if (!cards.length) continue;
      if (p.NoPeek !== 'True') {
        g.s.revealed.push({ id: ++g.s.nextReveal, cards: cards.map((o) => o.id), by: pl, to: [ctx.controller], reason: ctx.sourceName });
        g.log(`${g.pn(ctx.controller)} looks at the top ${n === 1 ? 'card' : `${cards.length} cards`} of ${pl === ctx.controller ? 'their' : `${g.pn(pl)}'s`} library.`);
      }
      if (p.RememberPeeked === 'True') ctx.remembered.push(...cards.map((o) => o.id));
      if (p.NoReveal === 'True') continue;
      let show = cards;
      if (p.RevealValid) { const fc = filterCtxOf(ctx); show = cards.filter((o) => matchesFilter(fc, p.RevealValid, o)); }
      if (!show.length) continue;
      if (p.RevealOptional === 'True' && !(yield* yesNo(ctx, ctx.controller, `${ctx.sourceName}: reveal ${show.length === 1 ? g.nameOf(show[0]) : 'those cards'}?`))) continue;
      g.s.revealed.push({ id: ++g.s.nextReveal, cards: show.map((o) => o.id), by: pl, to: 'all', reason: ctx.sourceName });
      g.log(`${g.pn(pl)} reveals ${show.map((o) => g.r(o)).join(', ')} from the top of their library.`);
      if (p.RememberRevealed === 'True') ctx.remembered.push(...show.map((o) => o.id));
      if (p.ImprintRevealed === 'True') ctx.imprinted.push(...show.map((o) => o.id));
    }
    g.touch();
  },
});

registerEffect('DigUntil', {
  handledParams: ['AttachedTo', 'NoMoveFound', 'NoneFoundDestination', 'NoneFoundLibraryPosition', 'ShuffleCondition', 'Defined', 'ValidTgts', 'TgtPrompt', 'Valid', 'ValidDescription', 'Amount', 'FoundDestination', 'RevealedDestination', 'RevealedLibraryPosition', 'FoundLibraryPosition',
    'RevealRandomOrder', 'RememberFound', 'RememberRevealed', 'ImprintFound', 'Shuffle', 'Tapped', 'IsCurse', 'NoReveal', 'MaxRevealed', 'AILogic', 'GainControl', 'OptionalFoundMove', 'Attacking', 'NoMoveRevealed', 'ImprintRevealed', 'ForgetOtherRemembered', 'NoPutDesc', 'MinTotalCMC', 'XMax', 'OptionalNoDestination'],
  *resolve(ctx, ab) {
    const g = ctx.g;
    const p = ab.params;
    if (p.FoundDestination === 'PlanarDeck' || p.RevealedDestination === 'PlanarDeck') throw new EngineUnsupported('DigUntil planar deck');
    // "exile cards until you exile cards with total mana value N or greater" (Dream Harvest)
    const minCmc = p.MinTotalCMC !== undefined ? num(ctx, ab, 'MinTotalCMC', 0) : 0;
    const want = minCmc ? Infinity : p.Amount !== undefined ? Math.max(1, num(ctx, ab, 'Amount', 1)) : 1;
    if (p.ForgetOtherRemembered === 'True') ctx.remembered.length = 0;
    const maxRevealed = p.MaxRevealed !== undefined ? evalNum(ctx, p.MaxRevealed) : Infinity;
    const fc = filterCtxOf(ctx);
    for (const pl of playersOf(ctx, ab, 'You')) {
      const found: GameObject[] = [];
      const revealed: GameObject[] = [];
      const lib = g.s.lists[pl].library;
      let k = lib.length - 1;
      let total = 0;
      while (k >= 0 && found.length < want && (!minCmc || total < minCmc) && found.length + revealed.length < maxRevealed) {
        const o = g.mustObj(lib[k--]);
        if (matchesFilter(fc, p.Valid ?? 'Card', o)) { found.push(o); total += chars(g, o).cmc; } else revealed.push(o);
      }
      const all = [...revealed, ...found];
      if (all.length && p.NoReveal !== 'True') {
        g.s.revealed.push({ id: ++g.s.nextReveal, cards: all.map((o) => o.id), by: pl, to: 'all', reason: ctx.sourceName });
        g.log(`${g.pn(pl)} reveals ${all.length} card${all.length === 1 ? '' : 's'}${found.length ? `, finding ${found.map((o) => g.r(o)).join(', ')}` : ''}.`);
      }
      // found cards
      // "put that card onto the battlefield attached to that creature" (Rohirrim Chargers)
      const host = p.AttachedTo ? resolveDefined(ctx, p.AttachedTo).objects.map((o) => g.obj(o.id)).find((o) => o?.zone === 'battlefield') : undefined;
      const fdest = p.NoMoveFound === 'True' ? undefined : p.FoundDestination ? ZONES[p.FoundDestination.toLowerCase()] : undefined;
      for (const o of found) {
        let id = o.id;
        const declined = !!fdest && p.OptionalFoundMove === 'True' && !(yield* yesNo(ctx, ctx.controller, `${ctx.sourceName}: put ${g.nameOf(o)} into the ${fdest}?`));
        // "If you don't, put it into your hand." (Songbirds' Blessing)
        const other = declined && p.OptionalNoDestination ? ZONES[p.OptionalNoDestination.toLowerCase()] : undefined;
        if (other) { const m = yield* moveObject(g, o.id, other, {}); if (m) { id = m.id; g.log(`${g.pn(pl)} puts ${g.r(m)} into their ${other}.`); } }
        if (fdest && !declined) {
          const m = yield* moveObject(g, o.id, fdest, { tapped: p.Tapped === 'True', controller: fdest === 'battlefield' ? (p.GainControl === 'True' ? ctx.controller : pl) : undefined, position: p.FoundLibraryPosition !== undefined && parseInt(p.FoundLibraryPosition, 10) < 0 ? 'bottom' : 'top', ...(fdest === 'battlefield' && host ? { attachTo: host.id } : {}) });
          // "put it onto the battlefield tapped and attacking" (Fireflux Squad)
          if (m && fdest === 'battlefield' && p.Attacking === 'True' && g.s.combat) yield* enterAttacking(g, m, {});
          if (m) { id = m.id; if (fdest === 'battlefield') g.log(`${g.r(m)} is put onto the battlefield.`); else if (fdest !== 'hand') g.log(`${g.r(m)} is put into ${fdest === 'exile' ? 'exile' : 'the ' + fdest}.`); else g.log(`${g.pn(pl)} puts ${g.r(m)} into their hand.`); }
        }
        // the found cards were revealed too ("damage equal to the number of cards revealed this way": Madcap Experiment), unless
        // the rest is "all other cards": they went to hand (Spoils of the Vault) or stay in exile to be cast (Codie)
        const apart = fdest === 'hand' || (p.ImprintFound === 'True' && /^DB\$ Effect\b/.test(ctx.svars[p.SubAbility ?? ''] ?? ''));
        if (p.RememberFound === 'True' || (p.RememberRevealed === 'True' && !apart)) ctx.remembered.push(id);
        if (p.ImprintFound === 'True') ctx.imprinted.push(id);
      }
      // the other revealed cards
      if (p.RememberRevealed === 'True') ctx.remembered.push(...revealed.map((o) => o.id));
      const rdest = ZONES[(p.RevealedDestination ?? 'Graveyard').toLowerCase()] ?? 'graveyard';
      // "If the named card isn't there, the player shuffles" (Tunnel Vision): nothing moves
      const stay = !found.length && p.NoneFoundDestination === 'Library';
      // with no place of its own the found card goes with the others: "reveals cards until they reveal a land card, then puts
      // those cards into their graveyard" (Mind Funeral, Undercity Informer, Trepanation Blade)
      const together = !p.FoundDestination && p.NoMoveFound !== 'True' && p.RevealedDestination !== undefined ? all : revealed;
      const rest = p.RevealRandomOrder === 'True' ? g.shuffleArr([...together]) : together;
      if (p.ImprintRevealed === 'True') ctx.imprinted.push(...revealed.map((o) => o.id));
      for (const o of p.NoMoveRevealed === 'True' || stay ? [] : rest) {
        if (!g.obj(o.id)) continue;
        if (rdest === 'library') {
          // RevealedLibraryPosition$ -1: bottom (default for "the rest on the bottom")
          const bottom = p.RevealedLibraryPosition === undefined || parseInt(p.RevealedLibraryPosition, 10) < 0;
          const i = lib.indexOf(o.id);
          if (i >= 0) { lib.splice(i, 1); if (bottom) lib.unshift(o.id); else lib.push(o.id); }
        } else yield* moveObject(g, o.id, rdest, {});
      }
      if (p.Shuffle === 'True' && (p.ShuffleCondition !== 'NoneFound' || !found.length)) shuffleLibrary(g, pl);
      g.touch();
    }
  },
});

registerEffect('Poison', {
  handledParams: ['Defined', 'ValidTgts', 'TgtPrompt', 'Num'],
  *resolve(ctx, ab) {
    const g = ctx.g;
    const n = num(ctx, ab, 'Num', 1);
    for (const pl of playersOf(ctx, ab, 'You')) {
      if (g.player(pl).status !== 'playing' || n <= 0) continue;
      g.player(pl).poison += n;
      g.log(`${g.pn(pl)} gets ${n} poison counter${n === 1 ? '' : 's'}.`);
    }
    g.touch();
  },
});

registerEffect('RollDice', {
  handledParams: ['UseHighestRoll', 'Sides', 'Amount', 'ResultSubAbilities', 'ResultSVar', 'Modifier', 'Defined', 'ValidTgts', 'AILogic', 'RememberHighestPlayer', 'IgnoreLower', 'ChosenSVar', 'OtherSVar', 'EvenOddResults', 'DifferentResults', 'MaxRollsResults'],
  *resolve(ctx, ab) {
    const g = ctx.g;
    const p = ab.params;
    if (p.UseDifferenceBetweenRolls) throw new EngineUnsupported('RollDice variant');
    const sides = p.Sides !== undefined ? Math.max(1, evalNum(ctx, p.Sides)) : 6; // no Sides$ means a six-sided die
    const amount0 = p.Amount !== undefined ? Math.max(1, evalNum(ctx, p.Amount)) : 1;
    const rv = applyVarReplacements(g, 'RollDice', ctx.controller, { Number: amount0, Ignore: 0 });
    const amount = rv.Number;
    const mod = p.Modifier !== undefined ? evalNum(ctx, p.Modifier) : 0;
    // "each player rolls a d20. If one or more opponents had the highest result..." (Chaos Dragon)
    if (p.RememberHighestPlayer === 'True') {
      const results = resolveDefined(ctx, p.Defined ?? 'Player').players.filter((pl) => g.player(pl).status === 'playing').map((pl) => ({ pl, r: 1 + g.int(sides) }));
      for (const { pl, r } of results) {
        g.log(`${g.pn(pl)} rolls a d${sides}: ${r}.`);
        (g.s.turnInfo.tally ??= {})[`roll:${pl}`] = (g.s.turnInfo.tally[`roll:${pl}`] ?? 0) + 1;
        emit(g, { type: 'RolledDie', player: pl, amount: r, extra: { sides } });
        emit(g, { type: 'RolledDieOnce', player: pl, amount: r, extra: { max: r } });
      }
      const best = Math.max(...results.map((x) => x.r));
      for (const x of results) if (x.r === best) ctx.remembered.push('p:' + x.pl);
      g.touch();
      return;
    }
    const rolled: number[] = [];
    for (let i = 0; i < amount; i++) rolled.push(1 + g.int(sides));
    // "ignore the lowest roll" (Pixie Guide, Wyll): the lowest results are dropped before totalling
    // "roll two d20 and ignore the lower roll" (Berserker's Frenzy), on top of anything else that ignores rolls
    rv.Ignore += p.IgnoreLower !== undefined ? evalNum(ctx, p.IgnoreLower) : 0;
    const rolls = rv.Ignore > 0 ? [...rolled].sort((a, b) => b - a).slice(0, Math.max(1, amount - rv.Ignore)) : rolled;
    const dropped = rv.Ignore > 0 ? [...rolled].sort((a, b) => b - a).slice(Math.max(1, amount - rv.Ignore)) : [];
    (g.s.turnInfo.tally ??= {})[`roll:${ctx.controller}`] = (g.s.turnInfo.tally[`roll:${ctx.controller}`] ?? 0) + rolls.length;
    for (const r of rolls) emit(g, { type: 'RolledDie', player: ctx.controller, amount: r, extra: { sides } });
    if (rolls.length) emit(g, { type: 'RolledDieOnce', player: ctx.controller, amount: rolls.reduce((a, b) => a + b, 0), extra: { max: Math.max(...rolls) } }); // "one or more dice"
    const total = (p.UseHighestRoll === 'True' ? Math.max(...rolls) : rolls.reduce((a, b) => a + b, 0)) + mod; // "ignore all but the highest roll" (Iron Mastiff)
    g.log(`${g.pn(ctx.controller)} rolls ${amount > 1 ? `${amount}d${sides}` : `a d${sides}`}: ${rolls.join(' + ')}${dropped.length ? ` (ignoring ${dropped.join(', ')})` : ''}${mod ? ` ${mod > 0 ? '+' : '-'} ${Math.abs(mod)}` : ''}${amount > 1 || mod ? ` = ${total}` : ''}.`);
    if (p.ResultSVar) ctx.svars = { ...ctx.svars, [p.ResultSVar]: String(total) };
    // "for each odd result ... for each even result" (Clown Car), "each different result" (Circuits Act), "rolled a 6" (Luck Bobblehead)
    if (p.EvenOddResults) ctx.svars = { ...ctx.svars, EvenResults: String(rolls.filter((r) => r % 2 === 0).length), OddResults: String(rolls.filter((r) => r % 2 === 1).length) };
    if (p.DifferentResults) ctx.svars = { ...ctx.svars, DifferentResults: String(new Set(rolls).size) };
    if (p.MaxRollsResults) ctx.svars = { ...ctx.svars, MaxRolls: String(rolls.filter((r) => r === sides).length) };
    // "Roll two d8 and choose one result ... the other result" (Arcane Endeavor and the other Endeavors)
    if (p.ChosenSVar && rolls.length === 2) {
      let i = 0;
      if (rolls[0] !== rolls[1]) {
        const resp = yield { kind: 'chooseOption', purpose: 'other', player: ctx.controller, sourceId: ctx.source?.id, prompt: `${ctx.sourceName}: choose one result`, options: rolls.map((r, k) => ({ id: String(k), label: `${r} (the other is ${rolls[1 - k]})` })), min: 1, max: 1, cancellable: false };
        if (resp.kind === 'options') i = resp.ids[0] === '1' ? 1 : 0;
      }
      ctx.svars = { ...ctx.svars, [p.ChosenSVar]: String(rolls[i]), ...(p.OtherSVar ? { [p.OtherSVar]: String(rolls[1 - i]) } : {}) };
      g.log(`${g.pn(ctx.controller)} chooses ${rolls[i]}.`);
    }
    if (p.ResultSubAbilities) {
      for (const part of p.ResultSubAbilities.split(',')) {
        const [range, name] = part.split(':').map((x) => x.trim());
        if (!range || !name) continue;
        const m = /^(\d+)(?:-(\d+))?(\+)?$/.exec(range);
        if (!m) continue;
        const lo = parseInt(m[1], 10);
        const hi = m[3] ? Infinity : m[2] ? parseInt(m[2], 10) : lo;
        if (total < lo || total > hi) continue;
        const sub = svarAbility(ctx.svars, name);
        if (sub) yield* runChain(ctx, sub, name, ctx.targets);
        break;
      }
    }
    g.touch();
  },
});
