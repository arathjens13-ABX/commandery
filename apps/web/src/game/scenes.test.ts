import { describe, expect, it } from 'vitest';
import type { CardView, GameView, StackItemView } from '@commandery/shared';
import { chainFrom, chainLength, chainNext, chainOver, fightsIn, isBigFight, scenesBetween, whyLeft, whyText } from './scenes';

const card = (id: string, name: string, over: Partial<CardView> = {}): CardView => ({ id, name, cardId: name.toLowerCase(), owner: 'p1', controller: 'p1', zone: 'battlefield', faceIndex: 0, faceDown: false, tapped: false, summoningSick: false, isToken: false, isCommander: false, damage: 0, counters: {}, keywords: [], attachments: [], power: 2, toughness: 2, types: ['creature'], ...over });
const trigger = (id: string, sourceId: string, name: string, over: Partial<StackItemView> = {}): StackItemView => ({ id, sourceId, name, controller: 'p1', kind: 'triggered', text: `Whenever a creature enters, ${name} does a thing.`, targets: [], ...over });
function view(objects: CardView[], over: Partial<GameView> = {}, log: string[] = []): GameView {
  const zones = Object.fromEntries(['p1', 'p2'].map((p) => [p, { libraryCount: 50, hand: [], battlefield: [], ...Object.fromEntries(['graveyard', 'exile', 'command'].map((z) => [z, objects.filter((o) => o.owner === p && o.zone === z).map((o) => o.id)])) }]));
  return { gameId: 'g', you: 'p1', turn: 1, step: 'declareBlockers', status: 'playing', players: ['p1', 'p2'].map((id) => ({ id, name: id === 'p1' ? 'Ann' : 'Bob', life: 40, handCount: 5, commanders: [] })), objects: Object.fromEntries(objects.map((o) => [o.id, o])), zones, stack: [], combat: null, log: log.map((text, i) => ({ seq: i + 1, kind: 'game', text, refs: {} })), ...over } as unknown as GameView;
}
const bob = { owner: 'p2', controller: 'p2' };
const attack = (blockedBy: string[]) => ({ attackers: [{ id: 'o1', target: { kind: 'player', id: 'p2' }, blockedBy }] }) as GameView['combat'];

describe('combat', () => {
  const dragon = card('o1', 'Dragon', { power: 7, toughness: 7 });
  const plain = view([dragon, card('o2', 'Bear', bob), card('o3', 'Wolf', bob)], { combat: attack([]) });
  const blocked = view([{ ...dragon, blockedBy: ['o2', 'o3'] }, card('o2', 'Bear', { ...bob, blocking: ['o1'] }), card('o3', 'Wolf', { ...bob, blocking: ['o1'] })], { combat: attack(['o2', 'o3']) });

  it('shows the creatures meeting, then what came of it', () => {
    expect(scenesBetween(plain, blocked)).toMatchObject([{ kind: 'block', fights: [{ attacker: { id: 'o1' }, blockers: [{ id: 'o2' }, { id: 'o3' }] }] }]);
    const after = view([{ ...dragon, damage: 2 }, card('o9', 'Bear', { ...bob, zone: 'graveyard' }), card('o3', 'Wolf', { ...bob, damage: 1 })], {}, ['Combat damage: [[o1]] deals 6 to [[o2]]; [[o1]] deals 1 to [[o3]]; [[o2]] deals 2 to [[o1]].', '[[o9]] dies.']);
    expect(scenesBetween(blocked, after)).toMatchObject([{ kind: 'damage', fights: [{ took: { o1: 2, o2: 6, o3: 1 }, dead: ['o2'] }] }]);
    expect(whyText(whyLeft(blocked, after).get('o2')!)).toBe('Killed by Dragon');
  });
  it('shows creatures nobody blocked reaching the player, the hardest hit first', () => {
    const two = view([dragon, card('o4', 'Goblin')], { combat: attack([]) });
    const after = view([dragon, card('o4', 'Goblin')], {}, ['Combat damage: [[o4]] deals 2 to Bob; [[o1]] deals 7 to Bob. Life: Bob 40 -> 31.']);
    after.players[1]!.life = 31;
    const [scene, ...rest] = scenesBetween(two, after);
    expect(rest).toEqual([]);
    expect(scene).toMatchObject({ kind: 'strike', strikes: [{ player: 'p2', total: 9, life: 31, hits: [{ attacker: { id: 'o1' }, amount: 7 }, { attacker: { id: 'o4' }, amount: 2 }] }] });
  });
  it('keeps damage that tramples over a blocker with the fight', () => {
    const after = view([dragon, card('o9', 'Bear', { ...bob, zone: 'graveyard' }), card('o3', 'Wolf', bob)], {}, ['Combat damage: [[o1]] deals 2 to [[o2]]; [[o1]] deals 5 to Bob. Life: Bob 40 -> 35.', '[[o9]] dies.']);
    expect(scenesBetween(blocked, after).map((s) => s.kind)).toEqual(['damage']);
  });
  it('knows a big fight from a small one', () => {
    expect(isBigFight(fightsIn(blocked)[0]!)).toBe(true);
    expect(isBigFight({ attacker: card('o5', 'Bear'), target: { kind: 'player', id: 'p2' }, blockers: [card('o6', 'Bear', bob)] })).toBe(false);
  });
  it('has nothing to show when the attack was not blocked or combat ended without damage', () => {
    expect(scenesBetween(plain, view([dragon]))).toEqual([]);
    expect(scenesBetween(blocked, view([dragon, card('o2', 'Bear', bob), card('o3', 'Wolf', bob)]))).toEqual([]);
  });
});

