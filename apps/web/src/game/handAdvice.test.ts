import { describe, expect, it } from 'vitest';
import type { CardView, Decision, FormatId, GameView } from '@commandery/shared';
import { verdictFor } from './handAdvice';

const obj = (id: string, name: string, types: string[], manaCost: string | null, text = '', subtypes: string[] = []) => ({ id, name, types, manaCost, text, subtypes, typeLine: types.join(' ') }) as unknown as CardView;
const hand = [1, 2].map((n) => obj(`f${n}`, 'Forest', ['land'], null, '({T}: Add {G}.)', ['Forest'])).concat([1, 2, 3, 4, 5].map((n) => obj(`w${n}`, 'Craw Wurm', ['creature'], '{4}{G}{G}')));
const cmd = obj('c', 'Ezuri, Renegade Leader', ['creature'], '{1}{G}{G}', '{G}: Regenerate another target Elf.');

function at(format: FormatId, first: string, taken: number, freeMulligan: boolean) {
  const objects = Object.fromEntries([...hand, cmd].map((o) => [o.id, o]));
  const me = { id: 'me', libraryCount: 92, commanders: [{ objectId: 'c' }], deckList: [{ name: 'Forest', count: 37, types: ['land'], cmc: 0 }, { name: 'Craw Wurm', count: 62, types: ['creature'], cmc: 6 }] };
  const view = { you: 'me', format, activePlayer: first, objects, players: [me, { id: 'foe', commanders: [] }] } as unknown as GameView;
  const d = { kind: 'mulligan', mulligansTaken: taken, freeMulligan, hand: hand.map((o) => o.id) } as unknown as Extract<Decision, { kind: 'mulligan' }>;
  return verdictFor(view, d, {})!;
}

describe('verdict from the game', () => {
  it('reads the cards without the card data, and knows who draws first', () => {
    expect(at('commander', 'foe', 0, true)).toMatchObject({ lands: 2, colors: ['G'], call: 'mulligan', bottom: [] });
    expect(at('commander', 'foe', 0, true).details[0]).toMatch(/^77% chance of a third land by turn 3: your library has 35 lands/);
    expect(at('commander', 'me', 0, true).details[0]).toMatch(/^62%/);
    expect(at('oathbreaker', 'me', 0, true).details[0]).toMatch(/^77%/);
  });
  it('counts the cards to put back by the format', () => {
    expect(at('commander', 'foe', 1, false).bottom).toHaveLength(0);
    expect(at('commander', 'foe', 2, false).bottom).toEqual(['Craw Wurm']);
    expect(at('duel-commander', 'foe', 0, false)).toMatchObject({ call: 'close', bottom: [] });
    expect(at('duel-commander', 'foe', 1, false).bottom).toEqual(['Craw Wurm']);
  });
});
