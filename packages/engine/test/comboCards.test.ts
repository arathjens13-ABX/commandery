import { describe, expect, it } from 'vitest';
import { Play } from './play.js';

const says = (p: Play, re: RegExp) => p.log().filter((l) => re.test(l)).length;
const shock = (p: Play) => p.cast('Shock', { targets: ['opp'] });

describe('creatures that enter attacking', () => {
  it('Arni Metalbrow sees the Goblin that Battle Cry Goblin makes', () => {
    const p = new Play({ mine: ['Arni Metalbrow', 'Battle Cry Goblin', 'Hill Giant', 'Hill Giant'] });
    p.attack(['Battle Cry Goblin', 'Hill Giant']);
    expect(p.all('Goblin Token')).toHaveLength(1);
    expect(says(p, /Arni Metalbrow triggers/)).toBe(4);
  });
  it('Echoing Assault copies a creature that attacks', () => {
    const p = new Play({ mine: ['Echoing Assault', 'Hill Giant'] });
    p.attack(['Hill Giant'], undefined, { targets: ['Hill Giant'] });
    expect(says(p, /Hill Giant Token enters attacking|Hill Giant enters attacking/)).toBe(1);
  });
});

describe('copies of spells were not cast', () => {
  it('Zacama copied by Double Major untaps lands once', () => {
    const p = new Play({ hand: ['Zacama, Primal Calamity', 'Double Major'] });
    const { game } = p;
    const g = game.g;
    for (const k of ['W', 'U', 'R', 'G'] as const) g.player(p.me).mana[k] = 9;
    g.touch(); game.refreshPending();
    const go = (re: RegExp) => { const q = game.pending()!; const d = q.decision; if (d.kind !== 'priority') throw new Error(d.kind); game.respond(q.player, d.id, { kind: 'action', actionId: d.actions.find((a) => re.test(a.label))!.id }); };
    go(/Cast Zacama/);
    for (let i = 0; i < 9 && game.pending()!.decision.kind === 'payMana'; i++) game.respond(p.me, game.pending()!.decision.id, { kind: 'payMana', auto: true });
    p.cast('Double Major', { targets: ['Zacama, Primal Calamity'] });
    expect(p.all('Zacama, Primal Calamity')).toHaveLength(2);
    expect(says(p, /Zacama, Primal Calamity triggers/)).toBe(1);
  });
});

describe('counting spells and arrivals', () => {
  it.each([[1, 1], [3, 3]])('Storm Entity after %i spells', (n, counters) => {
    const p = new Play({ hand: [...Array(n).fill('Shock'), 'Storm Entity'] });
    for (let i = 0; i < n; i++) shock(p);
    p.cast('Storm Entity');
    expect(p.find('Storm Entity').counters.P1P1).toBe(counters);
  });
  it('Veil of Summer draws only after an opponent cast a blue or black spell', () => {
    const p = new Play({ hand: ['Veil of Summer', 'Opt'], library: ['Forest', 'Forest', 'Forest', 'Forest'] });
    p.cast('Opt');
    const before = p.zone('hand').length;
    p.cast('Veil of Summer');
    expect(p.zone('hand')).toHaveLength(before - 1);
  });
  it('Fresh Meat counts your creatures that died, not theirs', () => {
    const p = new Play({ mine: ['Grizzly Bears'], theirs: ['Memnite'], hand: ['Shock', 'Shock', 'Fresh Meat'] });
    p.cast('Shock', { targets: ['Grizzly Bears'] });
    p.cast('Shock', { targets: ['Memnite'] });
    p.cast('Fresh Meat');
    expect(p.all('Beast Token')).toHaveLength(1);
  });
});

