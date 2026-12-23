// Hardening batch 159.
import { describe, it, expect } from 'vitest';
import type { PlayerId, ObjectId } from '@commandery/shared';
import type { GameImpl } from '../src/game.js';
import { botRespond } from '../src/bot.js';
import { chars } from '../src/characteristics.js';
import { canTargetPlayer } from '../src/targeting.js';
import { hasProtectionFrom, moveObject, drawCards, removeCounters } from '../src/ops.js';
import { createCardObject, dealDamage, loseLife, tapObject, destroyObject } from '../src/ops.js';
import { evalNum, ctxForSource } from '../src/values.js';
import { getEffect } from '../src/registry.js';
import { buildView } from '../src/view.js';
import { performSBA } from '../src/sba.js';
import { queryStatic } from '../src/statics.js';
import { matchesFilter, filterCtxFor } from '../src/filters.js';
import { announceTargets } from '../src/targeting.js';
import { emptyPools } from '../src/turn.js';
import { goaders, canBlock } from '../src/combat.js';
import { pend, respond, drive, nameOf, namesIn, stopAt } from './helpers.js';
import { setup, c } from './boardSetup.js';
import { advanceToTurn, combat } from './helpers.js';
import { cleanupEffects } from '../src/priority.js';
const find = (game: GameImpl, name: string, pid?: PlayerId) => game.g.s.battlefield.find((id) => game.g.s.objects[id].cardId === c(name).id && (!pid || game.g.s.objects[id].controller === pid)) as ObjectId;
type Answer = (d: ReturnType<typeof pend>['decision'], gm: GameImpl) => unknown;
function act(game: GameImpl, pick: (a: { type: string; card?: string; label: string }) => boolean, answer?: Answer) {
  const d = pend(game).decision;
  if (d.kind !== 'priority') throw new Error('not priority');
  const a = d.actions.find((x) => pick(x as never));
  if (!a) throw new Error('no such action; have ' + d.actions.map((x) => x.label).join(' | '));
  respond(game, { kind: 'action', actionId: a.id });
  drive(game, (p, gm) => {
    const st = gm.g.s;
    if (p.decision.kind === 'priority' && st.stack.length === 0 && st.pending.length === 0) return 'stop';
    if (p.decision.kind === 'payMana') return { kind: 'payMana', auto: true };
    const r = answer?.(p.decision, gm);
    if (r) return r as never;
    if (p.decision.kind === 'priority') return undefined;
    return botRespond(gm, p.player as PlayerId);
  });
}
const castName = (game: GameImpl, name: string, answer?: Answer) => act(game, (a) => a.type === 'cast' && !!a.card && nameOf(game, a.card as ObjectId) === name, answer);
const activate = (game: GameImpl, id: ObjectId, answer?: Answer) => act(game, (a) => a.type === 'activate' && a.card === id, answer);
const targetIs = (want: { kind: 'object' | 'player'; id: string }): Answer => (d) => {
  if (d.kind !== 'chooseTargets') return undefined;
  const out: Record<string, { kind: 'object' | 'player'; id: string }[]> = {};
  for (const sp of d.specs) out[sp.id] = sp.legal.filter((t) => t.kind === want.kind && t.id === want.id).slice(0, 1);
  return { kind: 'targets', targets: out };
};
const both = (...fs: Answer[]): Answer => (d, gm) => { for (const f of fs) { const r = f(d, gm); if (r) return r; } return undefined; };
const pickOpt = (want: RegExp): Answer => (d) => {
  if (d.kind !== 'chooseOption') return undefined;
  const o = d.options.find((x) => want.test(x.label));
  return o ? { kind: 'options', ids: [o.id] } : undefined;
};
/** Play on (bots answer everything, no attacks unless `attack`) until `stop` says so. */
function playUntil(game: GameImpl, stop: (gm: GameImpl) => boolean, attack?: (gm: GameImpl, pid: PlayerId) => { attacker: ObjectId; target: { kind: 'player'; id: string } }[], answer?: Answer) {
  drive(game, (p, gm) => {
    if (p.decision.kind === 'priority' && stop(gm)) return 'stop';
    const r = answer?.(p.decision, gm);
    if (r) return r as never;
    if (p.decision.kind === 'declareAttackers') return { kind: 'attackers', attacks: attack?.(gm, p.player as PlayerId) ?? [] };
    if (p.decision.kind === 'declareBlockers') return { kind: 'blockers', blocks: [] };
    return botRespond(gm, p.player as PlayerId) as never;
  });
}
import { addMana } from './helpers.js';
import { becomeMonarch } from '../src/ops.js';
import { canActivate, activatedAbilities } from '../src/cast.js';
import { parseCosts, costCandidates, canPayParts } from '../src/costs.js';
const life = (game: GameImpl, pid: PlayerId) => game.g.player(pid).life;
const named = (game: GameImpl, pid: PlayerId, name: string) => game.g.s.battlefield.filter((id) => game.g.s.objects[id].controller === pid && nameOf(game, id as ObjectId) === name);
const ready = (game: GameImpl, id: ObjectId) => { game.g.s.objects[id].sick = false; game.g.touch(); game.refreshPending(); return id; };
const put = (game: GameImpl, pid: PlayerId, name: string, zone: 'battlefield' | 'hand' | 'graveyard' | 'library' = 'battlefield') => { const o = createCardObject(game.g, c(name).id, pid, zone); o.sick = false; o.ctrlTs = 0; game.g.touch(); game.refreshPending(); return o.id as ObjectId; };
const yes: Answer = (d) => d.kind === 'chooseOption' && d.options.some((o) => /^(yes|pay)$/i.test(o.id)) ? { kind: 'options', ids: [d.options.find((o) => /^(yes|pay)$/i.test(o.id))!.id] } : undefined;
/** Attack `opp` with `ids` this turn and play on until my turn ends. */
function attackWith(game: GameImpl, me: PlayerId, opp: PlayerId, ids: ObjectId[], answer?: Answer) {
  let done = false;
  playUntil(game, (gm) => gm.g.s.activePlayer !== me, (gm, pid) => { if (pid !== me || done) return []; done = true; return ids.map((a) => ({ attacker: a, target: { kind: 'player' as const, id: opp } })); }, answer);
}
const actions = (game: GameImpl) => { const d = pend(game).decision; return d.kind === 'priority' ? d.actions : []; };
const logHas = (game: GameImpl, re: RegExp) => game.g.s.log.some((l) => re.test(l.text));
const dump = (game: GameImpl, n = 20) => require('fs').writeFileSync('/tmp/ur-dbg.txt', JSON.stringify(game.g.s.log.slice(-n).map((l) => l.text), null, 1));

