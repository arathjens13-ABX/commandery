import { cardSays } from '../pickFate.js';
// Fact or Fiction, Steam Augury, Liliana of the Veil, Do or Die
import type { PlayerId, ObjectId, ScriptAbility } from '@commandery/shared';
import { registerEffect } from '../registry.js';
import type { Ctx } from '../registry.js';
import { svarAbility } from '../abilities.js';
import { resolveDefined } from '../defined.js';
import { EngineUnsupported, runChain } from '../resolve.js';
import { filterCtxOf, matchesFilter } from '../filters.js';
import { chooseCards, ensureUntargeted } from './util.js';
import type { GameObject } from '../state.js';

function* pickPlayer(ctx: Ctx, def: string | undefined, fallback: PlayerId): Gen<PlayerId> {
  const g = ctx.g;
  if (!def) return fallback;
  const r = resolveDefined(ctx, def);
  const cands = [...new Set(r.players)].filter((p) => g.player(p).status === 'playing');
  if (!cands.length) return fallback;
  if (cands.length === 1) return cands[0];
  const resp = yield { kind: 'chooseOption', purpose: 'player', player: ctx.controller, sourceId: ctx.source?.id, prompt: `${ctx.sourceName}: choose a player`, options: cands.map((id) => ({ id, label: g.pn(id) })), min: 1, max: 1, cancellable: false };
  return resp.kind === 'options' && cands.includes(resp.ids[0]) ? resp.ids[0] : cands[0];
}
type Gen<T> = import('../util.js').Gen<T>;

/** Fact or Fiction: what happens to the piles */
const pilesSay = (ctx: Ctx, ab: ScriptAbility): { rest: string } | undefined => {
  const rest = cardSays(ctx, ab, /\b(that|one|a|chosen|the other) piles?\b/i, 'other rest graveyard hand') ?? cardSays(ctx, ab, /\bpiles?\b/i, '');
  return rest ? { rest } : undefined;
};

registerEffect('TwoPiles', {
  handledParams: ['Defined', 'DefinedCards', 'Separator', 'Chooser', 'ChosenPile', 'UnchosenPile', 'Zone', 'ValidCards', 'FaceDown', 'RememberChosen', 'KeepRemembered', 'StackDescription', 'DefinedPiles'],
  *resolve(ctx, ab) {
    const g = ctx.g;
    const p = ab.params;
    if (p.LeftRightPile) throw new EngineUnsupported('TwoPiles variant');
    const owners = resolveDefined(ctx, p.Defined ?? 'You').players.filter((x) => g.player(x).status === 'playing');
    const owner = owners[0] ?? ctx.controller;
    // The Celestial Toymaker
    (g.s.turnInfo.tally ??= {})[`piled:${ctx.item?.id ?? ctx.source?.id}`] = 1;
    // Hostile Negotiations, Abstract Performance
    if (p.DefinedPiles) {
      const made = p.DefinedPiles.split(',').map((n) => resolveDefined(ctx, n.trim()).objects.map((o) => g.obj(o.id)!).filter(Boolean));
      if (made.length !== 2) throw new EngineUnsupported('TwoPiles variant');
      const who = yield* pickPlayer(ctx, p.Chooser, owner);
      const mine = who === ctx.controller;
      const text = (pile: GameObject[], n: number) => {
        const open = pile.filter((o) => mine || !o.faceDown);
        const hidden = pile.length - open.length;
        return `Pile ${n}: ${[...open.map((o) => g.def(o)?.faces[0]?.name ?? 'a card'), ...(hidden ? [`${hidden} face-down card${hidden === 1 ? '' : 's'}`] : [])].join(', ') || 'empty'}`;
      };
      const resp = yield { kind: 'chooseOption', purpose: 'other', player: who, sourceId: ctx.source?.id, prompt: `${ctx.sourceName}: choose a pile`, pick: pilesSay(ctx, ab), options: [{ id: '1', label: text(made[0], 1) }, { id: '2', label: text(made[1], 2) }], min: 1, max: 1, cancellable: false };
      const second = resp.kind === 'options' && resp.ids[0] === '2';
      g.log(`${g.pn(who)} chooses pile ${second ? 2 : 1}.`);
      yield* runPiles(ctx, p, made[second ? 1 : 0], made[second ? 0 : 1]);
      return;
    }
    let pool: GameObject[];
    if (p.DefinedCards) pool = resolveDefined(ctx, p.DefinedCards).objects.filter((o) => g.obj(o.id));
    else {
      const zone = (p.Zone ?? 'Battlefield').trim().toLowerCase() as GameObject['zone'];
      pool = zone === 'battlefield' ? g.battlefieldOf(owner) : g.inZone(zone).filter((o) => o.owner === owner);
      if (p.ValidCards) { const fc = filterCtxOf(ctx); pool = pool.filter((o) => matchesFilter(fc, p.ValidCards!, o)); }
    }
    pool = pool.map((o) => g.obj(o.id)!).filter(Boolean);
    const separator = yield* pickPlayer(ctx, p.Separator, owner);
    const chooser = yield* pickPlayer(ctx, p.Chooser, owner);
    const pile1 = pool.length ? yield* chooseCards(ctx, separator, pool, 0, pool.length, `${ctx.sourceName}: separate the cards into two piles (the cards you pick are ${p.FaceDown === 'One' ? 'the face-down pile' : 'pile 1'})`, 'other', undefined, false, pilesSay(ctx, ab)) : [];
    const set1 = new Set(pile1.map((o) => o.id));
    const pile2 = pool.filter((o) => !set1.has(o.id));
    const hidden = p.FaceDown === 'True';
    // Fortune's Favor, Sauron's Ransom
    const oneDown = p.FaceDown === 'One';
    const label = (pile: GameObject[], n: number) => (hidden || (oneDown && n === 1) ? `Pile ${n} (${pile.length} ${oneDown ? 'face-down ' : ''}card${pile.length === 1 ? '' : 's'})` : `Pile ${n}: ${pile.length ? pile.map((o) => g.r(o)).join(', ') : 'empty'}`);
    g.log(`${g.pn(separator)} separates the cards into two piles${hidden ? '' : `: ${oneDown ? `${pile1.length} face down` : pile1.map((o) => g.r(o)).join(', ') || 'nothing'} / ${pile2.map((o) => g.r(o)).join(', ') || 'nothing'}`}.`);
    const resp = yield { kind: 'chooseOption', purpose: 'other', player: chooser, sourceId: ctx.source?.id, prompt: `${ctx.sourceName}: choose a pile`, pick: pilesSay(ctx, ab), options: [{ id: '1', label: label(pile1, 1) }, { id: '2', label: label(pile2, 2) }], min: 1, max: 1, cancellable: false };
    const first = !(resp.kind === 'options' && resp.ids[0] === '2');
    const chosen = first ? pile1 : pile2;
    const other = first ? pile2 : pile1;
    g.log(`${g.pn(chooser)} chooses pile ${first ? 1 : 2}.`);
    yield* runPiles(ctx, p, chosen, other);
  },
});

