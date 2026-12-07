// Hardening pass (Dec 2026): abilities found broken in bot games and the card probe (src/tools/probe.ts).
import { describe, it, expect } from 'vitest';
import type { PlayerId, ObjectId, CardDef } from '@commandery/shared';
import { createGame } from '../src/game.js';
import type { GameImpl } from '../src/game.js';
import { createCardObject } from '../src/ops.js';
import { chars } from '../src/characteristics.js';
import { botRespond } from '../src/bot.js';
import { loadDbSync } from '../src/tools/shared.js';
import { advanceTo, keepAll, pend, respond, drive } from './helpers.js';

const db = loadDbSync();
const c = (n: string): CardDef => { const d = db.byName.get(n.toLowerCase()); if (!d) throw new Error('missing ' + n); return d; };

export function setup(perms: string[], hand: string[], oppPerms: string[] = [], lib = 'Forest') {
  const seat = (i: number) => ({ id: `p${i + 1}`, name: `P${i + 1}`, commanders: [c('Kenrith, the Returned King')], library: Array.from({ length: 40 }, (_, k) => c(k % 2 ? lib : 'Swamp')) });
  const game = createGame({ gameId: 'h2', format: 'commander', seed: 'cd'.repeat(16), rated: false, seats: [seat(0), seat(1)], cards: db }) as GameImpl;
  keepAll(game);
  const me = game.g.s.activePlayer as PlayerId;
  const opp = (me === 'p1' ? 'p2' : 'p1') as PlayerId;
  for (const n of perms) createCardObject(game.g, c(n).id, me, 'battlefield');
  for (const n of oppPerms) createCardObject(game.g, c(n).id, opp, 'battlefield');
  for (const n of hand) createCardObject(game.g, c(n).id, me, 'hand');
  for (const id of game.g.s.battlefield) game.g.s.objects[id].ctrlTs = 0;
  game.g.touch();
  game.refreshPending();
  advanceTo(game, 'main1');
  return { game, me, opp };
}
const find = (game: GameImpl, name: string, pid?: PlayerId) => game.g.s.battlefield.find((id) => game.g.s.objects[id].cardId === c(name).id && (!pid || game.g.s.objects[id].controller === pid)) as ObjectId;
function tapFor(game: GameImpl, id: ObjectId, pick = 0) {
  const d = pend(game).decision;
  if (d.kind !== 'priority') throw new Error('not priority');
  const a = d.actions.find((x) => x.type === 'activate' && x.card === id && x.isManaAbility);
  if (!a) throw new Error('no mana ability on ' + game.g.nameOf(game.g.mustObj(id)) + ' ' + pend(game).player + game.g.s.step + game.g.s.activePlayer + JSON.stringify(d.actions.map((x) => x.label)) + game.g.s.battlefield.map((b) => game.g.nameOf(game.g.s.objects[b])) + game.g.s.status + game.g.s.log.slice(-6).map((l) => l.text).join(';'));
  respond(game, { kind: 'action', actionId: a.id });
  for (let i = 0; i < 4; i++) { const p = pend(game).decision; if (p.kind === 'chooseOption') respond(game, { kind: 'options', ids: [p.options[Math.min(pick, p.options.length - 1)].id] }); else break; }
}
const pool = (game: GameImpl, pid: PlayerId) => ({ ...game.g.player(pid).mana });
function castByName(game: GameImpl, name: string, answer?: (d: ReturnType<typeof pend>['decision']) => unknown) {
  const d = pend(game).decision;
  if (d.kind !== 'priority') throw new Error('not priority');
  const a = d.actions.find((x) => x.type === 'cast' && game.g.nameOf(game.g.mustObj(x.card)) === name);
  if (!a) throw new Error('cannot cast ' + name);
  respond(game, { kind: 'action', actionId: a.id });
  drive(game, (p, gm) => {
    if (p.decision.kind === 'priority' && gm.g.s.stack.length === 0 && gm.g.s.pending.length === 0) return 'stop';
    if (p.decision.kind === 'payMana') return { kind: 'payMana', auto: true };
    const r = answer?.(p.decision);
    if (r) return r as never;
    if (p.decision.kind === 'priority') return undefined;
    return botRespond(gm, p.player as PlayerId);
  });
}