const castFree = (game: GameImpl, me: PlayerId, name: string, answer?: Answer) => { const id = put(game, me, name, 'hand'); void id; addMana(game, me, { W: 3, U: 3, B: 3, R: 3, G: 3, C: 6 }); game.refreshPending(); castName(game, name, answer); };
const tokens = (game: GameImpl, pid: PlayerId) => game.g.s.battlefield.filter((id) => game.g.s.objects[id].isToken && game.g.s.objects[id].controller === pid);
const objOf = (game: GameImpl, id: ObjectId) => game.g.s.objects[id];
const sba = (game: GameImpl) => { const gen = performSBA(game.g); let r = gen.next(); while (!r.done) r = gen.next(undefined as never); };
const run = (game: GameImpl, me: PlayerId, src: ObjectId | undefined, api: string, params: Record<string, string>, svars: Record<string, string> = {}) => {
  const ctx = { g: game.g, controller: me, source: src ? objOf(game, src) : undefined, sourceName: 'test', svars, targets: [], allTargets: {}, x: 0, remembered: [], imprinted: [], abKey: '', scratch: {}, depth: 0 } as never;
  const gen = getEffect(api)!.resolve(ctx, { kind: 'DB', api, params, raw: '' });
  let r = gen.next();
  while (!r.done) { const d = r.value as { kind: string; from?: string[]; options?: { id: string }[] }; r = gen.next((d.kind === 'chooseCards' ? { kind: 'cards', cards: d.from } : d.kind === 'chooseOption' ? { kind: 'options', ids: [d.options![0].id] } : undefined) as never); }
  return ctx as { remembered: string[]; scratch: Record<string, unknown> };
};
const tapObjectDirect = (game: GameImpl, id: ObjectId, untapFirst: boolean, attacker = false) => { const o = objOf(game, id); if (untapFirst || o.tapped) o.tapped = false; tapObject(game.g, o, true, { attacker }); game.g.touch(); game.refreshPending(); };

