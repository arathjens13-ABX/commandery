import { playerStaticNum } from '../statics/continuous.js';
// Choice effects: ChooseCard, ChoosePlayer, ChooseType, ChooseColor, ChooseNumber, GenericChoice.
import { chars } from '../characteristics.js';
import { announceType, pickType } from '../chosenType.js';
import { pickAsk, type PickKind } from '../pickAsk.js';
// Choices are stored on the source object (`source.chosen`), as Forge's ChosenCard / ChosenPlayer / ChosenType / ChosenColor / ChosenNumber.
import type { Color, PlayerId } from '@commandery/shared';
import { registerEffect, getEffect } from '../registry.js';
import type { Ctx } from '../registry.js';
import { svarAbility } from '../abilities.js';
import { resolveDefined } from '../defined.js';
import { EngineUnsupported, runChain } from '../resolve.js';
import { evalNum } from '../values.js';
import { filterCtxOf, matchesFilter } from '../filters.js';
import { COLOR_NAME } from '../characteristics.js';
import { chooseCards, distinctRule, ensureUntargeted, slotsRule, totalRule } from './util.js';
import { describeFilter } from '../text.js';
import type { GameObject } from '../state.js';
import type { CardDef } from '@commandery/shared';

function choosers(ctx: Ctx, def: string | undefined): PlayerId[] {
  const r = resolveDefined(ctx, def ?? 'You');
  const ps = [...new Set(r.players)].filter((p) => ctx.g.player(p).status === 'playing');
  return ctx.g.apnap(ctx.g.s.activePlayer).filter((p) => ps.includes(p));
}

