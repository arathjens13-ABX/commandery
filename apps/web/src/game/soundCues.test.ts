import { describe, expect, it } from 'vitest';
import type { CardView, GameView, StackItemView } from '@commandery/shared';
import { castSound, cuesBetween, type How } from './soundCues';

const card = (id: string, name: string, over: Partial<CardView> = {}): CardView => ({ id, name, cardId: name.toLowerCase(), owner: 'p1', controller: 'p1', zone: 'battlefield', faceIndex: 0, faceDown: false, tapped: false, summoningSick: false, isToken: false, isCommander: false, damage: 0, counters: {}, keywords: [], attachments: [], power: 2, toughness: 2, types: ['creature'], ...over });
function view(objects: CardView[], over: Partial<GameView> = {}, log: string[] = []): GameView {
  const zones = Object.fromEntries(['p1', 'p2'].map((p) => [p, { libraryCount: 50, hand: [], ...Object.fromEntries(['battlefield', 'graveyard', 'exile', 'command'].map((z) => [z, objects.filter((o) => o.owner === p && o.zone === z).map((o) => o.id)])) }]));
  return { gameId: 'g', format: 'commander', you: 'p1', turn: 1, step: 'main1', status: 'playing', activePlayer: 'p1', players: ['p1', 'p2'].map((id) => ({ id, name: id === 'p1' ? 'Ann' : 'Bob', life: 40, status: 'playing', handCount: 5, libraryCount: 50, commanders: [], counters: {}, poison: 0, commanderDamageTaken: {}, manaPool: {} })), objects: Object.fromEntries(objects.map((o) => [o.id, o])), zones, stack: [], combat: null, log: log.map((text, i) => ({ seq: i + 1, kind: 'game', text, refs: {} })), ...over } as unknown as GameView;
}
const still: How = { moving: false, dice: false, rush: false };
const heard = (a: GameView, b: GameView, how = still) => [...new Set(cuesBetween(a, b, how).map((c) => c.name))].sort();
const bob = { owner: 'p2', controller: 'p2' };
const spell = (over: Partial<StackItemView> = {}): StackItemView => ({ id: 's1', sourceId: 's1', name: 'Bolt', controller: 'p2', kind: 'spell', text: 'Deal 3 damage.', targets: [], ...over });

describe('what is heard', () => {
  it('casting sounds like the colour of the spell', () => {
    expect(heard(view([]), view([card('s1', 'Bolt', { ...bob, zone: 'stack', colors: ['R'] })], { stack: [spell()] }))).toEqual(['castR']);
    expect([castSound(['G']), castSound(['W', 'U']), castSound([]), castSound(undefined)]).toEqual(['castG', 'castM', 'castM', 'castM']);
    expect(heard(view([]), view([], { stack: [spell({ kind: 'triggered' })] }))).toEqual(['trigger']);
  });
  it('lands, creatures, tokens and commanders arrive differently', () => {
    const at = (over: Partial<CardView>) => heard(view([]), view([card('o1', 'X', over)]));
    expect(at({ types: ['land'] })).toEqual(['land']);
    expect(at({})).toEqual(['place']);
    expect(at({ isToken: true })).toEqual(['token']);
    expect(at({ isCommander: true })).toEqual(['commander']);
  });
  it('drawing, tapping and untapping', () => {
    const a = view([card('o1', 'Forest', { types: ['land'] })]);
    const b = structuredClone(a);
    b.players[0]!.libraryCount = 48; b.players[0]!.handCount = 7;
    expect(cuesBetween(a, b, still).map((c) => c.name)).toEqual(['draw', 'draw']);
    const tapped = view(['o1', 'o2'].map((id) => card(id, 'Forest', { types: ['land'], tapped: true })));
    const free = view(['o1', 'o2'].map((id) => card(id, 'Forest', { types: ['land'] })));
    expect(heard(free, tapped)).toEqual(['tap']);
    expect(heard(tapped, free)).toEqual(['untap']);
  });
  it('with animations on, hits and deaths are left to them', () => {
    const a = view([card('o1', 'Bear', bob)]);
    const b = view([card('o9', 'Bear', { ...bob, zone: 'graveyard' })], {}, ['Shock deals 2 damage to [[o1]].', '[[o9]] dies.']);
    expect(heard(a, b)).toEqual(['burn', 'die']);
    expect(heard(a, b, { ...still, moving: true })).toEqual([]);
  });
  it('a big combat hit replaces the small one, and four deaths are a board wipe', () => {
    const a = view([card('o1', 'Dragon')]);
    const b = view([card('o1', 'Dragon')], {}, ['Combat damage: [[o1]] deals 7 to Bob. Life: Bob 40 -> 33.']);
    b.players[1]!.life = 33;
    expect(heard(a, b)).toEqual(['hitBig']);
    expect(heard(view(['a', 'b', 'c', 'd'].map((id) => card(id, id))), view(['a', 'b', 'c', 'd'].map((id) => card(`${id}9`, id, { zone: 'graveyard' }))))).toEqual(['wipe']);
  });
  it('dice are left to the dice animation when it plays', () => {
    const a = view([]), b = view([], {}, ['Ann rolls a d20: 14.']);
    expect(heard(a, b)).toEqual(['slam']);
    expect(heard(a, b, { ...still, dice: true })).toEqual([]);
  });
  it('jumping around in a replay, or whole turns flying by, stays quiet', () => {
    const b = view([card('o1', 'Bear')], { turn: 5 });
    expect(heard(view([]), b)).toEqual([]);
    expect(heard(b, view([]))).toEqual([]);
    expect(heard(view([]), view([card('o1', 'Bear')]), { ...still, rush: true })).toEqual([]);
    expect(heard(view([]), { ...b, gameId: 'other', turn: 1 })).toEqual([]);
  });
});
