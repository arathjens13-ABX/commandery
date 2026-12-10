// Hardening pass batch 24: keyword mechanics (counters and tokens, combat, casting keywords, bestow, reconfigure, opening hand).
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
import { legalActions } from '../src/cast.js';
import { createGame } from '../src/game.js';
import { loadDbSync } from '../src/tools/shared.js';
void both; void pickOpt; void activate; void createCardObject; void find; void canBlock; void namesIn;
const yes = (re: RegExp): Answer => (d) => {
  if (d.kind !== 'chooseOption') return undefined;
  const o = d.options.find((x) => re.test(x.label));
  return o ? { kind: 'options', ids: [o.id] } : undefined;
};
const number = (n: number): Answer => (d) => (d.kind === 'chooseNumber' ? { kind: 'number', value: n } : undefined);
const allCards: Answer = (d) => (d.kind === 'chooseCards' ? { kind: 'cards', cards: [...d.from].slice(0, d.max) } : undefined);

describe('batch 24: keyword mechanics', () => {
  it('Fabricate 2 can make two Servos', () => {
    const { game, me } = setup([], ['Angel of Invention']);
    addMana(game, me, { W: 2, C: 3 }); game.refreshPending();
    castName(game, 'Angel of Invention', yes(/Servo/));
    expect(game.g.manualReasons).toEqual([]);
    expect(mine(game, me, 'Servo Token').length).toBe(2);
  });

  it('Devour 1 sacrifices creatures for counters', () => {
    const { game, me } = setup(['Grizzly Bears', 'Grizzly Bears'], ['Bloodspore Thrinax']);
    addMana(game, me, { G: 2, C: 2 }); game.refreshPending();
    castName(game, 'Bloodspore Thrinax', allCards);
    expect(game.g.manualReasons).toEqual([]);
    expect(mine(game, me, 'Grizzly Bears').length).toBe(0);
    const th = mine(game, me, 'Bloodspore Thrinax')[0];
    expect(game.g.s.objects[th].counters.P1P1).toBe(2);
  });

  it('Squad paid twice makes two token copies; Offspring makes a 1/1 copy', () => {
    const { game, me } = setup([], ['Galadhrim Brigade']);
    addMana(game, me, { G: 4, C: 8 }); game.refreshPending();
    castName(game, 'Galadhrim Brigade', number(2));
    expect(game.g.manualReasons).toEqual([]);
    expect(mine(game, me, 'Galadhrim Brigade').length).toBe(3);
    const r2 = setup([], ['Bushy Bodyguard']);
    addMana(r2.game, r2.me, { G: 2, C: 4 }); r2.game.refreshPending();
    castName(r2.game, 'Bushy Bodyguard', yes(/offspring/i));
    const bb = mine(r2.game, r2.me, 'Bushy Bodyguard');
    expect(bb.length).toBe(2);
    const tok = bb.find((id) => r2.game.g.s.objects[id].isToken)!;
    expect(chars(r2.game.g, r2.game.g.s.objects[tok]).power).toBe(1);
  });

  it('Backup puts a counter on another creature and gives it flying', () => {
    const { game, me } = setup(['Grizzly Bears'], ['Golden-Scale Aeronaut']);
    const bears = mine(game, me, 'Grizzly Bears')[0];
    addMana(game, me, { W: 1, C: 4 }); game.refreshPending();
    castName(game, 'Golden-Scale Aeronaut', targetIs({ kind: 'object', id: bears }));
    expect(game.g.manualReasons).toEqual([]);
    expect(game.g.s.objects[bears].counters.P1P1).toBe(1);
    expect(chars(game.g, game.g.s.objects[bears]).keywords).toContain('Flying');
  });

  it('Bolster picks the creature with the least toughness; Adapt only once', () => {
    const { game, me } = setup(['Grizzly Bears', 'Llanowar Elves', 'Aeromunculus'], ['Cached Defenses']);
    const elves = mine(game, me, 'Llanowar Elves')[0];
    addMana(game, me, { G: 8, U: 8, C: 8 }); game.refreshPending();
    castName(game, 'Cached Defenses');
    expect(game.g.s.objects[elves].counters.P1P1).toBe(3);
    const aero = mine(game, me, 'Aeromunculus')[0];
    activate(game, aero);
    activate(game, aero);
    expect(game.g.s.objects[aero].counters.P1P1).toBe(1);
  });

  it('Extort drains each opponent when you cast a spell', () => {
    const { game, me, opp } = setup(['Basilica Guards'], ['Lightning Bolt']);
    addMana(game, me, { R: 1, W: 1 }); game.refreshPending();
    const l0 = game.g.player(me).life; const o0 = game.g.player(opp).life;
    castName(game, 'Lightning Bolt', both(targetIs({ kind: 'player', id: opp }), yes(/yes|pay/i)));
    expect(game.g.manualReasons).toEqual([]);
    expect(game.g.player(opp).life).toBe(o0 - 4);
    expect(game.g.player(me).life).toBe(l0 + 1);
  });

  it('Entwine chooses both modes; Replicate copies the spell', () => {
    const { game, me, opp } = setup([], ['Barbed Lightning', 'Pyromatics'], ['Serra Angel']);
    const angel = find(game, 'Serra Angel', opp);
    addMana(game, me, { R: 8, C: 8 }); game.refreshPending();
    const o0 = game.g.player(opp).life;
    castName(game, 'Barbed Lightning', both(yes(/^Entwine/), (d) => (d.kind === 'chooseTargets' ? { kind: 'targets', targets: Object.fromEntries(d.specs.map((sp) => [sp.id, sp.legal.filter((t) => t.id === angel || t.id === opp).slice(0, 1)])) } : undefined)));
    expect(game.g.manualReasons).toEqual([]);
    expect(game.g.player(opp).life).toBe(o0 - 3);
    expect(game.g.s.objects[angel].damage).toBe(3);
    castName(game, 'Pyromatics', both(number(1), targetIs({ kind: 'player', id: opp }), yes(/^No/)));
    expect(game.g.player(opp).life).toBe(o0 - 5);
  });

  it('Gift: Blooming Blast promised deals the extra 3 and gives a Treasure', () => {
    const { game, me, opp } = setup([], ['Blooming Blast'], ['Grizzly Bears']);
    const bears = find(game, 'Grizzly Bears', opp);
    addMana(game, me, { R: 1, C: 1 }); game.refreshPending();
    const o0 = game.g.player(opp).life;
    castName(game, 'Blooming Blast', both(yes(/^Promise/), targetIs({ kind: 'object', id: bears })));
    expect(game.g.manualReasons).toEqual([]);
    expect(game.g.player(opp).life).toBe(o0 - 3);
    expect(mine(game, opp, 'Treasure Token').length).toBe(1);
  });

  it('Casualty copies the spell after sacrificing a big enough creature', () => {
    const { game, me, opp } = setup(['Grizzly Bears'], ['Light \'Em Up'], ['Serra Angel', 'Llanowar Elves']);
    const angel = find(game, 'Serra Angel', opp);
    addMana(game, me, { R: 1, C: 1 }); game.refreshPending();
    castName(game, 'Light \'Em Up', both(yes(/Sacrifice/), targetIs({ kind: 'object', id: angel }), yes(/^No/), allCards));
    expect(game.g.manualReasons).toEqual([]);
    expect(mine(game, me, 'Grizzly Bears').length).toBe(0);
    expect(game.g.s.objects[angel]?.zone ?? 'gone').not.toBe('battlefield');
  });

  it('Split second: no spells or non-mana abilities while it is on the stack', () => {
    const { game, me, opp } = setup([], ['Sudden Shock', 'Lightning Bolt']);
    addMana(game, me, { R: 4, C: 2 }); game.refreshPending();
    const shock = game.g.s.lists[me].hand.find((id) => nameOf(game, id) === 'Sudden Shock')!;
    game.g.s.stack.push({ id: shock, kind: 'spell', sourceId: shock, sourceName: 'Sudden Shock', controller: me, ability: { kind: 'SP', api: 'DealDamage', params: {}, raw: '' }, svars: {}, targets: {}, x: 0, modes: [], kicked: 0, isCopy: false, text: '' });
    const seen = legalActions(game.g, me).map((a) => a.action.type);
    void opp;
    expect(seen!).not.toContain('cast');
  });

  it('Dash: haste, then back to hand at end of turn', () => {
    const { game, me } = setup([], ['Mardu Scout']);
    addMana(game, me, { R: 2 }); game.refreshPending();
    act(game, (a) => a.type === 'cast' && /dash/.test(a.label));
    const scout = mine(game, me, 'Mardu Scout')[0];
    expect(chars(game.g, game.g.s.objects[scout]).keywords).toContain('Haste');
    playUntil(game, (gm) => gm.g.s.activePlayer !== me);
    expect(game.g.s.lists[me].hand.some((id) => nameOf(game, id) === 'Mardu Scout')).toBe(true);
  });

  it('Bestow: an Aura on a creature, a creature again when that creature dies', () => {
    const { game, me } = setup(['Grizzly Bears'], ['Boon Satyr', 'Murder']);
    const bears = mine(game, me, 'Grizzly Bears')[0];
    addMana(game, me, { G: 8, B: 8, C: 8 }); game.refreshPending();
    act(game, (a) => a.type === 'cast' && /bestow/.test(a.label), targetIs({ kind: 'object', id: bears }));
    expect(game.g.manualReasons).toEqual([]);
    const satyr = mine(game, me, 'Boon Satyr')[0];
    expect(chars(game.g, game.g.s.objects[satyr]).types).not.toContain('creature');
    expect(chars(game.g, game.g.s.objects[bears]).power).toBe(6);
    castName(game, 'Murder', targetIs({ kind: 'object', id: bears }));
    expect(game.g.s.objects[bears]?.zone ?? 'gone').not.toBe('battlefield');
    const ch = chars(game.g, game.g.s.objects[satyr]);
    expect(game.g.s.objects[satyr].zone).toBe('battlefield');
    expect(ch.types).toContain('creature');
  });

  it('Level up raises the level; Brimstone Mage becomes a 2/3 pinger', () => {
    const { game, me } = setup(['Brimstone Mage'], []);
    const mage = mine(game, me, 'Brimstone Mage')[0];
    addMana(game, me, { R: 2, C: 4 }); game.refreshPending();
    activate(game, mage);
    expect(game.g.s.objects[mage].counters.LEVEL).toBe(1);
    expect(chars(game.g, game.g.s.objects[mage]).toughness).toBe(3);
  });

  it('Plot exiles the card; it can be cast for free on a later turn', () => {
    const { game, me } = setup([], ['Brimstone Roundup']);
    addMana(game, me, { R: 1, C: 2 }); game.refreshPending();
    act(game, (a) => a.type === 'activate' && /Plot/.test(a.label));
    const ex = game.g.s.lists[me].exile.map((id) => game.g.s.objects[id]).find((o) => nameOf(game, o.id) === 'Brimstone Roundup')!;
    expect(ex.special?.plotted).toBe(game.g.s.turn);
    ex.special!.plotted = game.g.s.turn - 1;
    game.g.touch(); game.refreshPending();
    act(game, (a) => a.type === 'cast' && /plotted/.test(a.label));
    expect(mine(game, me, 'Brimstone Roundup').length).toBe(1);
  });
  it('Leylines: begin the game with them on the battlefield from the opening hand', () => {
    const db = loadDbSync();
    const seat = (i: number, lib: string) => ({ id: `p${i + 1}`, name: `P${i + 1}`, commanders: [c('Kenrith, the Returned King')], library: Array.from({ length: 40 }, () => c(lib)) });
    const game = createGame({ gameId: 'ley', format: 'commander', seed: '7'.repeat(32), rated: false, seats: [seat(0, 'Leyline of the Void'), seat(1, 'Forest')], cards: db }) as GameImpl;
    let asked = 0;
    for (let guard = 0; guard < 60; guard++) {
      const p = game.pending();
      if (!p) break;
      const d = p.decision;
      if (d.kind === 'mulligan') { respond(game, { kind: 'mulligan', keep: true }); continue; }
      if (d.kind === 'chooseOption' && /opening hand/i.test(d.prompt)) { asked++; respond(game, { kind: 'options', ids: ['yes'] }); continue; }
      break;
    }
    expect(asked).toBe(7);
    expect(game.g.s.battlefield.filter((id) => nameOf(game, id) === 'Leyline of the Void').length).toBe(7);
  });
  it('Afterlife makes Spirits; Umbra armor saves the enchanted creature', () => {
    const { game, me } = setup(['Grizzly Bears'], ['Murder', 'Hyena Umbra', 'Lightning Bolt'], ['Imperious Oligarch']);
    const olig = game.g.s.battlefield.find((id) => nameOf(game, id) === 'Imperious Oligarch')!;
    const opp = game.g.s.objects[olig].controller;
    const bears = mine(game, me, 'Grizzly Bears')[0];
    addMana(game, me, { B: 4, W: 2, R: 2, C: 6 }); game.refreshPending();
    castName(game, 'Murder', targetIs({ kind: 'object', id: olig }));
    expect(mine(game, opp, 'Spirit Token').length).toBe(1);
    castName(game, 'Hyena Umbra', targetIs({ kind: 'object', id: bears }));
    castName(game, 'Lightning Bolt', targetIs({ kind: 'object', id: bears }));
    expect(game.g.s.objects[bears].zone).toBe('battlefield');
    expect(mine(game, me, 'Hyena Umbra').length).toBe(0);
  });

  it('Mobilize makes tapped attacking Warriors', () => {
    const { game, me, opp } = setup(['Voice of Victory'], []);
    const v = mine(game, me, 'Voice of Victory')[0];
    playUntil(game, (gm) => gm.g.s.step === 'declareBlockers' || gm.g.s.step === 'combatDamage' || gm.g.s.activePlayer !== me, (gm, pid) => (pid === me ? [{ attacker: v, target: { kind: 'player', id: opp } }] : []));
    expect(game.g.manualReasons).toEqual([]);
    expect(game.g.player(opp).life).toBeLessThan(40);
  });
});
