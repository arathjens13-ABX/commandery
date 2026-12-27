// Assorted effects: AddTurn, Amass, Explore, Connive, Shuffle, SetLife, MultiplyCounter, TapOrUntap, RevealHand, FlipCoin.
import { applyReplacements } from '../replace.js';
import type { PlayerId } from '@commandery/shared';
import { registerEffect, registerReplacement } from '../registry.js';
import { matchesFilter, filterCtxFor } from '../filters.js';
import { drawCards, createToken, gainLifeOrInstead, loseLife, moveObject, shuffleLibrary, tapObject } from '../ops.js';
import { emit, emitDiscardedAll } from '../events.js';
import { EngineUnsupported, runChain } from '../resolve.js';
import { resolveDefined } from '../defined.js';
import { ctxForSource, evalNum } from '../values.js';
import { svarAbility } from '../abilities.js';
import { parseInlineScript } from '../characteristics.js';
import { addEffect } from '../effectsUtil.js';
import { chars } from '../characteristics.js';
import { counterKey } from '../values.js';
import { putCountersOn } from './putCounter.js';
import { subjects, playersOf, num, chooseCards, ensureUntargeted, yesNo } from './util.js';
import type { GameObject } from '../state.js';
import { queryStatic } from '../statics.js';
import type { Ctx } from '../registry.js';

registerEffect('AddTurn', {
  handledParams: ['ShowMessage', 'NumTurns', 'Defined', 'ValidTgts', 'ExtraTurnDelayedTrigger', 'ExtraTurnDelayedTriggerExecute', 'SkipUntap'],
  *resolve(ctx, ab) {
    const n = num(ctx, ab, 'NumTurns', 1);
    // Final Fortune: "... at the beginning of that turn's end step, you lose the game"
    const spec = ab.params.ExtraTurnDelayedTrigger ? ctx.svars[ab.params.ExtraTurnDelayedTrigger] : undefined;
    const when = spec ? parseInlineScript(spec, 'T') : null;
    const exec = svarAbility(ctx.svars, ab.params.ExtraTurnDelayedTriggerExecute);
    if (ab.params.ExtraTurnDelayedTrigger && (!when || !exec)) throw new EngineUnsupported('extra turn trigger');
    for (const p of playersOf(ctx, ab, 'You')) {
      // the queue is LIFO (turn.ts pops), so the turns taken "after this one" come out in order
      for (let i = 0; i < n; i++) {
        if (when && exec) (ctx.g.s.extraTurnHooks ??= []).push({ at: ctx.g.s.extraTurns.length, dt: {
          id: 0, controller: ctx.controller, source: ctx.source?.id, sourceName: ctx.sourceName, mode: when.api, params: { ...when.params }, execute: exec,
          svars: ctx.svars, remembered: [], oneShot: true, turn: ctx.g.s.turn, expireEndOfTurn: true,
        } });
        // "skip the untap step of that turn" (Savor the Moment): marked by its place in the queue
        if (ab.params.SkipUntap === 'True') (ctx.g.s.extraTurnNoUntap ??= []).push(ctx.g.s.extraTurns.length);
        ctx.g.s.extraTurns.push(p);
      }
      ctx.g.log(`${ctx.g.pn(p)} will take ${n === 1 ? 'an extra turn' : n + ' extra turns'} after this one.`);
    }
  },
});

