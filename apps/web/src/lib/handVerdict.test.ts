import { describe, expect, it } from 'vitest';
import { chance, handVerdict, identityOf, type HandCard, type OpeningHand } from './handVerdict';

const card = (name: string, typeLine: string, manaCost: string | null, oracle = ''): HandCard => {
  const [types, subs] = typeLine.toLowerCase().split(' — ');
  return { name, types: types!.split(' ').filter((t) => t !== 'basic' && t !== 'legendary'), subtypes: subs?.split(' ') ?? [], faces: [{ name, manaCost, typeLine, oracle }] };
};
const forest = card('Forest', 'Basic Land — Forest', null, '({T}: Add {G}.)');
const swamp = card('Swamp', 'Basic Land — Swamp', null, '({T}: Add {B}.)');
const wastes = card('Wastes', 'Basic Land', null, '({T}: Add {C}.)');
const aqueduct = card('Golgari Rot Farm', 'Land', null, "This land enters tapped.\nWhen this land enters, return a land you control to its owner's hand.\n{T}: Add {B}{G}.");
const temple = card('Temple of the False God', 'Land', null, '{T}: Add {C}{C}. Activate only if you control five or more lands.');
const wilds = card('Evolving Wilds', 'Land', null, '{T}, Sacrifice this land: Search your library for a basic land card, put it onto the battlefield tapped, then shuffle.');
const solRing = card('Sol Ring', 'Artifact', '{1}', '{T}: Add {C}{C}.');
const elves = card('Llanowar Elves', 'Creature — Elf Druid', '{G}', '{T}: Add {G}.');
const growth = card('Rampant Growth', 'Sorcery', '{1}{G}', 'Search your library for a basic land card, put that card onto the battlefield tapped, then shuffle.');
const bear = card('Grizzly Bears', 'Creature — Bear', '{1}{G}');
const wurm = card('Craw Wurm', 'Creature — Wurm', '{4}{G}{G}');
const drake = card('Wind Drake', 'Creature — Drake', '{2}{U}');
const mammoth: HandCard = { name: 'Kazandu Mammoth', types: ['creature'], subtypes: ['elephant'], faces: [
  { name: 'Kazandu Mammoth', manaCost: '{1}{G}{G}', typeLine: 'Creature — Elephant', oracle: '' },
  { name: 'Kazandu Valley', manaCost: null, typeLine: 'Land', oracle: 'This land enters tapped.\n{T}: Add {G}.' },
] };

const judge = (cards: HandCard[], more: Partial<OpeningHand> = {}) =>
  handVerdict({ cards, commanders: [], identity: ['B', 'G'], deckLands: 37, libraryCount: 92, drawsTurnOne: true, toBottom: 0, nextIsFree: true, ...more })!;
const x = (c: HandCard, n: number) => Array.from({ length: n }, () => c);

