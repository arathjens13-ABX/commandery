import { describe, expect, it } from 'vitest';
import { renderToString } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import type { GameView, ManaPick } from '@commandery/shared';
import { allOf, costDemand, countTotal, evenSplit, handDemand, pickIsInstant, pickReady, setCount, stepCount, suggestFromHand, toCounts, toMana } from './manaPick';
import { producedMana } from './helpers';
import { mostMana } from './DecisionPanel';
import { GameTable } from './GameTable';
import { loadFixtures } from '../pages/DevFixtures';
import { useSettings } from '../lib/settings';

const five: ManaPick = { amount: 6, colors: ['W', 'U', 'B', 'R', 'G'] };

describe('colour-split picker logic', () => {
  it('+ adds until full, then moves one over from the biggest other colour', () => {
    let c = {};
    for (let i = 0; i < 4; i++) c = stepCount(five, c, 'R', 1);
    c = stepCount(five, c, 'G', 1);
    c = stepCount(five, c, 'G', 1);
    expect(countTotal(c)).toBe(6);
    expect(pickReady(five, c)).toBe(true);
    c = stepCount(five, c, 'U', 1); // full: takes one from R (the biggest)
    expect(c).toMatchObject({ R: 3, G: 2, U: 1 });
    c = stepCount(five, c, 'U', -1);
    c = stepCount(five, c, 'U', -1); // already 0: unchanged
    expect(c).toMatchObject({ R: 3, G: 2, U: 0 });
    expect(pickReady(five, c)).toBe(false);
  });
  it('typed numbers are clamped to what the other colours leave', () => {
    const c = setCount(five, { R: 4 }, 'G', 9);
    expect(c).toMatchObject({ R: 4, G: 2 });
    expect(setCount(five, c, 'G', -3)).toMatchObject({ G: 0 });
    expect(setCount(five, c, 'C', 2)).toBe(c); // not an allowed colour
  });
  it('all / even / clear-style helpers and symbol order', () => {
    expect(allOf(five, 'B')).toEqual({ B: 6 });
    expect(evenSplit(five)).toEqual({ W: 2, U: 1, B: 1, R: 1, G: 1 });
    expect(toMana(five, { G: 1, R: 2, W: 1, U: 2 })).toEqual(['W', 'U', 'U', 'R', 'R', 'G']);
    expect(toCounts(['G', 'G', 'R'])).toEqual({ G: 2, R: 1 });
  });
  it('one colour for all of it ("three mana of any one color") and one mana are instant picks', () => {
    const lotus: ManaPick = { amount: 3, colors: ['W', 'U', 'B', 'R', 'G'], oneColor: true };
    expect(pickIsInstant(lotus)).toBe(true);
    expect(pickIsInstant({ amount: 1, colors: ['U', 'R'] })).toBe(true);
    expect(pickIsInstant(five)).toBe(false);
    expect(stepCount(lotus, { R: 3 }, 'G', 1)).toEqual({ G: 3 });
    expect(pickReady(lotus, { R: 2, G: 1 })).toBe(false);
  });
  it('"different colors" (Firemind Vessel) caps each colour at one', () => {
    const v: ManaPick = { amount: 2, colors: ['W', 'U', 'B', 'R', 'G'], different: true };
    let c = stepCount(v, {}, 'R', 1);
    c = stepCount(v, c, 'R', 1);
    expect(c).toEqual({ R: 1 });
    c = stepCount(v, c, 'G', 1);
    expect(pickReady(v, c)).toBe(true);
    expect(setCount(v, {}, 'U', 2)).toEqual({ U: 1 });
    expect(evenSplit(v)).toEqual({ W: 1, U: 1 });
  });
  it('suggest from hand reads coloured pips (hybrid half each) of hand + command zone', () => {
    const view = {
      you: 'p1',
      zones: { p1: { hand: ['a', 'b', 'c'], command: ['k'], battlefield: [], graveyard: [], exile: [], libraryCount: 0 } },
      objects: { a: { manaCost: '{U}{U}' }, b: { manaCost: '{1}{U}' }, c: { manaCost: '{2}{G/U}' }, k: { manaCost: '{4}{W}' } },
    } as unknown as GameView;
    const d = handDemand(view, 'p1');
    expect(d).toEqual({ U: 3.5, G: 0.5, W: 1 });
    expect(suggestFromHand({ amount: 2, colors: ['W', 'U', 'B', 'R', 'G'] }, d)).toEqual({ U: 2 });
    expect(suggestFromHand({ amount: 6, colors: ['W', 'U', 'B', 'R', 'G'] }, d)).toMatchObject({ U: 4, W: 1, G: 1 });
    expect(suggestFromHand({ amount: 2, colors: ['B', 'R'] }, d)).toBeNull(); // nothing in hand wants B or R
  });
  it('Pay box: costDemand is what the cost still lacks; a split tap counts in producedMana', () => {
    expect(costDemand('{1}{U}{G}', { G: 1 })).toEqual({ U: 1, G: 0 });
    const d = loadFixtures().find((f) => f.name === 'payMana-pick')!.view.pending as { decision: Parameters<typeof producedMana>[0] };
    expect(producedMana(d.decision, [{ id: 'o9', ability: 0, option: 0, mana: ['U', 'G'] }])).toMatchObject({ U: 1, G: 1, W: 0 });
    // without a split the option index is used (sources that have no `pick`)
    expect(producedMana(d.decision, [{ id: 'o2', ability: 0, option: 0 }])).toMatchObject({ G: 1 });
  });
});

describe('colour-split picker renders', () => {
  useSettings.setState({ textOnly: true });
  const render = (name: string) => {
    const v = loadFixtures().find((f) => f.name === name)!.view;
    return renderToString(
      <MemoryRouter>
        <GameTable view={v} log={v.log} onInput={() => undefined} />
      </MemoryRouter>,
    );
  };
  it('Klauth-style: a tile per colour, slot bar, the spend note and the quick fills, no list of combinations', () => {
    const html = render('chooseMana');
    expect(html).toContain('decision-mana');
    expect((html.match(/class="mtile /g) ?? []).length + (html.match(/class="mtile"/g) ?? []).length).toBe(5);
    expect((html.match(/mcell/g) ?? []).length).toBeGreaterThanOrEqual(6);
    expect(html).toContain('Spend this mana only to cast spells');
    expect(html).toContain('From hand'); // the fixture hand has {R} and {2}{G}
    expect(html).toContain('Even');
    expect(html).not.toContain('{W}{W}');
  });
  it('Gilded Lotus-style: five one-click colour buttons, x3 each, and Cancel', () => {
    const html = render('chooseMana-onecolor');
    expect(html).toContain('mpick-instant');
    expect((html.match(/mtile-btn/g) ?? []).length).toBe(5);
    expect(html).toMatch(/×(<!-- -->)?3/);
    expect(html).toContain('Cancel');
  });
  it('Pay box: the combination source gets a "pick colors" button instead of 15 option buttons', () => {
    const html = render('payMana-pick');
    expect(html).toContain('pick colors');
    expect(html).not.toContain('Add WU');
  });
});

it('counts what your mana could come to, each land once', () => {
  const src = (id: string, ability: number, n: number) => ({ id, ability, options: [Array(n).fill('G')] });
  const d = { pool: { W: 1 }, sources: [src('a', 0, 1), src('b', 0, 1), src('b', 1, 2), { ...src('c', 0, 1), units: 3 }] };
  expect(mostMana(d as never)).toBe(1 + 1 + 2 + 3);
});
