import { describe, expect, it } from 'vitest';
import { Play } from './play.js';
import { botRespond } from '../src/bot.js';
import { drive, nameOf } from './helpers.js';
import type { PlayerId, ObjectId } from '@commandery/shared';

describe('more finds from the overnight games', () => {
  it("Martyr's Bond makes each opponent sacrifice a permanent of the same type", () => {
    const g = new Play({ mine: ["Martyr's Bond", 'Grizzly Bears'], hand: ['Murder'], theirs: ['Elite Vanguard'] });
    g.cast('Murder', { targets: ['Grizzly Bears'] });
    expect(g.all('Elite Vanguard', g.opp)).toHaveLength(0);
  });
  it('Bounty Board rewards the opponents of the creature’s controller', () => {
    const g = new Play({ mine: ['Bounty Board'], hand: ['Murder'], theirs: ['Elite Vanguard'] });
    g.activate('Bounty Board', /counter/i, { targets: ['Elite Vanguard'] });
    g.cast('Murder', { targets: ['Elite Vanguard'] });
    expect(g.life(g.me)).toBe(42);
    expect(g.zone('hand')).toHaveLength(1);
  });
  it('Soul Scourge gives the life back to the same player when it leaves', () => {
    const g = new Play({ hand: ['Soul Scourge', 'Murder'] });
    g.cast('Soul Scourge', { targets: [g.opp] });
    expect(g.life(g.opp)).toBe(37);
    g.cast('Murder', { targets: ['Soul Scourge'] });
    expect(g.life(g.opp)).toBe(40);
  });
  it('Saw offers the sacrifice when the equipped creature attacks', () => {
    const g = new Play({ mine: ['Saw', 'Grizzly Bears', 'Elite Vanguard'] });
    g.activate('Saw', /equip/i, { targets: ['Grizzly Bears'] });
    g.attack(['Grizzly Bears'], /./, { cards: ['Elite Vanguard'], option: /^pay|yes/i });
    expect(g.all('Elite Vanguard')).toHaveLength(0);
    expect(g.zone('hand')).toHaveLength(1);
  });
  it("Elemental Resonance adds the enchanted permanent's mana", () => {
    const g = new Play({ mine: ['Serra Angel'], hand: ['Elemental Resonance'] });
    g.cast('Elemental Resonance', { targets: ['Serra Angel'] });
    g.toMyNextTurn();
    expect(g.log().join('\n')).toContain('Elemental Resonance resolves:');
  });
  it('Blim gives nothing to a player its damage knocked out', () => {
    const g = new Play({ mine: ['Blim, Comedic Genius', 'Grizzly Bears'], others: [[]] });
    g.game.g.player(g.opp).life = 1;
    g.attack(['Blim, Comedic Genius'], /./, { targets: ['Grizzly Bears'] });
    expect(g.all('Grizzly Bears')).toHaveLength(1);
  });
  it("a trigger's chosen mode fizzles when its target is gone (Retreat to Coralhelm)", () => {
    const g = new Play({ mine: ['Retreat to Coralhelm', 'Grizzly Bears'], hand: ['Forest', 'Murder'] });
    let shot = false;
    drive(g.game, (p, gm) => {
      const d = p.decision;
      if (d.kind === 'priority') {
        const onStack = gm.g.s.stack;
        if (!onStack.length && shot) return 'stop';
        const kill = onStack.length === 1 && !shot ? d.actions.find((x) => x.type === 'cast' && /Murder/.test(x.label)) : undefined;
        if (kill) { shot = true; return { kind: 'action', actionId: kill.id }; }
        const land = !onStack.length ? d.actions.find((x) => /Forest/.test(x.label) && x.type !== 'activate') : undefined;
        return land ? { kind: 'action', actionId: land.id } : undefined;
      }
      if (d.kind === 'chooseOption') {
        const tap = d.options.find((o) => /tap/i.test(o.label));
        if (tap) return { kind: 'options', ids: [tap.id] };
      }
      if (d.kind === 'chooseTargets') {
        return { kind: 'targets', targets: Object.fromEntries(d.specs.map((sp) => [sp.id, sp.legal.filter((t) => nameOf(gm, t.id as ObjectId) === 'Grizzly Bears').slice(0, 1)])) };
      }
      return botRespond(gm, p.player as PlayerId) as never;
    });
    expect(shot).toBe(true);
    expect(g.log().join('\n')).toMatch(/Retreat to Coralhelm's ability fizzles/);
  });
});