describe('keep or mulligan', () => {
  it('no lands, one land, all lands', () => {
    expect(judge([...x(bear, 4), ...x(wurm, 3)])).toMatchObject({ call: 'mulligan', lands: 0 });
    expect(judge([forest, ...x(bear, 4), ...x(wurm, 2)])).toMatchObject({ call: 'mulligan', lands: 1 });
    expect(judge(x(forest, 7))).toMatchObject({ call: 'mulligan', reason: 'Nothing but lands.' });
    expect(judge([...x(forest, 6), bear])).toMatchObject({ call: 'mulligan', reason: 'Six lands and only one spell. Too many lands.' });
  });
  it('two lands: ramp keeps, cheap cards are close, neither goes back', () => {
    expect(judge([...x(forest, 2), solRing, ...x(wurm, 4)])).toMatchObject({ call: 'keep', reason: 'Two lands plus Sol Ring: a quick start.', ramp: 1, early: 0 });
    expect(judge([...x(forest, 2), ...x(bear, 3), ...x(wurm, 2)])).toMatchObject({ call: 'close', early: 3 });
    expect(judge([...x(forest, 2), ...x(wurm, 5)]).call).toBe('mulligan');
  });
  it('three and four lands are keeps when there is something to cast', () => {
    expect(judge([...x(forest, 3), bear, ...x(wurm, 3)])).toMatchObject({ call: 'keep', reason: 'Three lands and Grizzly Bears by turn 3.' });
    expect(judge([...x(forest, 3), growth, ...x(wurm, 3)]).reason).toBe('Three lands plus Rampant Growth: a strong start.');
    expect(judge([...x(forest, 3), ...x(wurm, 4)]).call).toBe('close');
    expect(judge([...x(forest, 3), ...x(wurm, 4)], { commanders: [bear] })).toMatchObject({ call: 'keep', reason: 'Three lands, and you can cast Grizzly Bears by turn 3.' });
  });
  it('sees lands of the wrong color', () => {
    const v = judge([...x(swamp, 3), ...x(bear, 2), ...x(wurm, 2)]);
    expect(v).toMatchObject({ call: 'mulligan', colors: ['B'], missing: ['G'], reason: 'Three lands, but no green mana for the cards in your hand.' });
    expect(judge([...x(swamp, 2), wilds, ...x(bear, 2), ...x(wurm, 2)])).toMatchObject({ call: 'keep', missing: [] });
    expect(judge([...x(forest, 3), ...x(drake, 3), bear], { identity: ['U', 'G'] })).toMatchObject({ call: 'close', missing: ['U'] });
  });
  it('lands that make no mana early are not counted', () => {
    expect(judge([temple, ...x(forest, 2), ...x(wurm, 4)])).toMatchObject({ lands: 2, call: 'mulligan' });
    expect(judge([aqueduct, ...x(bear, 6)])).toMatchObject({ lands: 0, call: 'mulligan', reason: 'No land here makes mana early on its own.' });
    expect(judge([aqueduct, ...x(forest, 2), ...x(bear, 4)])).toMatchObject({ lands: 3, call: 'keep' });
  });
  it('a card with a land on the back can be the missing land', () => {
    expect(judge([...x(forest, 2), mammoth, bear, ...x(wurm, 3)])).toMatchObject({ lands: 3, call: 'keep' });
    expect(judge([...x(forest, 4), mammoth, bear, wurm]).lands).toBe(4);
  });
  it('a colorless deck', () => {
    expect(judge([...x(wastes, 3), solRing, ...x(card('Juggernaut', 'Artifact Creature', '{4}'), 3)], { identity: [] })).toMatchObject({ call: 'keep', lands: 3, missing: [] });
  });
  it('is milder when the next mulligan costs a card', () => {
    const hand = [...x(forest, 2), ...x(wurm, 5)];
    expect(judge(hand, { nextIsFree: false }).call).toBe('close');
    expect(judge([forest, solRing, elves, ...x(wurm, 4)], { nextIsFree: false }).call).toBe('close');
    expect(judge([...x(bear, 7)], { nextIsFree: false }).call).toBe('mulligan');
    expect(judge(hand, { nextIsFree: false }).details.at(-1)).toBe('If you mulligan, you keep 6 cards.');
  });
  it('after mulligans, judges the hand you would have left', () => {
    const v = judge([...x(forest, 5), bear, wurm], { toBottom: 1, nextIsFree: false });
    expect(v.bottom).toEqual(['Forest']);
    expect(v).toMatchObject({ call: 'keep', lands: 4, bottomText: 'Counted without Forest, the best card to put on the bottom.' });
    expect(judge([...x(forest, 3), ...x(bear, 2), ...x(wurm, 2)], { toBottom: 2, nextIsFree: false }).bottomText).toBe('Counted without 2 × Craw Wurm, the best cards to put on the bottom.');
  });
  it('works out the odds of the next land', () => {
    expect(chance(10, 4, 1, 1)).toBeCloseTo(0.4);
    expect(chance(92, 35, 3, 1)).toBeCloseTo(1 - (57 * 56 * 55) / (92 * 91 * 90));
    expect(chance(5, 0, 3, 1)).toBe(0);
    expect(chance(3, 3, 2, 2)).toBeCloseTo(1);
    const hand = [...x(forest, 2), solRing, ...x(wurm, 4)];
    expect(judge(hand).details[0]).toBe('77% chance of a third land by turn 3: your library has 35 lands in 92 cards.');
    expect(judge(hand, { drawsTurnOne: false }).details[0]).toMatch(/^62%/);
    expect(judge(hand, { deckLands: undefined }).details.join()).not.toContain('%');
  });
  it('says nothing about cards it cannot see', () => {
    expect(judge([{ ...forest, name: '' }, ...x(bear, 6)])).toBeNull();
    expect(handVerdict({ cards: [], commanders: [], identity: [], libraryCount: 99, drawsTurnOne: true, toBottom: 0, nextIsFree: true })).toBeNull();
  });
  it('reads a color identity off the card', () => {
    expect(identityOf([card('Tasigur', 'Legendary Creature', '{5}{B}', '{2}{G/U}{G/U}: Mill two cards. ({R} is red.)')])).toEqual(['U', 'B', 'G']);
  });
});