registerEffect('Amass', {
  handledParams: ['Type', 'Num', 'RememberAmass'],
  *resolve(ctx, ab) {
    const g = ctx.g;
    const type = ab.params.Type ?? 'Zombie';
    const n = num(ctx, ab, 'Num', 1);
    for (const who of playersOf(ctx, ab, 'You')) {
      let army = g.battlefieldOf(who).filter((o) => chars(g, o).subtypes.includes('Army') && chars(g, o).types.includes('creature'));
      let target: GameObject | undefined;
      if (!army.length) {
        const td = g.db.tokens.get(`b_0_0_${type.toLowerCase().replace(/\s+/g, '_')}_army`);
        if (!td) throw new EngineUnsupported(`no Army token for ${type}`);
        const tok = yield* createToken(g, td.face, td.id, who, {});
        if (!tok) continue;
        target = tok;
      } else {
        army = army.filter((o) => g.obj(o.id));
        target = (yield* chooseCards(ctx, who, army, 1, 1, 'Amass: choose an Army you control'))[0];
        if (target && !chars(g, target).subtypes.includes(type)) addEffect(g, { controller: who, source: ctx.source?.id, duration: 'forever', objs: [target.id], mods: { addSubtypes: [type] } });
      }
      if (!target) continue;
      yield* putCountersOn(ctx, { kind: 'object', id: target.id }, 'P1P1', n);
      if (ab.params.RememberAmass === 'True') ctx.remembered.push(target.id);
      g.log(`${g.pn(who)} amasses ${n}.`);
    }
  },
});

registerEffect('Explore', {
  handledParams: ['Num'],
  *resolve(ctx, ab) {
    const g = ctx.g;
    const times = num(ctx, ab, 'Num', 1);
    const explorers = subjects(ctx, ab, 'Self').objects;
    for (const [i, o0] of explorers.entries()) {
      // "it explores, then it explores again" (Topography Tracker)
      let left = times; // explores still to be replaced one by one ("it explores, then it explores again" is two)
      let mine = 0;
      while (left > 0 || mine > 0) {
        if (!mine) {
          left--;
          mine = (g.obj(o0.id) ? (yield* applyReplacements(g, { type: 'Explore', card: o0.id, player: g.obj(o0.id)!.controller, amount: 1 })).ev.amount : undefined) ?? 1;
        }
        mine--;
        const o = g.obj(o0.id);
        if (!o || o.zone !== 'battlefield') break;
        const lib = g.s.lists[o.controller].library;
        const topId = lib[lib.length - 1];
        const top = topId ? g.obj(topId) : undefined;
        let needCounter = true;
        const exploredLand = top ? chars(g, top).types.includes('land') : undefined;
        if (top) {
          g.s.revealed.push({ id: ++g.s.nextReveal, cards: [top.id], by: o.controller, to: 'all', reason: 'explore' });
          g.log(`${g.r(o)} explores and reveals ${g.r(top)}.`);
          if (chars(g, top).types.includes('land')) { yield* moveObject(g, top.id, 'hand', {}); needCounter = false; }
        }
        if (needCounter) {
          yield* putCountersOn(ctx, { kind: 'object', id: o.id }, 'P1P1', 1);
          const t2 = topId ? g.obj(topId) : undefined;
          if (t2 && t2.zone === 'library') {
            const last = i === explorers.length - 1 && left === 0 && mine === 0; // nobody explores past it: it can be the next draw
            const resp = yield { kind: 'chooseOption', purpose: 'optional', player: o.controller, sourceId: o.id, prompt: `Explore: put ${g.nameOf(t2)} into your graveyard?`, options: [{ id: 'yes', label: 'Graveyard', ...(last ? { botSkip: true } : {}) }, { id: 'no', label: 'Leave on top' }], min: 1, max: 1, cancellable: false };
            if (resp.kind === 'options' && resp.ids[0] === 'yes') yield* moveObject(g, t2.id, 'graveyard', {});
          }
        }
        (g.s.turnInfo.tally ??= {})[`explore:${o.controller}`] = (g.s.turnInfo.tally[`explore:${o.controller}`] ?? 0) + 1;
        emit(g, { type: 'Explored', card: o.id, player: o.controller, extra: { land: exploredLand } });
      }
    }
  },
});

