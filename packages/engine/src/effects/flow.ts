// Control-flow / bookkeeping effects
import type { ScriptAbility } from '@commandery/shared';
import { registerEffect } from '../registry.js';
import type { Ctx } from '../registry.js';
import { svarAbility } from '../abilities.js';
import { sacrificedTokens, resolveDefined } from '../defined.js';
import { EngineUnsupported, runChain } from '../resolve.js';
import { evalNum, evalValue, compareStr } from '../values.js';
import { filterCtxOf, matchesFilter } from '../filters.js';
import { chars } from '../characteristics.js';
import { chooseCards, ensureUntargeted } from './util.js';
import type { GameObject } from '../state.js';

export function rememberRefs(ctx: Ctx, def: string): string[] {
  const out: string[] = [];
  for (const d of def.split(',').map((x) => x.trim()).filter(Boolean)) {
    const r = resolveDefined(ctx, d);
    out.push(...r.objects.map((o) => o.id), ...r.players.map((p) => 'p:' + p));
    if (/^Remembered(Card|LKI)?$/.test(d)) out.push(...sacrificedTokens(ctx).map((o) => o.id).filter((id) => !out.includes(id)));
  }
  return out;
}

registerEffect('ImmediateTrigger', {
  handledParams: ['AfterReplacement', 'Execute', 'TriggerDescription', 'RememberObjects', 'RememberSVarAmount', 'UnlessCost', 'UnlessPayer', 'UnlessSwitched', 'Secondary', 'TriggerAmount', 'XColor', 'XAnnounceTitle', 'AnnounceMax', 'RememberEach'],
  *resolve(ctx, ab) {
    const g = ctx.g;
    const exec = svarAbility(ctx.svars, ab.params.Execute);
    if (!exec) throw new EngineUnsupported('ImmediateTrigger without Execute');
    const sourceId = ctx.source?.id ?? ctx.sourceLki?.obj.id;
    if (!sourceId) throw new EngineUnsupported('ImmediateTrigger without source');
    const remembered = ab.params.RememberObjects ? rememberRefs(ctx, ab.params.RememberObjects) : [...ctx.remembered];
    const svars = { ...ctx.svars };
    if (ab.params.RememberSVarAmount) svars.__TriggerRememberAmount = String(evalNum(ctx, ab.params.RememberSVarAmount));
    // Heart-Piercer Manticore
    const sac = (ctx.scratch.sacrificed as import('../state.js').GameObject[] | undefined) ?? [];
    if (sac.length) {
      const ch = (o: import('../state.js').GameObject) => ctx.g.s.lki[o.id]?.chars ?? chars(ctx.g, o);
      svars.__SpawnerSacP = String(sac.reduce((a, o) => a + (ch(o).power ?? 0), 0));
      svars.__SpawnerSacT = String(sac.reduce((a, o) => a + (ch(o).toughness ?? 0), 0));
      svars.__SpawnerSacMC = String(sac.reduce((a, o) => a + ch(o).cmc, 0));
    }
    // TriggerAmount$
    const times = ab.params.TriggerAmount !== undefined ? Math.max(0, evalNum(ctx, ab.params.TriggerAmount)) : 1;
    const own = ab.params.TriggerDescription;
    const desc = own ?? /When (?:you|they) do, .*/i.exec(ctx.trigger?.params.TriggerDescription ?? ab.params.SpellDescription ?? '')?.[0];
    // CR 603.12
    for (let k = 0; k < times; k++) g.s.pending.push({
      id: ++g.s.nextMisc, source: sourceId, lki: ctx.sourceLki, controller: ctx.controller, ability: exec,
      trigger: { kind: 'T', api: 'Immediate', params: {}, raw: '' }, svars, event: ctx.event ?? { type: 'Immediate' },
      isDelayed: true, remembered: ab.params.RememberEach === 'True' ? remembered.slice(k, k + 1) : remembered, desc,
    });
    g.touch();
  },
});