describe('reflected mana (Exotic Orchard, Reflecting Pool, Mana Reflection, Mirari\'s Wake, Mana Flare)', () => {
  it('Exotic Orchard taps for a color an opponent\'s land could produce, and is not a manual prompt', () => {
    const { game, me } = setup(['Exotic Orchard'], [], ['Island']);
    tapFor(game, find(game, 'Exotic Orchard'));
    expect(pool(game, me).U).toBe(1);
    expect(game.g.manualReasons.length).toBe(0);
  });
  it('Exotic Orchard pays for a spell through auto-pay', () => {
    const { game, me } = setup(['Exotic Orchard'], ['Opt'], ['Island']);
    const lib = game.g.s.lists[me].library.length;
    castByName(game, 'Opt');
    expect(game.g.s.lists[me].library.length).toBe(lib - 1);
    expect(game.g.manualReasons.length).toBe(0);
  });
  it('Zendikar Resurgent adds one extra mana of the type the land produced', () => {
    const { game, me } = setup(['Zendikar Resurgent', 'Forest'], []);
    tapFor(game, find(game, 'Forest'));
    expect(pool(game, me).G).toBe(2);
  });
  it("Mirari's Wake only doubles its controller's lands", () => {
    const { game, me, opp } = setup(['Forest'], [], ["Mirari's Wake"]);
    tapFor(game, find(game, 'Forest', me));
    expect(pool(game, me).G).toBe(1);
    void opp;
  });
  it('Mana Flare gives the extra mana to the player who tapped the land', () => {
    const { game, me, opp } = setup(['Forest'], [], ['Mana Flare']);
    tapFor(game, find(game, 'Forest', me));
    expect(pool(game, me).G).toBe(2);
    expect(Object.values(pool(game, opp)).reduce((a, b) => a + b, 0)).toBe(0);
  });
});

describe('Siege cards: the chosen mode (Khans or Dragons) works', () => {
  it('Outpost Siege (Dragons) gains the leaves-the-battlefield trigger; Khans does not', () => {
    for (const [mode, n] of [['Dragons', 1], ['Khans', 0]] as const) {
      const { game, me } = setup(['Mountain', 'Mountain', 'Mountain', 'Mountain'], ['Outpost Siege']);
      castByName(game, 'Outpost Siege', (d) => (d.kind === 'chooseOption' && d.purpose === 'mode' ? { kind: 'options', ids: [mode] } : undefined));
      const siege = game.g.mustObj(find(game, 'Outpost Siege', me));
      expect(siege.chosen.mode).toBe(mode);
      expect(chars(game.g, siege).triggers.filter((t) => /leaves the battlefield/.test(t.params.TriggerDescription ?? '')).length).toBe(n);
      expect(game.g.manualReasons.length).toBe(0);
    }
  });
  it('Palace Siege (Dragons) drains each opponent at upkeep', () => {
    const { game, me, opp } = setup(['Swamp', 'Swamp', 'Swamp', 'Swamp', 'Swamp'], ['Palace Siege']);
    castByName(game, 'Palace Siege', (d) => (d.kind === 'chooseOption' && d.purpose === 'mode' ? { kind: 'options', ids: ['Dragons'] } : undefined));
    const lifeMe = game.g.player(me).life, lifeOpp = game.g.player(opp).life;
    // to my next upkeep: the trigger resolves
    drive(game, (p, gm) => (gm.g.s.turn >= 3 && gm.g.s.step === 'main1' ? 'stop' : p.decision.kind === 'priority' ? undefined : botRespond(gm, p.player as PlayerId)));
    expect(game.g.player(me).life).toBe(lifeMe + 2);
    expect(game.g.player(opp).life).toBeLessThanOrEqual(lifeOpp - 2);
  });
  it('the mode choice shows the mode\'s rules text', () => {
    const { game } = setup(['Mountain', 'Mountain', 'Mountain', 'Mountain'], ['Outpost Siege']);
    let label = '';
    castByName(game, 'Outpost Siege', (d) => { if (d.kind === 'chooseOption' && d.purpose === 'mode') { label = d.options.map((o) => o.label).join(' / '); return { kind: 'options', ids: ['Khans'] }; } return undefined; });
    expect(label).toMatch(/Khans: At the beginning of your upkeep/);
    expect(label).toMatch(/Dragons: Whenever a creature you control leaves/);
  });
});

describe('land searches', () => {
  it('Cultivate: the bot takes two basics, one onto the battlefield tapped and one to hand', () => {
    const { game, me } = setup(['Forest', 'Forest', 'Forest'], ['Cultivate']);
    const hand0 = game.g.s.lists[me].hand.length;
    const lands0 = game.g.battlefieldOf(me).length;
    castByName(game, 'Cultivate');
    expect(game.g.battlefieldOf(me).length).toBe(lands0 + 1);
    expect(game.g.s.lists[me].hand.length).toBe(hand0); // -Cultivate +land
  });
  it('Cultivate: once found, putting the cards is mandatory (no "up to" prompt)', () => {
    const { game, me } = setup(['Forest', 'Forest', 'Forest'], ['Cultivate']);
    const mins: number[] = [];
    castByName(game, 'Cultivate', (d) => { if (d.kind === 'chooseCards') { mins.push(d.min); return { kind: 'cards', cards: d.from.slice(0, d.max) }; } return undefined; });
    expect(mins[0]).toBe(0); // the search itself may fail to find
    expect(mins.slice(1).every((m) => m === 1)).toBe(true);
    void me;
  });
});

