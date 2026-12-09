// `TwoPiles` (Fact or Fiction, Steam Augury, Liliana of the Veil -7, Do or Die ...): one player separates cards into two
// piles, another picks one. ChosenPile$ runs with Remembered = the chosen pile, UnchosenPile$ with the other pile.
import type { PlayerId, ObjectId } from '@commandery/shared';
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
  // "an opponent": the controller picks which one
  const resp = yield { kind: 'chooseOption', purpose: 'player', player: ctx.controller, sourceId: ctx.source?.id, prompt: `${ctx.sourceName}: choose a player`, options: cands.map((id) => ({ id, label: g.pn(id) })), min: 1, max: 1, cancellable: false };
  return resp.kind === 'options' && cands.includes(resp.ids[0]) ? resp.ids[0] : cands[0];
}
type Gen<T> = import('../util.js').Gen<T>;

registerEffect('TwoPiles', {
  handledParams: ['Defined', 'DefinedCards', 'Separator', 'Chooser', 'ChosenPile', 'UnchosenPile', 'Zone', 'ValidCards', 'FaceDown', 'RememberChosen', 'KeepRemembered', 'StackDescription'],
  *resolve(ctx, ab) {
    const g = ctx.g;
    const p = ab.params;
    if (p.DefinedPiles || p.LeftRightPile) throw new EngineUnsupported('TwoPiles variant');
    const owners = resolveDefined(ctx, p.Defined ?? 'You').players.filter((x) => g.player(x).status === 'playing');
    const owner = owners[0] ?? ctx.controller;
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
    const pile1 = pool.length ? yield* chooseCards(ctx, separator, pool, 0, pool.length, `${ctx.sourceName}: separate the cards into two piles (the cards you pick are pile 1)`) : [];
    const set1 = new Set(pile1.map((o) => o.id));
    const pile2 = pool.filter((o) => !set1.has(o.id));
    const hidden = p.FaceDown === 'True';
    const label = (pile: GameObject[], n: number) => (hidden ? `Pile ${n} (${pile.length} card${pile.length === 1 ? '' : 's'})` : `Pile ${n}: ${pile.length ? pile.map((o) => g.r(o)).join(', ') : 'empty'}`);
    g.log(`${g.pn(separator)} separates the cards into two piles${hidden ? '' : `: ${pile1.map((o) => g.r(o)).join(', ') || 'nothing'} / ${pile2.map((o) => g.r(o)).join(', ') || 'nothing'}`}.`);
    const resp = yield { kind: 'chooseOption', purpose: 'other', player: chooser, sourceId: ctx.source?.id, prompt: `${ctx.sourceName}: choose a pile`, options: [{ id: '1', label: label(pile1, 1) }, { id: '2', label: label(pile2, 2) }], min: 1, max: 1, cancellable: false };
    const first = !(resp.kind === 'options' && resp.ids[0] === '2');
    const chosen = first ? pile1 : pile2;
    const other = first ? pile2 : pile1;
    g.log(`${g.pn(chooser)} chooses pile ${first ? 1 : 2}.`);
    const run = function* (name: string | undefined, pile: GameObject[]): Gen<void> {
      if (!name) return;
      const sub = svarAbility(ctx.svars, name);
      if (!sub) throw new EngineUnsupported(`TwoPiles missing ${name}`);
      ctx.remembered.length = 0;
      ctx.remembered.push(...pile.map((o) => o.id));
      ensureUntargeted(ctx, sub);
      yield* runChain(ctx, sub, name, ctx.targets);
    };
    const before: ObjectId[] = [...ctx.remembered];
    yield* run(p.ChosenPile, chosen);
    yield* run(p.UnchosenPile, other);
    ctx.remembered.length = 0;
    if (p.KeepRemembered === 'True') ctx.remembered.push(...before);
    if (p.RememberChosen === 'True') ctx.remembered.push(...chosen.map((o) => o.id));
  },
});