function* runWithBase(ctx: Ctx, subName: string, ref: string, useImprinted: boolean): Generator<any, void, any> {
  const sub = svarAbility(ctx.svars, subName);
  if (!sub) throw new EngineUnsupported(`missing SVar ${subName}`);
  ensureUntargeted(ctx, sub);
  const list = useImprinted ? ctx.imprinted : ctx.remembered;
  list.push(ref);
  try {
    yield* runChain(ctx, sub, subName, ctx.targets);
  } finally {
    const i = list.lastIndexOf(ref);
    if (i >= 0) list.splice(i, 1);
  }
}

registerEffect('RepeatEach', {
  handledParams: ['LoseLifeMap', 'RepeatSubAbility', 'RepeatPlayers', 'RepeatCards', 'DefinedCards', 'UseImprinted', 'Zone', 'StartingWith', 'ClearRememberedBeforeLoop', 'ClearRemembered', 'DamageMap', 'ChangeZoneTable', 'ChooseOrder', 'AmountFromVotes', 'RepeatTargeted', 'RepeatTypesFrom', 'RepeatSpellAbilities', 'RepeatOptionalForEachPlayer', 'RepeatOptionalMessage', 'OptionPrompt', 'NextTurnForEachPlayer'],
  *resolve(ctx, ab) {
    const g = ctx.g;
    const p = ab.params;
    const sub = p.RepeatSubAbility;
    const votes = p.AmountFromVotes === 'True' ? ((ctx.scratch.votes as Record<string, number> | undefined) ?? {}) : undefined;
    const runWith = function* (c: Ctx, s: string, ref: string, im: boolean) {
      if (!votes) { yield* runWithBase(c, s, ref, im); return; }
      const saved = c.svars;
      c.svars = { ...saved, Votes: String(votes[ref.replace(/^p:/, '')] ?? 0) };
      try { yield* runWithBase(c, s, ref, im); } finally { c.svars = saved; }
    };
    if (votes && !('Votes' in ctx.svars)) ctx.svars = { ...ctx.svars, Votes: '0' };
    if (!sub) throw new EngineUnsupported('RepeatEach without RepeatSubAbility');
    // Khorvath's Fury
    const looped = p.RepeatPlayers ? [...new Set(resolveDefined(ctx, p.RepeatPlayers).players)] : [];
    if (p.ClearRememberedBeforeLoop === 'True') ctx.remembered.length = 0;
    const imp = p.UseImprinted === 'True';
    // Hurkyl, Master Wizard
    const types = /^Valid(\w*) (.+)$/.exec(p.RepeatTypesFrom ?? '');
    const castSpec = /^ThisTurnCast_(.+)$/.exec(p.RepeatTypesFrom ?? '')?.[1];
    if (types || castSpec) {
      const fc = filterCtxOf(ctx);
      const found = new Set(types
        ? g.inZone((types[1].toLowerCase() || 'battlefield') as GameObject['zone']).filter((o) => matchesFilter(fc, types[2], o)).flatMap((o) => chars(g, o).types)
        : (g.s.turnInfo.cast[ctx.controller] ?? []).filter((c) => !/nonCreature/.test(castSpec!) || !c.types.includes('creature')).flatMap((c) => c.types));
      const src = ctx.source && g.obj(ctx.source.id) ? g.obj(ctx.source.id)! : ctx.source;
      if (!src) throw new EngineUnsupported('RepeatEach types without a source');
      const before = src.chosen.type;
      for (const t of found) { src.chosen.type = t[0].toUpperCase() + t.slice(1); ctx.source = src; yield* runChain(ctx, svarAbility(ctx.svars, sub)!, sub, ctx.targets); }
      src.chosen.type = before;
    } else if (p.RepeatSpellAbilities) {
      // Whirlwind Denial
      const fc = filterCtxOf(ctx);
      const theirs = g.opponents(ctx.controller);
      const items = g.s.stack.filter((i) => i.id !== ctx.item?.id && p.RepeatSpellAbilities!.split(',').some((spec) => {
        const [kind, prop] = spec.split('.');
        if (prop === 'OppCtrl' && !theirs.includes(i.controller)) return false;
        if (kind === 'Activated' || kind === 'Triggered') return i.kind === kind.toLowerCase();
        const o = i.kind === 'spell' ? g.obj(i.id) : undefined;
        return !!o && matchesFilter(fc, spec.replace(/^Spell/, 'Card'), o);
      })).map((i) => i.id);
      for (const id of items) if (g.s.stack.some((i) => i.id === id)) yield* runWith(ctx, sub, id, imp);
    } else if (p.RepeatTargeted) {
      // Kaboom!
      for (const t of [...ctx.targets]) yield* runWith(ctx, sub, t.kind === 'player' ? 'p:' + t.id : t.id, imp);
    } else if (p.RepeatPlayers) {
      let players = looped.filter((x) => g.player(x).status === 'playing');
      const start = p.StartingWith ? resolveDefined(ctx, p.StartingWith).players[0] : g.s.activePlayer;
      const order = g.apnap(start ?? g.s.activePlayer);
      players = order.filter((x) => players.includes(x));
      for (const pl of players) {
        if (p.RepeatOptionalForEachPlayer === 'True') {
          const resp = yield { kind: 'chooseOption', purpose: 'optional', player: pl, sourceId: ctx.source?.id, prompt: `${ctx.sourceName}: ${p.RepeatOptionalMessage ?? 'do you want to do this?'}`, options: [{ id: 'yes', label: 'Yes' }, { id: 'no', label: 'No' }], min: 1, max: 1, cancellable: false };
          if (!(resp.kind === 'options' && resp.ids[0] === 'yes')) { g.log(`${g.pn(pl)} declines (${ctx.sourceName}).`, { kind: 'game', player: pl }); continue; }
        }
        if (p.NextTurnForEachPlayer === 'True') ctx.scratch.nextTurnOf = pl;
        yield* runWith(ctx, sub, 'p:' + pl, imp);
        delete ctx.scratch.nextTurnOf;
      }
    } else {
      let cards: GameObject[];
      if (p.DefinedCards) cards = resolveDefined(ctx, p.DefinedCards).objects;
      else if (p.RepeatCards) {
        const zone = (p.Zone ?? 'Battlefield').toLowerCase();
        const fc = filterCtxOf(ctx);
        const pool = zone === 'battlefield' ? g.inZone('battlefield') : g.inZone(zone as GameObject['zone']);
        cards = pool.filter((o) => matchesFilter(fc, p.RepeatCards, o));
      } else throw new EngineUnsupported('RepeatEach without players or cards');
      // Divergent Transformations
      if (p.ChooseOrder && cards.length > 1 && cards.every((c) => g.obj(c.id))) {
        const ordered: GameObject[] = [];
        // Aetherspouts
        const orderer = p.ChooseOrder === 'True' ? ctx.controller : resolveDefined(ctx, p.ChooseOrder).players[0] ?? ctx.controller;
        let rest = [...cards];
        while (rest.length > 1) {
          const [one] = yield* chooseCards(ctx, orderer, rest, 1, 1, `${ctx.sourceName}: choose which one comes next`, 'other', undefined, false, { does: 'go next' });
          ordered.push(one);
          rest = rest.filter((o) => o.id !== one.id);
        }
        cards = [...ordered, ...rest];
      }
      for (const c of cards) if (g.obj(c.id) || g.s.lki[c.id]) yield* runWith(ctx, sub, c.id, imp);
    }
    if (p.ClearRemembered === 'True') ctx.remembered.length = 0;
  },
});

