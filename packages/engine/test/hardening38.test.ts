// Hardening batch 38: Cloak, AttackRestrict, CantHaveKeyword, enters untapped, curses, LosesGame, SetCreatureTypes, CantBeCast Phases, MayPlaySource, Time travel.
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
import { eliminate } from '../src/sba.js';
const objOf = (game: GameImpl, id: ObjectId) => game.g.s.objects[id];
const kw = (game: GameImpl, id: ObjectId) => chars(game.g, objOf(game, id)).keywords;

describe('batch 38', () => {
  it('Cloak (Ransom Note): a face-down 2/2 with ward 2', () => {
    const { game, me } = setup([], [], [], ['Grizzly Bears']);
    const r = put(game, me, 'Ransom Note');
    addMana(game, me, { C: 2 }); game.refreshPending();
    activate(game, r, pickOpt(/Cloak/i));
    const fd = game.g.s.battlefield.map((id) => objOf(game, id as ObjectId)).find((o) => o.faceDown && o.controller === me)!;
    expect(fd).toBeTruthy();
    expect(fd.cloaked).toBe(true);
    const c = chars(game.g, fd);
    expect([c.power, c.toughness]).toEqual([2, 2]);
    expect(c.keywords).toContain('Ward:2');
  });
  it('Crawlspace: no more than two creatures can attack its controller', () => {
    const { game, me, opp } = setup([], [], ['Crawlspace']);
    const ids = ['Grizzly Bears', 'Grizzly Bears', 'Grizzly Bears'].map((n) => put(game, me, n));
    const before = life(game, opp);
    attackWith(game, me, opp, ids);
    expect(before - life(game, opp)).toBe(4);
    expect(logHas(game, /no more than 2 attackers/)).toBe(true);
  });
  it('Arcane Lighthouse: opponents\' creatures lose hexproof and can\'t gain it', () => {
    const { game, me, opp } = setup([], [], ['Gladecover Scout']);
    const scout = named(game, opp, 'Gladecover Scout')[0] as ObjectId;
    expect(kw(game, scout)).toContain('Hexproof');
    const l = put(game, me, 'Arcane Lighthouse');
    addMana(game, me, { C: 1 }); game.refreshPending();
    act(game, (a) => a.type === 'activate' && a.card === l && !(a as { isManaAbility?: boolean }).isManaAbility);
    expect(kw(game, scout)).not.toContain('Hexproof');
    // a hexproof grant that starts later still doesn't stick
    put(game, opp, 'Asceticism');
    expect(kw(game, scout)).not.toContain('Hexproof');
  });
  it('Archelos-style "enters untapped" beats "enters tapped" (Gond Gate + a Guildgate)', () => {
    const { game, me } = setup(['Gond Gate'], ['Azorius Guildgate']);
    act(game, (a) => !!a.card && nameOf(game, a.card as ObjectId) === 'Azorius Guildgate');
    expect(objOf(game, named(game, me, 'Azorius Guildgate')[0] as ObjectId).tapped).toBe(false);
  });
  it('Curse of Conformity makes the enchanted player\'s creatures 3/3', () => {
    const { game, me, opp } = setup([], [], ['Grizzly Bears']);
    const curse = put(game, me, 'Curse of Conformity');
    objOf(game, curse).attachedTo = opp; game.g.touch();
    const bear = named(game, opp, 'Grizzly Bears')[0] as ObjectId;
    const c = chars(game.g, objOf(game, bear));
    expect([c.power, c.toughness]).toEqual([3, 3]);
  });
  it('Blood Tyrant gets five +1/+1 counters when a player loses', () => {
    const { game, me } = setup([], [], [], [], 3);
    const t = put(game, me, 'Blood Tyrant');
    eliminate(game.g, ['p3' as PlayerId], 'lost', 'test');
    playUntil(game, (gm) => gm.g.s.stack.length === 0 && gm.g.s.pending.length === 0);
    expect(objOf(game, t).counters.P1P1 ?? 0).toBe(5);
  });
  it('God-Pharaoh\'s Gift makes a 4/4 black Zombie copy', () => {
    const { game, me } = setup([], []);
    put(game, me, 'Grizzly Bears', 'graveyard');
    put(game, me, "God-Pharaoh's Gift");
    playUntil(game, (gm) => gm.g.s.step === 'declareAttackers' || tokens(gm, me).length > 0, undefined, yes);
    const tok = tokens(game, me).map((id) => objOf(game, id as ObjectId))[0]!;
    const c = chars(game.g, tok);
    expect(c.subtypes).toEqual(['Zombie']);
    expect([c.power, c.toughness]).toEqual([4, 4]);
    expect(c.colors).toEqual(['B']);
  });
  it('Basandra stops spells during combat only', () => {
    const { game, me } = setup(['Basandra, Battle Seraph'], []);
    const bolt = put(game, me, 'Lightning Bolt', 'hand');
    expect(queryStatic(game.g, 'CantBeCast', objOf(game, bolt), { player: me })).toBe(false);
    game.g.s.step = 'declareAttackers';
    expect(queryStatic(game.g, 'CantBeCast', objOf(game, bolt), { player: me })).toBe(true);
  });
  it('Edgar: an artifact cast from the graveyard with his permission enters tapped', () => {
    const { game, me } = setup(['Edgar, Master Machinist'], []);
    put(game, me, 'Ornithopter', 'graveyard');
    castName(game, 'Ornithopter');
    const o = named(game, me, 'Ornithopter')[0] as ObjectId;
    expect(o).toBeTruthy();
    expect(objOf(game, o).cast?.via).toBe(named(game, me, 'Edgar, Master Machinist')[0]);
    expect(objOf(game, o).tapped).toBe(true);
  });
  it('Time travel removes a time counter from a suspended card and casts it at zero', () => {
    const { game, me } = setup([], []);
    const s = put(game, me, 'Rift Bolt', 'exile');
    objOf(game, s).suspended = true; objOf(game, s).counters.TIME = 1;
    castFree(game, me, 'Wibbly-wobbly, Timey-wimey', pickOpt(/Remove one/));
    expect(logHas(game, /removes a time counter/)).toBe(true);
    expect(objOf(game, s)?.zone).not.toBe('exile');
  });
});
