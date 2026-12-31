import { describe, expect, it } from 'vitest';
import { Play } from './play.js';

const library = Array(20).fill('Forest');
const inExile = (p: Play) => p.game.g.s.lists[p.me].exile.map((id) => p.game.g.obj(id)!.counters.TIME);

describe('cards of popular combos that did nothing', () => {
  it('Abdel Adrian makes a Soldier for each permanent exiled', () => {
    const p = new Play({ mine: ['Restoration Angel', 'Sol Ring'], hand: ["Abdel Adrian, Gorion's Ward"], library });
    p.cast("Abdel Adrian, Gorion's Ward", { cards: ['Restoration Angel', 'Sol Ring'] });
    expect(p.all('Soldier Token')).toHaveLength(2);
  });
  it('The Tenth Doctor: the exiled card ticks down and is cast', () => {
    const p = new Play({ mine: ['The Tenth Doctor'], library: [...library, 'Shivan Dragon'] });
    p.attack(['The Tenth Doctor']);
    expect(inExile(p)).toEqual([3]);
    p.toMyNextTurn();
    expect(inExile(p)).toEqual([2]);
    p.toMyNextTurn().toMyNextTurn();
    expect(p.all('Shivan Dragon')).toHaveLength(1);
  });
  it('The Tenth Doctor and Rousing Refrain: time travel casts it', () => {
    const p = new Play({ mine: ['The Tenth Doctor'], library: [...library, 'Rousing Refrain'], theirHand: Array(7).fill('Opt') });
    p.attack(['The Tenth Doctor']).activate('The Tenth Doctor', /travel/, { option: /remove/i });
    expect(p.game.g.player(p.me).mana.R).toBeGreaterThanOrEqual(7);
    expect(inExile(p)).toEqual([3]);
  });
  it('Jhoira of the Ghitu', () => {
    const p = new Play({ mine: ['Jhoira of the Ghitu'], hand: ['Shivan Dragon'], library });
    p.activate('Jhoira of the Ghitu', /./, { cards: ['Shivan Dragon'] });
    for (let i = 0; i < 4; i++) p.toMyNextTurn();
    expect(p.all('Shivan Dragon')).toHaveLength(1);
  });
  it('Deepglow Skate and Vorel double every kind of counter', () => {
    const p = new Play({ mine: ['Teferi, Master of Time', 'Vorel of the Hull Clade', 'Sol Ring'], hand: ['Deepglow Skate'], library });
    p.counters('Teferi, Master of Time', { LOYALTY: 6 }).counters('Sol Ring', { CHARGE: 2, P1P1: 1 });
    p.cast('Deepglow Skate', { targets: ['Teferi, Master of Time'] }).activate('Vorel of the Hull Clade', /./, { targets: ['Sol Ring'] });
    expect([p.find('Teferi, Master of Time').counters, p.find('Sol Ring').counters]).toEqual([{ LOYALTY: 12 }, { CHARGE: 4, P1P1: 2 }]);
  });
  it('Aetheric Amplifier doubles your own counters', () => {
    const p = new Play({ mine: ['Aetheric Amplifier'], library });
    Object.assign(p.game.g.player(p.me).counters, { ENERGY: 3 });
    p.activate('Aetheric Amplifier', /ouble/, { option: /you have/ });
    expect(p.game.g.player(p.me).counters).toEqual({ ENERGY: 6 });
  });
  it('Primal Amulet turns into Primal Wellspring', () => {
    const p = new Play({ mine: ['Primal Amulet'], hand: ['Opt'], library });
    p.counters('Primal Amulet', { CHARGE: 3 }).cast('Opt', { option: /yes/i });
    expect(p.game.g.battlefieldOf(p.me).some((o) => o.faceIndex === 1)).toBe(true);
  });
  it("Estrid's Invocation comes back", () => {
    const p = new Play({ mine: ['Omen of the Sea'], hand: ["Estrid's Invocation"], library });
    p.cast("Estrid's Invocation", { cards: ['Omen of the Sea'], option: /yes/i }).toMyNextTurn({ option: /yes/i, cards: ['Omen of the Sea'] });
    expect(p.all('Omen of the Sea')).toHaveLength(2);
  });
});