const cnt = (game: GameImpl, id: ObjectId) => game.g.s.objects[id]?.counters?.P1P1 ?? 0;
function castBeast(opts: { board: string[]; yes: boolean }) {
  const { game, me } = setup(['Forest', 'Forest', ...opts.board], ['Beast Mode']);
  for (const n of opts.board) ready(game, find(game, n, me));
  const target = find(game, opts.board[0] ?? 'Forest', me);
  const alt = actions(game).find((a) => a.type === 'cast' && /beast mode/i.test(a.label));
  expect(!!alt).toBe(true);
  respond(game, { kind: 'action', actionId: (alt as { id: string }).id });
  let asked = false;
  drive(game, (p, gm) => {
    const d = p.decision as { kind: string; purpose?: string; prompt?: string; options?: { id: string }[]; from?: string[]; targets?: string[] };
    if (d.kind === 'chooseOption' && /Teamwork/.test(d.prompt ?? '')) { asked = true; return { kind: 'options', ids: [opts.yes ? 'yes' : 'no'] }; }
    if (d.kind === 'chooseCards' && /Tap any number/.test(d.prompt ?? '')) return { kind: 'cards', cards: [d.from![0]] };
    if (d.kind === 'payMana') return { kind: 'payMana', auto: true };
    if (d.kind === 'priority' && gm.g.s.stack.length === 0 && gm.g.s.pending.length === 0) return 'stop';
    if (d.kind === 'priority') return undefined;
    return botRespond(gm, p.player as PlayerId);
  });
  return { game, me, target, asked };
}
const settleNow = (game: GameImpl) => drive(game, (p, gm) => { if (p.decision.kind === 'priority' && gm.g.s.stack.length === 0 && gm.g.s.pending.length === 0) return 'stop'; if (p.decision.kind === 'priority') return undefined; return botRespond(gm, p.player as PlayerId); });

describe('Defilers: pay life, the spell costs less', () => {
  const run159 = (lands: number, yes: boolean) => {
    const { game, me } = setup(['Defiler of Dreams', ...Array<string>(lands).fill('Island')], ['Wind Drake']);
    const life = game.g.player(me).life;
    const can = actions(game).some((a) => a.type === 'cast' && !!a.card && nameOf(game, a.card as ObjectId) === 'Wind Drake');
    if (!can) return { can };
    castName(game, 'Wind Drake', ((d: { kind: string; prompt?: string }) => (d.kind === 'chooseOption' && /Defiler/.test(d.prompt ?? '') ? { kind: 'options', ids: [yes ? 'yes' : 'no'] } : undefined)) as never);
    settleNow(game);
    return { can, paid: life - game.g.player(me).life, untapped: game.g.s.battlefield.filter((i) => nameOf(game, i) === 'Island' && !game.g.s.objects[i].tapped).length, in: game.g.s.battlefield.some((i) => nameOf(game, i) === 'Wind Drake') };
  };
  it('pays 2 life for one less blue', () => { expect(run159(3, true)).toEqual({ can: true, paid: 2, untapped: 1, in: true }); });
  it('or not', () => { expect(run159(3, false)).toEqual({ can: true, paid: 0, untapped: 0, in: true }); });
  it('is offered when only the reduced cost is affordable', () => {
    expect(run159(2, true)).toEqual({ can: true, paid: 2, untapped: 0, in: true });
    expect(run159(1, true)).toEqual({ can: false });
  });
});

describe('crewing', () => {
  it('a pilot counts 2 more when crewing', () => {
    const offered = (pilot: string) => {
      const { game, me } = setup([pilot, 'Aradara Express'], []);
      const v = find(game, 'Aradara Express', me);
      return actions(game).some((a) => a.type === 'activate' && a.card === v);
    };
    expect(offered('Deathless Pilot')).toBe(true);
    expect(offered('Grizzly Bears')).toBe(false);
  });
  it('Gearshift Ace gives the Vehicle first strike', () => {
    const { game, me } = setup(['Gearshift Ace', 'Sky Skiff'], []);
    const skiff = find(game, 'Sky Skiff', me);
    activate(game, skiff);
    settleNow(game);
    expect(chars(game.g, game.g.s.objects[skiff]).types).toContain('creature');
    expect(chars(game.g, game.g.s.objects[skiff]).keywords).toContain('First Strike');
  });
});

