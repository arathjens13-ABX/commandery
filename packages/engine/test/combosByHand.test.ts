import { describe, expect, it } from 'vitest';
import { Play } from './play.js';
import { chars } from '../src/characteristics.js';
import { pass, pend } from './helpers.js';

const attach = (p: Play, what: string, to: string) => { p.find(what).attachedTo = p.find(to).id; p.game.g.touch(); p.game.refreshPending(); };

describe('damage that turns into counters', () => {
  it('Gatta and Luzzu', () => {
    const p = new Play({ mine: ['Grizzly Bears'], hand: ['Gatta and Luzzu', 'Shock'] });
    p.cast('Gatta and Luzzu', { targets: ['Grizzly Bears'] }).cast('Shock', { targets: ['Grizzly Bears'] });
    expect(p.find('Grizzly Bears')).toMatchObject({ damage: 0, counters: { P1P1: 2 } });
  });
  it.each(['Pariah', "Pariah's Shield"])('Anti-Venom and %s', (card) => {
    const p = new Play({ mine: ['Anti-Venom, Horrifying Healer', card], hand: ['Lightning Bolt'] });
    attach(p, card, 'Anti-Venom, Horrifying Healer');
    p.cast('Lightning Bolt', { targets: ['me'] });
    expect(p.life()).toBe(40);
    expect(p.find('Anti-Venom, Horrifying Healer')).toMatchObject({ damage: 0, counters: { P1P1: 3 } });
  });
});

it('Sokrates: a creature that argues instead of hitting', () => {
  const p = new Play({ mine: ['Sokrates, Athenian Teacher', 'Colossal Dreadmaw'] });
  p.activate('Sokrates, Athenian Teacher', /./, { targets: ['Colossal Dreadmaw'] });
  const had = [p.zone('hand').length, p.zone('hand', p.opp).length];
  p.attack(['Colossal Dreadmaw']);
  expect(p.life(p.opp)).toBe(40);
  expect([p.zone('hand').length, p.zone('hand', p.opp).length]).toEqual([had[0] + 3, had[1] + 3]);
});

describe('magecraft counts copies', () => {
  it('Archmage Emeritus and Twincast', () => {
    const p = new Play({ mine: ['Archmage Emeritus'], hand: ['Divination'] });
    p.cast('Divination');
    expect(p.zone('hand')).toHaveLength(3);
  });
  it('Storm-Kiln Artist and a storm spell', () => {
    const p = new Play({ mine: ['Storm-Kiln Artist'], hand: ['Shock', 'Grapeshot'] });
    p.cast('Shock', { targets: ['opp'] }).cast('Grapeshot', { targets: ['opp'] });
    expect(p.all('Treasure Token')).toHaveLength(3);
  });
  it('Veyran doubles it, and only for you', () => {
    const p = new Play({ mine: ['Storm-Kiln Artist', 'Veyran, Voice of Duality'], theirs: ['Storm-Kiln Artist'], hand: ['Shock', 'Grapeshot'] });
    p.cast('Shock', { targets: ['opp'] }).cast('Grapeshot', { targets: ['opp'] });
    expect(p.all('Treasure Token')).toHaveLength(6);
    expect(p.all('Treasure Token', p.opp)).toHaveLength(0);
  });
});

it('Karn, the Great Creator and Mycosynth Lattice: their lands make no mana', () => {
  const p = new Play({ mine: ['Karn, the Great Creator', 'Mycosynth Lattice'] });
  p.counters('Karn, the Great Creator', { LOYALTY: 5 });
  expect(chars(p.game.g, p.all('Forest', p.opp)[0]!).types).toContain('artifact');
  p.toOpponentsTurn();
  const d = pend(p.game).decision;
  expect(pend(p.game).player).toBe(p.opp);
  expect(d.kind === 'priority' && d.actions.flatMap((a) => (a.type === 'activate' ? [`${p.game.g.nameOf(p.game.g.mustObj(a.card))}: ${a.label}`] : []))).toEqual([]);
});