describe('cards that lost track of what they made', () => {
  it('Tombstone Stairwell destroys its Zombies', () => {
    const p = new Play({ mine: ['Tombstone Stairwell', 'Blood Artist'], graveyard: ['Grizzly Bears', 'Shivan Dragon'], library, theirLibrary: library });
    p.toMyNextTurn({ option: /yes|pay/i });
    expect(p.life(p.opp)).toBe(38);
  });
  it('Search the City goes on until every card is found', () => {
    const p = new Play({ hand: ['Search the City', 'Opt', 'Sol Ring', 'Mox Amber', 'Ornithopter', 'Memnite'], library: ['Forest', 'Memnite', 'Ornithopter', 'Mox Amber', 'Sol Ring', 'Opt'] });
    p.cast('Search the City');
    expect(p.zone('exile')).toHaveLength(5);
    for (const [i, n] of ['Opt', 'Sol Ring', 'Mox Amber', 'Ornithopter'].entries()) { p.cast(n, { option: /yes/i, cards: [n] }); expect([p.zone('exile').length, p.all('Search the City').length]).toEqual([4 - i, 1]); }
    p.cast('Memnite', { option: /yes/i, cards: ['Memnite'] });
    expect([p.zone('exile').length, p.all('Search the City').length]).toEqual([0, 0]);
    expect(p.log().some((l) => /extra turn/.test(l))).toBe(true);
  });
});

it('Resourceful Defense moves any number of counters, and Darksteel Reactor wins', () => {
  const p = new Play({ mine: ['Darksteel Reactor', 'Resourceful Defense', 'Sol Ring'], library });
  p.counters('Sol Ring', { CHARGE: 20 }).activate('Resourceful Defense', /ove/, { targets: ['Sol Ring', 'Darksteel Reactor'], number: 20 });
  expect(p.game.result()?.winner).toBe(p.me);
});

it('Tetravus turns counters into Tetravites and back, and asks in words', () => {
  const p = new Play({ mine: ['Tetravus'], library });
  p.counters('Tetravus', { P1P1: 3 });
  const asked: string[] = [], respond = p.game.respond.bind(p.game);
  p.game.respond = ((...a: Parameters<typeof respond>) => { const d = p.game.pending()?.decision; if (d && 'prompt' in d && /X\?/.test(d.prompt)) asked.push(d.prompt); return respond(...a); }) as typeof respond;
  p.toMyNextTurn({ option: /X = 2/ });
  expect([p.all('Tetravite Token').length, p.find('Tetravus').counters.P1P1]).toEqual([2, 1]);
  p.toMyNextTurn({ option: /X = 1/, cards: ['Tetravite Token'] });
  expect([p.all('Tetravite Token').length, p.find('Tetravus').counters.P1P1]).toEqual([2, 1]);
  expect(asked).toHaveLength(3);
  expect(asked.filter((t) => /[<>]/.test(t))).toEqual([]);
});

it("Jeska's Will says in the log which part was picked", () => {
  const p = new Play({ hand: ["Jeska's Will"], library, theirHand: ['Forest', 'Forest'] });
  p.cast("Jeska's Will", { option: /Add/, targets: ['opp'] });
  expect(p.log().some((l) => /Jeska's Will resolves: Add \{R\}/.test(l))).toBe(true);
});
it('Realmbreaker is described in proper words', () => {
  const p = new Play({ mine: ['Realmbreaker, the Invasion Tree'], library, theirLibrary: library });
  p.activate('Realmbreaker, the Invasion Tree', /./, { targets: ['opp'], cards: ['Forest'] });
  expect(p.log().join('\n')).not.toMatch(/you puts|you's/);
});

it('cards that count colors are paid with as many colors as possible', () => {
  const lib = { library };
  const oracle = new Play({ hand: ['Etched Oracle'], ...lib }).cast('Etched Oracle');
  expect(oracle.find('Etched Oracle').counters.P1P1).toBe(4);
  const prism = new Play({ hand: ['Pentad Prism'], ...lib }).cast('Pentad Prism');
  expect(prism.find('Pentad Prism').counters.CHARGE).toBe(2);
  const omens = new Play({ hand: ['Painful Truths'], ...lib }).cast('Painful Truths');
  expect([omens.zone('hand').length, omens.life(omens.me)]).toEqual([3, 37]);
  const plain = new Play({ hand: ['Mind Stone'], ...lib }).cast('Mind Stone');
  expect(plain.find('Mind Stone').cast?.colorsSpent).toEqual([]);
});
it('Masterful Replication names the artifact that changed', () => {
  const p = new Play({ mine: ['Sol Ring', 'Memnite'], hand: ['Masterful Replication'], library });
  p.cast('Masterful Replication', { option: /becomes a copy/i, targets: ['Sol Ring'] });
  expect(p.log().some((l) => /Memnite becomes a copy of Sol Ring/.test(l))).toBe(true);
});