describe('mana doubling replacements', () => {
  it('Mana Reflection doubles, Nyxbloom Ancient triples', () => {
    const a = setup(['Mana Reflection', 'Forest'], []);
    tapFor(a.game, find(a.game, 'Forest'));
    expect(pool(a.game, a.me).G).toBe(2);
    const b = setup(['Nyxbloom Ancient', 'Forest'], []);
    tapFor(b.game, find(b.game, 'Forest'));
    expect(pool(b.game, b.me).G).toBe(3);
  });
  it("Mana Reflection doesn't double an opponent's mana", () => {
    const { game, me } = setup(['Forest'], [], ['Mana Reflection']);
    tapFor(game, find(game, 'Forest', me));
    expect(pool(game, me).G).toBe(1);
  });
});

describe('impulse draw: "exile the top card, you may play it"', () => {
  const nextMain = (game: GameImpl, turn: number) => drive(game, (p, gm) => (gm.g.s.turn >= turn && gm.g.s.step === 'main1' && p.decision.kind === 'priority' && gm.g.s.stack.length === 0 ? 'stop' : p.decision.kind === 'priority' ? undefined : botRespond(gm, p.player as PlayerId)));
  it('Outpost Siege (Khans): the exiled card is playable this turn only', () => {
    const { game, me } = setup(['Mountain', 'Mountain', 'Mountain', 'Mountain'], ['Outpost Siege'], [], 'Mountain');
    castByName(game, 'Outpost Siege', (d) => (d.kind === 'chooseOption' && d.purpose === 'mode' ? { kind: 'options', ids: ['Khans'] } : undefined));
    nextMain(game, 3);
    const ex = game.g.s.lists[me].exile;
    expect(ex.length).toBe(1);
    const d = pend(game).decision;
    if (d.kind !== 'priority') throw new Error();
    expect(d.actions.some((a) => (a.type === 'playLand' || a.type === 'cast') && a.card === ex[0])).toBe(true);
    nextMain(game, 5);
    const d2 = pend(game).decision;
    if (d2.kind !== 'priority') throw new Error();
    expect(d2.actions.some((a) => a.card === ex[0])).toBe(false);
  });
  it('Light Up the Stage: both cards stay playable until the end of my next turn', () => {
    const { game, me } = setup(['Mountain', 'Mountain', 'Mountain'], ['Light Up the Stage'], [], 'Mountain');
    castByName(game, 'Light Up the Stage');
    const ex = [...game.g.s.lists[me].exile];
    expect(ex.length).toBe(2);
    nextMain(game, 3);
    const d = pend(game).decision;
    if (d.kind !== 'priority') throw new Error();
    expect(d.actions.filter((a) => ex.includes(a.card ?? '')).length).toBeGreaterThan(0);
  });
});

describe('Play: cast a card during resolution', () => {
  it('Epic Experiment casts the exiled instants for free', () => {
    const { game, opp } = setup(['Island', 'Mountain', 'Island', 'Mountain', 'Island', 'Mountain'], ['Epic Experiment'], [], 'Lightning Bolt');
    const life = game.g.player(opp).life;
    castByName(game, 'Epic Experiment', (d) => (d.kind === 'chooseNumber' && d.purpose === 'x' ? { kind: 'number', value: 4 } : undefined));
    // top 4 alternate Swamp / Lightning Bolt: two bolts cast for free; aimed by the bot at the opponent (or a creature)
    if (game.g.player(opp).life >= life) console.log(game.g.s.log.slice(-15).map((l) => l.text).join('\n'));
    expect(game.g.player(opp).life).toBeLessThan(life);
    expect(game.g.manualReasons.length).toBe(0);
  });
});

