// EndTurn (Time Stop, Sundial of the Infinite, Discontinuity; 724.1) and EndCombatPhase (Mandate of Peace):
// exile every spell and ability on the stack (this one too), then skip straight to the cleanup step / past combat.
import { registerEffect } from '../registry.js';

import { resolveDefined } from '../defined.js';
import { chars } from '../characteristics.js';
import { gainLifeOrInstead, loseLife, moveObject } from '../ops.js';
import { addEffect } from '../effectsUtil.js';
import type { Ctx } from '../registry.js';
import type { Gen } from '../util.js';

function* exileStack(ctx: Ctx): Gen<void> {
  const g = ctx.g;
  const items = [...g.s.stack];
  g.s.stack = [];
  for (const it of items) {
    if (it.kind !== 'spell') continue;
    const o = g.obj(it.id);
    if (o && o.zone === 'stack') yield* moveObject(g, o.id, 'exile', {});
  }
  // the resolving spell itself
  const self = ctx.source && g.obj(ctx.source.id);
  if (self && self.zone === 'stack') yield* moveObject(g, self.id, 'exile', {});
  g.s.pending = [];
  g.touch();
}

registerEffect('EndTurn', {
  handledParams: ['Defined', 'Optional'],
  *resolve(ctx, ab) {
    const g = ctx.g;
    // "The player whose turn it is may end the turn" (Sundial of the Infinite)
    if (ab.params.Optional === 'True') {
      const who = ab.params.Defined ? resolveDefined(ctx, ab.params.Defined).players[0] ?? ctx.controller : ctx.controller;
      const resp = yield { kind: 'chooseOption', purpose: 'other', player: who, sourceId: ctx.source?.id, prompt: `${ctx.sourceName}: end the turn?`, options: [{ id: 'yes', label: 'End the turn' }, { id: 'no', label: 'Don\'t' }], min: 1, max: 1, cancellable: false };
      if (!(resp.kind === 'options' && resp.ids[0] === 'yes')) return;
    }
    yield* exileStack(ctx);
    g.s.endTurnNow = true;
    g.log(`${ctx.sourceName} ends the turn.`, { kind: 'game' });
  },
});

registerEffect('EndCombatPhase', {
  handledParams: [],
  *resolve(ctx) {
    const g = ctx.g;
    if (!g.s.combat && !['beginCombat', 'declareAttackers', 'declareBlockers', 'firstStrikeDamage', 'combatDamage', 'endCombat'].includes(g.s.step)) return;
    yield* exileStack(ctx);
    g.s.endCombatNow = true;
    g.log(`${ctx.sourceName} ends the combat phase.`, { kind: 'game' });
  },
});

// ChooseDirection (Pramikon, Order of Succession, Aminatou): left (the next player in turn order) or right
registerEffect('ChooseDirection', {
  handledParams: [],
  *resolve(ctx) {
    const g = ctx.g;
    const resp = yield { kind: 'chooseOption', purpose: 'other', player: ctx.controller, sourceId: ctx.source?.id, prompt: `${ctx.sourceName}: choose a direction`, options: [{ id: 'left', label: 'Left (next in turn order)' }, { id: 'right', label: 'Right' }], min: 1, max: 1, cancellable: false };
    const dir: 'left' | 'right' = resp.kind === 'options' && resp.ids[0] === 'right' ? 'right' : 'left';
    const src = ctx.source && g.obj(ctx.source.id);
    if (src) src.chosen = { ...(src.chosen ?? {}), direction: dir };
    ctx.scratch.direction = dir;
    g.s.lastDirection = dir;
    g.log(`${g.pn(ctx.controller)} chooses ${dir}.`);
    g.touch();
  },
});

/** The next player after `p` in direction `dir` (left = turn order). */
export function nextInDirection(g: import('../core.js').G, p: string, dir: 'left' | 'right'): string {
  if ((dir === 'left') !== !!g.s.reversed) return g.nextPlayer(p);
  const order = g.apnap(p);
  return order[order.length - 1] ?? p;
}

