// Hardening batch 40: DestAltSVar, DamagePreventedOnce, CounterPlayerAddedAll.
import { describe, it, expect } from 'vitest';
import type { PlayerId, ObjectId } from '@commandery/shared';
import type { GameImpl } from '../src/game.js';
import { botRespond } from '../src/bot.js';
import { chars } from '../src/characteristics.js';
import { createCardObject, dealDamage } from '../src/ops.js';
import { evalNum } from '../src/values.js';
import { getEffect } from '../src/registry.js';
import { buildView } from '../src/view.js';
import { performSBA } from '../src/sba.js';
import { queryStatic } from '../src/statics.js';
import { matchesFilter, filterCtxFor } from '../src/filters.js';
import { announceTargets } from '../src/targeting.js';
import { pend, respond, drive, nameOf, namesIn, stopAt } from './helpers.js';
import { setup, c } from './boardSetup.js';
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

describe('batch 40', () => {
  it('Emeria Shepherd: a Plains lets the card return to the battlefield instead', () => {
    const { game, me } = setup(['Emeria Shepherd'], ['Plains']);
    put(game, me, 'Grizzly Bears', 'graveyard');
    act(game, (a) => !!a.card && nameOf(game, a.card as ObjectId) === 'Plains', both(yes, pickOpt(/battlefield/i)));
    expect(named(game, me, 'Grizzly Bears').length).toBe(1);
  });
  it('Emeria Shepherd: any other land only returns it to hand', () => {
    const { game, me } = setup(['Emeria Shepherd'], ['Forest']);
    put(game, me, 'Grizzly Bears', 'graveyard');
    act(game, (a) => !!a.card && nameOf(game, a.card as ObjectId) === 'Forest', both(yes, pickOpt(/battlefield/i)));
    expect(named(game, me, 'Grizzly Bears').length).toBe(0);
    expect(namesIn(game, 'hand', me)).toContain('Grizzly Bears');
  });
  it('Selfless Squire gets counters for prevented damage', () => {
    const { game, me, opp } = setup([], []);
    castFree(game, me, 'Selfless Squire');
    const sq = named(game, me, 'Selfless Squire')[0] as ObjectId;
    const src = put(game, opp, 'Grizzly Bears');
    const d = dealDamage(game.g, objOf(game, src), { kind: 'player', id: me }, 3);
    while (!d.next().done) { /* no decisions */ }
    game.refreshPending();
    playUntil(game, (gm) => gm.g.s.stack.length === 0 && gm.g.s.pending.length === 0);
    expect(objOf(game, sq).counters.P1P1 ?? 0).toBe(3);
  });
  it('Generous Patron draws when you put counters on a creature you don\'t control', () => {
    const { game, me, opp } = setup(['Generous Patron'], [], ['Grizzly Bears']);
    const bear = named(game, opp, 'Grizzly Bears')[0] as ObjectId;
    const h0 = namesIn(game, 'hand', me).length;
    castFree(game, me, 'Battlegrowth', targetIs({ kind: 'object', id: bear }));
    expect(objOf(game, bear).counters.P1P1).toBe(1);
    expect(namesIn(game, 'hand', me).length).toBe(h0 + 1);
  });
  it('Serra Paragon: only its controller casts from the graveyard, and only those spells gain the exile trigger', () => {
    const { game, me, opp } = setup(['Serra Paragon', 'Forest', 'Forest', 'Forest'], ['Llanowar Elves']);
    put(game, me, 'Grizzly Bears', 'graveyard');
    put(game, opp, 'Grizzly Bears', 'graveyard');
    // a spell from hand doesn't gain it
    castName(game, 'Llanowar Elves');
    const elves = named(game, me, 'Llanowar Elves')[0] as ObjectId;
    expect(chars(game.g, objOf(game, elves)).triggers.length).toBe(0);
    // the opponent's graveyard card isn't offered to me, mine is
    const offered = actions(game).filter((a) => a.type === 'cast' && /Grizzly Bears/.test(a.label));
    expect(offered.length).toBe(1);
    expect(objOf(game, offered[0].card as ObjectId).owner).toBe(me);
    castName(game, 'Grizzly Bears');
    const bear = named(game, me, 'Grizzly Bears')[0] as ObjectId;
    expect(chars(game.g, objOf(game, bear)).triggers.length).toBe(1);
    void opp;
  });
});
