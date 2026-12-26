// Tiny card fixture used when data/generated is absent (dev/tests). Colorless commander + Wastes.
import type { BracketData, ClientCard, PreconDeck } from '@commandery/shared';

function card(id: string, name: string, extra: Partial<ClientCard> & { typeLine: string }): ClientCard {
  const { typeLine, ...rest } = extra;
  return {
    id, name, layout: 'normal',
    faces: [{ name, manaCost: null, typeLine, oracle: '', colors: [] }],
    cmc: 0, colorIdentity: [], types: [], subtypes: [], legendary: false,
    legal: { commander: 'legal', duelCommander: 'legal', brawl: 'legal', oathbreaker: 'legal' }, canBeCommander: false, maxCopies: 1, gameChanger: false,
    bracketFlags: { massLandDenial: false, extraTurn: false, chainedExtraTurn: false },
    ...rest,
  };
}

export const FIXTURE_CARDS: ClientCard[] = [
  card('fixture-commander', 'Fixture Commander', { typeLine: 'Legendary Artifact Creature — Golem', types: ['artifact', 'creature'], subtypes: ['golem'], legendary: true, canBeCommander: true, cmc: 3 }),
  card('fixture-commander-two', 'Fixture Commander Two', { typeLine: 'Legendary Artifact Creature — Golem', types: ['artifact', 'creature'], subtypes: ['golem'], legendary: true, canBeCommander: true, cmc: 4 }),
  card('fixture-walker', 'Fixture Walker', { typeLine: 'Legendary Planeswalker — Karn', types: ['planeswalker'], legendary: true, cmc: 4 }),
  card('fixture-spell', 'Fixture Spell', { typeLine: 'Instant', types: ['instant'], cmc: 1 }),
  card('wastes', 'Wastes', { typeLine: 'Basic Land', types: ['land'], maxCopies: 999 }),
  card('sol-ring', 'Sol Ring', { typeLine: 'Artifact', types: ['artifact'], cmc: 1, legal: { commander: 'legal', duelCommander: 'banned', brawl: 'not_legal', oathbreaker: 'banned' } }),
];

export const FIXTURE_BRACKETS: BracketData = { gameChangers: [], massLandDenial: [], extraTurns: [], chainedExtraTurns: [], combos: [] };

export const FIXTURE_PRECONS: PreconDeck[] = [
  { id: 'fixture-a', name: 'Fixture Deck A', set: 'TST', commanders: ['Fixture Commander'], cards: [{ name: 'Sol Ring', count: 1 }, { name: 'Wastes', count: 98 }], swaps: { 'duel-commander': [{ out: 'Sol Ring', in: 'Wastes' }], brawl: [{ out: 'Sol Ring', in: 'Wastes' }] } },
  { id: 'fixture-b', name: 'Fixture Deck B', set: 'TST', commanders: ['Fixture Commander Two'], cards: [{ name: 'Sol Ring', count: 1 }, { name: 'Wastes', count: 98 }], swaps: { 'duel-commander': [{ out: 'Sol Ring', in: 'Wastes' }], brawl: [{ out: 'Sol Ring', in: 'Wastes' }] } },
];