describe('removal', () => {
  const swords: StackItemView = { id: 's1', sourceId: 's1', name: 'Swords', controller: 'p2', kind: 'spell', text: 'Exile target creature.', targets: [{ kind: 'object', id: 'o1' }] };
  const before = view([card('o1', 'Dragon'), card('o4', 'Bear')], { stack: [swords] });
  it('names the spell that exiled a card', () => {
    const after = view([card('o8', 'Dragon', { zone: 'exile' }), card('o4', 'Bear')]);
    expect(scenesBetween(before, after)).toMatchObject([{ kind: 'removal', spell: { name: 'Swords' }, verb: 'Exiled', victims: [{ name: 'Dragon' }] }]);
  });
  it('does not blame a spell aimed at something else', () => {
    expect(whyLeft(before, view([card('o1', 'Dragon'), card('o8', 'Bear', { zone: 'graveyard' })])).size).toBe(0);
  });
  it('leaves a board wipe to the board, but still knows the reason', () => {
    const many = [1, 2, 3, 4, 5].map((i) => card(`o${i}`, `Bear ${i}`));
    const wrath = { ...swords, name: 'Wrath', text: 'Destroy all creatures.', targets: [] };
    const after = view(many.map((o, i) => ({ ...o, id: `x${i}`, zone: 'graveyard' as const })));
    expect(scenesBetween(view(many, { stack: [wrath] }), after)).toEqual([]);
    expect([...whyLeft(view(many, { stack: [wrath] }), after).values()].map(whyText)).toEqual(Array(5).fill('Destroyed by Wrath'));
  });
  it('leaves damage to the damage effects', () => {
    const bolt = { ...swords, name: 'Bolt', text: 'Bolt deals 3 damage to any target.' };
    const after = view([card('o8', 'Dragon', { zone: 'graveyard' }), card('o4', 'Bear')], {}, ['Bolt deals 3 damage to [[o1]].']);
    const b = view([card('o1', 'Dragon'), card('o4', 'Bear')], { stack: [bolt] });
    expect(scenesBetween(b, after)).toEqual([]);
    expect(whyText(whyLeft(b, after).get('o1')!)).toBe('Killed by Bolt');
  });
});

describe('chain', () => {
  const field = [card('o1', 'Scourge'), card('o2', 'Terror')];
  const by = { id: 'o3', name: 'Copper Dragon' };
  const a = trigger('a1', 'o1', 'Scourge', { by, targets: [{ kind: 'player', id: 'p2' }] });
  const b = trigger('a2', 'o2', 'Terror', { by });
  it('lines up triggers, counts repeats and says what each did', () => {
    const v0 = view(field);
    const v1 = view(field, { stack: [a, b, { ...b, id: 'a3' }] });
    let c = chainNext(null, v0, v1)!;
    expect(c.steps.map((s) => [s.name, s.n, s.done, s.says])).toEqual([['Scourge', 1, 0, 'at Bob'], ['Terror', 2, 0, '']]);
    expect([chainFrom(c), chainLength(c), c.now]).toEqual(['Copper Dragon', 3, c.steps[1]!.key]);
    const v2 = view(field, { stack: [a] });
    c = chainNext(c, v1, v2)!;
    expect(c.steps[1]).toMatchObject({ n: 2, done: 2 });
    const v3 = view(field, {}, ['[[o1]] deals 5 damage to Bob.']);
    v3.players[1]!.life = 35;
    c = chainNext(c, v2, v3)!;
    expect(c.steps[0]).toMatchObject({ done: 1, says: '5 to Bob' });
    expect(chainOver(c)).toBe(true);
    // the next trigger begins a new chain; with nothing new it is over
    expect(chainNext(c, v3, view(field))).toBeNull();
    expect(chainLength(chainNext(c, v3, view(field, { stack: [{ ...a, id: 'a9' }] }))!)).toBe(1);
  });
});