registerEffect('Connive', {
  handledParams: ['ConniveNum'],
  *resolve(ctx, ab) {
    const g = ctx.g;
    const n = num(ctx, ab, 'ConniveNum', 1);
    for (const o0 of subjects(ctx, ab, 'Self').objects) {
      const o = g.obj(o0.id);
      if (!o || o.zone !== 'battlefield') continue;
      const who = o.controller;
      // "If a creature you control would connive, instead you draw a card, then that creature connives" (Leader, Super-Genius)
      for (const src of g.battlefieldOf(who)) {
        const c = chars(g, src);
        for (const r of c.replacements) if (r.api === 'Connive' && matchesFilter(filterCtxFor(g, src.controller, src, c.svars), r.params.ValidCard ?? 'Card', o)) yield* drawCards(g, who, 1);
      }
      for (let i = 0; i < n; i++) {
        yield* drawCards(g, who, 1);
      }
      const hand = g.inZone('hand', who);
      const k = Math.min(n, hand.length);
      const chosen = yield* chooseCards(ctx, who, hand, k, k, `Connive: discard ${k} card${k === 1 ? '' : 's'}`);
      let nonland = 0;
      const batch: string[] = [];
      for (const c of chosen) {
        const isLand = chars(g, c).types.includes('land');
        const moved = yield* moveObject(g, c.id, 'graveyard', { cause: 'discard' });
        if (moved) { batch.push(moved.id); emit(g, { type: 'Discarded', card: moved.id, oldId: c.id, player: who, cardLki: g.s.lki[c.id] }); if (!isLand) nonland++; }
      }
      emitDiscardedAll(g, who, batch);
      const cur = g.obj(o.id);
      if (nonland && cur && cur.zone === 'battlefield') yield* putCountersOn(ctx, { kind: 'object', id: cur.id }, 'P1P1', nonland);
      g.log(`${g.r(o.id)} connives.`);
      emit(g, { type: 'Connives', card: (cur ?? o).id, player: who });
    }
  },
});

registerEffect('Shuffle', {
  handledParams: ['Optional'],
  *resolve(ctx, ab) {
    for (const p of playersOf(ctx, ab, 'You')) {
      // "You may then have that player shuffle that library." (Visions)
      if (ab.params.Optional === 'True') {
        const resp = yield { kind: 'chooseOption', purpose: 'optional', player: ctx.controller, sourceId: ctx.source?.id, prompt: `${ctx.sourceName}: have ${ctx.g.pn(p)} shuffle their library?`, options: [{ id: 'no', label: 'No' }, { id: 'yes', label: 'Shuffle' }], min: 1, max: 1, cancellable: false };
        if (resp.kind !== 'options' || resp.ids[0] !== 'yes') continue;
      }
      shuffleLibrary(ctx.g, p);
      ctx.g.log(`${ctx.g.pn(p)} shuffles their library.`);
    }
  },
});

registerEffect('SetLife', {
  handledParams: ['LifeAmount', 'Redistribute', 'PlayerChoices', 'ChoiceAmount', 'ChoicePrompt'],
  *resolve(ctx, ab) {
    // "Redistribute any number of players' life totals. (Each of those players gets one life total back.)" (Reverse the Sands)
    if (ab.params.Redistribute) {
      const g = ctx.g;
      const all = g.apnap().filter((p) => g.player(p).status === 'playing');
      const resp = yield { kind: 'chooseOption', purpose: 'other', player: ctx.controller, sourceId: ctx.source?.id, prompt: ab.params.ChoicePrompt ?? `${ctx.sourceName}: choose any number of players`, options: all.map((p) => ({ id: p, label: `${g.pn(p)} (${g.player(p).life} life)` })), min: 0, max: all.length, cancellable: false };
      const chosen = resp.kind === 'options' ? all.filter((p) => resp.ids.includes(p)) : [];
      const left = chosen.map((p) => ({ from: p, life: g.player(p).life }));
      const gets: [PlayerId, number][] = [];
      for (const p of chosen) {
        let i = 0;
        if (left.length > 1) {
          const r = yield { kind: 'chooseOption', purpose: 'other', player: ctx.controller, sourceId: ctx.source?.id, prompt: `${ctx.sourceName}: which life total does ${g.pn(p)} get?`, options: left.map((x, k) => ({ id: String(k), label: `${x.life} (${g.pn(x.from)}'s)` })), min: 1, max: 1, cancellable: false };
          if (r.kind === 'options') i = Math.max(0, Math.min(left.length - 1, Number(r.ids[0]) || 0));
        }
        gets.push([p, left.splice(i, 1)[0].life]);
      }
      for (const [p, life] of gets) {
        const cur = g.player(p).life;
        if (life > cur) yield* gainLifeOrInstead(g, p, life - cur, ctx.source);
        else if (life < cur) loseLife(g, p, cur - life, ctx.source);
      }
      return;
    }
    if (ab.params.PlayerChoices) throw new EngineUnsupported('SetLife variant');
    const target = num(ctx, ab, 'LifeAmount', 0);
    for (const p of playersOf(ctx, ab, 'You')) {
      const cur = ctx.g.player(p).life;
      if (target > cur) yield* gainLifeOrInstead(ctx.g, p, target - cur, ctx.source);
      else if (target < cur) loseLife(ctx.g, p, cur - target, ctx.source);
    }
  },
});

