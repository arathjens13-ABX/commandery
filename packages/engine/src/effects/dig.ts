import { staticEffectMods } from './changeZone.js';
import { addEffect } from '../effectsUtil.js';
import { topSlice } from '../util.js';
import { EngineUnsupported } from '../resolve.js';
import { resolveDefined } from '../defined.js';
import type { PlayerId, ZoneName } from '@commandery/shared';
import { registerEffect } from '../registry.js';
import { moveObject } from '../ops.js';
import { playersOf, num, chooseCards, distinctRule, slotsRule, totalRule } from './util.js';
import { matchesFilter, filterCtxFor } from '../filters.js';
import { placeOnLibrary } from './scry.js';
import type { GameObject } from '../state.js';
import { chars } from '../characteristics.js';
import { counterKey } from '../values.js';
import { enterAttacking } from '../combat.js';
import { describeFilter } from '../text.js';
import { imprintMoved } from './changeZone.js';

registerEffect('Dig', {
  handledParams: ['ForgetOtherRemembered', 'ImprintRevealed', 'RandomChange', 'StaticEffect', 'PrimaryPrompt', 'Chooser', 'Choser', 'SetChosenPlayer', 'DigNum', 'ChangeNum', 'ChangeValid', 'DestinationZone', 'DestinationZone2', 'LibraryPosition', 'LibraryPosition2', 'Reveal', 'RestRandomOrder', 'Optional', 'Defined', 'ValidTgts', 'Mandatory', 'NoReveal', 'SelectPrompt', 'AnyNumber', 'ForceRevealToController', 'RememberRevealed', 'RememberChanged', 'Tapped', 'Imprint', 'ExileFaceDown', 'LinkToSource', 'WithMayLook', 'SkipReorder', 'NoLooking', 'OptionalAbilityPrompt', 'PromptToSkipOptionalAbility', 'WithTotalCMC', 'WithDifferentPowers', 'Attacking', 'FaceDown', 'FaceDownPower', 'FaceDownToughness', 'FaceDownSetType', 'GainControl', 'RevealOptional', 'ExileWithCounters', 'DestZone2Optional', 'FromBottom', 'WithCounters', 'ForceReveal', 'DefinedExiler', 'ForEachColorPair', 'RememberMovedToZone'],
  aiKind: 'draw',
  *resolve(ctx, ab) {
    const g = ctx.g;
    const p = ab.params;
    const n = num(ctx, ab, 'DigNum', 1);
    const changeNum = p.ChangeNum === 'All' || p.ChangeNum === 'Any' ? 999 : num(ctx, ab, 'ChangeNum', 1);
    const dest = (p.DestinationZone ?? 'Hand').toLowerCase() as ZoneName;
    if ((dest as string) === 'ante') throw new EngineUnsupported('Dig to the ante');
    const dest2 = (p.DestinationZone2 ?? 'Library').toLowerCase() as ZoneName;
    for (const pl of playersOf(ctx, ab, 'You') as PlayerId[]) {
      const lib = g.s.lists[pl].library;
      // FromBottom$: "the bottom card of their library" (Cellar Door); the top is the end of the list
      const top = (p.FromBottom === 'True' ? lib.slice(0, n) : topSlice(lib, n).reverse()).map((id) => g.mustObj(id));
      if (!top.length) continue;
      if (p.RememberRevealed === 'True') for (const o of top) ctx.remembered.push(o.id);
      if (p.Reveal === 'True') {
        g.s.revealed.push({ id: ++g.s.nextReveal, cards: top.map((o) => o.id), by: pl, to: 'all', reason: ctx.sourceName });
        g.log(`${g.pn(pl)} reveals ${top.map((o) => g.r(o)).join(', ')}.`);
      } else g.log(`${g.pn(ctx.controller)} looks at the top ${top.length === 1 ? 'card' : `${top.length} cards`} of ${pl === ctx.controller ? 'their' : `${g.pn(pl)}'s`} library.`);
      // "its controller looks at the top card of that opponent's library" (Gonti, Night Minister)
      if (p.ForceReveal) for (const viewer of resolveDefined(ctx, p.ForceReveal).players) g.s.revealed.push({ id: ++g.s.nextReveal, cards: top.map((o) => o.id), by: pl, to: [viewer], reason: ctx.sourceName });
      const fc = filterCtxFor(g, pl, ctx.source, ctx.svars); fc.event = ctx.event;
      fc.x = ctx.x; fc.scratch = ctx.scratch;
      if (!fc.targets) fc.targets = ctx.targets;
      fc.imprinted ??= ctx.imprinted;
      if (!fc.remembered) fc.remembered = ctx.remembered;
      const matching: GameObject[] = p.ChangeValid ? top.filter((o) => matchesFilter(fc, p.ChangeValid, o)) : top;
      const optional = p.Optional === 'True' || p.AnyNumber === 'True' || p.ChangeNum === 'Any';
      // "with total mana value N or less" (Ao, the Dawn Sky; Smelting Vat)
      const cmcCap = p.WithTotalCMC !== undefined ? num(ctx, ab, 'WithTotalCMC', 0) : undefined;
      let picked: GameObject[] = [];
      // "An opponent chooses one of them" (Murmurs from Beyond, Guild Feud; the script spells it Choser$ on some cards)
      const chooserSpec = p.Chooser ?? p.Choser;
      let chooser: PlayerId = chooserSpec ? resolveDefined(ctx, chooserSpec).players[0] ?? ctx.g.opponents(pl)[0] ?? pl : pl;
      // "An opponent exiles a card ... That opponent may cast it" (Allure of the Unknown): you pick which, and it's remembered
      if (p.SetChosenPlayer === 'True' && ctx.source) {
        const opps = ctx.g.opponents(pl);
        if (chooserSpec === 'Opponent' && opps.length > 1) {
          const r = yield { kind: 'chooseOption', purpose: 'other', player: pl, sourceId: ctx.source.id, prompt: `${ctx.sourceName}: which opponent chooses?`, options: opps.map((o) => ({ id: o, label: g.pn(o) })), min: 1, max: 1, cancellable: false };
          chooser = opps.find((o) => r.kind === 'options' && r.ids[0] === o) ?? chooser;
        }
        ctx.source.chosen.player = chooser;
      }
      {
        // "for each color pair, choose a card that's exactly those colors" (Niv-Mizzet Reborn): one per pair
        if (p.ForEachColorPair === 'True') {
          const pair = (o: GameObject) => [...chars(g, o).colors].sort().join('');
          const two = matching.filter((o) => chars(g, o).colors.length === 2);
          const rule = { text: 'One card of each color pair', distinct: { what: 'color pair', key: Object.fromEntries(two.map((o) => [o.id, pair(o)])) } };
          const most = new Set(two.map(pair)).size;
          picked = yield* chooseCards(ctx, pl, two, most, most, `${ctx.sourceName}: choose a card of each color pair`, 'other', rule);
        } else {
        const pool = cmcCap === undefined ? matching : matching.filter((o) => chars(g, o).cmc <= cmcCap);
        const mp = Math.min(changeNum, pool.length);
        const rule = cmcCap !== undefined ? totalRule(g, pool, 'mana value', cmcCap) : p.WithDifferentPowers === 'True' ? distinctRule(g, pool, 'power') : undefined;
        if (p.RandomChange === 'True') picked = g.shuffleArr([...pool]).slice(0, mp); // "exile four of them at random" (Orcish Librarian)
        else picked = yield* chooseCards(ctx, chooser, pool, optional || cmcCap !== undefined ? 0 : mp, mp, (p.SelectPrompt ?? p.OptionalAbilityPrompt ?? 'Choose a card') + (cmcCap !== undefined ? ` (total mana value ${cmcCap} or less)` : ''), 'other', rule, chooser === pl && (dest === 'hand' || dest === 'battlefield'));
        }
      }
      const pickedIds = new Set(picked.map((o) => o.id));
      const rest = top.filter((o) => !pickedIds.has(o.id));
      // rest of the cards first (they must leave the top before reordering)
      if (dest2 === 'library') {
        let order = rest.map((o) => o.id);
        if (rest.length > 1 && p.RestRandomOrder !== 'True' && p.SkipReorder !== 'True') {
          const resp = yield {
            kind: 'arrange', player: pl, prompt: 'Put the remaining cards on the bottom of your library in any order', cards: order, sourceId: ctx.source?.id,
            piles: [{ id: 'bottom', label: 'Bottom of library', min: order.length, max: order.length, ordered: true }],
          };
          if (resp.kind === 'arrange') order = resp.piles['bottom'] ?? order;
        } else if (p.RestRandomOrder === 'True') order = g.shuffleArr([...order]);
        const toTop = p.LibraryPosition2 === '0';
        placeOnLibrary(ctx, pl, order, toTop ? order : [], toTop ? [] : order);
        if (p.RememberMovedToZone === '2') ctx.remembered.push(...order);
      } else {
        // "you may put it into your graveyard" (Kellan, Nylea): declined cards stay on top
        let leave = rest;
        if (p.DestZone2Optional === 'True' && rest.length) {
          const r = yield { kind: 'chooseOption', purpose: 'optional', player: pl, sourceId: ctx.source?.id, prompt: `${ctx.sourceName}: put ${rest.map((o) => g.nameOf(o)).join(', ')} into your ${dest2}?`, options: [{ id: 'yes', label: 'Yes' }, { id: 'no', label: 'No, leave it' }], min: 1, max: 1, cancellable: false };
          if (!(r.kind === 'options' && r.ids[0] === 'yes')) leave = [];
        }
        for (const o of leave) {
          const m = yield* moveObject(g, o.id, dest2, { cause: 'dig' });
          if (m && p.RememberMovedToZone === '2') ctx.remembered.push(m.id);
          if (m && p.ExileWithCounters && m.zone === 'exile') { m.counters[counterKey(p.ExileWithCounters)] = (m.counters[counterKey(p.ExileWithCounters)] ?? 0) + 1; g.touch(); }
        }
      }
      // ForgetOtherRemembered$: only what this dig moves stays remembered
      if (p.ForgetOtherRemembered === 'True') ctx.remembered.length = 0;
      if (p.ImprintRevealed === 'True') for (const o of top) if (!ctx.imprinted.includes(o.id)) ctx.imprinted.push(o.id);
      const shown: string[] = [];
      for (const o of picked) {
        const ctl = dest === 'battlefield' ? (p.GainControl === 'True' ? ctx.controller : pl) : undefined;
        const m = yield* moveObject(g, o.id, dest, { tapped: p.Tapped === 'True', controller: ctl, faceDown: (dest === 'exile' && p.ExileFaceDown === 'True') || p.FaceDown === 'True', counters: p.WithCounters && dest === 'battlefield' ? { [counterKey(p.WithCounters)]: 1 } : undefined });
        if (m && !m.faceDown && ['battlefield', 'graveyard', 'exile'].includes(m.zone)) shown.push(g.r(m));
        // "put it onto the battlefield face down as a 2/2 Cyberman artifact creature" (Cybership)
        if (m && m.faceDown && (p.FaceDownSetType || p.FaceDownPower || p.FaceDownToughness)) {
          const sp = (m.special ??= {});
          if (p.FaceDownSetType) sp.fdTypes = p.FaceDownSetType;
          if (p.FaceDownPower) sp.fdPower = parseInt(p.FaceDownPower, 10) || 0;
          if (p.FaceDownToughness) sp.fdToughness = parseInt(p.FaceDownToughness, 10) || 0;
          g.touch();
        }
        // "put it onto the battlefield tapped and attacking" (Arthur, Marigold Knight)
        if (m && dest === 'battlefield' && p.Attacking === 'True' && g.s.combat) yield* enterAttacking(g, m, {});
        // "That permanent is an enchantment in addition to its other types" (Arbiter of the Ideal)
        if (m && dest === 'battlefield' && p.StaticEffect) {
          const mods = staticEffectMods(ctx, p.StaticEffect);
          if (!mods) throw new EngineUnsupported('Dig StaticEffect');
          addEffect(g, { controller: ctx.controller, source: ctx.source?.id, duration: 'forever', objs: [m.id], mods });
        }
        if (m && p.WithMayLook === 'True' && m.faceDown) (m.special ??= {}).lookBy = ctx.controller;
        if (m && p.RememberChanged === 'True') ctx.remembered.push(m.id);
        // "exile one with a hatching counter on it" (Evelyn, Karn): with two piles, the counter goes on the exiled one
        if (m && p.ExileWithCounters && m.zone === 'exile') { m.counters[counterKey(p.ExileWithCounters)] = (m.counters[counterKey(p.ExileWithCounters)] ?? 0) + 1; g.touch(); }
        // what a permanent's ability exiles is "exiled with" it, as with the other exile paths
        const linkIt = !!m && !!ctx.source && (p.LinkToSource === 'True' || (m.zone === 'exile' && ctx.source.zone === 'battlefield'));
        if (linkIt && !(ctx.source!.linked ??= []).includes(m!.id)) { ctx.source!.linked!.push(m!.id); g.touch(); }
        if (m && p.Imprint === 'True') imprintMoved(ctx, ab, m);
      }
      if (picked.length) {
        const count = `${picked.length} card${picked.length > 1 ? 's' : ''}`;
        const named = shown.length === picked.length ? shown.join(', ') : '';
        if (dest === 'exile') g.log(`${g.pn(pl)} puts ${count} into the exile${named ? `: ${named}` : ''}.`);
        else g.log(`${g.pn(pl)} puts ${named || count} ${dest === 'battlefield' ? 'onto the battlefield' : `into the ${dest}`}.`);
      }
    }
  },
});

// "Reveal the top N cards. You may put a creature card and/or a land card from among them into your hand. Put the rest into your
// graveyard." (DigMultiple: at most one card for each ChangeValid$ entry)
registerEffect('DigMultiple', {
  handledParams: ['DigNum', 'ChangeValid', 'DestinationZone', 'DestinationZone2', 'LibraryPosition', 'Reveal', 'RestRandomOrder', 'Optional', 'RememberChanged', 'SourceZone', 'ChooseAmount', 'ChosenZone', 'ChangeLater', 'ImprintRest'],
  *resolve(ctx, ab) {
    const g = ctx.g;
    const p = ab.params;
    const pl = ctx.controller;
    const lib = g.s.lists[pl].library;
    const top = topSlice(lib, num(ctx, ab, 'DigNum', 1)).reverse().map((id) => g.obj(id)).filter((o): o is GameObject => !!o);
    if (!top.length) return;
    if (p.Reveal === 'True') {
      g.s.revealed.push({ id: ++g.s.nextReveal, cards: top.map((o) => o.id), by: pl, to: 'all', reason: ctx.sourceName });
      g.log(`${g.pn(pl)} reveals ${top.map((o) => g.r(o)).join(', ')}.`);
    }
    const fc = filterCtxFor(g, pl, ctx.source, ctx.svars); fc.event = ctx.event;
    const kinds = (p.ChangeValid ?? 'Card').split(',').map((x) => x.trim());
    const cands = top.filter((o) => kinds.some((k) => matchesFilter(fc, k, o)));
    const labels = kinds.map((k) => describeFilter(k));
    const taken = yield* chooseCards(ctx, pl, cands, p.Optional === 'True' || p.ChangeLater === 'True' ? 0 : kinds.length, kinds.length, `${ctx.sourceName}: choose ${labels.map((k) => `a ${k} card`).join(' and ')}`, 'other', slotsRule(cands, labels, (o, i) => matchesFilter(fc, kinds[i], o)));
    // ChangeLater$: the next step moves them ("if X is 5 or more, instead put them onto the battlefield", Green Sun's Twilight)
    if (p.ChangeLater === 'True') {
      for (const o of taken) ctx.remembered.push(o.id);
      if (p.ImprintRest === 'True') for (const o of top) if (!taken.includes(o)) ctx.imprinted.push(o.id);
      return;
    }
    const dest = (p.DestinationZone ?? 'Hand').toLowerCase() as ZoneName;
    // "put one of the chosen cards onto the battlefield, the other chosen cards into your hand" (Selective Adaptation)
    const special = p.ChosenZone ? yield* chooseCards(ctx, pl, taken, Math.min(taken.length, num(ctx, ab, 'ChooseAmount', 1)), num(ctx, ab, 'ChooseAmount', 1), `${ctx.sourceName}: choose a card to put onto the ${p.ChosenZone.toLowerCase()}`, 'other') : [];
    for (const o of taken) {
      const moved = yield* moveObject(g, o.id, special.includes(o) ? (p.ChosenZone.toLowerCase() as ZoneName) : dest, {});
      if (moved && p.RememberChanged === 'True') ctx.remembered.push(moved.id);
    }
    const rest = top.filter((o) => !taken.includes(o) && g.obj(o.id)?.zone === 'library');
    const dest2 = (p.DestinationZone2 ?? 'Library').toLowerCase() as ZoneName;
    if (dest2 === 'library') {
      let order = rest.map((o) => o.id);
      if (p.RestRandomOrder === 'True') order = g.shuffleArr([...order]);
      const toTop = p.LibraryPosition === '0';
      placeOnLibrary(ctx, pl, order, toTop ? order : [], toTop ? [] : order);
    } else for (const o of rest) yield* moveObject(g, o.id, dest2, {});
  },
});
