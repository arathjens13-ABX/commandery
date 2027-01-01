import { describe, expect, it } from 'vitest';
import { Play } from './play.js';
import { canAffordSlots } from '../src/cast.js';
import { parseManaCost } from '../src/mana.js';

const noBlack = (p: Play) => { for (const o of p.all('Swamp')) o.tapped = true; p.game.g.touch(); p.game.refreshPending(); };
const actions = (p: Play) => { const d = p.game.pending()!.decision; return d.kind === 'priority' ? d.actions.map((a) => a.label) : []; };

describe("K'rrik, Son of Yawgmoth", () => {
  const can = (p: Play, cost: string, who = p.me) => canAffordSlots(p.game.g, who, parseManaCost(cost).slots);
  it('lets a black symbol in a spell cost 2 life', () => {
    const p = new Play({ mine: ["K'rrik, Son of Yawgmoth"], hand: ['Phyrexian Obliterator'] });
    noBlack(p);
    p.cast('Phyrexian Obliterator');
    expect(p.all('Phyrexian Obliterator')).toHaveLength(1);
    expect(p.life()).toBe(38);
  });
  it('covers hybrid black, two-or-black and nothing else', () => {
    const p = new Play({ mine: ["K'rrik, Son of Yawgmoth"] });
    for (const o of p.game.g.battlefieldOf(p.me)) o.tapped = true;
    expect(['{B}{B}', '{W/B}', '{2/B}'].map((c) => can(p, c))).toEqual([true, true, true]);
    expect(['{R}', '{1}{B}', '{R/G}'].map((c) => can(p, c))).toEqual([false, false, false]);
    expect(can(p, '{B}{B}{B}{B}{B}{B}', p.opp)).toBe(false);
    p.game.g.player(p.me).life = 2;
    expect(can(p, '{B}')).toBe(false);
  });
  it('works for abilities too', () => {
    const p = new Play({ mine: ["K'rrik, Son of Yawgmoth", 'Pestilence'] });
    for (const o of p.game.g.battlefieldOf(p.me)) o.tapped = o.card !== undefined && p.all('Pestilence')[0].id !== o.id;
    p.game.g.touch(); p.game.refreshPending();
    expect(actions(p).some((l) => /Pestilence/.test(l))).toBe(true);
  });
});

describe('The Chain Veil', () => {
  it.each([1, 2, 3])('used %i times gives that many more loyalty abilities', (n) => {
    const p = new Play({ mine: ['The Chain Veil'], hand: ['Jace Beleren'] });
    p.cast('Jace Beleren');
    for (let i = 0; i < n; i++) { p.find('The Chain Veil').tapped = false; p.game.g.touch(); p.activate('The Chain Veil'); }
    let used = 0;
    while (actions(p).some((l) => /^Jace Beleren/.test(l)) && used < 9) { p.activate('Jace Beleren', /each player draws/i); used++; }
    expect(used).toBe(n + 1);
  });
});

describe('a pause in combat when there is something new to use', () => {
  const stops = (p: Play, attackers: string[]) => {
    const seen: string[] = [];
    const g = p.game.g;
    p.attack(attackers, { test: (l: string) => { if (!g.s.stack.length) seen.push(`${g.s.step}:${l}`); return false; } } as never);
    return [...new Set(seen.filter((x) => !x.startsWith('main')).map((x) => x.split(':')[0]))];
  };
  it('Helm of the Host on Kiki-Jiki stops at the start of combat', () => {
    const p = new Play({ mine: ['Helm of the Host', 'Kiki-Jiki, Mirror Breaker'] });
    p.find('Helm of the Host').attachedTo = p.find('Kiki-Jiki, Mirror Breaker').id;
    expect(stops(p, [])).toContain('beginCombat');
  });
  it('Najeela stops after damage when her ability can be paid', () => {
    expect(stops(new Play({ mine: ['Najeela, the Blade-Blossom'] }), ['Najeela, the Blade-Blossom'])).toEqual(['combatDamage']);
  });
  it('does not stop for plain attackers or for her when she cannot pay', () => {
    expect(stops(new Play({ mine: ['Grizzly Bears', 'Royal Assassin'] }), ['Grizzly Bears'])).toEqual([]);
    const p = new Play({ mine: ['Najeela, the Blade-Blossom'] });
    for (const o of p.all('Island')) o.tapped = true;
    p.game.g.touch(); p.game.refreshPending();
    expect(stops(p, ['Najeela, the Blade-Blossom'])).toEqual([]);
  });
});

describe('sacrifice any number', () => {
  it('Scapeshift takes only the lands you pick', () => {
    const p = new Play({ hand: ['Scapeshift'] });
    const before = p.game.g.battlefieldOf(p.me).length;
    p.cast('Scapeshift', { cards: ['Plains', 'Swamp'] });
    expect(p.zone('graveyard').filter((n) => n !== 'Scapeshift').sort()).toEqual(['Plains', 'Swamp']);
    expect(p.game.g.battlefieldOf(p.me).length).toBeLessThanOrEqual(before);
  });
  it('God-Eternal Bontu draws for each one', () => {
    const p = new Play({ hand: ['God-Eternal Bontu'], mine: ['Grizzly Bears', 'Memnite'] });
    p.cast('God-Eternal Bontu', { cards: ['Memnite'] });
    expect(p.all('Grizzly Bears')).toHaveLength(1);
    expect(p.zone('graveyard')).toEqual(['Memnite']);
    expect(p.zone('hand')).toHaveLength(1);
  });
  it('Ravenous Rotbelly stops at three', () => {
    const p = new Play({ hand: ['Ravenous Rotbelly'], mine: ['Diregraf Ghoul', 'Diregraf Ghoul', 'Diregraf Ghoul', 'Diregraf Ghoul'], theirs: ['Grizzly Bears', 'Grizzly Bears', 'Grizzly Bears', 'Grizzly Bears'] });
    p.cast('Ravenous Rotbelly', { cards: ['Diregraf Ghoul', 'Diregraf Ghoul', 'Diregraf Ghoul', 'Diregraf Ghoul'] });
    expect(p.all('Diregraf Ghoul')).toHaveLength(1);
  });
});

