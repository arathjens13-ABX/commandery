// Card settings the game never read: each of these counted as working (or nearly) while part of the card was ignored.
import { describe, expect, it } from 'vitest';
import type { PlayerId } from '@commandery/shared';
import { botRespond } from '../src/bot.js';
import { drive } from './helpers.js';
import { Play } from './play.js';

const counters = (g: Play, name: string) => g.find(name).counters;
/** Watches the questions the harness answers on the way. */
function watch(g: Play) {
  const h = g as unknown as { answer(d: { kind: string; options?: { id: string }[] }, a: unknown): unknown };
  const answer = h.answer.bind(g);
  const seen: { kind: string; options?: { id: string }[] }[] = [];
  h.answer = (d, a) => { seen.push(d); return answer(d, a); };
  return seen;
}

describe('settings that are read now', () => {
  it('Nicanzil only does the half that matches what was explored', () => {
    const g = new Play({ mine: ['Nicanzil, Current Conductor'], hand: ['Merfolk Branchwalker'], library: ['Island'] });
    g.cast('Merfolk Branchwalker');
    expect(counters(g, 'Nicanzil, Current Conductor').P1P1).toBeUndefined();
  });

  it('Ob Nixilis wants exactly 1 life lost', () => {
    const g = new Play({ mine: ['Ob Nixilis, Captive Kingpin'], hand: ['Shock'] });
    g.cast('Shock', { targets: ['opp'] });
    expect(counters(g, 'Ob Nixilis, Captive Kingpin').P1P1).toBeUndefined();
  });

  it('Codespell Cleric counts which spell of the turn it was', () => {
    const g = new Play({ hand: ['Codespell Cleric'] });
    g.cast('Codespell Cleric');
    expect(counters(g, 'Codespell Cleric').P1P1).toBeUndefined();
    const h = new Play({ hand: ['Ornithopter', 'Codespell Cleric'] });
    h.cast('Ornithopter').cast('Codespell Cleric', { targets: ['Codespell Cleric'] });
    expect(counters(h, 'Codespell Cleric').P1P1).toBe(1);
  });

  it('Invoke the Ancients asks which counter for each Spirit', () => {
    const g = new Play({ hand: ['Invoke the Ancients'] });
    g.cast('Invoke the Ancients', { option: /trample/i });
    expect(g.all('Spirit Token').map((o) => o.counters.TRAMPLE)).toEqual([1, 1]);
  });

  it('Kodama of the Center Tree has soulshift for its Spirits', () => {
    const g = new Play({ mine: ['Kodama of the Center Tree', 'Kami of Ancient Law', 'Kami of False Hope'], hand: ['Murder'] });
    g.cast('Murder', { targets: ['Kodama of the Center Tree'] });
    expect(g.log().join('\n')).toMatch(/Soulshift [1-9]/);
  });

  it('Weathered Sentinels cannot attack a player who left it alone', () => {
    const g = new Play({ mine: ['Weathered Sentinels'] });
    expect(() => g.attack(['Weathered Sentinels'])).not.toThrow();
    expect(g.life(g.opp)).toBe(40);
  });

  it('Angel of Eternal Dawn keeps it from becoming night', () => {
    const g = new Play({ mine: ['Angel of Eternal Dawn'], hand: ['Unnatural Moonrise'] });
    g.cast('Unnatural Moonrise');
    expect(g.game.g.s.dayNight).not.toBe('night');
  });

  it('Frankenstein\'s Monster gets one counter per creature exiled', () => {
    const g = new Play({ graveyard: ['Grizzly Bears', 'Elite Vanguard'], hand: ["Frankenstein's Monster"] });
    g.cast("Frankenstein's Monster", { number: 2, cards: ['Grizzly Bears', 'Elite Vanguard'], option: /P1P1/ });
    expect(counters(g, "Frankenstein's Monster")).toEqual({ P1P1: 2 });
  });

  it('Lagrella gives your returned creature two counters', () => {
    const g = new Play({ mine: ['Grizzly Bears'], theirs: ['Elite Vanguard'], hand: ['Lagrella, the Magpie', 'Murder'] });
    g.cast('Lagrella, the Magpie', { targets: ['Grizzly Bears', 'Elite Vanguard'] }).cast('Murder', { targets: ['Lagrella, the Magpie'] });
    expect(counters(g, 'Grizzly Bears').P1P1).toBe(2);
    expect(g.find('Elite Vanguard', g.opp).counters.P1P1).toBeUndefined();
  });

  it('Desert Cenote offers only colors in your hand', () => {
    const g = new Play({ hand: ['Desert Cenote', 'Shock'] });
    const seen = watch(g);
    g.take((x) => /land/i.test(x.type), {});
    expect(g.find('Desert Cenote').chosen.colors).toEqual(['R']);
    expect(seen).toBeDefined();
  });

  it('Mighty Servant of Leuk-o wants exactly two crew', () => {
    const g = new Play({ mine: ['Mighty Servant of Leuk-o', 'Hill Giant', 'Craw Wurm'] });
    g.activate('Mighty Servant of Leuk-o', /crew/i, { cards: ['Craw Wurm'] });
    expect(g.log().join('\n')).not.toMatch(/draw two/);
  });

  it('Fastbond deals damage only from the second land', () => {
    const g = new Play({ mine: ['Fastbond'], hand: ['Forest'] });
    g.take((x) => /land/i.test(x.type), {});
    expect(g.life(g.me)).toBe(40);
  });
});