registerEffect('ChooseCard', {
  handledParams: ['ShowCurrentCard', 'Choices', 'ChoiceZone', 'ChoiceTitle', 'Amount', 'MinAmount', 'Mandatory', 'AtRandom', 'RememberChosen', 'ImprintChosen', 'ForgetChosen', 'DefinedCards', 'Reveal', 'ControlledByPlayer', 'ChooseEach', 'EachBasicType', 'StartingWith', 'Optional', 'ChoiceTitleAppend', 'WithDifferentPowers', 'WithDifferentManaValues', 'WithTotalPower', 'Secretly', 'ControlAndNot', 'IncludeSpellsOnStack', 'LockInText', 'RevealTitle', 'EachDifferentPower', 'FromDesc', 'ETB'],
  *resolve(ctx, ab) {
    const g = ctx.g;
    const p = ab.params;
    if ((p.ChooseEach || p.EachBasicType === 'True') && ctx.source) ctx.source.chosen.cards = [];
    const max = p.Amount === 'Max' ? 999 : p.Amount !== undefined ? evalNum(ctx, p.Amount) : 1;
    // several cards without Remember/Imprint: kept as the source's chosen cards (Defined ChosenCard / Card.ChosenCard read them)
    // the source left to pay the cost (Urza's Sylex, Mirror of Fate): what is chosen is kept on the card as it last existed
    if (!ctx.source && ctx.sourceLki?.obj) ctx.source = structuredClone(ctx.sourceLki.obj);
    if (max > 1 && p.RememberChosen !== 'True' && p.ImprintChosen !== 'True' && !ctx.source) throw new EngineUnsupported('ChooseCard of several cards without Remember/Imprint');
    const zones = (p.ChoiceZone ?? 'Battlefield').toLowerCase().split(',').map((z) => z.trim());
    if (p.IncludeSpellsOnStack === 'True') zones.push('stack');
    // secret choices are announced only once everyone has chosen
    const reveals: string[] = [];
    // "Starting with you / the next opponent in turn order, each player chooses ..." (Druid of Purification, Sadistic Shell Game)
    let order = choosers(ctx, p.Defined);
    if (p.StartingWith) {
      const all = g.apnap(p.StartingWith === 'Opponent' ? g.nextPlayer(ctx.controller) : ctx.controller);
      order = all.filter((x) => order.includes(x));
    }
    const several = order.length > 1 || p.ControlAndNot === 'True';
    if ((several || max > 1 || p.WithTotalPower !== undefined) && ctx.source && !p.ChooseEach && !p.EachBasicType) { ctx.source.chosen.cards = []; if (max > 1) ctx.source.chosen.card = undefined; }
    for (const who of order) {
      const fc = filterCtxOf(ctx);
      fc.controller = ctx.controller;
      let pool: GameObject[];
      if (p.DefinedCards) pool = resolveDefined(ctx, p.DefinedCards).objects.filter((o) => g.obj(o.id));
      else pool = zones.flatMap((z) => (z === 'battlefield' ? g.inZone('battlefield') : g.inZone(z as GameObject['zone'])));
      if (p.Choices) pool = pool.filter((o) => matchesFilter(fc, p.Choices, o));
      // "ControlledByPlayer$ Chooser": each chooser picks among their own cards; otherwise among the named players' cards
      if (p.ControlledByPlayer) {
        // Left / Right: the neighbour of whoever is choosing (Grenzo's Rebuttal)
        const ring = g.apnap(who);
        const owners = p.ControlledByPlayer === 'Chooser' ? [who] : p.ControlledByPlayer === 'Left' ? [ring[1] ?? who] : p.ControlledByPlayer === 'Right' ? [ring[ring.length - 1]] : resolveDefined(ctx, p.ControlledByPlayer).players;
        pool = pool.filter((o) => owners.includes(o.zone === 'battlefield' || o.zone === 'stack' ? o.controller : o.owner));
      }
      // "ChooseEach$ Artifact & Creature & Enchantment & Planeswalker" (Cataclysm-style): one card of each type, if any
      // "a land of each basic land type" (Global Ruin, Sundering Titan): one dual land may answer for two types
      const each = p.EachBasicType === 'True' ? 'Plains & Island & Swamp & Mountain & Forest' : p.ChooseEach;
      if (each) {
        const types = each.split('&').map((x) => x.trim()).filter(Boolean);
        const cands = pool.filter((o) => types.some((t) => matchesFilter(fc, t, o)));
        const basic = p.EachBasicType === 'True';
        const rule = slotsRule(cands, types.map((t) => (basic ? t : describeFilter(t))), (o, i) => matchesFilter(fc, types[i], o), undefined, basic);
        const picked = yield* chooseCards(ctx, who, cands, basic ? Math.min(1, cands.length) : types.length, types.length, `${ctx.sourceName}: choose one of each kind`, 'other', rule);
        if (!picked.length) continue;
        if (p.Reveal === 'True') g.log(`${g.pn(who)} chooses ${picked.map((o) => g.r(o)).join(', ')}.`);
        if (ctx.source) ctx.source.chosen.cards = [...(ctx.source.chosen.cards ?? []), ...picked.map((o) => o.id)];
        if (p.RememberChosen === 'True') for (const o of picked) if (!ctx.remembered.includes(o.id)) ctx.remembered.push(o.id);
        if (p.ImprintChosen === 'True') for (const o of picked) if (!ctx.imprinted.includes(o.id)) ctx.imprinted.push(o.id);
        continue;
      }
      // "For each different power among creatures, choose a creature with that power" (Celestial Judgment)
      if (p.EachDifferentPower === 'True') {
        const powers = new Set(pool.map((o) => chars(g, o).power ?? 0)).size;
        const picked = yield* chooseCards(ctx, who, pool, powers, powers, `${ctx.sourceName}: choose a creature of each power to keep`, 'other', distinctRule(g, pool, 'power'));
        if (picked.length) g.log(`${g.pn(who)} chooses ${picked.map((o) => g.r(o)).join(', ')}.`);
        if (ctx.source) ctx.source.chosen.cards = picked.map((o) => o.id);
        continue;
      }
      // "any number of creatures they control with total power 4 or less" (Slaughter the Strong)
      if (p.WithTotalPower !== undefined) {
        const cap = evalNum(ctx, p.WithTotalPower);
        const mine = pool.filter((o) => o.controller === who && chars(g, o).types.includes('creature'));
        const picked = yield* chooseCards(ctx, who, mine, 0, mine.length, `${ctx.sourceName}: choose creatures with total power ${cap} or less to keep`, 'other', totalRule(g, mine, 'power', cap));
        if (picked.length) g.log(`${g.pn(who)} chooses ${picked.map((o) => g.r(o)).join(', ')}.`);
        if (ctx.source) ctx.source.chosen.cards = [...(ctx.source.chosen.cards ?? []), ...picked.map((o) => o.id)];
        continue;
      }
      const mandatory = p.Mandatory === 'True';
      const minDefault = mandatory ? max : 0;
      const min = Math.min(p.MinAmount !== undefined ? evalNum(ctx, p.MinAmount) : minDefault, pool.length);
      if (!pool.length) continue;
      let chosen: GameObject[];
      // "any number of creatures with different powers" (Sigarda's Vanguard)
      const differ = p.WithDifferentPowers === 'True' ? 'power' : p.WithDifferentManaValues === 'True' ? 'mana value' : undefined;
      if (p.AtRandom === 'True') {
        chosen = g.shuffleArr([...pool]).slice(0, Math.min(max, pool.length));
      } else if (p.ControlAndNot === 'True') {
        // "a creature they control and a creature they don't control" (Call to the Void)
        chosen = yield* chooseCards(ctx, who, pool, 2, 2, `${ctx.sourceName}: secretly choose a creature you control and one you don't`, 'other', slotsRule(pool, ['you control', "you don't control"], (o, i) => (o.controller === who) === (i === 0)));
      } else chosen = yield* chooseCards(ctx, who, pool, min, Math.min(max, pool.length), (p.ChoiceTitle ?? `${ctx.sourceName}: choose a card`) + (p.ChoiceTitleAppend === 'ChosenType' && ctx.source?.chosen.type ? ` (${ctx.source.chosen.type})` : ''), 'other', differ ? distinctRule(g, pool, differ) : undefined);
      if (!chosen.length) continue;
      const line = `${g.pn(who)} chooses ${chosen.map((o) => g.r(o)).join(', ')}.`;
      if (p.Reveal === 'True') { if (p.Secretly === 'True') reveals.push(line); else g.log(line); }
      if (ctx.source && max === 1) ctx.source.chosen.card = chosen[0].id;
      if (ctx.source && max > 1 && !several) ctx.source.chosen.cards = chosen.map((o) => o.id);
      if (ctx.source && several) ctx.source.chosen.cards = [...(ctx.source.chosen.cards ?? []), ...chosen.map((o) => o.id)];
      // ForgetOtherRemembered$: only what is chosen now stays remembered
      if (p.ForgetOtherRemembered === 'True') ctx.remembered.length = 0;
      if (p.RememberChosen === 'True') for (const o of chosen) if (!ctx.remembered.includes(o.id)) ctx.remembered.push(o.id);
      if (p.ImprintChosen === 'True') for (const o of chosen) if (!ctx.imprinted.includes(o.id)) ctx.imprinted.push(o.id);
      // ForgetChosen$ True (The Mimeoplasm): the chosen card is no longer remembered
      if (p.ForgetChosen === 'True') for (const o of chosen) { const i = ctx.remembered.indexOf(o.id); if (i >= 0) ctx.remembered.splice(i, 1); }
    }
    for (const line of reveals) g.log(line);
  },
});

