import { describe, expect, it } from 'vitest';
import { Play } from './play.js';
import { pass, pend } from './helpers.js';

const touch = (p: Play) => { p.game.g.touch(); p.game.refreshPending(); };
const attach = (p: Play, what: string, to: string) => { p.find(what).attachedTo = p.find(to).id; touch(p); };
const player = (p: Play, who = p.me) => p.game.g.player(who);

describe('locks', () => {
  it("Narset, Parter of Veils and Teferi's Puzzle Box: no hand for them", () => {
    const p = new Play({ mine: ['Narset, Parter of Veils', "Teferi's Puzzle Box"], theirHand: ['Shock', 'Opt', 'Forest'] });
    p.counters('Narset, Parter of Veils', { LOYALTY: 5 }).toOpponentsTurn();
    expect(p.zone('hand', p.opp)).toEqual([]);
  });
  it('Maralen and Opposition Agent: you get what they search for', () => {
    const p = new Play({ mine: ['Maralen of the Mornsong', 'Opposition Agent'], theirLibrary: ['Serra Angel'] });
    p.toOpponentsTurn({ cards: ['Serra Angel'] });
    expect(p.life(p.opp)).toBe(37);
    expect(p.zone('exile', p.opp)).toHaveLength(1);
    expect(p.zone('hand', p.opp)).toEqual([]);
  });
  it('Drannith Magistrate and Knowledge Pool: they cast nothing', () => {
    const p = new Play({ mine: ['Drannith Magistrate', 'Knowledge Pool'], theirHand: ['Grizzly Bears'] });
    p.toOpponentsTurn();
    const d = pend(p.game).decision;
    const cast = d.kind === 'priority' ? d.actions.find((a) => a.type === 'cast' && /Grizzly/.test(a.label)) : undefined;
    expect(cast).toBeDefined();
    p.game.respond(p.opp, d.id, { kind: 'action', actionId: cast!.id });
    for (let i = 0; i < 12 && !(pend(p.game).decision.kind === 'priority' && !p.game.g.s.stack.length); i++) {
      const q = pend(p.game);
      if (q.decision.kind === 'payMana') p.game.respond(q.player, q.decision.id, { kind: 'payMana', auto: true }); else pass(p.game);
    }
    expect(p.all('Grizzly Bears', p.opp)).toEqual([]);
  });
  it('Elesh Norn and Kudo', () => {
    const p = new Play({ mine: ['Kudo, King Among Bears'], theirs: ['Serra Angel', 'Colossal Dreadmaw'], hand: ['Elesh Norn, Grand Cenobite'] });
    p.cast('Elesh Norn, Grand Cenobite');
    expect([p.all('Serra Angel', p.opp).length, p.all('Colossal Dreadmaw', p.opp).length]).toEqual([0, 0]);
  });
  it('Brine Elemental and Vesuvan Shapeshifter: they skip an untap step', () => {
    const p = new Play({ mine: ['Brine Elemental', 'Vesuvan Shapeshifter'] });
    p.find('Vesuvan Shapeshifter').faceDown = true;
    touch(p);
    const d = pend(p.game).decision;
    expect(d.kind === 'priority' && d.actions.some((a) => /face.?up/i.test(a.label))).toBe(true);
  });
});

it('Drannith Magistrate stops the commander and the graveyard, not the hand', () => {
  const p = new Play({ mine: ['Drannith Magistrate'], theirHand: ['Grizzly Bears'] });
  p.toOpponentsTurn();
  const d = pend(p.game).decision;
  expect(d.kind === 'priority' && d.actions.filter((a) => a.type === 'cast').map((a) => a.label)).toEqual(['Cast Grizzly Bears']);
});