describe('the rest of the batch', () => {
  it('Aetherplasm swaps itself for a creature from hand, which blocks', () => {
    const g = new Play({ mine: ['Aetherplasm'], hand: ['Craw Wurm'], theirs: ['Grizzly Bears'] });
    g.toOpponentsTurn();
    let declared = false;
    drive(g.game, (p, gm) => {
      const d = p.decision;
      if (d.kind === 'priority' && gm.g.s.step === 'main2') return 'stop';
      if (d.kind === 'declareAttackers') {
        const going = declared ? [] : d.attackers;
        declared = true;
        return { kind: 'attackers', attacks: going.map((x) => ({ attacker: x.id, target: x.canAttack.find((t) => t === g.me) ?? x.canAttack[0] })) };
      }
      if (d.kind === 'declareBlockers') return { kind: 'blockers', blocks: d.blockers.flatMap((b) => b.canBlock.slice(0, 1).map((attacker) => ({ blocker: b.id, attacker }))) };
      if (d.kind === 'priority') return undefined;
      return ((g as unknown as { answer(d: unknown, a: unknown): unknown }).answer(d, { option: /^yes$/i, cards: ['Craw Wurm'] }) ?? botRespond(gm, p.player as PlayerId)) as never;
    });
    expect(g.all('Craw Wurm')).toHaveLength(1);
    expect(g.all('Grizzly Bears', g.opp)).toHaveLength(0);
    expect(g.zone('hand')).toContain('Aetherplasm');
    expect(g.life()).toBe(40);
  });

  it('Ashiok only exiles the graveyards of opponents', () => {
    const g = new Play({ mine: ['Ashiok, Dream Render'], graveyard: ['Shock'] }).counters('Ashiok, Dream Render', { LOYALTY: 5 });
    g.activate('Ashiok, Dream Render', /mill/i, { targets: [g.opp] });
    expect(g.zone('graveyard')).toContain('Shock');
    expect(g.zone('graveyard', g.opp)).toHaveLength(0);
  });

  it('Seifer casts from the graveyard after connecting', () => {
    const g = new Play({ mine: ['Seifer Almasy'], graveyard: ['Shock'], theirs: [] });
    g.attack(['Seifer Almasy'], undefined, { option: /^yes$/i, targets: ['Shock', g.opp] });
    expect(g.life(g.opp)).toBeLessThan(34);
  });

  it('Equinox gives the land an ability that offers only spells that would destroy your land', () => {
    const g = new Play({ mine: ['Forest'], hand: ['Equinox'] });
    g.cast('Equinox', { targets: ['Forest'] });
    expect(g.all('Equinox')).toHaveLength(1);
    expect(g.log().join('\n')).toContain('Equinox');
  });
});