describe('extra turn with a catch', () => {
  it('Final Fortune: an extra turn, and you lose at its end step', () => {
    const { game, me } = setup(['Mountain', 'Mountain', 'Forest'], ['Final Fortune']);
    const turn = game.g.s.turn;
    castName(game, 'Final Fortune');
    let extra = 0;
    drive(game, (p, gm) => {
      if (gm.g.s.turn === turn + 1) extra = gm.g.s.activePlayer === me ? 1 : -1;
      if (gm.g.s.status === 'finished' || gm.g.player(me).status !== 'playing' || gm.g.s.turn > turn + 1) return 'stop';
      return p.decision.kind === 'priority' ? undefined : botRespond(gm, p.player as PlayerId);
    });
    expect(extra).toBe(1);
    expect(game.g.player(me).status).not.toBe('playing');
  });
});

describe('top of library and flash permissions', () => {
  const top = (game: GameImpl, me: PlayerId, name: string) => { createCardObject(game.g, c(name).id, me, 'library'); game.g.touch(); game.refreshPending(); };
  it('Vampire Nocturnus is bigger only while the top card is black', () => {
    const { game, me } = setup(['Vampire Nocturnus'], []);
    const v = game.g.s.battlefield.find((i) => nameOf(game, i) === 'Vampire Nocturnus')!;
    top(game, me, 'Grizzly Bears');
    expect(chars(game.g, game.g.s.objects[v]).power).toBe(3);
    top(game, me, 'Hypnotic Specter');
    expect(chars(game.g, game.g.s.objects[v]).power).toBe(5);
    expect(chars(game.g, game.g.s.objects[v]).keywords).toContain('Flying');
  });
  it('Elsha: a sorcery on top of the library can be cast while a spell is on the stack', () => {
    const offered = (withElsha: boolean) => {
      const { game, me } = setup([...(withElsha ? ['Elsha of the Infinite'] : []), 'Island', 'Island', 'Island', 'Mountain'], ['Lightning Bolt']);
      top(game, me, 'Divination');
      castName(game, 'Lightning Bolt');
      return actions(game).some((a) => a.type === 'cast' && !!a.card && nameOf(game, a.card as ObjectId) === 'Divination');
    };
    expect(offered(true)).toBe(true);
    expect(offered(false)).toBe(false);
  });
  it('a curse fetched "attached to" a player arrives attached', () => {
    const { game, me, opp } = setup(['Bitterheart Witch'], [], [], ['Curse of Exhaustion']);
    const ctx = run(game, me, game.g.s.battlefield[0], 'ChangeZone', { Origin: 'Library', Destination: 'Battlefield', ChangeType: 'Card.Curse', ChangeNum: '1', AttachedToPlayer: 'Opponent' });
    void ctx;
    const curse = game.g.s.battlefield.find((i) => nameOf(game, i) === 'Curse of Exhaustion')!;
    expect(game.g.s.objects[curse].attachedTo).toBe(opp);
  });
});

describe('pawprint modes', () => {
  it('Season of Loss: only modes that still fit are offered', () => {
    const { game, me } = setup(['Swamp', 'Swamp', 'Swamp', 'Swamp', 'Swamp'], ['Season of Loss']);
    const seen: number[] = [];
    let n = 0;
    castName(game, 'Season of Loss', ((d: { kind: string; purpose?: string; options?: { id: string }[] }) => {
      if (d.kind !== 'chooseOption' || d.purpose !== 'mode') return undefined;
      seen.push(d.options!.filter((o) => o.id).length);
      return { kind: 'options', ids: [n++ === 0 ? 'DBLoseLife' : 'DBDraw'] };
    }) as never);
    settleNow(game);
    expect(seen).toEqual([3, 2]); // 3 spent: only 1- and 2-pawprint modes remain, then nothing
    expect(game.g.s.lists[me].graveyard.length).toBeGreaterThan(0);
  });
});
