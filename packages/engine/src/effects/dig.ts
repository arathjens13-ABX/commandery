import { cardFate } from '../cardFates.js';
import { digPick } from '../pickFate.js';
import { staticEffectMods } from './changeZone.js';
import { addEffect } from '../effectsUtil.js';
import { topSlice } from '../util.js';
import { EngineUnsupported } from '../resolve.js';
import { resolveDefined } from '../defined.js';
import type { PlayerId, ZoneName } from '@commandery/shared';
import { registerEffect, type Ctx } from '../registry.js';
import type { Gen } from '../util.js';
import { moveObject, faceDownShape } from '../ops.js';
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
  handledParams: ['ForgetOtherRemembered', 'ImprintRevealed', 'RandomChange', 'StaticEffect', 'PrimaryPrompt', 'Chooser', 'Choser', 'SetChosenPlayer', 'DigNum', 'ChangeNum', 'ChangeValid', 'DestinationZone', 'DestinationZone2', 'LibraryPosition', 'LibraryPosition2', 'Reveal', 'RestRandomOrder', 'Optional', 'Defined', 'ValidTgts', 'Mandatory', 'NoReveal', 'SelectPrompt', 'AnyNumber', 'ForceRevealToController', 'RememberRevealed', 'RememberChanged', 'Tapped', 'Imprint', 'ExileFaceDown', 'LinkToSource', 'WithMayLook', 'SkipReorder', 'NoLooking', 'OptionalAbilityPrompt', 'PromptToSkipOptionalAbility', 'WithTotalCMC', 'WithDifferentPowers', 'Attacking', 'FaceDown', 'FaceDownPower', 'FaceDownToughness', 'FaceDownSetType', 'GainControl', 'RevealOptional', 'ExileWithCounters', 'DestZone2Optional', 'FromBottom', 'WithCounters', 'ForceReveal', 'DefinedExiler', 'ForEachColorPair', 'RememberMovedToZone', 'SourceZone'],
  aiKind: 'draw',
  *resolve(ctx, ab) {
    const g = ctx.g;
    const p = ab.params;
    // Susan Foreman
    if (p.SourceZone === 'PlanarDeck') { yield* scryPlanar(ctx); return; }
    const n = num(ctx, ab, 'DigNum', 1);
    const changeNum = p.ChangeNum === 'All' || p.ChangeNum === 'Any' ? 999 : num(ctx, ab, 'ChangeNum', 1);
    const dest = (p.DestinationZone ?? 'Hand').toLowerCase() as ZoneName;
    if ((dest as string) === 'ante') throw new EngineUnsupported('Dig to the ante');
    const dest2 = (p.DestinationZone2 ?? 'Library').toLowerCase() as ZoneName;
    for (const pl of playersOf(ctx, ab, 'You') as PlayerId[]) {
      const lib = g.s.lists[pl].library;
      // FromBottom$: Cellar Door
      const top = (p.FromBottom === 'True' ? lib.slice(0, n) : topSlice(lib, n).reverse()).map((id) => g.mustObj(id));
      if (!top.length) continue;
      if (p.RememberRevealed === 'True') for (const o of top) ctx.remembered.push(o.id);
      if (p.Reveal === 'True') {
        g.s.revealed.push({ id: ++g.s.nextReveal, cards: top.map((o) => o.id), by: pl, to: 'all', reason: ctx.sourceName });
        g.log(`${g.pn(pl)} reveals ${top.map((o) => g.r(o)).join(', ')}.`);
      } else g.log(`${g.pn(ctx.controller)} looks at the top ${top.length === 1 ? 'card' : `${top.length} cards`} of ${pl === ctx.controller ? 'their' : `${g.pn(pl)}'s`} library.`);
      // Gonti, Night Minister
      if (p.ForceReveal) for (const viewer of resolveDefined(ctx, p.ForceReveal).players) g.s.revealed.push({ id: ++g.s.nextReveal, cards: top.map((o) => o.id), by: pl, to: [viewer], reason: ctx.sourceName });
      const fc = filterCtxFor(g, pl, ctx.source ?? ctx.sourceLki?.obj, ctx.svars); fc.event = ctx.event;
      fc.x = ctx.x; fc.scratch = ctx.scratch;
      if (!fc.targets) fc.targets = ctx.targets;
      fc.imprinted ??= ctx.imprinted;
      if (!fc.remembered) fc.remembered = ctx.remembered;
      const matching: GameObject[] = p.ChangeValid ? top.filter((o) => matchesFilter(fc, p.ChangeValid, o)) : top;
      const optional = p.Optional === 'True' || p.AnyNumber === 'True' || p.ChangeNum === 'Any';
      // Ao, the Dawn Sky, Smelting Vat
      const cmcCap = p.WithTotalCMC !== undefined ? num(ctx, ab, 'WithTotalCMC', 0) : undefined;
      let picked: GameObject[] = [];
      // Murmurs from Beyond, Guild Feud
      const chooserSpec = p.Chooser ?? p.Choser;
      let chooser: PlayerId = chooserSpec ? resolveDefined(ctx, chooserSpec).players[0] ?? ctx.g.opponents(pl)[0] ?? pl : ctx.controller;
      // Gonti, Lord of Luxury: the looker orders what is left; Murmurs from Beyond: the owner
      const orderer = chooserSpec ? pl : ctx.controller;
      // Allure of the Unknown
      if (p.SetChosenPlayer === 'True' && ctx.source) {
        const opps = ctx.g.opponents(pl);
        if (chooserSpec === 'Opponent' && opps.length > 1) {
          const r = yield { kind: 'chooseOption', purpose: 'other', player: pl, sourceId: ctx.source.id, prompt: `${ctx.sourceName}: which opponent chooses?`, options: opps.map((o) => ({ id: o, label: g.pn(o) })), min: 1, max: 1, cancellable: false };
          chooser = opps.find((o) => r.kind === 'options' && r.ids[0] === o) ?? chooser;
        }
        ctx.source.chosen.player = chooser;
      }
      {
        // Niv-Mizzet Reborn
        if (p.ForEachColorPair === 'True') {
          const pair = (o: GameObject) => [...chars(g, o).colors].sort().join('');
          const two = matching.filter((o) => chars(g, o).colors.length === 2);
          const rule = { text: 'One card of each color pair', distinct: { what: 'color pair', key: Object.fromEntries(two.map((o) => [o.id, pair(o)])) } };
          const most = new Set(two.map(pair)).size;
          picked = yield* chooseCards(ctx, pl, two, most, most, `${ctx.sourceName}: choose a card of each color pair`, 'other', rule, false, digPick(ctx, ab, pl, pl, top.length - most));
        } else {
        const pool = cmcCap === undefined ? matching : matching.filter((o) => chars(g, o).cmc <= cmcCap);
        const mp = Math.min(changeNum, pool.length);
        const rule = cmcCap !== undefined ? totalRule(g, pool, 'mana value', cmcCap) : p.WithDifferentPowers === 'True' ? distinctRule(g, pool, 'power') : undefined;
        if (p.RandomChange === 'True') picked = g.shuffleArr([...pool]).slice(0, mp); // Orcish Librarian
        else picked = yield* chooseCards(ctx, chooser, pool, optional || cmcCap !== undefined ? 0 : mp, mp, (p.SelectPrompt ?? p.OptionalAbilityPrompt ?? 'Choose a card') + (cmcCap !== undefined ? ` (total mana value ${cmcCap} or less)` : ''), 'other', rule, chooser === pl && (dest === 'hand' || dest === 'battlefield'), digPick(ctx, ab, chooser, pl, top.length - mp));
        }
      }
      const pickedIds = new Set(picked.map((o) => o.id));
      const rest = top.filter((o) => !pickedIds.has(o.id));
      if (dest2 === 'library') {
        const toTop = p.LibraryPosition2 === '0';
        let order = rest.map((o) => o.id);
        if (rest.length > 1 && p.RestRandomOrder !== 'True' && p.SkipReorder !== 'True') {
          const resp = yield {
            kind: 'arrange', player: orderer, prompt: `Put the remaining cards ${toTop ? 'back on top' : 'on the bottom'} of ${pl === orderer ? 'your' : `${g.pn(pl)}'s`} library in any order`, cards: order, sourceId: ctx.source?.id,
            piles: [{ id: 'bottom', label: toTop ? 'Top of library' : 'Bottom of library', min: order.length, max: order.length, ordered: true }],
          };
          if (resp.kind === 'arrange') order = resp.piles['bottom'] ?? order;
        } else if (p.RestRandomOrder === 'True') order = g.shuffleArr([...order]);
        placeOnLibrary(ctx, pl, order, toTop ? order : [], toTop ? [] : order);
        if (p.RememberMovedToZone === '2') ctx.remembered.push(...order);
      } else {
        let leave = rest;
        if (p.DestZone2Optional === 'True' && rest.length) {
          const r = yield { kind: 'chooseOption', purpose: 'optional', player: orderer, sourceId: ctx.source?.id, prompt: `${ctx.sourceName}: put ${rest.map((o) => g.nameOf(o)).join(', ')} into ${pl === orderer ? 'your' : `${g.pn(pl)}'s`} ${dest2}?`, options: [{ id: 'yes', label: 'Yes' }, { id: 'no', label: 'No, leave it' }], min: 1, max: 1, cancellable: false };
          if (!(r.kind === 'options' && r.ids[0] === 'yes')) leave = [];
        }
        for (const o of leave) {
          const m = yield* moveObject(g, o.id, dest2, { cause: 'dig' });
          if (m && p.RememberMovedToZone === '2') ctx.remembered.push(m.id);
          if (m && p.ExileWithCounters && m.zone === 'exile') { m.counters[counterKey(p.ExileWithCounters)] = (m.counters[counterKey(p.ExileWithCounters)] ?? 0) + 1; g.touch(); }
        }
      }
      // ForgetOtherRemembered$
      if (p.ForgetOtherRemembered === 'True') ctx.remembered.length = 0;
      if (p.ImprintRevealed === 'True') for (const o of top) if (!ctx.imprinted.includes(o.id)) ctx.imprinted.push(o.id);
      const shown: string[] = [];
      for (const o of picked) {
        const ctl = dest === 'battlefield' ? (p.GainControl === 'True' ? ctx.controller : pl) : undefined;
        const m = yield* moveObject(g, o.id, dest, { ...(dest === 'library' && p.LibraryPosition !== '0' ? { position: 'bottom' as const } : {}), tapped: p.Tapped === 'True', controller: ctl, shape: faceDownShape(p), faceDown: (dest === 'exile' && p.ExileFaceDown === 'True') || p.FaceDown === 'True', counters: p.WithCounters && dest === 'battlefield' ? { [counterKey(p.WithCounters)]: 1 } : undefined });
        if (m && !m.faceDown && ['battlefield', 'graveyard', 'exile'].includes(m.zone)) shown.push(g.r(m));
        // Arthur, Marigold Knight
        if (m && dest === 'battlefield' && p.Attacking === 'True' && g.s.combat) yield* enterAttacking(g, m, {});
        // Arbiter of the Ideal
        if (m && dest === 'battlefield' && p.StaticEffect) {
          const mods = staticEffectMods(ctx, p.StaticEffect);
          if (!mods) throw new EngineUnsupported('Dig StaticEffect');
          addEffect(g, { controller: ctx.controller, source: ctx.source?.id, duration: 'forever', objs: [m.id], mods });
        }
        if (m && p.WithMayLook === 'True' && m.faceDown) (m.special ??= {}).lookBy = ctx.controller;
        // Shared Fate
        if (m && p.DefinedExiler && m.zone === 'exile') { const by = resolveDefined(ctx, p.DefinedExiler).players[0]; if (by) Object.assign((m.special ??= {}), { exiledBy: by, lookBy: by }); }
        if (m && p.RememberChanged === 'True') ctx.remembered.push(m.id);
        // Evelyn, the Covetous, Karn
        if (m && p.ExileWithCounters && m.zone === 'exile') { m.counters[counterKey(p.ExileWithCounters)] = (m.counters[counterKey(p.ExileWithCounters)] ?? 0) + 1; g.touch(); }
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
    const fc = filterCtxFor(g, pl, ctx.source ?? ctx.sourceLki?.obj, ctx.svars); fc.event = ctx.event;
    const kinds = (p.ChangeValid ?? 'Card').split(',').map((x) => x.trim());
    const cands = top.filter((o) => kinds.some((k) => matchesFilter(fc, k, o)));
    const labels = kinds.map((k) => describeFilter(k));
    const taken = yield* chooseCards(ctx, pl, cands, p.Optional === 'True' || p.ChangeLater === 'True' ? 0 : kinds.length, kinds.length, `${ctx.sourceName}: choose ${labels.map((k) => `a ${k} card`).join(' and ')}`, 'other', slotsRule(cands, labels, (o, i) => matchesFilter(fc, kinds[i], o)), false, p.ChangeLater === 'True' ? cardFate(ctx.sourceName, '') : digPick(ctx, { ...ab, params: { ...p, LibraryPosition2: p.LibraryPosition ?? '-1' } }, pl, pl, top.length - kinds.length));
    // ChangeLater$: Green Sun's Twilight
    if (p.ChangeLater === 'True') {
      for (const o of taken) ctx.remembered.push(o.id);
      if (p.ImprintRest === 'True') for (const o of top) if (!taken.includes(o)) ctx.imprinted.push(o.id);
      return;
    }
    const dest = (p.DestinationZone ?? 'Hand').toLowerCase() as ZoneName;
    // Selective Adaptation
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

/** Susan Foreman */
export function* scryPlanar(ctx: Ctx): Gen<void> {
  const g = ctx.g, v = g.s.variant;
  if (!v || v.kind !== 'planechase' || v.deck.length < 2) return;
  const [a, b, ...rest] = v.deck;
  const options = [a, b].map((id, i) => ({ id: String(i), label: g.db.byId.get(id)?.faces[0]?.name ?? 'Plane' }));
  const r = yield { kind: 'chooseOption', purpose: 'mode', player: ctx.controller, sourceId: ctx.source?.id, prompt: `${ctx.sourceName}: keep which card on top? You planeswalk to it, and the other goes to the bottom.`, options, min: 1, max: 1, cancellable: false };
  const second = r.kind === 'options' && r.ids[0] === '1';
  v.deck = second ? [b, ...rest, a] : [a, ...rest, b];
  g.touch();
  g.log(`${g.pn(ctx.controller)} looks at the top two planar cards and puts one on the bottom.`);
}