registerEffect('MultiplyCounter', {
  handledParams: ['CounterType', 'Multiplier'],
  *resolve(ctx, ab) {
    const type = counterKey(ab.params.CounterType ?? 'P1P1');
    const mult = num(ctx, ab, 'Multiplier', 2);
    for (const o of subjects(ctx, ab, 'Self').objects) {
      const cur = ctx.g.obj(o.id);
      if (!cur) continue;
      const have = cur.counters[type] ?? 0;
      if (have > 0 && mult > 1) yield* putCountersOn(ctx, { kind: 'object', id: cur.id }, type, have * (mult - 1));
    }
  },
});

registerEffect('TapOrUntap', {
  handledParams: ['Tapper'],
  *resolve(ctx, ab) {
    // "Tapper$ TriggeredAttackingPlayer" (Curse of Inertia): that player decides
    const who = ab.params.Tapper ? resolveDefined(ctx, ab.params.Tapper).players[0] ?? ctx.controller : ctx.controller;
    for (const o0 of subjects(ctx, ab, 'Self').objects) {
      const o = ctx.g.obj(o0.id);
      if (!o || o.zone !== 'battlefield') continue;
      const own = o.controller === who;
      const resp = yield { kind: 'chooseOption', purpose: 'other', player: who, sourceId: ctx.source?.id, prompt: `Tap or untap ${ctx.g.nameOf(o)}?`, options: [{ id: 'tap', label: 'Tap', ...(own ? { botSkip: true } : {}) }, { id: 'untap', label: 'Untap', ...(own ? {} : { botSkip: true }) }], min: 1, max: 1, cancellable: false };
      tapObject(ctx.g, o, !(resp.kind === 'options' && resp.ids[0] === 'untap'));
    }
  },
});

registerEffect('RevealHand', {
  handledParams: ['Look', 'RememberRevealed', 'RememberRevealedPlayer', 'ImprintRevealed', 'Optional'],
  *resolve(ctx, ab) {
    const g = ctx.g;
    for (const p of playersOf(ctx, ab, 'You')) {
      // "you may reveal your hand" (Liar's Pendulum)
      if (ab.params.Optional === 'True' && !(yield* yesNo(ctx, p, `${ctx.sourceName}: reveal your hand?`))) continue;
      if (ab.params.RememberRevealedPlayer === 'True') ctx.remembered.push('p:' + p);
      const cards = g.inZone('hand', p);
      const to: PlayerId[] | 'all' = ab.params.Look === 'True' ? [ctx.controller] : 'all';
      if (cards.length) g.s.revealed.push({ id: ++g.s.nextReveal, cards: cards.map((o) => o.id), by: p, to, reason: ctx.sourceName });
      g.log(ab.params.Look === 'True' ? `${g.pn(ctx.controller)} looks at ${g.pn(p)}'s hand.` : `${g.pn(p)} reveals their hand: ${cards.map((o) => g.r(o)).join(', ') || 'no cards'}.`);
      if (ab.params.RememberRevealed === 'True') for (const o of cards) ctx.remembered.push(o.id);
      if (ab.params.ImprintRevealed === 'True') for (const o of cards) if (!ctx.imprinted.includes(o.id)) ctx.imprinted.push(o.id);
    }
  },
});

