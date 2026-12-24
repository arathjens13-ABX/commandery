import { registerEffect } from '../registry.js';
import { moveObject, simultaneous, destroyObject } from '../ops.js';
import { emit, emitDiscardedAll } from '../events.js';
import { playersOf, num, chooseCards } from './util.js';
import { matchesFilter, filterCtxFor } from '../filters.js';
import { resolveDefined } from '../defined.js';
import { queryStatic } from '../statics.js';

registerEffect('Sacrifice', {
  handledParams: ['SacValid', 'Amount', 'Defined', 'ValidTgts', 'SacMessage', 'RememberSacrificed', 'Optional', 'AnyNumber', 'ChangeNum', 'Destroy', 'StrictAmount', 'SacEachValid', 'Random'],
  aiKind: 'sacrifice',
  *resolve(ctx, ab) {
    const g = ctx.g;
    const valid = ab.params.SacValid ?? 'Self';
    const n = num(ctx, ab, 'Amount', 1);
    const doSac = function* (id: string, who: string) {
      const o = g.obj(id);
      if (!o || o.zone !== 'battlefield') return;
      if (queryStatic(g, 'CantSacrifice', o, { causeController: ctx.controller, triggered: !!ctx.trigger })) return;
      // "You destroy four lands you control" (Imperial Edict): the player chooses, but it is destruction, not sacrifice
      if (ab.params.Destroy === 'True') { yield* destroyObject(g, o, { causer: ctx.controller }); return; }
      const moved = yield* moveObject(g, id, 'graveyard', { cause: 'sacrifice' });
      emit(g, { type: 'Sacrificed', card: moved?.id, oldId: id, player: who, cardLki: g.s.lki[id] });
      g.log(`${g.pn(who)} sacrifices ${g.r(moved ?? id)}.`);
      if (ab.params.RememberSacrificed === 'True') ctx.remembered.push(moved?.id ?? id); // a sacrificed token has no graveyard object, but it still counts as sacrificed
    };
    if (valid === 'Self') { if (ctx.source) yield* doSac(ctx.source.id, ctx.source.controller); return; }
    if (valid === 'DelayTriggerRememberedLKI' || valid === 'Remembered') {
      for (const id of [...ctx.remembered]) { const o = g.obj(id); if (o) yield* doSac(id, o.controller); }
      return;
    }
    if (valid === 'Targeted') { for (const r of resolveDefined(ctx, 'Targeted').objects) yield* doSac(r.id, r.controller); return; }
    // 101.4: everyone chooses first (APNAP), then all the permanents are sacrificed at once (Innocent Blood with Blood Artist)
    const picks: Array<[string, string]> = [];
    for (const p of playersOf(ctx, ab, 'You')) {
      const fc = filterCtxFor(g, p, ctx.source, ctx.svars); fc.event = ctx.event;
      fc.x = ctx.x; fc.scratch = ctx.scratch;
      if (!fc.targets) fc.targets = ctx.targets;
      if (!fc.remembered) fc.remembered = ctx.remembered;
      // "sacrifices an artifact and a land" (Structural Collapse): one pick per kind
      for (const want of ab.params.SacEachValid === 'True' ? valid.split(' & ') : [valid]) {
        const cands = g.battlefieldOf(p).filter((o) => matchesFilter(fc, want, o) && !picks.some(([id]) => id === o.id) && !queryStatic(g, 'CantSacrifice', o, { causeController: ctx.controller, triggered: !!ctx.trigger }));
        // "sacrifice two Swamps": if you can't sacrifice both, you sacrifice none (Infernal Denizen)
        if (ab.params.StrictAmount === 'True' && cands.length < n) continue;
        // "chooses a permanent they control at random and sacrifices it" (Tyrant of Discord)
        if (ab.params.Random === 'True') {
          const pool = [...cands];
          for (let i = 0; i < n && pool.length; i++) picks.push([pool.splice(g.int(pool.length), 1)[0].id, p]);
          continue;
        }
        const chosen = yield* chooseCards(ctx, p, cands, ab.params.AnyNumber === 'True' ? 0 : Math.min(n, cands.length), Math.min(n, cands.length), ab.params.AnyNumber === 'True' ? `${ctx.sourceName}: choose any number to sacrifice` : `Choose ${n} permanent${n > 1 ? 's' : ''} to sacrifice`);
        for (const o of chosen) picks.push([o.id, p]);
      }
    }
    yield* simultaneous(g, function* () { for (const [id, p] of picks) yield* doSac(id, p); });
  },
});

// Balance-style effects (Balance, Magus of the Balance): each player keeps as many of the matching permanents (or hand cards) as the
// player with the fewest has, choosing which; the rest are sacrificed (or discarded).
registerEffect('Balance', {
  handledParams: ['Valid', 'Zone'],
  *resolve(ctx, ab) {
    const g = ctx.g;
    const inHand = ab.params.Zone === 'Hand';
    const players = g.alivePlayers().map((x) => x.id as string);
    const fc = filterCtxFor(g, ctx.controller, ctx.source ?? ctx.sourceLki?.obj, ctx.svars); fc.event = ctx.event;
    const pool = (p: string) => inHand ? g.inZone('hand', p as never) : g.battlefieldOf(p as never).filter((o) => matchesFilter(fc, ab.params.Valid ?? 'Permanent', o));
    const least = Math.min(...players.map((p) => pool(p).length));
    for (const p of players) {
      const have = pool(p);
      const excess = have.length - least;
      if (excess <= 0) continue;
      const what = inHand ? 'discard' : 'sacrifice';
      const picked = (yield* chooseCards({ ...ctx, controller: p } as never, p as never, have, excess, excess, `${ctx.sourceName}: choose ${excess} card${excess > 1 ? 's' : ''} to ${what}`)).slice(0, excess);
      const batch: (string | undefined)[] = [];
      for (const o of picked) {
        if (inHand) {
          const moved = yield* moveObject(g, o.id, 'graveyard', { cause: 'discard' });
          batch.push(moved?.id);
          emit(g, { type: 'Discarded', card: moved?.id, oldId: o.id, player: p, cardLki: g.s.lki[o.id] });
        } else {
          if (queryStatic(g, 'CantSacrifice', o, { causeController: ctx.controller, triggered: !!ctx.trigger })) continue;
          const moved = yield* moveObject(g, o.id, 'graveyard', { cause: 'sacrifice' });
          emit(g, { type: 'Sacrificed', card: moved?.id, oldId: o.id, player: p, cardLki: g.s.lki[o.id] });
        }
      }
      if (inHand) emitDiscardedAll(g, p as never, batch);
      if (picked.length) g.log(`${g.pn(p as never)} ${inHand ? 'discards' : 'sacrifices'} ${picked.map((o) => g.nameOf(o)).join(', ')}.`);
    }
  },
});