registerEffect('Repeat', {
  handledParams: ['RepeatSubAbility', 'RepeatCheckSVar', 'RepeatSVarCompare', 'RepeatPresent', 'RepeatDefined', 'RepeatCompare', 'MaxRepeat', 'RepeatOptional', 'RepeatOptionalDecider'],
  *resolve(ctx, ab) {
    const p = ab.params;
    const sub = svarAbility(ctx.svars, p.RepeatSubAbility);
    if (!sub) throw new EngineUnsupported('Repeat without RepeatSubAbility');
    ensureUntargeted(ctx, sub);
    // Ad Nauseam, Torment of Hailfire, Full Flowering
    const looping = !!p.RepeatCheckSVar || !!p.RepeatPresent;
    const counted = !looping && p.RepeatOptional !== 'True' && p.MaxRepeat !== undefined;
    if (!looping && p.RepeatOptional !== 'True' && !counted) throw new EngineUnsupported('Repeat without a loop condition');
    const max = p.MaxRepeat !== undefined ? evalNum(ctx, p.MaxRepeat) : 1000;
    for (let i = 0; i < Math.min(max, counted ? 5000 : 1000); i++) {
      yield* runChain(ctx, sub, p.RepeatSubAbility, ctx.targets);
      if (p.RepeatCheckSVar && !compareStr(ctx, evalNum(ctx, p.RepeatCheckSVar), p.RepeatSVarCompare ?? 'GE1')) break;
      if (p.RepeatPresent) {
        const fc = filterCtxOf(ctx);
        const pool = p.RepeatDefined ? resolveDefined(ctx, p.RepeatDefined).objects : ctx.g.inZone('battlefield');
        if (!compareStr(ctx, pool.filter((o) => matchesFilter(fc, p.RepeatPresent, o)).length, p.RepeatCompare ?? p.RepeatSVarCompare ?? 'GE1')) break;
      }
      if (p.RepeatOptional === 'True') {
        if (ctx.g.player(ctx.controller).life <= 0 || ctx.g.s.lists[ctx.controller].library.length === 0) break;
        const who = p.RepeatOptionalDecider ? resolveDefined(ctx, p.RepeatOptionalDecider).players[0] ?? ctx.controller : ctx.controller;
        const resp = yield { kind: 'chooseOption', purpose: 'optional', player: who, sourceId: ctx.source?.id, prompt: `${ctx.sourceName}: repeat?`, options: [{ id: 'yes', label: 'Yes' }, { id: 'no', label: 'No' }], min: 1, max: 1, cancellable: false };
        if (!(resp.kind === 'options' && resp.ids[0] === 'yes')) break;
      }
    }
  },
});

