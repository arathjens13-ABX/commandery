import { describe, it, expect } from 'vitest';
import { Play } from './play.js';
import { drive, respond } from './helpers.js';
import { botRespond } from '../src/bot.js';

const noLands = (p: Play) => {
  const g = p.game.g;
  g.s.battlefield = g.s.battlefield.filter((id) => !/^(Plains|Forest|Island|Swamp|Mountain)$/.test(g.nameOf(g.obj(id)!)));
  g.touch();
};
const offered = (p: Play, card: string) => {
  p.game.refreshPending();
  return (p.game.pending()!.decision as any).actions.filter((x: any) => x.card && p.game.g.nameOf(p.game.g.s.objects[x.card]) === card);
};
/** Takes an action without the helper's free mana. */
const act = (p: Play, card: string) => {
  respond(p.game, { kind: 'action', actionId: offered(p, card)[0].id });
  drive(p.game, (pp, gm) => {
    const d = pp.decision as any;
    if (d.kind === 'priority') return gm.g.s.stack.length ? undefined : 'stop';
    if (d.kind === 'chooseCards' && d.purpose === 'additionalCost') return { kind: 'cards', cards: d.from.slice(0, d.max) };
    return botRespond(gm, pp.player) as never;
  });
};

describe('batch 306', () => {
  it('Karn Liberated restarts the game and returns what he exiled', () => {
    const p = new Play({ mine: ['Karn Liberated'], theirs: ['Craw Wurm'], others: [['Forest']] });
    p.find('Karn Liberated').counters['LOYALTY'] = 30;
    p.activate('Karn Liberated', /exile target/i, { targets: ['Craw Wurm'] }).toMyNextTurn().activate('Karn Liberated', /restart/i);
    const g = p.game.g;
    drive(p.game, (pp, gm) => {
      const d = pp.decision as any;
      if (d.kind === 'priority') return 'stop';
      return d.kind === 'mulligan' ? { kind: 'mulligan', keep: true } : botRespond(gm, pp.player) as never;
    });
    expect(g.s.turn).toBe(1);
    expect(g.s.players.map((x) => x.life)).toEqual([40, 40, 40]);
    expect(g.s.battlefield.map((id) => [g.nameOf(g.obj(id)!), g.obj(id)!.controller])).toEqual([['Craw Wurm', p.me]]);
  });

  it('Kalain counts mana from Treasures', () => {
    const p = new Play({ mine: ['Kalain, Reclusive Painter'], hand: ['Big Score', 'Grizzly Bears', 'Forest'], library: Array(6).fill('Forest') });
    p.cast('Big Score', { cards: ['Forest'] });
    noLands(p);
    const mana = p.game.g.player(p.me).mana;
    for (const k of Object.keys(mana)) (mana as any)[k] = 0;
    act(p, 'Grizzly Bears');
    expect(p.find('Grizzly Bears').counters['P1P1']).toBe(2);
  });

  it('Melira stops at one poison counter a turn', () => {
    const p = new Play({ mine: ['Blighted Agent', 'Blighted Agent', 'Blighted Agent'], theirs: ['Melira, the Living Cure'], hand: ['Prologue to Phyresis'] });
    p.attack(['Blighted Agent']);
    p.cast('Prologue to Phyresis');
    expect(p.game.g.player(p.opp).poison).toBe(1);
  });

  it('Kentaro lets a Samurai be paid with generic mana', () => {
    const p = new Play({ mine: ['Kentaro, the Smiling Cat'], hand: ['Kitsune Blademaster'] });
    noLands(p);
    p.game.g.player(p.me).mana.C = 3;
    act(p, 'Kitsune Blademaster');
    expect(p.all('Kitsune Blademaster')).toHaveLength(1);
  });

  it('Heirloom Epic is paid by tapping creatures', () => {
    const p = new Play({ mine: ['Heirloom Epic', 'Grizzly Bears', 'Grizzly Bears', 'Grizzly Bears', 'Grizzly Bears'], library: ['Forest', 'Forest'] });
    noLands(p);
    act(p, 'Heirloom Epic');
    expect(p.all('Grizzly Bears').every((b) => b.tapped)).toBe(true);
  });

  it('Osteomancer Adept casts from the graveyard by foraging', () => {
    const p = new Play({ mine: ['Osteomancer Adept'], graveyard: ['Grizzly Bears', 'Shock', 'Shock', 'Shock'] });
    p.activate('Osteomancer Adept').cast('Grizzly Bears');
    expect(p.find('Grizzly Bears').counters['FINALITY']).toBe(1);
    expect(p.game.g.inZone('graveyard', p.me)).toHaveLength(0);
  });

  it('Gwenom pays life for the top card', () => {
    const p = new Play({ mine: ['Gwenom, Remorseless'], library: ['Forest', 'Craw Wurm'] });
    p.attack(['Gwenom, Remorseless']);
    const life = p.life(p.me);
    p.cast('Craw Wurm');
    expect(p.life(p.me)).toBe(life - 6);
  });

  it('Merseine and Back from the Brink charge another card\'s mana cost', () => {
    const p = new Play({ mine: ['Back from the Brink'], graveyard: ['Grizzly Bears'] });
    p.activate('Back from the Brink');
    expect(p.all('Grizzly Bears')).toHaveLength(1);
    const q = new Play({ mine: ['Grizzly Bears'], hand: ['Merseine'] });
    q.cast('Merseine', { targets: ['Grizzly Bears'] }).activate('Merseine');
    expect(q.find('Merseine').counters['NET']).toBe(2);
  });

  it('Ogre Enforcer survives damage split between sources', () => {
    const p = new Play({ hand: ['Shock', 'Shock'], theirs: ['Ogre Enforcer'] });
    p.cast('Shock', { targets: ['Ogre Enforcer'] }).cast('Shock', { targets: ['Ogre Enforcer'] });
    expect(p.all('Ogre Enforcer', p.opp)).toHaveLength(1);
  });

  it('Deification keeps the last loyalty counter against damage', () => {
    const p = new Play({ mine: ['Grizzly Bears'], hand: ['Deification', 'Shock', 'Shock', 'Jace Beleren'] });
    p.cast('Deification', { option: /Jace/i }).cast('Jace Beleren').cast('Shock', { targets: ['Jace Beleren'] }).cast('Shock', { targets: ['Jace Beleren'] });
    expect(p.find('Jace Beleren').counters['LOYALTY']).toBe(1);
  });
});