registerEffect('ChoosePlayer', {
  handledParams: ['Choices', 'ChoiceTitle', 'Random', 'RememberChosen', 'Secretly', 'Optional', 'DontNotify', 'ChooseSubAbility', 'CantChooseSubAbility'],
  *resolve(ctx, ab) {
    const g = ctx.g;
    const p = ab.params;
    // "choose an opponent ... If you can't, tap it" (Territorial Hellkite)
    const branch = function* (name: string | undefined) { const sub = svarAbility(ctx.svars, name); if (sub) yield* runChain(ctx, sub, name!, ctx.targets); };
    for (const who of choosers(ctx, p.Defined)) {
      const fc = filterCtxOf(ctx);
      // "choose target player and another target player" (Cruel Entertainment): pick among this ability's own targets
      const cands = g.alivePlayers().map((x) => x.id).filter((id) => !p.Choices || (p.Choices === 'ThisTargetedPlayer' ? ctx.targets.some((t) => t.kind === 'player' && t.id === id)
        // "choose two players": the second is anyone but the first
        : p.Choices === 'NonChosenPlayer' ? id !== ctx.source?.chosen.player : matchesFilter({ ...fc, controller: ctx.controller }, p.Choices, id)));
      if (!cands.length) { yield* branch(p.CantChooseSubAbility); continue; }
      let pick: PlayerId;
      // "you may choose a player" (Multiple Choice)
      if (p.Optional === 'True') {
        const resp = yield { kind: 'chooseOption', purpose: 'optional', player: who, sourceId: ctx.source?.id, prompt: p.ChoiceTitle ?? `${ctx.sourceName}: you may choose a player`, options: [...cands.map((id) => ({ id, label: g.pn(id) })), { id: '__none', label: 'No one' }], min: 1, max: 1, cancellable: false, aux: pickAsk(ctx, ab, 'player') };
        const got = resp.kind === 'options' ? cands.find((id) => id === resp.ids[0]) : undefined;
        if (!got) { if (ctx.source) delete ctx.source.chosen.player; continue; }
        pick = got;
      } else if (p.Random === 'True') pick = cands[g.int(cands.length)];
      else if (cands.length === 1) pick = cands[0];
      else {
        const resp = yield { kind: 'chooseOption', purpose: 'other', player: who, sourceId: ctx.source?.id, prompt: p.ChoiceTitle ?? `${ctx.sourceName}: choose a player`, options: cands.map((id) => ({ id, label: g.pn(id) })), min: 1, max: 1, cancellable: false, aux: pickAsk(ctx, ab, 'player') };
        pick = resp.kind === 'options' && cands.includes(resp.ids[0]) ? resp.ids[0] : cands[0];
      }
      if (ctx.source) { ctx.source.chosen.player = pick; const sp = (ctx.source.special ??= {}); if (p.Secretly === 'True') sp.secretChoice = true; else delete sp.secretChoice; }
      if (p.RememberChosen === 'True') ctx.remembered.push('p:' + pick);
      g.log(p.Secretly === 'True' ? `${g.pn(who)} secretly chooses a player.` : `${g.pn(who)} chooses ${g.pn(pick)}.`);
      yield* branch(p.ChooseSubAbility);
    }
  },
});

const typeCache = new WeakMap<object, { creature: string[]; land: string[]; artifact: string[]; enchantment: string[]; planeswalker: string[] }>();
export function subtypeLists(ctx: Ctx) {
  const db = ctx.g.db as unknown as { byId: Map<string, CardDef> };
  let r = typeCache.get(db);
  if (!r) {
    const sets = { creature: new Set<string>(), land: new Set<string>(), artifact: new Set<string>(), enchantment: new Set<string>(), planeswalker: new Set<string>() };
    // Dryad Arbor is a Forest and a Dryad, a creature can be a Saga or Equipment as well: a type is a creature type only if no card that is
    // neither a creature nor kindred has it, and those cards alone say what the land, artifact ... types are
    for (const c of db.byId.values()) for (const f of c.faces) {
      const kinds = f.types.cardTypes.map((t) => t.toLowerCase());
      const creature = kinds.some((k) => k === 'creature' || k === 'kindred' || k === 'tribal');
      for (const k of (creature ? ['creature'] : kinds) as (keyof typeof sets)[]) if (sets[k]) for (const st of f.types.subtypes) sets[k].add(st);
    }
    for (const k of ['land', 'artifact', 'enchantment'] as const) for (const st of sets[k]) sets.creature.delete(st);
    r = { creature: [...sets.creature].sort(), land: [...sets.land].sort(), artifact: [...sets.artifact].sort(), enchantment: [...sets.enchantment].sort(), planeswalker: [...sets.planeswalker].sort() };
    typeCache.set(db, r);
  }
  return r;
}