/** One flip that is won when the coin matches the (engine-made) call. Krark's Thumb: flip two coins and keep the better result. */
/** Edgar, King of Figaro: this player's first coins of the turn come up heads and win. All coins of one effect count as flipped together. */
function riggedFlips(ctx: Ctx, players: PlayerId[]): Set<PlayerId> {
  const g = ctx.g;
  const out = new Set(players.filter((p) => queryStatic(g, 'FlipCoinMod', p)));
  const t = (g.s.turnInfo.tally ??= {});
  for (const p of players) t[`flips:${p}`] = (t[`flips:${p}`] ?? 0) + 1;
  return out;
}
function flipWon(g: Ctx['g'], who: PlayerId, rigged: Set<PlayerId>): boolean {
  if (rigged.has(who)) return true;
  const doubled = queryStatic(g, 'FlipCoinDoubler', who);
  const call = g.coin();
  const a = g.coin();
  if (!doubled) return a === call;
  const b = g.coin();
  g.log(`${g.pn(who)} flips two coins (Krark's Thumb) and ignores one.`);
  return a === call || b === call;
}
registerEffect('FlipCoin', {
  handledParams: ['WinSubAbility', 'LoseSubAbility', 'HeadsSubAbility', 'TailsSubAbility', 'NoCall', 'Flipper', 'Amount', 'FlipUntilYouLose', 'ForEachPlayer', 'RememberNumber', 'RememberResult'],
  *resolve(ctx, ab) {
    const g = ctx.g;
    const p = ab.params;
    const flippers = p.Flipper ? playersOf(ctx, { ...ab, params: { Defined: p.Flipper } }, 'You') : [ctx.controller];
    const times = p.Amount !== undefined ? evalNum(ctx, p.Amount) : 1;
    const rigged = riggedFlips(ctx, p.ForEachPlayer ? [ctx.controller] : flippers);
    const run = function* (name: string | undefined) {
      if (!name) return;
      const sub = svarAbility(ctx.svars, name);
      if (!sub) throw new EngineUnsupported(`missing SVar ${name}`);
      ensureUntargeted(ctx, sub);
      yield* runChain(ctx, sub, name, ctx.targets);
    };
    // "For each opponent, flip a coin. Draw a card for each flip you win. Deals 3 damage to each opponent whose flip you lost."
    // (Mutalith Vortex Beast): the win sub-ability runs once with Wins; the lose sub-ability once with the losing flips' players Remembered
    if (p.ForEachPlayer) {
      const each = playersOf(ctx, { ...ab, params: { Defined: p.ForEachPlayer } }, 'Opponent');
      let wins = 0;
      const lost: string[] = [];
      for (const pl of each) {
        const won = flipWon(g, ctx.controller, rigged);
        g.log(`${g.pn(ctx.controller)} flips a coin for ${g.pn(pl)} and ${won ? 'wins' : 'loses'} the flip.`);
        emit(g, { type: 'FlippedCoin', player: ctx.controller, extra: { won } });
        if (won) wins++; else lost.push('p:' + pl);
      }
      if (wins > 0 && p.WinSubAbility) { const saved = ctx.svars; ctx.svars = { ...saved, Wins: String(wins) }; try { yield* run(p.WinSubAbility); } finally { ctx.svars = saved; } }
      if (lost.length && p.LoseSubAbility) {
        ctx.remembered.push(...lost);
        try { yield* run(p.LoseSubAbility); } finally { for (const x of lost) { const i = ctx.remembered.indexOf(x); if (i >= 0) ctx.remembered.splice(i, 1); } }
      }
      return;
    }
    // "each player flips a coin; each player whose coin comes up tails ..." (Goblin Assassin)
    if (p.RememberResult === 'True') {
      const tails: string[] = [];
      for (const who of flippers) {
        const heads = g.coin();
        g.log(`${g.pn(who)} flips a coin: ${heads ? 'heads' : 'tails'}.`);
        emit(g, { type: 'FlippedCoin', player: who, extra: { heads } });
        if (!heads) tails.push(who);
      }
      ctx.scratch.flippedTails = tails;
      return;
    }
    if (p.FlipUntilYouLose === 'True') {
      // "flip a coin until you lose a flip. For each flip you won, ..." (WinSubAbility runs once, with Wins = the count)
      for (const who of flippers) {
        let wins = 0;
        for (let i = 0; i < 200; i++) {
          const won = flipWon(g, who, rigged);
          g.log(`${g.pn(who)} flips a coin and ${won ? 'wins' : 'loses'} the flip.`);
          emit(g, { type: 'FlippedCoin', player: who, extra: { won } });
          if (!won) break;
          wins++;
        }
        if (wins > 0 && p.WinSubAbility) {
          const saved = ctx.svars;
          ctx.svars = { ...saved, Wins: String(wins) };
          try { yield* run(p.WinSubAbility); } finally { ctx.svars = saved; }
        }
      }
      return;
    }
    // "Flip N coins. Draw a card for each flip you win, take 2 damage for each you lose" (Yusri): count first, then act once
    if (p.RememberNumber === 'Wins') {
      for (const who of flippers) {
        let wins = 0;
        for (let i = 0; i < times; i++) {
          const won = flipWon(g, who, rigged);
          g.log(`${g.pn(who)} flips a coin and ${won ? 'wins' : 'loses'} the flip.`);
          emit(g, { type: 'FlippedCoin', player: who, extra: { won } });
          if (won) wins++;
        }
        const saved = ctx.svars;
        ctx.svars = { ...saved, Wins: String(wins), Losses: String(times - wins) };
        ctx.scratch.rememberedNumber = wins;
        try { if (wins > 0) yield* run(p.WinSubAbility); if (wins < times) yield* run(p.LoseSubAbility); } finally { ctx.svars = saved; }
      }
      return;
    }
    for (const who of flippers) {
      for (let i = 0; i < times; i++) {
        let heads = rigged.has(who) || g.coin();
        if (!rigged.has(who) && queryStatic(g, 'FlipCoinDoubler', who)) {
          const other = g.coin();
          if (other !== heads) {
            // two coins, ignore one: the flipper picks which result stands
            const resp = yield { kind: 'chooseOption', purpose: 'other', player: who, sourceId: ctx.source?.id, prompt: `${ctx.sourceName}: you flipped heads and tails (Krark's Thumb) — keep which?`, options: [{ id: 'heads', label: 'Heads' }, { id: 'tails', label: 'Tails' }], min: 1, max: 1, cancellable: false };
            heads = resp.kind === 'options' ? resp.ids[0] === 'heads' : heads;
          }
          g.log(`${g.pn(who)} flips two coins (Krark's Thumb) and ignores one.`);
        }
        g.log(`${g.pn(who)} flips a coin: ${heads ? 'heads' : 'tails'}.`);
        if (p.NoCall === 'True') { emit(g, { type: 'FlippedCoin', player: who, extra: { heads } }); yield* run(heads ? p.HeadsSubAbility : p.TailsSubAbility); }
        else {
          // the call has no effect on the odds, so it is made by the engine: the flipper "wins" when the coin matches the call
          const call = rigged.has(who) ? heads : g.coin();
          emit(g, { type: 'FlippedCoin', player: who, extra: { heads, won: call === heads } });
          yield* run(call === heads ? p.WinSubAbility : p.LoseSubAbility);
        }
      }
    }
  },
});