function* runPiles(ctx: Ctx, p: Record<string, string>, chosen: GameObject[], other: GameObject[]): Gen<void> {
  const run = function* (name: string | undefined, pile: GameObject[]): Gen<void> {
    if (!name) return;
    const sub = svarAbility(ctx.svars, name);
    if (!sub) throw new EngineUnsupported(`TwoPiles missing ${name}`);
    ctx.remembered.length = 0;
    ctx.remembered.push(...pile.map((o) => o.id));
    ensureUntargeted(ctx, sub);
    // The Celestial Toymaker
    const zones = new Set(pile.map((o) => ctx.g.obj(o.id)?.zone).filter(Boolean));
    const at = [...zones][0];
    const moved = sub.api === 'ChangeZone' && sub.params.Defined === 'Remembered' && zones.size === 1 && at && sub.params.Origin === 'Library' && at === 'exile'
      ? { ...sub, params: { ...sub.params, Origin: 'Exile' } }
      : sub;
    yield* runChain(ctx, moved, name, ctx.targets);
  };
  const before: ObjectId[] = [...ctx.remembered];
  yield* run(p.ChosenPile, chosen);
  yield* run(p.UnchosenPile, other);
  ctx.remembered.length = 0;
  if (p.KeepRemembered === 'True') ctx.remembered.push(...before);
  if (p.RememberChosen === 'True') ctx.remembered.push(...chosen.map((o) => o.id));
}

// Whims of the Fates
registerEffect('MultiplePiles', {
  handledParams: ['Defined', 'Zone', 'ValidCards', 'RandomChosen', 'Piles', 'ChosenPile'],
  *resolve(ctx, ab) {
    const g = ctx.g;
    const p = ab.params;
    if (p.RandomChosen !== 'True') throw new EngineUnsupported('MultiplePiles variant');
    const n = Math.max(1, parseInt(p.Piles ?? '2', 10) || 2);
    const zone = (p.Zone ?? 'Battlefield').toLowerCase() as GameObject['zone'];
    const fc = filterCtxOf(ctx);
    const who = resolveDefined(ctx, p.Defined ?? 'You').players;
    const chosen: string[] = [];
    const made: { pl: string; piles: GameObject[][] }[] = [];
    for (const pl of g.apnap(g.s.activePlayer).filter((x) => who.includes(x))) {
      let left = (zone === 'battlefield' ? g.battlefieldOf(pl) : g.inZone(zone).filter((o) => o.owner === pl)).filter((o) => matchesFilter(fc, p.ValidCards ?? 'Card', o));
      const piles: GameObject[][] = [];
      for (let i = 1; i < n; i++) {
        const pile = left.length ? yield* chooseCards(ctx, pl, left, 0, left.length, `${ctx.sourceName}: choose the cards for pile ${i} of ${n}${i === n - 1 ? ' (the rest are the last pile)' : ''}`, 'other', undefined, false, pilesSay(ctx, ab)) : [];
        piles.push(pile);
        left = left.filter((o) => !pile.includes(o));
      }
      piles.push(left);
      made.push({ pl, piles });
    }
    for (const { pl, piles } of made) {
      const k = g.int(n);
      g.log(`${g.pn(pl)}'s pile ${k + 1} is chosen at random: ${piles[k].map((o) => g.r(o)).join(', ') || 'nothing'}.`);
      chosen.push(...piles[k].map((o) => o.id));
    }
    (g.s.turnInfo.tally ??= {})[`piled:${ctx.item?.id ?? ctx.source?.id}`] = 1;
    const sub = svarAbility(ctx.svars, p.ChosenPile);
    if (!sub || !chosen.length) return;
    const before = [...ctx.remembered];
    ctx.remembered.splice(0, ctx.remembered.length, ...chosen);
    try { yield* runChain(ctx, sub, p.ChosenPile!, ctx.targets); } finally { ctx.remembered.splice(0, ctx.remembered.length, ...before); }
  },
});