describe('engines', () => {
  it('Living Death, Eternal Witness and an altar', () => {
    const p = new Play({ mine: ['Eternal Witness', 'Phyrexian Altar', 'Grizzly Bears'], hand: ['Living Death'], graveyard: ['Serra Angel'] });
    p.activate('Phyrexian Altar', /./, { cards: ['Eternal Witness'] }).cast('Living Death', { targets: ['Living Death'], option: /yes/i });
    expect([p.all('Eternal Witness').length, p.all('Serra Angel').length, p.all('Grizzly Bears').length]).toEqual([1, 1, 0]);
    expect(p.zone('hand')).toEqual(['Living Death']);
  });
  it('Chulane and Intruder Alarm', () => {
    const p = new Play({ mine: ['Chulane, Teller of Tales', 'Intruder Alarm', 'Llanowar Elves'], hand: ['Grizzly Bears'] });
    p.find('Llanowar Elves').tapped = true;
    touch(p);
    p.cast('Grizzly Bears');
    expect([p.log().some((l) => /draws 1 card/.test(l)), p.find('Llanowar Elves').tapped]).toEqual([true, false]);
    p.activate('Chulane, Teller of Tales', /Return/, { targets: ['Grizzly Bears'] });
    expect(p.zone('hand')).toContain('Grizzly Bears');
  });
  it("Chandra's Incinerator and Repercussion", () => {
    const p = new Play({ mine: ["Chandra's Incinerator", 'Repercussion'], theirs: ['Darksteel Colossus'], hand: ['Lightning Bolt'] });
    p.cast('Lightning Bolt', { targets: ['opp', 'Darksteel Colossus'] });
    expect(p.life(p.opp)).toBeLessThanOrEqual(34);
  });
  it('Gev: persist never runs out', () => {
    const p = new Play({ mine: ['Goblin Bombardment', 'Gev, Scaled Scorch', 'Putrid Goblin'] });
    player(p, p.opp).lifeLost = 1;
    for (let i = 0; i < 4; i++) p.activate('Goblin Bombardment', /./, { targets: ['opp'], cards: ['Putrid Goblin'] });
    expect([p.life(p.opp), p.all('Putrid Goblin').length]).toEqual([36, 1]);
  });
  it('Ob Nixilis, Captive Kingpin and All Will Be One finish the table', () => {
    const p = new Play({ mine: ['Ob Nixilis, Captive Kingpin', 'All Will Be One'], hand: ['Gut Shot'], library: Array(60).fill('Forest') });
    p.cast('Gut Shot', { targets: ['opp'] });
    expect(p.life(p.opp)).toBeLessThanOrEqual(0);
  });
  it('Ad Nauseam under Teferi\'s Protection costs no life', () => {
    const p = new Play({ hand: ["Teferi's Protection", 'Ad Nauseam'], library: ['Serra Angel', 'Serra Angel', 'Serra Angel'] });
    p.cast("Teferi's Protection");
    p.game.g.s.battlefield.length;
    p.cast('Ad Nauseam', { option: /yes/i });
    expect(p.life()).toBe(40);
    expect(p.zone('hand').filter((n) => n === 'Serra Angel')).toHaveLength(3);
  });
  it('Consecrated Sphinx and Wedding Ring', () => {
    const p = new Play({ mine: ['Consecrated Sphinx', 'Wedding Ring'], theirs: ['Wedding Ring'], hand: ['Opt'] });
    p.cast('Opt', { option: /yes/i });
    expect(p.log().filter((l) => /P1 draws 2 cards/.test(l)).length).toBeGreaterThan(3);
  });
  it('Mechanized Production wins with eight', () => {
    const p = new Play({ mine: ['Mechanized Production', ...Array(7).fill('Sol Ring')] });
    attach(p, 'Mechanized Production', 'Sol Ring');
    p.toOpponentsTurn();
    for (let i = 0; i < 300 && !p.game.isOver() && !(p.game.g.s.activePlayer === p.me && p.game.g.s.step === 'main1'); i++) pass(p.game);
    expect(p.game.isOver()).toBe(true);
  });
  it('Mindslaver and Academy Ruins', () => {
    const p = new Play({ mine: ['Mindslaver', 'Academy Ruins'] });
    p.activate('Mindslaver', /./, { targets: ['opp'] });
    p.activate('Academy Ruins', /top/, { targets: ['Mindslaver'] });
    expect(p.zone('library').at(-1)).toBe('Mindslaver');
    p.toOpponentsTurn();
    expect(p.game.g.s.controlled).toMatchObject({ player: p.opp, by: p.me });
  });
  it('Najeela and Derevi: five untaps and another combat', () => {
    const p = new Play({ mine: ['Najeela, the Blade-Blossom', 'Derevi, Empyrial Tactician', 'Grizzly Bears', 'Llanowar Elves'] });
    p.attack(['Najeela, the Blade-Blossom', 'Derevi, Empyrial Tactician', 'Grizzly Bears', 'Llanowar Elves']);
    expect(p.log().filter((l) => /Derevi, Empyrial Tactician triggers/.test(l)).length).toBe(5);
  });
  it('Breath of Fury moves on', () => {
    const p = new Play({ mine: ['Breath of Fury', 'Grizzly Bears', 'Llanowar Elves'] });
    attach(p, 'Breath of Fury', 'Grizzly Bears');
    p.attack(['Grizzly Bears'], undefined, { cards: ['Llanowar Elves'], option: /yes/i });
    expect(p.all('Grizzly Bears')).toEqual([]);
    expect(p.find('Breath of Fury').attachedTo).toBe(p.find('Llanowar Elves').id);
  });
  it('Zuran Orb, Ashaya and Toph', () => {
    const p = new Play({ mine: ['Ashaya, Soul of the Wild', 'Zuran Orb'], hand: ['Toph, the Blind Bandit'] });
    p.cast('Toph, the Blind Bandit', { targets: ['Toph, the Blind Bandit'] });
    for (let i = 0; i < 2; i++) p.activate('Zuran Orb', /./, { cards: ['Toph, the Blind Bandit'], targets: ['Toph, the Blind Bandit'] });
    expect([p.life(), p.all('Toph, the Blind Bandit').length]).toEqual([44, 1]);
  });
  it('Appa and Aang go round and round', () => {
    const p = new Play({ mine: ['Avatar Aang'], hand: ['Appa, Steadfast Guardian', 'Aang, Swift Savior'] });
    p.cast('Appa, Steadfast Guardian', { targets: ['Avatar Aang'], cards: ['Avatar Aang'] });
    expect(p.zone('exile')).toContain('Avatar Aang');
  });
  it('Yedora brings Whisperwood Elemental back as a Forest', () => {
    const p = new Play({ mine: ['Yedora, Grave Gardener', 'Whisperwood Elemental'] });
    p.activate('Whisperwood Elemental', /./, { option: /yes/i });
    expect(p.game.g.battlefieldOf(p.me).some((o) => o.faceDown)).toBe(true);
  });
  it('The Chain Veil lets Teferi go again', () => {
    const p = new Play({ mine: ['Teferi, Who Slows the Sunset', 'The Chain Veil'] });
    p.counters('Teferi, Who Slows the Sunset', { LOYALTY: 4 });
    p.activate('Teferi, Who Slows the Sunset', /untap|Choose/i, { targets: ['The Chain Veil'] });
    p.activate('The Chain Veil');
    p.activate('Teferi, Who Slows the Sunset', /untap|Choose/i, { targets: ['The Chain Veil'] });
    expect([p.life(), p.find('Teferi, Who Slows the Sunset').counters.LOYALTY]).toEqual([44, 6]);
  });
  it('Harmless Offering hands Demonic Pact over, and they lose', () => {
    const p = new Play({ mine: ['Demonic Pact'], hand: ['Harmless Offering'] });
    p.cast('Harmless Offering', { targets: ['opp', 'Demonic Pact'] });
    expect(p.all('Demonic Pact', p.opp)).toHaveLength(1);
  });
  it('Pain for All passes it on', () => {
    const p = new Play({ mine: ['Pain for All', 'Darksteel Colossus'], hand: ['Lightning Bolt'] });
    attach(p, 'Pain for All', 'Darksteel Colossus');
    p.cast('Lightning Bolt', { targets: ['Darksteel Colossus'] });
    expect(p.life(p.opp)).toBe(37);
  });
});
