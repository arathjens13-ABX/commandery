// Hardening pass batch 23: shape-changing permanents (animate grants, lose all abilities, Changeling, Class, Case, suspect, saddle, station).
import { describe, it, expect } from 'vitest';
import type { PlayerId, ObjectId } from '@commandery/shared';
import type { GameImpl } from '../src/game.js';
import { botRespond } from '../src/bot.js';
import { chars } from '../src/characteristics.js';
import { createCardObject } from '../src/ops.js';
import { pend, respond, drive, nameOf, namesIn } from './helpers.js';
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
import { canBlock } from '../src/combat.js';
const mine = (game: GameImpl, me: PlayerId, name: string) => game.g.s.battlefield.filter((id) => game.g.s.objects[id].controller === me && nameOf(game, id) === name);
const activateLabel = (game: GameImpl, id: ObjectId, re: RegExp, answer?: Answer) => act(game, (a) => a.type === 'activate' && a.card === id && re.test(a.label), answer);
void both; void pickOpt; void activate; void createCardObject; void find;

describe('batch 23: shape-changing permanents', () => {
  it('Kenrith\'s Transformation: a 3/3 green Elk with no abilities and no other types', () => {
    const { game, me, opp } = setup([], ['Kenrith\'s Transformation'], ['Serra Angel']);
    const angel = find(game, 'Serra Angel', opp);
    addMana(game, me, { G: 1, C: 1 }); game.refreshPending();
    castName(game, 'Kenrith\'s Transformation', targetIs({ kind: 'object', id: angel }));
    expect(game.g.manualReasons).toEqual([]);
    const ch = chars(game.g, game.g.s.objects[angel]);
    expect([ch.power, ch.toughness]).toEqual([3, 3]);
    expect(ch.keywords).not.toContain('Flying');
    expect(ch.subtypes).toEqual(['Elk']);
    expect(ch.colors).toEqual(['G']);
  });

  it('Feign Death grants a dies trigger that brings the creature back', () => {
    const { game, me } = setup(['Grizzly Bears'], ['Feign Death', 'Lightning Bolt']);
    const bears = mine(game, me, 'Grizzly Bears')[0];
    addMana(game, me, { B: 1, R: 1 }); game.refreshPending();
    castName(game, 'Feign Death', targetIs({ kind: 'object', id: bears }));
    castName(game, 'Lightning Bolt', targetIs({ kind: 'object', id: bears }));
    expect(game.g.manualReasons).toEqual([]);
    const back = mine(game, me, 'Grizzly Bears');
    expect(back.length).toBe(1);
    expect(game.g.s.objects[back[0]].counters.P1P1).toBe(1);
  });

  it('Changeling counts as every creature type (Elvish Champion pumps it)', () => {
    const { game, me } = setup(['Elvish Champion', 'Changeling Outcast'], []);
    const c1 = mine(game, me, 'Changeling Outcast')[0];
    expect(chars(game.g, game.g.s.objects[c1]).power).toBe(2);
  });

  it('Cleric Class: +1 life at level 1, then a counter on each life gain at level 2', () => {
    const { game, me } = setup(['Cleric Class', 'Grizzly Bears'], ['Healing Salve']);
    const cls = mine(game, me, 'Cleric Class')[0];
    const bears = mine(game, me, 'Grizzly Bears')[0];
    addMana(game, me, { W: 6, C: 6 }); game.refreshPending();
    activateLabel(game, cls, /Level 2/);
    expect(game.g.manualReasons).toEqual([]);
    expect(game.g.s.objects[cls].special?.classLevel).toBe(2);
    const l0 = game.g.player(me).life;
    castName(game, 'Healing Salve', (d, gm) => (d.kind === 'chooseOption' ? { kind: 'options', ids: [d.options.find((o) => /life/i.test(o.label))?.id ?? d.options[0].id] } : d.kind === 'chooseTargets' ? { kind: 'targets', targets: Object.fromEntries(d.specs.map((sp) => [sp.id, sp.legal.filter((t) => t.id === me || t.id === bears).slice(0, 1)])) } : undefined));
    expect(game.g.player(me).life).toBe(l0 + 4);
    expect(game.g.s.objects[bears].counters.P1P1).toBe(1);
    expect(hasLevel3(game, cls)).toBe(true);
  });

  it('Person of Interest suspects itself: menace and can\'t block', () => {
    const { game, me, opp } = setup([], ['Person of Interest'], ['Grizzly Bears']);
    addMana(game, me, { R: 1, C: 3 }); game.refreshPending();
    castName(game, 'Person of Interest');
    expect(game.g.manualReasons).toEqual([]);
    const p = mine(game, me, 'Person of Interest')[0];
    expect(chars(game.g, game.g.s.objects[p]).keywords).toContain('Menace');
    expect(canBlock(game.g, game.g.s.objects[p], game.g.s.objects[find(game, 'Grizzly Bears', opp)])).toBe(false);
  });

  it('Caustic Bronco: saddle by tapping power 3 or more', () => {
    const { game, me } = setup(['Caustic Bronco', 'Hill Giant'], []);
    const b = mine(game, me, 'Caustic Bronco')[0];
    const giant = mine(game, me, 'Hill Giant')[0];
    activateLabel(game, b, /Saddle/);
    expect(game.g.manualReasons).toEqual([]);
    expect(game.g.s.objects[giant].tapped).toBe(true);
    expect(game.g.s.objects[b].special?.saddledTurn).toBe(game.g.s.turn);
  });

  it('Borg Scout Sphere: station with a 6-power creature makes it a 5/5 flier', () => {
    const { game, me } = setup(['Borg Scout Sphere', 'Craw Wurm'], []);
    const s = mine(game, me, 'Borg Scout Sphere')[0];
    game.g.s.objects[mine(game, me, 'Craw Wurm')[0]].counters.P1P1 = 0;
    expect(chars(game.g, game.g.s.objects[s]).types).not.toContain('creature');
    activateLabel(game, s, /Station/);
    expect(game.g.manualReasons).toEqual([]);
    expect(game.g.s.objects[s].counters.CHARGE).toBe(6);
    const ch = chars(game.g, game.g.s.objects[s]);
    expect(ch.types).toContain('creature');
    expect([ch.power, ch.toughness]).toEqual([5, 5]);
    expect(ch.keywords).toContain('Flying');
  });
});

function hasLevel3(game: GameImpl, cls: ObjectId): boolean {
  const d = pend(game).decision;
  return d.kind === 'priority' && d.actions.some((a) => a.type === 'activate' && a.card === cls && /Level 3/.test(a.label));
}