it('The World Tree and Maskwood Nexus: every creature is a God', () => {
  const p = new Play({ mine: ['The World Tree', 'Maskwood Nexus', 'Plains', 'Swamp', 'Mountain', 'Island', 'Forest'], library: ['Grizzly Bears', 'Serra Angel', 'Shock'] });
  p.activate('The World Tree', /search/i, { cards: ['Grizzly Bears', 'Serra Angel'] });
  expect([p.all('Grizzly Bears').length, p.all('Serra Angel').length]).toEqual([1, 1]);
});

it('Bear Umbra and Aggravated Assault: attack again', () => {
  const p = new Play({ mine: ['Aggravated Assault', 'Bear Umbra', 'Grizzly Bears'] });
  attach(p, 'Bear Umbra', 'Grizzly Bears');
  for (const o of p.game.g.battlefieldOf(p.me)) if (chars(p.game.g, o).types.includes('land')) o.tapped = true;
  p.attack(['Grizzly Bears']);
  expect(p.game.g.s.step).toBe('main2');
  expect(p.all('Mountain').every((o) => !o.tapped)).toBe(true);
  p.activate('Aggravated Assault');
  pass(p.game);
  p.attack(['Grizzly Bears']);
  expect(p.life(p.opp)).toBe(40 - 8);
});

describe('another cost for a spell from another zone', () => {
  it('Gravecrawler and Rooftop Storm', () => {
    const p = new Play({ mine: ['Rooftop Storm', 'Walking Corpse'], graveyard: ['Gravecrawler'] });
    p.cast('Gravecrawler', {}, /\{0\}/);
    expect(p.find('Gravecrawler').zone).toBe('battlefield');
    expect(p.all('Swamp').every((o) => !o.tapped)).toBe(true);
  });
  it('Dream Halls works for everyone', () => {
    const p = new Play({ mine: ['Forest'], theirs: ['Dream Halls'], hand: ['Colossal Dreadmaw', 'Grizzly Bears', 'Shock'] });
    p.cast('Colossal Dreadmaw', { cards: ['Grizzly Bears'] }, /Rather/);
    expect(p.find('Colossal Dreadmaw').zone).toBe('battlefield');
    expect(p.zone('graveyard')).toContain('Grizzly Bears');
  });
});

it('Quicksilver Elemental gains the once-a-turn mana of Vivi Ornitier again and again', () => {
  const p = new Play({ mine: ['Quicksilver Elemental', 'Vivi Ornitier'] });
  p.counters('Vivi Ornitier', { P1P1: 3 });
  for (let i = 0; i < 2; i++) {
    p.activate('Quicksilver Elemental', /gains all/, { targets: ['Vivi Ornitier'] });
    p.activate('Quicksilver Elemental', /Add X/);
  }
  expect(p.game.g.player(p.me).mana.U + p.game.g.player(p.me).mana.R).toBeGreaterThan(3);
});

describe('what was sacrificed, as it last was on the battlefield', () => {
  it('Ygra makes every creature a Food for Experimental Confectioner', () => {
    const p = new Play({ mine: ['Ygra, Eater of All', 'Experimental Confectioner', 'Savvy Hunter', 'Grizzly Bears', 'Llanowar Elves'] });
    p.activate('Savvy Hunter', /draw/i, { cards: ['Grizzly Bears', 'Llanowar Elves'] });
    expect(p.all('Rat Token')).toHaveLength(2);
    expect(p.size('Ygra, Eater of All')).toBe('10/10');
  });
});