// Recruit (Alchemy: Lord of the Rings): draw a card, then discard a card; if you discarded a nonland card, create a 1/1 white Human Soldier
registerEffect('Recruit', {
  handledParams: ['Defined'],
  *resolve(ctx, ab) {
    const g = ctx.g;
    for (const who of playersOf(ctx, ab, 'You') as PlayerId[]) {
      yield* drawCards(g, who, 1);
      const hand = g.inZone('hand', who);
      if (!hand.length) continue;
      const chosen = yield* chooseCards(ctx, who, hand, 1, 1, 'Recruit: discard a card');
      let nonland = false;
      for (const c of chosen) {
        const isLand = chars(g, c).types.includes('land');
        const moved = yield* moveObject(g, c.id, 'graveyard', { cause: 'discard' });
        if (moved) { emit(g, { type: 'Discarded', card: moved.id, oldId: c.id, player: who, cardLki: g.s.lki[c.id] }); emitDiscardedAll(g, who, [moved.id]); if (!isLand) nonland = true; }
      }
      g.log(`${g.pn(who)} recruits.`);
      if (nonland) {
        const td = g.db.tokens.get('w_1_1_human_soldier');
        if (td) yield* createToken(g, td.face, td.id, who, {});
      }
    }
  },
});

// Blight N (Lorwyn Eclipsed): put N -1/-1 counters on a creature you control (you choose it)
registerEffect('Blight', {
  handledParams: ['Defined', 'Num'],
  *resolve(ctx, ab) {
    const g = ctx.g;
    const n = num(ctx, ab, 'Num', 1);
    for (const who of playersOf(ctx, ab, 'You') as PlayerId[]) {
      const cands = g.battlefieldOf(who).filter((o) => chars(g, o).types.includes('creature'));
      if (!cands.length) continue;
      const [pick] = yield* chooseCards(ctx, who, cands, 1, 1, `Blight ${n}: choose a creature you control`);
      if (!pick) continue;
      yield* putCountersOn(ctx, { kind: 'object', id: pick.id }, 'M1M1', n);
      g.log(`${g.pn(who)} blights ${n}: ${g.r(pick)} gets ${n} -1/-1 counter${n === 1 ? '' : 's'}.`);
    }
  },
});