// "Exchange target opponent's life total with CARDNAME's toughness" (Tree of Perdition, Tree of Redemption)
registerEffect('ExchangeLifeVariant', {
  handledParams: ['ValidTgts', 'Defined', 'Mode'],
  *resolve(ctx, ab) {
    const g = ctx.g;
    const src = ctx.source && g.obj(ctx.source.id);
    if (!src || src.zone !== 'battlefield') return;
    const pid = ab.params.ValidTgts ? ctx.targets.find((t) => t.kind === 'player')?.id : resolveDefined(ctx, ab.params.Defined ?? 'You').players[0];
    if (!pid || g.player(pid)?.status !== 'playing') return;
    const power = ab.params.Mode === 'Power';
    const c = chars(g, src);
    const stat = (power ? c.power : c.toughness) ?? 0;
    const life = g.player(pid).life;
    if (stat > life) yield* gainLifeOrInstead(g, pid, stat - life, src);
    else if (stat < life) loseLife(g, pid, life - stat, src);
    addEffect(g, { controller: ctx.controller, source: src.id, duration: 'forever', objs: [src.id], mods: power ? { setPower: life } : { setToughness: life } });
    g.log(`${g.pn(pid)}'s life total and ${g.r(src)}'s ${power ? 'power' : 'toughness'} are exchanged.`);
    g.touch();
  },
});

// "Exchange life totals with target opponent" (Axis of Mortality, Magus of the Mirror)
registerEffect('ExchangeLife', {
  handledParams: ['ValidTgts', 'Defined', 'Defined2', 'RememberOwnLoss', 'RememberDifference'],
  *resolve(ctx, ab) {
    const g = ctx.g;
    // "two target players exchange life totals" (Profane Transfusion)
    const picked = ctx.targets.flatMap((t) => (t.kind === 'player' ? [t.id] : []));
    const two = ab.params.TargetMax === '2' && !ab.params.Defined;
    if (two && picked.length < 2) return;
    const a = two ? picked[0] : ab.params.Defined ? resolveDefined(ctx, ab.params.Defined).players[0] : ctx.controller;
    const b = two ? picked[1] : ab.params.ValidTgts ? ctx.targets.find((t) => t.kind === 'player')?.id : ab.params.Defined2 ? resolveDefined(ctx, ab.params.Defined2).players[0] : undefined;
    if (!a || !b || a === b) return;
    const pa = g.player(a), pb = g.player(b);
    if (pa.status !== 'playing' || pb.status !== 'playing') return;
    const la = pa.life, lb = pb.life;
    if (la === lb) return;
    // each player gains or loses the difference (life gain/loss replacements and "can't" statics apply)
    if (lb > la) { yield* gainLifeOrInstead(g, a, lb - la, ctx.source); loseLife(g, b, lb - la, ctx.source); }
    else { yield* gainLifeOrInstead(g, b, la - lb, ctx.source); loseLife(g, a, la - lb, ctx.source); }
    // "draw a card for each 1 life you lost this way" (Mister Negative); "where X is the difference" (Profane Transfusion)
    if (ab.params.RememberOwnLoss === 'True') ctx.scratch.rememberedNumber = Math.max(0, la - g.player(a).life);
    if (ab.params.RememberDifference === 'True') ctx.scratch.rememberedNumber = Math.abs(la - lb);
    g.log(`${g.pn(a)} and ${g.pn(b)} exchange life totals.`);
    g.touch();
  },
});

// "Reverse the game's turn order." (Aeon Engine)
registerEffect('ReverseTurnOrder', {
  handledParams: [],
  *resolve(ctx) {
    ctx.g.s.reversed = !ctx.g.s.reversed;
    ctx.g.touch();
    ctx.g.log(`${ctx.sourceName}: the turn order is reversed.`);
  },
});

// "exchange its power and the power of target creature it's blocking until end of combat" (Serene Master)
registerEffect('ExchangePower', {
  handledParams: ['ValidTgts', 'Defined', 'TgtPrompt', 'Duration'],
  *resolve(ctx, ab) {
    const g = ctx.g;
    const mine = resolveDefined(ctx, ab.params.Defined ?? 'Self').objects[0];
    const theirs = ctx.targets.find((t) => t.kind === 'object');
    const a = mine ? g.obj(mine.id) : undefined, b = theirs ? g.obj(theirs.id) : undefined;
    if (!a || !b || a.zone !== 'battlefield' || b.zone !== 'battlefield') return;
    const pa = chars(g, a).power ?? 0, pb = chars(g, b).power ?? 0;
    const duration = ab.params.Duration === 'UntilEndOfCombat' ? 'endOfCombat' : 'forever';
    addEffect(g, { controller: ctx.controller, source: a.id, duration, objs: [a.id], mods: { setPower: pb } });
    addEffect(g, { controller: ctx.controller, source: a.id, duration, objs: [b.id], mods: { setPower: pa } });
    g.log(`${g.r(a)} and ${g.r(b)} exchange power.`);
  },
});