const PICK_KIND: Record<string, PickKind> = { Creature: 'creatureType', Land: 'landType', 'Basic Land': 'landType', 'Nonbasic Land': 'landType', Card: 'cardType', Planeswalker: 'planeswalkerType' };
registerEffect('ChooseType', {
  handledParams: ['ETB', 'Type', 'ValidTypes', 'InvalidTypes', 'AtRandom', 'Secretly', 'TypesFromDefined', 'Note', 'MostPrevalentInDefinedZone', 'ChooseType2', 'ChooseNoted'],
  *resolve(ctx, ab) {
    const g = ctx.g;
    const p = ab.params;
    // "note one of its creature types that hasn't been noted" (Volo's Journal): remembered on the permanent, one more each time
    if (p.TypesFromDefined && p.Note === 'True' && p.Type === 'Creature') {
      const src = ctx.source;
      if (!src) return;
      const noted = src.chosen.noted ?? [];
      const mine = resolveDefined(ctx, p.TypesFromDefined).objects.flatMap((r) => { const o = g.obj(r.id); const cs = o ? chars(g, o) : g.s.lki[r.id]?.chars; if (!cs) return []; return cs.keywords.includes('Changeling') ? subtypeLists(ctx).creature : cs.subtypes; });
      const options = [...new Set(mine)].filter((t) => subtypeLists(ctx).creature.includes(t) && !noted.includes(t));
      if (!options.length) return;
      let pick = options[0];
      if (options.length > 1) {
        const resp = yield { kind: 'chooseOption', purpose: 'other', player: ctx.controller, sourceId: src.id, prompt: `${ctx.sourceName}: note a creature type`, options: options.map((o) => ({ id: o, label: o })), min: 1, max: 1, cancellable: false, aux: pickAsk(ctx, ab, PICK_KIND[p.Type] ?? 'otherType') };
        if (resp.kind === 'options' && options.includes(resp.ids[0])) pick = resp.ids[0];
      }
      src.chosen.noted = [...noted, pick];
      g.log(`${ctx.sourceName} notes ${pick} (${noted.length + 1} so far).`, { choice: { player: ctx.controller, type: pick, source: ctx.sourceName } });
      g.touch();
      return;
    }
    // "note the most prevalent creature type in their library" (Banescale Serpent, Favored Enemy): ties are the chooser's pick
    if (p.MostPrevalentInDefinedZone && p.Note === 'True' && p.Type === 'Creature') {
      const src = ctx.source;
      const m = /^(\w+?)_(\w+)$/.exec(p.MostPrevalentInDefinedZone);
      if (!src || !m) return;
      const known = new Set(subtypeLists(ctx).creature);
      for (const who of resolveDefined(ctx, m[1]).players) {
        const n: Record<string, number> = {};
        for (const o of g.inZone(m[2].toLowerCase() as 'library', who)) {
          const c = chars(g, o);
          if (!c.types.includes('creature') && !c.types.includes('kindred')) continue;
          for (const t of c.keywords.includes('Changeling') ? known : c.subtypes) if (known.has(t)) n[t] = (n[t] ?? 0) + 1;
        }
        const top = Math.max(0, ...Object.values(n));
        if (!top) continue;
        const options = Object.keys(n).filter((t) => n[t] === top).sort();
        let pick = options[0];
        if (options.length > 1) {
          const resp = yield { kind: 'chooseOption', purpose: 'other', player: ctx.controller, sourceId: src.id, prompt: `${ctx.sourceName}: note a creature type`, options: options.map((o) => ({ id: o, label: o })), min: 1, max: 1, cancellable: false, aux: pickAsk(ctx, ab, PICK_KIND[p.Type] ?? 'otherType') };
          if (resp.kind === 'options' && options.includes(resp.ids[0])) pick = resp.ids[0];
        }
        const noted = src.chosen.noted ?? [];
        if (!noted.includes(pick)) src.chosen.noted = [...noted, pick];
        announceType(g, src, ctx.controller, pick, 'notes');
      }
      g.touch();
      return;
    }
    if (p.MostPrevalentInDefinedZone || p.TypesFromDefined) throw new EngineUnsupported('ChooseType variant');
    let options: string[];
    switch (p.Type) {
      case 'Creature': options = p.ValidTypes ? p.ValidTypes.split(',').map((x) => x.trim()) : subtypeLists(ctx).creature; break;
      case 'Land': options = subtypeLists(ctx).land; break;
      case 'Artifact': options = subtypeLists(ctx).artifact; break;
      case 'Enchantment': options = subtypeLists(ctx).enchantment; break;
      case 'Planeswalker': options = subtypeLists(ctx).planeswalker; break;
      case 'Nonbasic Land': options = subtypeLists(ctx).land.filter((x) => !['Plains', 'Island', 'Swamp', 'Mountain', 'Forest'].includes(x)); break;
      case 'Basic Land': options = ['Plains', 'Island', 'Swamp', 'Mountain', 'Forest']; break;
      case 'Card': options = (p.ValidTypes ? p.ValidTypes.split(',') : ['Artifact', 'Battle', 'Creature', 'Enchantment', 'Instant', 'Kindred', 'Land', 'Planeswalker', 'Sorcery']).map((x) => x.trim()); break;
      default: throw new EngineUnsupported(`ChooseType ${p.Type}`);
    }
    if (p.InvalidTypes) { const bad = p.InvalidTypes.split(',').map((x) => x.trim()); options = options.filter((o) => !bad.includes(o)); }
    // "note a creature type that hasn't been noted" (Long List of the Ents)
    if (p.ChooseNoted === 'True') { const noted = ctx.source?.chosen.noted ?? []; options = options.filter((o) => !noted.includes(o)); }
    for (const who of choosers(ctx, p.Defined)) {
      let pick: string;
      if (p.AtRandom === 'True') pick = options[g.int(options.length)];
      else {
        const resp = yield { kind: 'chooseOption', purpose: 'other', player: who, sourceId: ctx.source?.id, prompt: `${ctx.sourceName}: choose a ${p.Type === 'Card' ? 'card type' : p.Type === 'Creature' ? 'creature type' : 'type'}`, options: options.map((o) => ({ id: o, label: o })), min: 1, max: 1, cancellable: false, aux: pickAsk(ctx, ab, PICK_KIND[p.Type] ?? 'otherType') };
        pick = resp.kind === 'options' && options.includes(resp.ids[0]) ? resp.ids[0] : options[0];
      }
      pickType(g, ctx.source, who, pick, { note: p.ChooseNoted === 'True', second: p.ChooseType2 === 'True', secret: p.Secretly === 'True' });
    }
  },
});