describe('what a permanent is as it arrives', () => {
  it('Yedora brings creatures back as lands, for landfall', () => {
    const p = new Play({ mine: ['Yedora, Grave Gardener', 'Lotus Cobra', 'Ashnod\'s Altar', 'Grazing Gladehart', 'Grizzly Bears'] });
    p.activate('Ashnod\'s Altar', /./, { cards: ['Grizzly Bears'] });
    p.activate('Ashnod\'s Altar', /./, { cards: ['Lotus Cobra'] });
    expect(p.zone('graveyard')).toEqual([]);
    expect(p.life()).toBeGreaterThanOrEqual(42);
  });
  it.each([['Terra, Magical Adept', 'Esper Terra'], ["Jill, Shiva's Dominant", 'Shiva, Warden of Ice'], ["Clive, Ifrit's Dominant", 'Ifrit, Warden of Inferno']])('%s comes back with its first chapter', (front, back) => {
    const p = new Play({ mine: [front, 'Propaganda'] });
    p.activate(front);
    expect(p.find(back).counters.LORE).toBe(1);
    expect(p.log().some((l) => l.includes('Chapter I'))).toBe(true);
  });
  it('Spark Double on a planeswalker keeps the printed loyalty', () => {
    const p = new Play({ hand: ['Jace Beleren', 'Spark Double'] });
    p.cast('Jace Beleren');
    p.cast('Spark Double', { cards: ['Jace Beleren'] });
    expect(p.all('Jace Beleren').map((o) => o.counters.LOYALTY).sort()).toEqual([3, 4]);
  });
  it('Echoing Deeps copies a land that returns with it', () => {
    const p = new Play({ mine: ['Splendid Reclamation'].slice(1), hand: ['Splendid Reclamation'], graveyard: ['Echoing Deeps', 'Bojuka Bog'] });
    p.cast('Splendid Reclamation', { cards: ['Bojuka Bog'] });
    expect(p.all('Bojuka Bog')).toHaveLength(2);
  });
  it('Clone-like creatures cannot copy one that arrives with them', () => {
    const p = new Play({ hand: ['Living Death'], mine: ['Memnite'], graveyard: ['Serra Angel', 'Clone'] });
    p.cast('Living Death', { cards: ['Serra Angel'] });
    expect(p.all('Serra Angel')).toHaveLength(1);
  });
});

it('Saw in Half works on a token', () => {
  const p = new Play({ hand: ['Saw in Half', 'Call of the Herd'] });
  p.cast('Call of the Herd');
  p.cast('Saw in Half', { targets: ['Elephant Token'] });
  expect(p.all('Elephant Token')).toHaveLength(2);
  expect(p.size('Elephant Token')).toBe('2/2');
});

it('two chapters at once happen in order', () => {
  const p = new Play({ mine: ['Vorinclex, Monstrous Raider'], hand: ['The Eldest Reborn'], theirHand: ['Shock'], theirs: ['Memnite'] });
  p.cast('The Eldest Reborn');
  const res = p.log().filter((l) => /Eldest Reborn/.test(l));
  expect(p.find('The Eldest Reborn').counters.LORE).toBe(2);
  expect(res.findIndex((l) => /Chapter II\b/.test(l))).toBeLessThan(res.findIndex((l) => /Chapter I\b/.test(l)));
});

describe('mana abilities that do something first', () => {
  it('Metalworker adds mana at once and Rings of Brighthearth stays quiet', () => {
    const p = new Play({ mine: ['Metalworker', 'Rings of Brighthearth'], hand: ['Mind Stone', 'Ornithopter'] });
    p.activate('Metalworker', /./, { cards: ['Mind Stone', 'Ornithopter'] });
    expect(p.game.g.player(p.me).mana.C).toBeGreaterThanOrEqual(4);
    expect(p.log().some((l) => /Rings of Brighthearth/.test(l))).toBe(false);
  });
  it('Nykthos too', () => {
    const p = new Play({ mine: ['Nykthos, Shrine to Nyx', 'Rings of Brighthearth', 'Phyrexian Obliterator'] });
    p.activate('Nykthos, Shrine to Nyx', /[Cc]hoose a color/, { option: /black/i });
    expect(p.log().some((l) => /Rings of Brighthearth triggers/.test(l))).toBe(false);
  });
});

it("the turn does not pass by while Lion's Eye Diamond can be used", () => {
  const p = new Play({ mine: ["Lion's Eye Diamond", "Ashnod's Altar"] });
  for (const o of p.game.g.battlefieldOf(p.me)) if (p.game.g.nameOf(o) !== "Lion's Eye Diamond") o.tapped = true;
  p.game.g.touch(); p.game.refreshPending();
  expect(p.game.g.s.step).toBe('main1');
  expect(actions(p).some((l) => /Lion's Eye Diamond/.test(l))).toBe(true);
});
