import { describe, it, expect } from 'vitest';
import { Play } from './play.js';
import { addMana, drive } from './helpers.js';

const offered = (p: Play, name: string, label = /./) => {
  addMana(p.game, p.me, { W: 9, U: 9, B: 9, R: 9, G: 9, C: 9 }); p.game.g.touch(); p.game.refreshPending();
  const d = p.game.pending()!.decision as unknown as { actions: { card?: string; label: string }[] };
  return d.actions.some((a) => a.card && p.game.g.nameOf(p.game.g.s.objects[a.card]) === name && label.test(a.label));
};

describe('other ways to cast and use cards', () => {
  it('offers Channel abilities and exile-from-hand abilities', () => {
    for (const name of ['Arashi, the Sky Asunder', 'Jiwari, the Earth Aflame', 'Shigeki, Jukai Visionary', 'Mjölnir, Hammer of Thor']) {
      expect(offered(new Play({ hand: [name] }), name, /^(?!Cast)/), name).toBe(true);
    }
    expect(offered(new Play({ hand: ['Masked Bandits'] }), 'Masked Bandits', /^(?!Cast)/)).toBe(true);
  });

  it('pays Sphinx of the Chimes with two cards of one name', () => {
    const p = new Play({ mine: ['Sphinx of the Chimes'], hand: ['Shock', 'Divination', 'Shock'], library: Array(6).fill('Forest') });
    p.activate('Sphinx of the Chimes');
    expect(p.zone('graveyard')).toEqual(['Shock', 'Shock']);
    expect(p.zone('hand')).toContain('Divination');
  });

  it('puts Daniels back from the graveyard as its own cost', () => {
    const p = new Play({ graveyard: ['Daniels, Temporal Agent'] });
    p.activate('Daniels, Temporal Agent');
    expect(p.life()).toBe(42);
    expect(p.zone('graveyard')).toEqual([]);
  });

  it('offers overload with nothing to target', () => {
    const p = new Play({ hand: ['Cyclonic Rift'] });
    expect(offered(p, 'Cyclonic Rift', /overload/)).toBe(true);
  });

  it('asks for X when a flashback cost sets it', () => {
    const p = new Play({ graveyard: ['Firecat Blitz'] });
    p.cast('Firecat Blitz', { number: 2, cards: ['Mountain', 'Mountain'] });
    expect(p.all('Elemental Cat Token')).toHaveLength(2);
  });

  it('flashes back a Visions card for less with a commander', () => {
    expect(offered(new Play({ graveyard: ['Visions of Glory'] }), 'Visions of Glory', /flashback/)).toBe(true);
  });

  it('plays a town from exile after its adventure', () => {
    const p = new Play({ mine: ['Grizzly Bears'], hand: ['Midgar, City of Mako'], library: Array(6).fill('Forest') });
    p.cast('Midgar, City of Mako', { cards: ['Grizzly Bears'] }, /Reactor|Cast/).toMyNextTurn();
    const d = p.game.pending()!.decision as unknown as { id: number; actions: { id: string; type: string; label: string }[] };
    const land = d.actions.find((a) => a.type === 'playLand' && /from exile/.test(a.label))!;
    const exiled = p.game.g.s.lists[p.me].exile[0];
    expect(p.game.view(p.me).objects[exiled].play).toEqual({});
    drive(p.game, () => 'stop');
    expect(p.game.respond(p.me, d.id as never, { kind: 'action', actionId: land.id }).ok).toBe(true);
    expect(p.all('Midgar, City of Mako')).toHaveLength(1);
  });
});