registerEffect('ChooseColor', {
  handledParams: ['InstantSpeed', 'Exclude', 'Random', 'TwoColors', 'OrColors', 'ColorsFrom', 'UpTo'],
  *resolve(ctx, ab) {
    const g = ctx.g;
    const p = ab.params;
    if (p.TwoColors === 'True') {
      const names2: Record<string, string> = { W: 'White', U: 'Blue', B: 'Black', R: 'Red', G: 'Green' };
      const who = choosers(ctx, p.Defined)[0] ?? ctx.controller;
      // "up to two colors from among cards in your hand" (Desert Cenote)
      let from = Object.keys(names2) as Color[];
      if (p.ColorsFrom) {
        const fc = filterCtxOf(ctx); fc.controller = who as PlayerId;
        const have = new Set(g.inZone('hand', who as PlayerId).filter((o) => matchesFilter(fc, p.ColorsFrom!.replace(/^ValidHand /, ''), o)).flatMap((o) => chars(g, o).colors));
        from = from.filter((c) => have.has(c));
      }
      const most = Math.min(2, from.length);
      let picks: Color[] = [];
      if (most) {
        const resp = yield { kind: 'chooseOption', purpose: 'other', player: who, sourceId: ctx.source?.id, prompt: `${ctx.sourceName}: choose ${p.UpTo === 'True' ? 'up to two' : 'two'} colors`, options: from.map((c) => ({ id: c, label: names2[c] })), min: p.UpTo === 'True' ? 1 : most, max: most, cancellable: false, aux: pickAsk(ctx, ab, 'color') };
        picks = (resp.kind === 'options' ? resp.ids : []).filter((c) => (from as string[]).includes(c)).slice(0, 2) as Color[];
      }
      while (p.UpTo !== 'True' && picks.length < most) picks.push(from.find((c) => !picks.includes(c))!);
      if (!picks.length) return;
      if (ctx.source) { ctx.source.chosen.colors = picks; ctx.source.chosen.color = picks[0]; }
      g.log(`${g.pn(who)} chooses ${picks.map((c) => names2[c]).join(' and ')}.`);
      return;
    }
    if (p.OrColors === 'True' && !p.UpTo && !p.ExcludeColorsFrom) {
      // "the color or colors of your choice" (Dream Coat, Prismatic Lace): one or more
      const names3: Record<string, string> = { W: 'White', U: 'Blue', B: 'Black', R: 'Red', G: 'Green' };
      const who = choosers(ctx, p.Defined)[0] ?? ctx.controller;
      const resp = yield { kind: 'chooseOption', purpose: 'other', player: who, sourceId: ctx.source?.id, prompt: `${ctx.sourceName}: choose one or more colors`, options: Object.keys(names3).map((c) => ({ id: c, label: names3[c] })), min: 1, max: 5, cancellable: false, aux: pickAsk(ctx, ab, 'color') };
      const picks3 = (resp.kind === 'options' ? resp.ids : []).filter((c) => c in names3) as Color[];
      if (!picks3.length) picks3.push('W');
      if (ctx.source) { ctx.source.chosen.colors = picks3; ctx.source.chosen.color = picks3[0]; }
      g.log(`${g.pn(who)} chooses ${picks3.map((c) => names3[c]).join(', ')}.`);
      return;
    }
    if (p.OrColors || p.UpTo || p.ExcludeColorsFrom) throw new EngineUnsupported('ChooseColor variant');
    const all: Color[] = ['W', 'U', 'B', 'R', 'G'];
    const excl = (p.Exclude ?? '').split(',').map((x) => COLOR_NAME[x.trim().toLowerCase()]).filter(Boolean);
    const options = all.filter((c) => !excl.includes(c));
    const names: Record<string, string> = { W: 'White', U: 'Blue', B: 'Black', R: 'Red', G: 'Green' };
    for (const who of choosers(ctx, p.Defined)) {
      let pick: Color;
      if (p.Random === 'True') pick = options[g.int(options.length)];
      else {
        const resp = yield { kind: 'chooseOption', purpose: 'other', player: who, sourceId: ctx.source?.id, prompt: `${ctx.sourceName}: choose a color`, options: options.map((c) => ({ id: c, label: names[c] })), min: 1, max: 1, cancellable: false, aux: pickAsk(ctx, ab, 'color') };
        pick = resp.kind === 'options' && (options as string[]).includes(resp.ids[0]) ? (resp.ids[0] as Color) : options[0];
      }
      if (ctx.source) ctx.source.chosen.color = pick;
      g.log(`${g.pn(who)} chooses ${names[pick]}.`);
    }
  },
});

