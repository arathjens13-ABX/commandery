import { describe, expect, it } from 'vitest';
import { Play } from './play.js';
import { drive, respond } from './helpers.js';
import { queryStatic } from '../src/statics.js';
import { becomeMonarch } from '../src/ops.js';

describe('batch 307', () => {
  it('Fblthp plots the top card of the library', () => {
    const p = new Play({ mine: ['Fblthp, Lost on the Range'], library: ['Forest', 'Grizzly Bears'] });
    const top = () => p.game.g.s.lists[p.me].library.at(-1)!;
    expect(p.game.g.nameOf(p.game.g.obj(top())!)).toBe('Grizzly Bears');
    p.activate('Grizzly Bears', /Plot/);
    expect(p.zone('exile')).toEqual(['Grizzly Bears']);
    p.toMyNextTurn();
    p.cast('Grizzly Bears');
    expect(p.all('Grizzly Bears')).toHaveLength(1);
  });

  it('Draugr Necromancer lets snow mana pay any color', () => {
    const p = new Play({ mine: ['Draugr Necromancer', 'Snow-Covered Swamp', 'Snow-Covered Swamp'], theirs: ['Grizzly Bears'], hand: ['Murder'] });
    const g = p.game.g;
    g.s.battlefield = g.s.battlefield.filter((id) => !['Forest', 'Island', 'Mountain', 'Plains', 'Swamp'].includes(g.nameOf(g.obj(id)!)!));
    g.touch();
    const bears = () => g.s.lists[p.opp].exile.map((id) => g.obj(id)!);
    p.cast('Murder', { targets: ['Grizzly Bears'] });
    expect(bears()[0]?.counters.ICE).toBe(1);
    for (const id of g.s.battlefield) g.obj(id)!.tapped = false;
    for (const k of Object.keys(g.player(p.me).mana) as (keyof ReturnType<typeof g.player>['mana'])[]) g.player(p.me).mana[k] = 0;
    g.touch();
    const d = p.game.pending()!.decision;
    if (d.kind !== 'priority') throw new Error(d.kind);
    const cast = d.actions.find((a) => a.type === 'cast' && /Grizzly Bears/.test(a.label));
    respond(p.game, { kind: 'action', actionId: cast!.id });
    drive(p.game, (d) => (d.decision.kind === 'priority' && !g.s.stack.length ? 'stop' : undefined));
    expect(p.all('Grizzly Bears')).toHaveLength(1);
  });

  it("Volrath's Curse can be ignored by sacrificing a permanent", () => {
    const p = new Play({ mine: ['Grizzly Bears'], theirHand: [], hand: ["Volrath's Curse"] });
    p.cast("Volrath's Curse", { targets: ['Grizzly Bears'] });
    const g = p.game.g, bears = () => p.find('Grizzly Bears');
    expect(queryStatic(g, 'CantAttack', bears(), { defender: p.opp })).toBe(true);
    const d = p.game.pending()!.decision;
    if (d.kind !== 'priority') throw new Error(d.kind);
    const pay = d.actions.find((a) => /^Ignore Volrath/.test(a.label));
    respond(p.game, { kind: 'action', actionId: pay!.id });
    drive(p.game, (x) => (x.decision.kind === 'priority' ? 'stop' : undefined));
    expect(queryStatic(g, 'CantAttack', bears(), { defender: p.opp })).toBe(false);
  });

  it('Quantum Reduction has flash when cast with teamwork', () => {
    const p = new Play({ mine: ['Grizzly Bears'], theirs: ['Hill Giant'], hand: ['Quantum Reduction'] });
    p.toOpponentsTurn();
    drive(p.game, (x) => (x.decision.kind === 'priority' && x.player === p.me ? 'stop' : undefined));
    p.cast('Quantum Reduction', { targets: ['Hill Giant'] });
    expect(p.all('Quantum Reduction')).toHaveLength(1);
    expect(p.size('Hill Giant', p.opp)).toBe('-2/3');
  });

  it('Garland keeps the creature only while that player is the monarch', () => {
    const p = new Play({ mine: [], theirs: ['Hill Giant'], hand: ['Garland, Royal Kidnapper'] });
    p.cast('Garland, Royal Kidnapper');
    const g = p.game.g;
    expect(g.s.monarch).toBe(p.opp);
    expect(p.all('Hill Giant')).toHaveLength(1);
    expect(p.size('Hill Giant')).toBe('5/5');
    becomeMonarch(g, p.me);
    p.activate('Forest', /Add/);
    expect(p.all('Hill Giant', p.opp)).toHaveLength(1);
  });
});
