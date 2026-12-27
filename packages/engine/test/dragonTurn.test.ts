// AGR's Dragon turn (2026-12-27): Miirym, two Lathlisses, Sarkhan, Temur Ascendancy and Roaming Throne all watching the same Dragons enter.
import { describe, expect, it } from 'vitest';
import { chars } from '../src/characteristics.js';
import { Play } from './play.js';

const times = (p: Play, from: number, re: RegExp) => p.log().slice(from).filter((l) => re.test(l)).length;
const treasures = (p: Play) => p.all('Treasure Token').length;
const isDragon = (p: Play, name: string) => p.all(name).every((o) => chars(p.game.g, o).subtypes.includes('Dragon'));

describe('a turn full of Dragons', () => {
  it('sets off every trigger the right number of times', () => {
    const p = new Play({ mine: ['Miirym, Sentinel Wyrm', 'Temur Ascendancy'], library: Array(40).fill('Opt'),
      hand: ['Ancient Copper Dragon', 'Lathliss, Dragon Queen', 'Sarkhan, Soul Aflame', 'Ancient Gold Dragon', 'Roaming Throne'] });
    p.cast('Ancient Copper Dragon', { option: /^Yes$/ });
    expect(p.all('Ancient Copper Dragon')).toHaveLength(2);
    expect(p.zone('hand')).toHaveLength(4 + 2);
    let at = p.log().length;
    p.attack(['Miirym, Sentinel Wyrm', 'Ancient Copper Dragon']);
    expect(p.life(p.opp)).toBe(40 - 18);
    const rolled = p.log().slice(at).flatMap((l) => (/rolls a d20: (\d+)/.exec(l) ? [Number(/: (\d+)/.exec(l)![1])] : []));
    expect(rolled).toHaveLength(2);
    expect(treasures(p)).toBe(rolled[0] + rolled[1]);

    p.cast('Lathliss, Dragon Queen', { option: /^Yes$/ });
    // the copy isn't legendary, so both stay; a token doesn't set the first one off
    expect(p.all('Lathliss, Dragon Queen')).toHaveLength(2);
    expect(p.all('Dragon Token')).toHaveLength(0);
    p.cast('Sarkhan, Soul Aflame');
    expect(p.all('Sarkhan, Soul Aflame')).toHaveLength(1);

    at = p.log().length;
    p.cast('Ancient Gold Dragon', { option: /^Yes$/ });
    expect(p.all('Ancient Gold Dragon')).toHaveLength(2);
    expect(p.all('Dragon Token')).toHaveLength(2);
    expect(times(p, at, /^Temur Ascendancy triggers/)).toBe(4);
    // as a copy of Ancient Gold Dragon Sarkhan has no ability of his own to see the two 5/5s enter
    expect(times(p, at, /^Sarkhan, Soul Aflame triggers/)).toBe(2);
    expect(p.size('Sarkhan, Soul Aflame')).toBe('7/10');

    at = p.log().length;
    p.cast('Roaming Throne', { option: /^(Yes|Dragon)$/ });
    // it is a Dragon as it enters, and already doubles the triggers it causes
    expect(times(p, at, /^Lathliss, Dragon Queen triggers/)).toBe(4);
    expect(times(p, at, /^Miirym, Sentinel Wyrm triggers/)).toBe(2);
    expect(times(p, at, /^Temur Ascendancy triggers/)).toBe(7);
    expect(times(p, at, /^Sarkhan, Soul Aflame triggers/)).toBe(0);
    expect(p.all('Roaming Throne')).toHaveLength(3);
    expect(isDragon(p, 'Roaming Throne')).toBe(true);
    expect(p.all('Dragon Token')).toHaveLength(6);

    // the next turn: Sarkhan is himself again, and three Thrones make each Copper Dragon trigger four times
    p.toMyNextTurn();
    expect(p.size('Sarkhan, Soul Aflame')).toBe('2/4');
    at = p.log().length;
    p.attack(['Ancient Copper Dragon']);
    expect(times(p, at, /^Ancient Copper Dragon triggers/)).toBe(8);
    expect(times(p, at, /rolls a d20/)).toBe(8);
  });

  it('says so when Sarkhan is told not to copy the Dragon, and asks in the words of the card', () => {
    const p = new Play({ mine: ['Sarkhan, Soul Aflame'], hand: ['Ancient Gold Dragon'] });
    const asked: string[] = [];
    const inner = p as unknown as { answer(d: { kind: string; prompt?: string }, a: object): unknown };
    const answer = inner.answer.bind(p);
    inner.answer = (d, a) => { if (d.kind === 'chooseOption') asked.push(d.prompt ?? ''); return answer(d, a); };
    p.cast('Ancient Gold Dragon', { option: /^No$/ });
    expect(p.size('Sarkhan, Soul Aflame')).toBe('2/4');
    expect(p.log().at(-1)).toMatch(/chooses not to use Sarkhan, Soul Aflame's ability/);
    expect(p.log().some((l) => /Sarkhan, Soul Aflame resolves/.test(l))).toBe(false);
    expect(asked).toEqual([expect.stringMatching(/^Sarkhan, Soul Aflame: Whenever a Dragon you control enters, you may have .*\?$/)]);
  });
  it('says when 2 life was paid for a shock land', () => {
    for (const pay of [true, false]) {
      const p = new Play({ hand: ['Three Visits'], library: ['Overgrown Tomb'] });
      p.cast('Three Visits', { option: pay ? /^Pay$/ : /^Don't pay$/, cards: ['Overgrown Tomb'] });
      expect(p.life()).toBe(pay ? 38 : 40);
      expect(p.find('Overgrown Tomb').tapped).toBe(!pay);
      expect(p.log().some((l) => /pays 2 life for Overgrown Tomb/.test(l))).toBe(pay);
    }
  });

  it('with three Thrones, every Scourge of Valkas sees every Dragon four times', () => {
    // the report of turn 25, resolved to the end
    const p = new Play({ mine: ['Miirym, Sentinel Wyrm', 'Lathliss, Dragon Queen', 'Roaming Throne', 'Roaming Throne', 'Roaming Throne', 'Temur Ascendancy', 'Sarkhan, Soul Aflame'],
      hand: ['Scourge of Valkas'], library: Array(60).fill('Opt') });
    for (const t of p.all('Roaming Throne')) t.chosen.type = 'Dragon';
    p.game.g.player(p.opp).life = 100_000;
    const at = p.log().length;
    p.cast('Scourge of Valkas', { option: /^No$/, targets: ['opp'] });
    let scourges = 1, dragons = 1, expected = 4;
    for (const l of p.log().slice(at)) {
      if (/creates a token copy of Scourge/.test(l)) { scourges++; dragons++; expected += 4 * scourges; }
      if (/creates 1 Dragon Token/.test(l)) { dragons++; expected += 4 * scourges; }
    }
    expect(p.all('Scourge of Valkas')).toHaveLength(5);
    expect(p.all('Dragon Token')).toHaveLength(4);
    expect(dragons).toBe(9);
    expect(times(p, at, /^Scourge of Valkas triggers/)).toBe(expected);
    expect(times(p, at, / deals \d+ damage to P2/)).toBe(expected); // the Dragon that entered deals it
    // an enchantment and a Human are not doubled
    expect(times(p, at, /^Temur Ascendancy triggers/)).toBe(dragons);
    expect(times(p, at, /^Sarkhan, Soul Aflame triggers/)).toBe(dragons);
  });

  it('says that Smothering Tithe was paid for', () => {
    const paid = new Play({ mine: ['Smothering Tithe'], theirLibrary: ['Opt'] }).toOpponentsTurn({ option: /^Pay$/ });
    expect(paid.all('Treasure Token')).toHaveLength(0);
    expect(paid.log().some((l) => /pays \{2\} for Smothering Tithe/.test(l))).toBe(true);
    const not = new Play({ mine: ['Smothering Tithe'], theirLibrary: ['Opt'] }).toOpponentsTurn({ option: /^Don't pay$/ });
    expect(not.all('Treasure Token')).toHaveLength(1);
    expect(not.log().some((l) => /pays/.test(l))).toBe(false);
  });

  it("Sefris of the Hidden Ways doesn't see her own death, or what dies with her, but sees the rest", () => {
    const ventures = (p: Play) => times(p, 0, /^Sefris of the Hidden Ways triggers/);
    expect(ventures(new Play({ mine: ['Sefris of the Hidden Ways'], hand: ['Murder'] }).cast('Murder', { targets: ['Sefris of the Hidden Ways'] }))).toBe(0);
    expect(ventures(new Play({ mine: ['Sefris of the Hidden Ways', 'Grizzly Bears'], hand: ['Wrath of God'] }).cast('Wrath of God'))).toBe(0);
    expect(ventures(new Play({ mine: ['Sefris of the Hidden Ways', 'Grizzly Bears'], hand: ['Murder'] }).cast('Murder', { targets: ['Grizzly Bears'] }))).toBe(1);
    // ordinary "dies" abilities still look back at a wipe
    const p = new Play({ mine: ['Blood Artist', 'Grizzly Bears'], hand: ['Wrath of God'] }).cast('Wrath of God', { targets: ['opp'] });
    expect(times(p, 0, /^Blood Artist triggers/)).toBe(2);
  });
});