/** "Secretly choose a number that hasn't been chosen. If you do, an opponent guesses" (The Toymaker's Trap). Numbers already used stay
 *  on the permanent (chosen.noted). */
function* guessNumber(ctx: Ctx, p: Record<string, string>): import('../util.js').Gen<void> {
  const g = ctx.g;
  const src = ctx.source;
  if (!src) return;
  const min = evalNum(ctx, p.Min ?? '0'), max = evalNum(ctx, p.Max ?? '10');
  const used = src.chosen.noted ?? [];
  const all = Array.from({ length: max - min + 1 }, (_, i) => String(min + i));
  const free = all.filter((n) => !used.includes(n));
  if (!free.length) { g.log(`${ctx.sourceName}: every number has been chosen.`); return; }
  const ask = (who: PlayerId, prompt: string, options: { id: string; label: string }[]) => ({ kind: 'chooseOption' as const, purpose: 'other' as const, player: who, sourceId: src.id, prompt: `${ctx.sourceName}: ${prompt}`, options, min: 1, max: 1, cancellable: false });
  const r1 = yield ask(ctx.controller, 'secretly choose a number', free.map((n) => ({ id: n, label: n })));
  const pick = r1.kind === 'options' && free.includes(r1.ids[0]) ? r1.ids[0] : free[0];
  const opps = g.opponents(ctx.controller);
  if (!opps.length) return;
  let who = opps[0];
  if (opps.length > 1) {
    const r = yield ask(ctx.controller, 'which opponent guesses?', opps.map((o) => ({ id: o, label: g.pn(o) })));
    if (r.kind === 'options') who = opps.find((o) => o === r.ids[0]) ?? who;
  }
  const r2 = yield ask(who, `guess the number ${g.pn(ctx.controller)} chose`, free.map((n) => ({ id: n, label: n })));
  const guess = r2.kind === 'options' && free.includes(r2.ids[0]) ? r2.ids[0] : free[0];
  src.chosen.noted = [...used, pick];
  src.chosen.number = Number(pick);
  g.touch();
  g.log(`${g.pn(who)} guesses ${guess}. ${g.pn(ctx.controller)} chose ${pick}.`);
  const name = guess === pick ? p.GuessCorrect : p.GuessWrong;
  const sub = name ? svarAbility(ctx.svars, name) : undefined;
  if (!sub) return;
  ctx.remembered.push('p:' + who);
  try { yield* runChain(ctx, sub, name!, ctx.targets); } finally { const i = ctx.remembered.lastIndexOf('p:' + who); if (i >= 0) ctx.remembered.splice(i, 1); }
}