// "Then reorder your graveyard as you choose." (Fossil Find, Search for Survivors)
registerEffect('ReorderZone', {
  handledParams: ['Zone', 'Defined'],
  *resolve(ctx, ab) {
    const g = ctx.g;
    if (ab.params.Zone !== 'Graveyard') throw new EngineUnsupported('ReorderZone zone');
    for (const p of playersOf(ctx, ab, 'You')) {
      const cards = [...g.s.lists[p].graveyard];
      if (cards.length < 2) continue;
      const resp = yield { kind: 'arrange', player: p, prompt: `${ctx.sourceName}: put your graveyard in any order`, sourceId: ctx.source?.id, cards, piles: [{ id: 'graveyard', label: 'Graveyard', min: cards.length, max: cards.length, ordered: true }] };
      const order = resp.kind === 'arrange' ? resp.piles['graveyard'] ?? [] : [];
      if (order.length === cards.length && cards.every((c) => order.includes(c))) { g.s.lists[p].graveyard = [...order]; g.touch(); }
      g.log(`${g.pn(p)} reorders their graveyard.`);
    }
  },
});

// "Look at target player's hand, the top card of their library, and any face-down creatures they control." (Spy Network)
registerEffect('LookAt', {
  handledParams: ['Defined'],
  *resolve(ctx, ab) {
    const g = ctx.g;
    const cards = resolveDefined(ctx, ab.params.Defined ?? 'Self').objects.filter((o) => g.obj(o.id));
    if (!cards.length) return;
    g.s.revealed.push({ id: ++g.s.nextReveal, cards: cards.map((o) => o.id), by: cards[0].controller, to: [ctx.controller], reason: ctx.sourceName });
    g.log(`${g.pn(ctx.controller)} looks at ${cards.length} card${cards.length === 1 ? '' : 's'}.`);
  },
});

