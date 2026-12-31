import { describe, expect, it } from 'vitest';
import { Play } from './play.js';
import { queryStatic } from '../src/statics.js';
import { planeswalk } from '../src/variant.js';
import { chars } from '../src/characteristics.js';
import { powerUpSlots } from '../src/cast.js';

const down = (p: Play) => Object.values(p.game.g.s.objects).filter((o) => o.zone === 'battlefield' && o.faceDown);

describe('precon cards, third pass', () => {
  it('Space Beleren gives creatures sectors and counters one sector', () => {
    const p = new Play({ hand: ['Space Beleren'], mine: ['Grizzly Bears'], theirs: ['Hill Giant'] });
    p.cast('Space Beleren');
    expect(p.find('Grizzly Bears').sector).toBeTruthy();
    expect(p.find('Hill Giant', 'p2' as never).sector).toBeTruthy();
    p.activate('Space Beleren', /\+1\/\+1 counter/, { option: /alpha/i });
    for (const o of [p.find('Grizzly Bears'), p.find('Hill Giant', 'p2' as never)]) expect(o.counters.P1P1 ?? 0).toBe(o.sector === 'alpha' ? 1 : 0);
  });

  it('Illusionary Mask casts face down and turns up when it attacks', () => {
    const p = new Play({ mine: ['Illusionary Mask'], hand: ['Serra Angel'] });
    p.activate('Illusionary Mask', /./, { number: 15, cards: ['Serra Angel'], option: /yes/i });
    expect(down(p)).toHaveLength(1);
    p.toMyNextTurn().attack([(p as unknown as { name(id: string): string }).name(down(p)[0].id)], /nothing/);
    expect(down(p)).toHaveLength(0);
    expect(p.log().join(' ')).toMatch(/Serra Angel deals 4/);
  });

  it('Illusionary Mask offers nothing the mana spent could not pay for', () => {
    const p = new Play({ mine: ['Illusionary Mask'], hand: ['Serra Angel'] });
    p.activate('Illusionary Mask', /./, { number: 2 });
    expect(down(p)).toHaveLength(0);
  });

  it('Space Beleren stops blocks across sectors', () => {
    const p = new Play({ hand: ['Space Beleren'], mine: ['Grizzly Bears'], theirs: ['Hill Giant'] });
    p.cast('Space Beleren').activate('Space Beleren', /can be blocked/);
    const bears = p.find('Grizzly Bears');
    const giant = p.find('Hill Giant', 'p2' as never);
    bears.sector = 'alpha';
    giant.sector = 'beta';
    p.game.g.touch();
    expect(queryStatic(p.game.g, 'CantBlockBy', bears, { blocker: giant })).toBeTruthy();
    giant.sector = 'alpha';
    p.game.g.touch();
    expect(queryStatic(p.game.g, 'CantBlockBy', bears, { blocker: giant })).toBeFalsy();
  });

  it('Susan Foreman picks which of the top two planes to walk to', () => {
    const p = new Play({ mine: ['Susan Foreman'] });
    const g = p.game.g;
    const planes = [...g.db.byId].filter(([, c]) => c.faces[0]?.types.cardTypes.includes('Plane')).slice(0, 3).map(([id]) => id);
    g.s.variant = { kind: 'planechase', deck: [...planes], rolls: 0, rollsTurn: 0, schemes: [] };
    const walk = planeswalk(g, 'p1' as never);
    const first = walk.next();
    expect(first.value).toMatchObject({ kind: 'chooseOption' });
    let r = walk.next({ kind: 'options', ids: ['1'] });
    while (!r.done) r = walk.next({ kind: 'options', ids: ['no'] });
    expect(g.s.objects[g.s.variant.plane!].cardId).toBe(planes[1]);
    expect(g.s.variant.deck.at(-1)).toBe(planes[0]);
  });
});

describe('Grell Philosopher', () => {
  it('lets blue mana pay another colour for a borrowed ability', () => {
    const p = new Play({ hand: ['Grell Philosopher'], theirs: ['Darksteel Ingot', 'Dragon Blood'] });
    p.cast('Grell Philosopher', { targets: ['Dragon Blood'] });
    const o = p.game.g.s.objects[p.find('Grell Philosopher').id];
    const got = chars(p.game.g, o).abilities.find((x) => x.params.ManaConversion === 'Blue->AnyColor')!;
    expect(got).toBeTruthy();
    expect(powerUpSlots(p.game.g, o, got, [{ t: 'color', c: 'R' }])).toEqual([{ t: 'hybrid', opts: ['R', 'U'] }]);
  });
});