describe('cards that look for a name', () => {
  it("Tibalt's Trickery skips cards with the same name", () => {
    const p = new Play({ hand: ['Shock', "Tibalt's Trickery"], library: ['Opt', ...Array(3).fill('Shock'), ...Array(4).fill('Forest')] });
    const { game } = p;
    const q = game.pending()!, d = q.decision;
    if (d.kind !== 'priority') throw new Error(d.kind);
    game.respond(q.player, d.id, { kind: 'action', actionId: d.actions.find((a) => /Cast Shock/.test(a.label))!.id });
    for (let i = 0; i < 9 && game.pending()!.decision.kind !== 'priority'; i++) {
      const x = game.pending()!.decision;
      game.respond(p.me, x.id, x.kind === 'chooseTargets' ? { kind: 'targets', targets: { [x.specs[0].id]: [x.specs[0].legal.find((t) => t.id === p.opp)!] } } : { kind: 'payMana', auto: true });
    }
    p.cast("Tibalt's Trickery", { targets: ['Shock'] });
    expect(says(p, /finding Opt/)).toBe(1);
  });
  it('Garth One-Eye offers each name once', () => {
    const p = new Play({ mine: ['Garth One-Eye'] });
    p.activate('Garth One-Eye', /./, { option: /Braingeyser|Black Lotus|yes/i });
    p.find('Garth One-Eye').tapped = false; p.game.g.touch();
    p.activate('Garth One-Eye', /./, { option: /./ });
    expect(p.log().filter((l) => /chooses the name/.test(l)).map((l) => l.replace(/.*name /, ''))).toHaveLength(2);
    expect(new Set(p.log().filter((l) => /chooses the name/.test(l)))).toHaveProperty('size', 2);
  });
});

it('Guile exiles the spell you counter and lets you play it', () => {
  const p = new Play({ mine: ['Guile'], hand: ['Shock', 'Cancel'] });
  const { game } = p;
  const q = game.pending()!, d = q.decision;
  if (d.kind !== 'priority') throw new Error(d.kind);
  game.respond(q.player, d.id, { kind: 'action', actionId: d.actions.find((a) => /Cast Shock/.test(a.label))!.id });
  for (let i = 0; i < 9 && game.pending()!.decision.kind !== 'priority'; i++) {
    const x = game.pending()!.decision;
    game.respond(p.me, x.id, x.kind === 'chooseTargets' ? { kind: 'targets', targets: { [x.specs[0].id]: [x.specs[0].legal.find((t) => t.id === p.opp)!] } } : { kind: 'payMana', auto: true });
  }
  p.cast('Cancel', { targets: ['Shock', 'opp'] });
  expect(says(p, /casts Shock from exile without paying/)).toBe(1);
  expect(p.life(p.opp)).toBe(38);
});

it('Dino DNA copies the card it exiled', () => {
  const p = new Play({ mine: ['Dino DNA'], graveyard: ['Mulldrifter'] });
  p.activate('Dino DNA', /Exile target/, { targets: ['Mulldrifter'] });
  p.activate('Dino DNA', /Create/, { targets: ['Mulldrifter'] });
  expect(p.size('Mulldrifter')).toBe('6/6');
});

it('Land Grant is free when you show a hand without lands', () => {
  const p = new Play({ hand: ['Land Grant', 'Shock'], library: ['Forest'] });
  for (const o of p.game.g.battlefieldOf(p.me)) o.tapped = true;
  p.cast('Land Grant', { cards: ['Forest'] }, /reveal/i);
  expect(p.zone('hand')).toContain('Forest');
});

it('Voracious Dragon counts the Goblins it devoured', () => {
  const p = new Play({ mine: ['Goblin Sledder', 'Mogg Fanatic', 'Grizzly Bears'], hand: ['Voracious Dragon'] });
  p.cast('Voracious Dragon', { cards: ['Goblin Sledder', 'Mogg Fanatic', 'Grizzly Bears'], targets: ['opp'] });
  expect(p.life(p.opp)).toBe(36);
});

it("Augur of Skulls stops you in your upkeep", () => {
  const p = new Play({ mine: ['Augur of Skulls'] });
  p.toOpponentsTurn();
  let seen = false;
  for (let i = 0; i < 300 && !seen; i++) {
    const q = p.game.pending()!, d = q.decision;
    if (d.kind === 'priority') {
      seen = q.player === p.me && p.game.g.s.step === 'upkeep' && d.actions.some((a) => /Augur of Skulls/.test(a.label));
      p.game.respond(q.player, d.id, { kind: 'action', actionId: d.actions.find((a) => a.type === 'pass' && !a.until)!.id });
    } else p.game.timeoutDefault();
  }
  expect(seen).toBe(true);
});