registerEffect('Branch', {
  handledParams: ['BranchConditionSVar', 'BranchConditionSVarCompare', 'TrueSubAbility', 'FalseSubAbility', 'Defined'],
  *resolve(ctx, ab) {
    const p = ab.params;
    const v = evalNum(ctx, p.BranchConditionSVar);
    const ok = p.BranchConditionSVarCompare ? compareStr(ctx, v, p.BranchConditionSVarCompare) : v > 0;
    const name = ok ? p.TrueSubAbility : p.FalseSubAbility;
    if (!name) return;
    const sub = svarAbility(ctx.svars, name);
    if (!sub) throw new EngineUnsupported(`missing SVar ${name}`);
    ensureUntargeted(ctx, sub);
    yield* runChain(ctx, sub, name, ctx.targets);
  },
});

registerEffect('Bookkeeping', {
  handledParams: ['ShowCurrentCard', 'RememberObjects', 'ForgetObjects', 'ImprintCards', 'ForgetImprinted', 'RememberAll', 'RememberZone', 'UnlessCost', 'UnlessPayer', 'Defined', 'NoteCards', 'NoteCardsFor', 'ClearNotedCardsFor'],
  *resolve(ctx, ab) {
    const p = ab.params;
    const g = ctx.g;
    if (p.RememberObjects) for (const r of rememberRefs(ctx, p.RememberObjects)) if (!ctx.remembered.includes(r)) ctx.remembered.push(r);
    if (p.ImprintCards) for (const r of rememberRefs(ctx, p.ImprintCards)) if (!ctx.imprinted.includes(r)) ctx.imprinted.push(r);
    if (p.ForgetObjects) { const gone = new Set(rememberRefs(ctx, p.ForgetObjects)); ctx.remembered = ctx.remembered.filter((x) => !gone.has(x)); }
    if (p.ForgetImprinted) { const gone = new Set(rememberRefs(ctx, p.ForgetImprinted)); for (let i = ctx.imprinted.length - 1; i >= 0; i--) if (gone.has(ctx.imprinted[i])) ctx.imprinted.splice(i, 1); }
    if (p.RememberAll) {
      const fc = filterCtxOf(ctx);
      const zone = (p.RememberZone ?? 'Battlefield').toLowerCase();
      const pool = zone === 'battlefield' ? g.inZone('battlefield') : g.inZone(zone as GameObject['zone']);
      for (const o of pool) if (matchesFilter(fc, p.RememberAll, o) && !ctx.remembered.includes(o.id)) ctx.remembered.push(o.id);
    }
    if (p.NoteCardsFor || p.ClearNotedCardsFor) {
      const players = resolveDefined(ctx, p.Defined ?? 'You').players;
      for (const pid of players) {
        const pl = g.player(pid);
        if (!pl) continue;
        if (p.ClearNotedCardsFor && pl.notes) delete pl.notes[p.ClearNotedCardsFor];
        if (p.NoteCardsFor) {
          const ids = p.NoteCards === 'Self' ? (ctx.source ? [ctx.source.id] : ['self']) : p.NoteCards === 'Remembered' ? ctx.remembered.filter((x) => !x.startsWith('p:')) : resolveDefined(ctx, p.NoteCards ?? 'Self').objects.map((o) => o.id);
          const notes = (pl.notes ??= {});
          notes[p.NoteCardsFor] = [...(notes[p.NoteCardsFor] ?? []), ...(ids.length ? ids : ['noted'])];
        }
      }
      g.touch();
    }
    void chars;
  },
});