describe('Clone', () => {
  it('Clone enters as a copy of the chosen creature (and its ETB triggers fire)', () => {
    const { game, me, opp } = setup(['Island', 'Island', 'Island', 'Island'], ['Clone'], ['Serra Angel']);
    const angel = find(game, 'Serra Angel', opp);
    castByName(game, 'Clone', (d) => (d.kind === 'chooseCards' ? { kind: 'cards', cards: [angel] } : d.kind === 'chooseOption' && d.purpose === 'optional' ? { kind: 'options', ids: ['yes'] } : undefined));
    const mine = game.g.battlefieldOf(me).find((o) => o.cardId === c('Clone').id)!;
    const ch = chars(game.g, mine);
    expect(ch.name).toBe('Serra Angel');
    expect([ch.power, ch.toughness]).toEqual([4, 4]);
    expect(ch.keywords).toContain('Flying');
    expect(game.g.manualReasons.length).toBe(0);
  });
  it('Phantasmal Image copies and gains the sacrifice-when-targeted trigger', () => {
    const { game, me, opp } = setup(['Island', 'Island'], ['Phantasmal Image'], ['Serra Angel']);
    const angel = find(game, 'Serra Angel', opp);
    castByName(game, 'Phantasmal Image', (d) => (d.kind === 'chooseCards' ? { kind: 'cards', cards: [angel] } : d.kind === 'chooseOption' && d.purpose === 'optional' ? { kind: 'options', ids: ['yes'] } : undefined));
    const img = game.g.battlefieldOf(me).find((o) => o.cardId === c('Phantasmal Image').id)!;
    const ch = chars(game.g, img);
    expect(ch.name).toBe('Serra Angel');
    expect(ch.subtypes).toContain('Illusion');
    expect(ch.triggers.some((t) => t.api === 'BecomesTarget')).toBe(true);
  });
});

describe("Teferi's Protection", () => {
  it('phases out my permanents, locks my life total, and everything phases back in on my next turn', async () => {
    const { loseLife } = await import('../src/ops.js');
    const { game, me } = setup(['Plains', 'Plains', 'Plains', 'Grizzly Bears'], ["Teferi's Protection"]);
    castByName(game, "Teferi's Protection");
    expect(game.g.battlefieldOf(me).length).toBe(0);
    expect(game.g.s.lists[me].exile.some((id) => game.g.s.objects[id].cardId === c("Teferi's Protection").id)).toBe(true);
    const life = game.g.player(me).life;
    loseLife(game.g, me, 5);
    expect(game.g.player(me).life).toBe(life);
    drive(game, (p, gm) => (gm.g.s.turn >= 3 && gm.g.s.step === 'main1' && p.decision.kind === 'priority' ? 'stop' : p.decision.kind === 'priority' ? undefined : botRespond(gm, p.player as PlayerId)));
    expect(game.g.battlefieldOf(me).length).toBe(4);
    loseLife(game.g, me, 5);
    expect(game.g.player(me).life).toBe(life - 5);
  });
});

describe('Monarch and goad', () => {
  it('Palace Jailer makes me the monarch; I draw at my end step', () => {
    const { game, me } = setup(['Plains', 'Plains', 'Plains', 'Plains'], ['Palace Jailer'], ['Grizzly Bears']);
    castByName(game, 'Palace Jailer');
    expect(game.g.s.monarch).toBe(me);
    const hand = game.g.s.lists[me].hand.length;
    drive(game, (p, gm) => (gm.g.s.step === 'cleanup' || gm.g.s.turn > 1 ? 'stop' : p.decision.kind === 'priority' ? undefined : botRespond(gm, p.player as PlayerId)));
    expect(game.g.s.lists[me].hand.length).toBe(hand + 1);
    expect(game.g.manualReasons.length).toBe(0);
  });
  it('a goaded creature must attack, and not the goading player when another player is available', async () => {
    const { attackTargetsFor } = await import('../src/combat.js');
    const seat = (i: number) => ({ id: `p${i + 1}`, name: `P${i + 1}`, commanders: [c('Kenrith, the Returned King')], library: Array.from({ length: 40 }, () => c('Forest')) });
    const game = createGame({ gameId: 'goad', format: 'commander', seed: 'cd'.repeat(16), rated: false, seats: [seat(0), seat(1), seat(2)], cards: db }) as GameImpl;
    keepAll(game);
    const me = game.g.s.activePlayer as PlayerId;
    const others = game.g.s.seatOrder.filter((p) => p !== me) as PlayerId[];
    const bear = createCardObject(game.g, c('Grizzly Bears').id, others[0], 'battlefield');
    bear.ctrlTs = 0;
    createCardObject(game.g, c('Disrupt Decorum').id, me, 'hand');
    for (let i = 0; i < 5; i++) createCardObject(game.g, c('Mountain').id, me, 'battlefield');
    game.g.touch(); game.refreshPending();
    advanceTo(game, 'main1');
    castByName(game, 'Disrupt Decorum');
    const ts = attackTargetsFor(game.g, game.g.mustObj(bear.id));
    expect(ts.some((t) => t.kind === 'player' && t.id === me)).toBe(false);
    expect(ts.some((t) => t.kind === 'player' && t.id === others[1])).toBe(true);
  });
});