// Speed up or down (702.179). A speed can't be reduced below 1, and tops out at 4.
registerEffect('ChangeSpeed', {
  handledParams: ['Mode', 'Defined'],
  *resolve(ctx, ab) {
    const g = ctx.g;
    const up = ab.params.Mode !== 'Decrease';
    for (const p of playersOf(ctx, ab, 'You')) {
      const pl = g.player(p);
      const cur = pl.speed ?? 0;
      const next = up ? Math.min(4, cur + 1) : cur > 1 ? cur - 1 : cur;
      if (next === cur) continue;
      pl.speed = next;
      g.touch();
      g.log(`${g.pn(p)}'s speed is now ${next}.`);
    }
  },
});

// "You control target player during that player's next turn." (Mindslaver, Emrakul, Worst Fears; 723)
registerEffect('ControlPlayer', {
  handledParams: ['Defined', 'Controller', 'Combat'],
  *resolve(ctx, ab) {
    const g = ctx.g;
    const by = ab.params.Controller ? resolveDefined(ctx, ab.params.Controller).players[0] : ctx.controller;
    if (!by) return;
    for (const player of playersOf(ctx, ab, 'You')) {
      (g.s.controlNext ??= []).push({ player, by, ...(ab.params.Combat === 'True' ? { combat: true } : {}) });
      g.log(`${g.pn(by)} will control ${g.pn(player)} ${ab.params.Combat === 'True' ? "during that player's next combat phase" : "during that player's next turn"}.`);
    }
    g.touch();
  },
});

// "all unblocked creatures attacking you become blocked by CARDNAME" (Noble Ox): the same events as a declared block
registerEffect('Block', {
  handledParams: ['DefinedAttacker', 'DefinedBlocker'],
  *resolve(ctx, ab) {
    const g = ctx.g;
    const combat = g.s.combat;
    if (!combat?.blockersDeclared && !combat?.attackers.length) return;
    const blocker = resolveDefined(ctx, ab.params.DefinedBlocker ?? 'Self').objects.map((o) => g.obj(o.id)).find((o) => o?.zone === 'battlefield' && chars(g, o).types.includes('creature'));
    if (!blocker) return;
    const hit = resolveDefined(ctx, ab.params.DefinedAttacker).objects.map((o) => combat.attackers.find((a) => a.id === o.id)).filter((a) => !!a && !a.blocked);
    for (const a of hit) {
      if (!a) continue;
      a.blocked = true;
      a.blockedBy.push(blocker.id);
      (combat.blocks[blocker.id] ??= []).push(a.id);
      g.log(`${g.r(a.id)} is blocked by ${g.r(blocker)}.`, { kind: 'action' });
      emit(g, { type: 'AttackerBlocked', card: a.id, blockers: [...a.blockedBy], attackers: [a.id], defender: a.target.kind === 'player' ? a.target : { kind: 'player', id: a.defender } });
      emit(g, { type: 'Blocks', card: blocker.id, attackers: [a.id], blockers: [blocker.id] });
    }
    g.touch();
  },
});

registerReplacement('Explore', {
  handledParams: ['ActiveZones', 'ValidExplorer', 'ReplaceWith', 'Description'],
  applies(rc, ev) {
    const o = ev.card ? rc.g.obj(ev.card) : undefined;
    return !!o && matchesFilter(filterCtxFor(rc.g, rc.controller, rc.source, rc.svars), rc.repl.params.ValidExplorer ?? 'Creature', o);
  },
  *apply(rc, ev) {
    const sub = svarAbility(rc.svars, rc.repl.params.ReplaceWith);
    // "instead you scry 1, then that creature explores" (Twists and Turns): the explore itself still follows
    if (sub && sub.api !== 'Explore') {
      const { SubAbility: _then, ...params } = sub.params;
      yield* runChain(ctxForSource(rc.g, rc.source, rc.svars), { ...sub, params }, rc.repl.params.ReplaceWith);
      return { ev };
    }
    return { ev: { ...ev, amount: (ev.amount ?? 1) + Math.max(0, parseInt(sub?.params.Num ?? '2', 10) - 1) } };
  },
});
// applied by the Connive effect above
registerReplacement('Connive', { handledParams: ['ActiveZones', 'ValidCard', 'ReplaceWith', 'Description'], applies() { return false; }, *apply(_rc, ev) { return { ev }; } });