registerEffect('ChooseNumber', {
  handledParams: ['RemoveChoices', 'Guesser', 'GuessWrong', 'GuessCorrect', 'RememberChosen', 'Min', 'Max', 'Random', 'ListTitle', 'ChooseAnyNumber', 'Secretly', 'Highest', 'NotLowest', 'Lowest', 'RememberHighest', 'Notify', 'KeepSecret', 'MatchedAbility', 'UnmatchedAbility', 'ChooseNumberSubAbility'],
  *resolve(ctx, ab) {
    const g = ctx.g;
    const p = ab.params;
    if (p.Guesser) { yield* guessNumber(ctx, p); return; }
    const min = p.Min !== undefined ? evalNum(ctx, p.Min) : 0;
    // "pay any amount of mana" / "choose a number 0 or greater": open-ended (an unless cost checks what can be paid)
    const max = p.Max !== undefined ? evalNum(ctx, p.Max) : p.ChooseAnyNumber === 'True' || p.Secretly === 'True' ? 99 : 20;
    const secret = p.Secretly === 'True';
    const picks: { who: PlayerId; n: number }[] = [];
    for (const who of choosers(ctx, p.Defined)) {
      let n: number;
      if (p.Random === 'True') n = min + g.int(max - min + 1);
      else {
        const resp = yield { kind: 'chooseNumber', purpose: 'other', player: who, sourceId: ctx.source?.id, prompt: p.ListTitle ?? `${ctx.sourceName}: ${secret ? 'secretly ' : ''}choose a number`, min, max, cancellable: false };
        n = resp.kind === 'number' ? Math.max(min, Math.min(max, resp.value)) : min;
      }
      picks.push({ who, n });
      if (ctx.source) ctx.source.chosen.number = n;
      if (!secret) g.log(`${g.pn(who)} chooses ${n}.`);
    }
    if (!secret || !picks.length) return;
    // secret choices are revealed together once everyone has chosen ("KeepSecret": the number stays hidden, e.g. Ominous Lockbox)
    if (p.KeepSecret !== 'True') for (const x of picks) g.log(`${g.pn(x.who)} chose ${x.n}.`);
    // "If they match, ... Otherwise, ..." (Expert-Level Safe)
    if (p.MatchedAbility || p.UnmatchedAbility) {
      const name = picks.every((x) => x.n === picks[0].n) ? p.MatchedAbility : p.UnmatchedAbility;
      const next = name ? svarAbility(ctx.svars, name) : undefined;
      if (next) { ensureUntargeted(ctx, next); yield* runChain(ctx, next, name!, ctx.targets); }
      return;
    }
    const hi = Math.max(...picks.map((x) => x.n));
    const lo = Math.min(...picks.map((x) => x.n));
    // Wheel of Misfortune / Menacing Ogre: "each player with the highest number loses that much life"
    if (ctx.source && (p.Highest || p.RememberHighest)) ctx.source.chosen.number = hi;
    const runFor = function* (svar: string | undefined, who: PlayerId[]) {
      if (!svar || !who.length) return;
      const sub = svarAbility(ctx.svars, svar);
      if (!sub) return;
      ensureUntargeted(ctx, sub);
      const marks = who.map((x) => 'p:' + x);
      ctx.remembered.push(...marks);
      try { yield* runChain(ctx, sub, svar, ctx.targets); } finally {
        if (p.RememberHighest !== 'True' || svar !== p.Highest) for (const m of marks) { const i = ctx.remembered.lastIndexOf(m); if (i >= 0) ctx.remembered.splice(i, 1); }
      }
    };
    // "each player loses life equal to the number they revealed" (Goblin Game)
    if (p.ChooseNumberSubAbility) for (const x of picks) {
      if (ctx.source) ctx.source.chosen.number = x.n;
      yield* runFor(p.ChooseNumberSubAbility, [x.who]);
    }
    yield* runFor(p.Highest, picks.filter((x) => x.n === hi).map((x) => x.who));
    if (p.RememberHighest === 'True' && !p.Highest) ctx.remembered.push(...picks.filter((x) => x.n === hi).map((x) => 'p:' + x.who));
    yield* runFor(p.NotLowest, picks.filter((x) => x.n !== lo).map((x) => x.who));
    yield* runFor(p.Lowest, picks.filter((x) => x.n === lo).map((x) => x.who));
  },
});

