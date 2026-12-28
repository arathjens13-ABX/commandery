import { describe, expect, it } from 'vitest';
import { createCardLookup, type ClientCard } from '@commandery/shared';
import { SAMPLE_CARDS } from '../dev/sampleCards';
import { handPlayed, handPlayedTitle } from './byHand';

const [lead, a, b, c, d] = SAMPLE_CARDS as [ClientCard, ClientCard, ClientCard, ClientCard, ClientCard];
const cards = [
  { ...lead, support: 'partial', byHand: ['Its last ability.'] },
  { ...a, name: 'Zed', support: 'manual' },
  { ...b, name: 'Able', support: 'partial', byHand: ['One.', 'Two.'] },
  { ...c, support: 'full' },
  { ...d, support: undefined },
] as ClientCard[];
const lookup = createCardLookup(cards);
const deck = (over: object) => ({ commanders: [], cards: [], ...over });

describe('cards played by hand', () => {
  it('commander first, then by name, with the printed parts', () => {
    const r = handPlayed(deck({ commanders: [lead.name], cards: [{ name: 'Zed', count: 2 }, { name: 'Able', count: 1 }, { name: c.name, count: 1 }] }), lookup);
    expect(r.map((x) => [x.card.name, x.role, x.parts])).toEqual([
      [lead.name, 'commander', ['Its last ability.']],
      ['Able', undefined, ['One.', 'Two.']],
      ['Zed', undefined, []],
    ]);
  });
  it('the companion counts, and no card twice', () => {
    const r = handPlayed(deck({ companion: 'Zed', cards: [{ name: 'Zed', count: 1 }] }), lookup);
    expect(r.map((x) => [x.card.name, x.role])).toEqual([['Zed', 'companion']]);
  });
  it('nothing for automatic, unrated, unknown and removed cards', () => {
    expect(handPlayed(deck({ cards: [{ name: c.name, count: 1 }, { name: d.name, count: 1 }, { name: 'Nope', count: 1 }, { name: 'Zed', count: 0 }] }), lookup)).toEqual([]);
  });
  it('title', () => {
    expect([1, 2].map(handPlayedTitle)).toEqual(["1 card the game can't fully play for you", "2 cards the game can't fully play for you"]);
  });
});