registerEffect('StoreSVar', {
  // XColor$
  handledParams: ['SVar', 'Type', 'Expression', 'XColor'],
  *resolve(ctx, ab) {
    const p = ab.params;
    if (!p.SVar || !p.Expression) throw new EngineUnsupported('StoreSVar without SVar/Expression');
    let v: number;
    // Plague of Vermin
    const each = ((ctx.scratch.eachPlayer ??= {}) as Record<string, number>);
    const who = p.SVar === 'EachPlayer' ? resolveDefined(ctx, 'Remembered').players[0] : undefined;
    if (p.Type === 'AdditiveForEach') {
      if (who) each[who] = (each[who] ?? 0) + evalNum(ctx, p.Expression);
      return;
    }
    if (who) each[who] = evalNum(ctx, p.Expression);
    switch (p.Type) {
      case 'Number': v = evalNum(ctx, p.Expression); break;
      case 'CountSVar': case 'Calculate': v = evalNum(ctx, p.Expression); break;
      case 'Count': v = evalNum(ctx, 'Count$' + p.Expression); break;
      case 'Triggered': v = evalNum(ctx, 'Triggered$' + p.Expression); break;
      case 'Targeted': v = evalNum(ctx, 'Targeted$' + p.Expression); break;
      default: throw new EngineUnsupported(`StoreSVar type ${p.Type}`);
    }
    ctx.svars[p.SVar] = String(v);
    void evalValue;
  },
});

// AssignGroup: Pir's Whim
registerEffect('AssignGroup', {
  handledParams: ['Defined', 'Choices', 'AILogic'],
  *resolve(ctx, ab) {
    const g = ctx.g;
    const names = (ab.params.Choices ?? '').split(',').map((x) => x.trim()).filter(Boolean);
    const subs = names.map((n) => svarAbility(ctx.svars, n));
    if (names.length !== 2 || subs.some((s) => !s) || ab.params.AILogic !== 'FriendOrFoe') throw new EngineUnsupported('AssignGroup variant');
    const players = g.apnap(ctx.controller).filter((p) => resolveDefined(ctx, ab.params.Defined ?? 'Player').players.includes(p) && g.player(p).status === 'playing');
    const groups: string[][] = [[], []];
    for (const pl of players) {
      const resp = yield { kind: 'chooseOption', purpose: 'other', player: ctx.controller, sourceId: ctx.source?.id, prompt: `${ctx.sourceName}: is ${g.pn(pl)} a friend or a foe?`, options: [{ id: 'friend', label: 'Friend' }, { id: 'foe', label: 'Foe' }], min: 1, max: 1, cancellable: false };
      groups[resp.kind === 'options' && resp.ids[0] === 'foe' ? 1 : 0].push(pl);
    }
    for (let i = 0; i < 2; i++) {
      if (!groups[i].length) continue;
      ctx.remembered.length = 0;
      ctx.remembered.push(...groups[i].map((p) => 'p:' + p));
      yield* runChain(ctx, subs[i]!, names[i], ctx.targets);
    }
    ctx.remembered.length = 0;
  },
});