registerEffect('GenericChoice', {
  handledParams: ['Guess', 'Choices', 'ChoicePrompt', 'AtRandom', 'SetChosenMode', 'TempRemember', 'ShowChoice', 'FallbackAbility', 'ShowCurrentCard', 'Secretly'],
  *resolve(ctx, ab) {
    const g = ctx.g;
    const p = ab.params;
    if (p.NumRandomChoices || p.Pawprint) throw new EngineUnsupported('GenericChoice variant');
    const names = (p.Choices ?? '').split(',').map((x) => x.trim()).filter(Boolean);
    const abs = names.map((n) => ({ name: n, ab: svarAbility(ctx.svars, n) }));
    // "target opponent chooses" asks the target; "choose one for target creature" (Crystal Spray, Nature's Blessing) asks you
    const whoList = /^(Player|Opponent)\b/.test(p.ValidTgts ?? '') ? ctx.targets.filter((t) => t.kind === 'player').map((t) => t.id) : choosers(ctx, p.Defined);
    // The Valeyard: a villainous choice is faced again
    const times = (who: PlayerId) => (p.Villainous === 'True' ? 1 + playerStaticNum(g, who as PlayerId, 'AdditionalVillainousChoice') : 1);
    for (const who of whoList.flatMap((w) => Array<typeof w>(times(w as PlayerId)).fill(w))) {
      // "choose Khans or Dragons": show the mode's rules text from the Oracle bullet ("• Khans — At the beginning of ...")
      const oracle = ctx.source ? (() => { try { return g.face(ctx.source!).oracle ?? ''; } catch { return ''; } })() : '';
      const bullet = (name: string) => p.SetChosenMode === 'True' ? new RegExp(`•\\s*${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*[—-]\\s*([^\\n]+)`).exec(oracle)?.[1] : undefined;
      const labelOf = (e: { name: string; ab?: ReturnType<typeof svarAbility> }) => {
        const base = (e.ab?.params.SpellDescription ?? e.ab?.params.ChoiceDesc ?? e.name).replace(/CARDNAME/g, ctx.sourceName);
        const b = bullet(e.name);
        return b ? `${e.name}: ${b.replace(/CARDNAME/g, ctx.sourceName)}` : base;
      };
      let pick: { name: string; ab?: ReturnType<typeof svarAbility> } | undefined;
      if (p.AtRandom === 'True') pick = abs[g.int(abs.length)];
      else if (abs.length === 1) pick = abs[0];
      else {
        const resp = yield { kind: 'chooseOption', purpose: 'mode', player: who, sourceId: ctx.source?.id, prompt: (p.ChoicePrompt ?? `${ctx.sourceName}: choose one`) + (p.ShowCurrentCard ? ` (${resolveDefined(ctx, p.ShowCurrentCard).objects.map((r) => g.obj(r.id)).filter((o) => !!o).map((o) => g.nameOf(o!)).join(', ')})` : ''), options: abs.map((e) => ({ id: e.name, label: labelOf(e) })), min: 1, max: 1, cancellable: false };
        pick = abs.find((e) => resp.kind === 'options' && e.name === resp.ids[0]) ?? abs[0];
      }
      if (!pick) continue;
      if (p.SetChosenMode === 'True' && ctx.source) { ctx.source.chosen.mode = pick.name; g.log(`${g.pn(who)} chooses ${pick.name} for ${ctx.sourceName}.`); g.touch(); }
      if (!pick.ab) { g.log(p.Secretly ? `${g.pn(who)} secretly makes a choice.` : `${g.pn(who)} chooses ${pick.name}.`); continue; }
      ensureUntargeted(ctx, pick.ab);
      const mark = p.TempRemember === 'Chooser' ? 'p:' + who : undefined;
      if (mark) ctx.remembered.push(mark);
      try { yield* runChain(ctx, pick.ab, pick.name, ctx.targets); } finally {
        if (mark) { const i = ctx.remembered.lastIndexOf(mark); if (i >= 0) ctx.remembered.splice(i, 1); }
      }
    }
  },
});

// "Choose a source" (Circle of Protection, Healing Salve-style prevention, Deflecting Palm): any object that could deal
// damage — a permanent, a spell on the stack, or a card in a graveyard / exile / command zone (an emblem).
registerEffect('ChooseSource', {
  handledParams: ['Choices', 'ChoiceTitle', 'RememberChosen', 'AILogic'],
  *resolve(ctx, ab) {
    const g = ctx.g;
    const p = ab.params;
    const fc = filterCtxOf(ctx);
    fc.controller = ctx.controller;
    const zones: GameObject['zone'][] = ['battlefield', 'stack', 'graveyard', 'exile'];
    // emblems aren't objects here, so "Emblem" choices have nothing to offer
    const specs = (p.Choices ?? 'Card').split(',').map((x) => x.trim()).filter((sp) => !/^Emblem/.test(sp));
    // permanents and spells first: those are the sources that usually matter
    const pool = zones.flatMap((z) => g.inZone(z)).filter((o) => specs.some((sp) => matchesFilter(fc, sp, o)));
    if (!pool.length) return;
    const chosen = pool.length === 1 ? pool : yield* chooseCards(ctx, ctx.controller, pool, 1, 1, p.ChoiceTitle ?? `${ctx.sourceName}: choose a source`);
    const o = chosen[0];
    if (!o) return;
    g.log(`${g.pn(ctx.controller)} chooses ${g.r(o)}.`);
    if (ctx.source) ctx.source.chosen.card = o.id;
    if (p.RememberChosen === 'True' && !ctx.remembered.includes(o.id)) ctx.remembered.push(o.id);
  },
});

// Villainous choice (Doctor Who): each defined player picks one of two outcomes; the chooser is Remembered while it resolves
registerEffect('VillainousChoice', {
  handledParams: ['Choices', 'Defined'],
  *resolve(ctx, ab) {
    const gen = getEffect('GenericChoice')!;
    yield* gen.resolve(ctx, { ...ab, params: { ...ab.params, Defined: ab.params.Defined ?? 'Opponent', TempRemember: 'Chooser', Villainous: 'True', ChoicePrompt: `${ctx.sourceName}: you face a villainous choice` } });
  },
});

// "Choose odd or even." (Extinction Event): kept on the source for "cmcChosenEvenOdd" filters
registerEffect('ChooseEvenOdd', {
  handledParams: ['Defined'],
  *resolve(ctx) {
    const g = ctx.g;
    const resp = yield { kind: 'chooseOption', purpose: 'other', player: ctx.controller, sourceId: ctx.source?.id, prompt: `${ctx.sourceName}: choose odd or even`, options: [{ id: 'Odd', label: 'Odd' }, { id: 'Even', label: 'Even' }], min: 1, max: 1, cancellable: false };
    const pick = resp.kind === 'options' && resp.ids[0] === 'Even' ? 'Even' : 'Odd';
    if (ctx.source) { (ctx.source.special ??= {}).evenOdd = pick; g.touch(); }
    ctx.scratch.evenOdd = pick;
    g.log(`${g.pn(ctx.controller)} chooses ${pick.toLowerCase()}.`);
  },
});