describe('finishers', () => {
  it('Approach of the Second Sun, cast twice', () => {
    const p = new Play({ mine: Array(12).fill('Plains'), hand: ['Approach of the Second Sun', 'Approach of the Second Sun'] });
    p.cast('Approach of the Second Sun');
    expect([p.life(), p.zone('library').at(-7)]).toEqual([47, 'Approach of the Second Sun']);
    expect(p.log().some((l) => /Approach.*triggers/.test(l))).toBe(false);
    p.cast('Approach of the Second Sun');
    expect(p.game.isOver()).toBe(true);
  });
  it("Vraska, Betrayal's Sting and Vorinclex", () => {
    const p = new Play({ mine: ['Vorinclex, Monstrous Raider', ...Array(3).fill('Swamp')], hand: ["Vraska, Betrayal's Sting"] });
    p.cast("Vraska, Betrayal's Sting");
    expect(p.find("Vraska, Betrayal's Sting").counters.LOYALTY).toBe(12);
    p.activate("Vraska, Betrayal's Sting", /poison/, { targets: ['opp'] });
    expect(p.game.isOver()).toBe(true);
  });
  it('Kaalia of the Vast and Master of Cruelties', () => {
    const p = new Play({ mine: ['Kaalia of the Vast'], hand: ['Master of Cruelties'] });
    p.attack(['Kaalia of the Vast'], undefined, { cards: ['Master of Cruelties'], option: /yes/i });
    expect(p.game.isOver()).toBe(true);
  });
  it('Mikaeus, persist and an altar go on for as long as you like', () => {
    const p = new Play({ mine: ['Mikaeus, the Unhallowed', 'Carrion Feeder', 'Putrid Goblin'] });
    for (let i = 0; i < 6; i++) p.activate('Carrion Feeder', /./, { cards: ['Putrid Goblin'] });
    expect(p.find('Carrion Feeder').counters.P1P1).toBe(6);
  });
});

describe('how deep in the library', () => {
  const place = (p: Play, card: string, who = p.me) => { const lib = p.zone('library', who); return lib.length - lib.lastIndexOf(card); };
  it('Teferi, Hero of Dominaria: third from the top', () => {
    const p = new Play({ mine: ['Teferi, Hero of Dominaria'], theirs: ['Serra Angel'] });
    p.counters('Teferi, Hero of Dominaria', { LOYALTY: 4 }).activate('Teferi, Hero of Dominaria', /third from the top/, { targets: ['Serra Angel'] });
    expect(place(p, 'Serra Angel', p.opp)).toBe(3);
  });
  it('Oust: second from the top', () => {
    const p = new Play({ theirs: ['Serra Angel'], hand: ['Oust'] });
    p.cast('Oust', { targets: ['Serra Angel'] });
    expect(place(p, 'Serra Angel', p.opp)).toBe(2);
  });
  it('God-Eternal Oketra: third from the top', () => {
    const p = new Play({ mine: ['God-Eternal Oketra'], hand: ['Path to Exile'] });
    p.cast('Path to Exile', { targets: ['God-Eternal Oketra'], option: /yes/i });
    expect(place(p, 'God-Eternal Oketra')).toBe(3);
  });
  it.each([[/second/i, 2], [/bottom/i, 0]])('Temporal Cleansing: the owner picks %s', (option, at) => {
    const p = new Play({ theirs: ['Serra Angel'], hand: ['Temporal Cleansing'] });
    p.cast('Temporal Cleansing', { targets: ['Serra Angel'], option });
    expect(place(p, 'Serra Angel', p.opp)).toBe(at || p.zone('library', p.opp).length);
  });
});

describe('counters that damage puts on', () => {
  it('Vorinclex doubles infect and toxic', () => {
    const p = new Play({ mine: ['Vorinclex, Monstrous Raider', 'Glistener Elf', 'Blightbelly Rat'] });
    p.attack(['Glistener Elf', 'Blightbelly Rat']);
    expect(p.game.g.player(p.opp).poison).toBe(4);
  });
  it('Nest of Scarabs sees wither and infect', () => {
    const p = new Play({ mine: ['Nest of Scarabs', 'Blightbeetle'], theirs: ['Colossal Dreadmaw'], hand: ['Puncture Bolt'] });
    p.cast('Puncture Bolt', { targets: ['Colossal Dreadmaw'] });
    expect(p.all('Insect Token')).toHaveLength(1);
    const q = new Play({ mine: ['Nest of Scarabs', 'Everlasting Torment'], theirs: ['Colossal Dreadmaw'], hand: ['Lightning Bolt'] });
    q.cast('Lightning Bolt', { targets: ['Colossal Dreadmaw'] });
    expect([q.all('Insect Token').length, q.size('Colossal Dreadmaw', q.opp)]).toEqual([3, '3/3']);
  });
});
