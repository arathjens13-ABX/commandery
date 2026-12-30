import { describe, expect, it } from 'vitest';
import type { GameView, LegalAction, LogEntry, TargetRef } from '@commandery/shared';
import { describePerm, groupPermanents, labelDuplicates } from './stack';
import { mapKey, swipeDir } from './keymap';
import { filterOptions, filterSortCards, groupByType, manaValue, prioritize, primaryType, type PickCard } from './pickers';
import { classifyLog, filterLog, friendlyLog } from './logview';
import { attackAllTo, nextDefender, cardsStillPlayable, passActions, soleAction } from './helpers';
import { pickActiveGame, useToasts, type GameEntry } from '../net/stores';
import { toggleStop } from './TableMenu';

const perm = (id: string, o: Record<string, unknown> = {}) => ({
  id, name: 'Mountain', cardId: 'mtn', tapped: false, summoningSick: false, faceDown: false, damage: 0, counters: {}, attachments: [] as string[], isToken: false, isCommander: false, ...o,
});

describe('groupPermanents', () => {
  it('groups identical lands and keeps tapped separate', () => {
    const objs = { a: perm('a'), b: perm('b'), c: perm('c', { tapped: true }), d: perm('d', { name: 'Forest', cardId: 'f' }) } as never;
    const g = groupPermanents(['a', 'b', 'c', 'd'], objs);
    expect(g.map((x) => x.ids)).toEqual([['a', 'b'], ['c'], ['d']]);
  });
  it('groups tokens, but not when counters / combat / highlight differ', () => {
    const tok = (id: string, o = {}) => perm(id, { name: 'Goblin Token', cardId: undefined, tokenScript: 'r_1_1_goblin', isToken: true, power: 1, toughness: 1, ...o });
    const objs = { a: tok('a'), b: tok('b'), c: tok('c', { counters: { '+1/+1': 1 } }), d: tok('d', { attacking: { kind: 'player', id: 'p2' } }), e: tok('e') } as never;
    const g = groupPermanents(['a', 'b', 'c', 'd', 'e'], objs, (id) => (id === 'e' ? 'selected' : ''));
    expect(g.map((x) => x.ids)).toEqual([['a', 'b'], ['c'], ['d'], ['e']]);
  });
  it('never groups equipped permanents or commanders', () => {
    const objs = { a: perm('a', { attachments: ['sw'] }), b: perm('b', { attachments: ['sw2'] }), c: perm('c', { isCommander: true }), d: perm('d', { isCommander: true }) } as never;
    expect(groupPermanents(['a', 'b', 'c', 'd'], objs).length).toBe(4);
  });
  it('skips unknown ids and keeps first-seen order', () => {
    const objs = { a: perm('a'), z: perm('z', { name: 'Zed', cardId: 'z' }), b: perm('b') } as never;
    expect(groupPermanents(['a', 'z', 'gone', 'b'], objs).map((x) => x.ids)).toEqual([['a', 'b'], ['z']]);
  });
});

describe('labelDuplicates / describePerm', () => {
  it('numbers only duplicated names', () => {
    const l = labelDuplicates([{ id: '1', name: 'Goblin Token' }, { id: '2', name: 'Regent' }, { id: '3', name: 'Goblin Token' }]);
    expect(l).toEqual({ '1': 'Goblin Token #1', '2': 'Regent', '3': 'Goblin Token #2' });
  });
  it('describes P/T, tapped, damage', () => {
    expect(describePerm({ power: 2, toughness: 3, tapped: true, damage: 1, summoningSick: false })).toBe('2/3 tapped 1 dmg');
    expect(describePerm(undefined)).toBe('');
  });
});

describe('keymap', () => {
  it('maps space/enter/esc/A/F-keys', () => {
    expect(mapKey({ key: ' ' }, 'priority')).toBe('primary');
    expect(mapKey({ key: 'Enter' }, 'priority')).toBe('primary');
    expect(mapKey({ key: 'Escape' }, null)).toBe('cancel');
    expect(mapKey({ key: 'a' }, 'declareAttackers')).toBe('attackAll');
    expect(mapKey({ key: 'a' }, 'priority')).toBeNull();
    expect(mapKey({ key: 'F2' }, 'priority')).toBe('passEnd');
    expect(mapKey({ key: 'F4' }, 'priority')).toBe('passStack');
    expect(mapKey({ key: 'F6' }, 'priority')).toBe('passTurn');
  });
  it('ignores typing and modifier combos', () => {
    expect(mapKey({ key: ' ' }, 'priority', true)).toBeNull();
    expect(mapKey({ key: 'Enter', ctrlKey: true }, 'priority')).toBeNull();
    expect(mapKey({ key: 'a', metaKey: true }, 'declareAttackers')).toBeNull();
  });
  it('detects horizontal swipes only', () => {
    expect(swipeDir(-120, 10)).toBe(-1);
    expect(swipeDir(120, -10)).toBe(1);
    expect(swipeDir(40, 0)).toBe(0);
    expect(swipeDir(80, 90)).toBe(0);
  });
});

const card = (id: string, name: string, types: string[], mv = 0): PickCard => ({ id, name, types, typeLine: types.join(' '), mv });

describe('pickers', () => {
  const opts = ['Goblin', 'Elf', 'Human', 'Goblin Shaman', 'Dragon', 'Angel'].map((label) => ({ id: label, label }));
  it('filters options by words with prefix matches first', () => {
    expect(filterOptions(opts, 'gob').map((o) => o.label)).toEqual(['Goblin', 'Goblin Shaman']);
    expect(filterOptions(opts, 'sham').map((o) => o.label)).toEqual(['Goblin Shaman']);
    expect(filterOptions(opts, '').length).toBe(6);
    expect(filterOptions(opts, 'zzz')).toEqual([]);
  });
  it('prioritizes "your" types', () => {
    const { top, rest } = prioritize(opts, ['dragon', 'Elf']);
    expect(top.map((o) => o.label)).toEqual(['Elf', 'Dragon']);
    expect(rest.length).toBe(4);
  });
  it('computes mana value', () => {
    expect(manaValue('{2}{R}{R}')).toBe(4);
    expect(manaValue('{X}{G}')).toBe(1);
    expect(manaValue('{2/W}{W/U}')).toBe(3);
    expect(manaValue(null)).toBe(0);
  });
  const cards = [card('1', 'Wrath', ['sorcery'], 4), card('2', 'Bear', ['creature'], 2), card('3', 'Forest', ['land']), card('4', 'Ankh', ['artifact', 'creature'], 3), card('5', 'Bolt', ['instant'], 1)];
  it('picks a primary type', () => {
    expect(primaryType(['artifact', 'creature'])).toBe('creature');
    expect(primaryType(['tribal'])).toBe('other');
  });
  it('filters and sorts cards', () => {
    expect(filterSortCards(cards, { query: 'bo' }).map((c) => c.id)).toEqual(['5']);
    expect(filterSortCards(cards, { sort: 'name' }).map((c) => c.name)).toEqual(['Ankh', 'Bear', 'Bolt', 'Forest', 'Wrath']);
    expect(filterSortCards(cards, { sort: 'mv' }).map((c) => c.id)).toEqual(['3', '5', '2', '4', '1']);
    expect(filterSortCards(cards, { sort: 'type' }).map((c) => c.id)).toEqual(['4', '2', '5', '1', '3']);
    expect(filterSortCards(cards, { type: 'creature' }).map((c) => c.id)).toEqual(['2', '4']);
  });
  it('groups by type in canonical order', () => {
    expect(groupByType(cards).map((g) => g.type)).toEqual(['creature', 'instant', 'sorcery', 'land']);
  });
});

const L = (seq: number, turn: number, text: string, extra: Partial<LogEntry> = {}): LogEntry => ({ seq, turn, text, kind: 'action', ...extra });

describe('log view', () => {
  it('classifies combat lines', () => {
    expect(classifyLog('Regent deals 6 combat damage to Bot 2')).toBe('damage');
    expect(classifyLog('Bot 2 loses 6 life')).toBe('damage');
    expect(classifyLog('Combat damage: A deals 3 to Bob; B deals 2 to Goblin Token. Life: Bob 40 -> 37.')).toBe('damage');
    expect(classifyLog('Commander damage: Bob has taken 6/21 from X')).toBe('damage');
    expect(classifyLog('Goblin Token dies')).toBe('death');
    expect(classifyLog('Guest gains 3 life')).toBe('life');
    expect(classifyLog('Regent attacks Bot 2')).toBe('combat');
    expect(classifyLog('Bot 2 plays Mountain')).toBe('other');
  });
  it('filters mine / combat', () => {
    const log = [L(1, 1, '[[p:me]] plays Forest', { player: 'me' }), L(2, 1, 'Bot plays Swamp'), L(3, 1, 'Bot attacks [[p:me]]'), L(4, 1, 'x deals 3 damage to y')];
    expect(filterLog(log, 'mine', 'me').map((e) => e.seq)).toEqual([1, 3]);
    expect(filterLog(log, 'combat', 'me').map((e) => e.seq)).toEqual([3, 4]);
    expect(filterLog(log, 'all', 'me').length).toBe(4);
  });
  it('translates engine jargon', () => {
    expect(friendlyLog('X (Unsupported effect DigUntil) done')).toContain('needs manual resolution');
    expect(friendlyLog('puts a P1P1 counter')).toBe('puts a +1/+1 counter');
  });
});

describe('one-click actions', () => {
  const land: LegalAction = { id: 'a1', type: 'playLand', card: 'c1', label: 'Play Forest' };
  const cast: LegalAction = { id: 'a2', type: 'cast', card: 'c2', label: 'Cast X', costText: '{1}{R}', affordable: true };
  const cast2: LegalAction = { id: 'a3', type: 'cast', card: 'c2', label: 'Cast X (flashback)', costText: '{3}', alt: 'flashback' };
  const broke: LegalAction = { id: 'a4', type: 'cast', card: 'c3', label: 'Cast Y', costText: '{5}', affordable: false };
  const mana: LegalAction = { id: 'a5', type: 'activate', card: 'c4', ability: 0, label: 'Tap: R', costText: '', isManaAbility: true };
  const pass: LegalAction = { id: 'p1', type: 'pass', label: 'Pass priority' };
  const passEnd: LegalAction = { id: 'p2', type: 'pass', label: 'Pass until end of turn', until: 'endOfTurn' };
  it('performs a sole affordable non-mana action', () => {
    const acts = [land, cast, cast2, broke, mana, pass];
    expect(soleAction(acts, 'c1')?.id).toBe('a1');
    expect(soleAction(acts, 'c2')).toBeNull(); // two actions
    expect(soleAction(acts, 'c3')).toBeNull(); // unaffordable
    expect(soleAction(acts, 'c4')).toBeNull(); // mana ability
    expect(soleAction(acts, 'nope')).toBeNull();
  });
  it('taps for mana at once only when tapping is the whole cost', () => {
    expect(soleAction([{ ...mana, costText: '{T}' } as LegalAction], 'c4')?.id).toBe('a5');
    expect(soleAction([{ ...mana, costText: 'Sacrifice a creature' } as LegalAction], 'c4')).toBeNull();
    expect(soleAction([{ ...mana, costText: '{T}, Pay 1 life' } as LegalAction], 'c4')).toBeNull();
  });
  it('finds the quick-pass actions', () => {
    const p = passActions([pass, passEnd, land]);
    expect(p.plain?.id).toBe('p1');
    expect(p.end?.id).toBe('p2');
    expect(p.turn).toBeUndefined();
  });
  it('names the cards a pass would leave unplayed', () => {
    const view = { you: 'me', stack: [], objects: { c1: { name: 'Forest' }, c2: { name: 'X' }, c3: { name: 'Y' }, c4: { name: 'Rock' } } } as unknown as GameView;
    expect(cardsStillPlayable(view, [land, cast, cast2, broke, mana, pass])).toEqual(['Forest', 'X']);
    expect(cardsStillPlayable(view, [broke, mana, pass])).toEqual([]);
    const eater = { ...view, objects: { ...view.objects, c5: { name: 'Adventurous Eater', prepared: { name: 'Have a Bite', manaCost: '{B}' } } } } as unknown as typeof view;
    expect(cardsStillPlayable(eater, [{ ...cast, card: 'c5', alt: 'prepared' } as LegalAction, pass])).toEqual(['Have a Bite']);
    const over = (controller: string) => ({ ...view, stack: [{ id: 's', controller }] }) as unknown as GameView;
    expect(cardsStillPlayable(over('b1'), [cast, pass])).toEqual(['X']);
    expect(cardsStillPlayable(over('me'), [cast, pass])).toEqual([]);
  });
  const bot1: TargetRef = { kind: 'player', id: 'b1' };
  const bot2: TargetRef = { kind: 'player', id: 'b2' };
  const pw: TargetRef = { kind: 'object', id: 'pw' };
  it('cycles defenders then leaves combat', () => {
    expect(nextDefender([bot1, bot2, pw], bot1)).toEqual(bot2);
    expect(nextDefender([bot1, bot2, pw], pw)).toBeNull();
    expect(nextDefender([bot1], bot1)).toBeNull();
  });
  it('attacks everything at one defender', () => {
    const out = attackAllTo([{ id: 'x', canAttack: [bot1, bot2] }, { id: 'y', canAttack: [bot2] }, { id: 'z', canAttack: [bot1] }], 'b2');
    expect(out).toEqual({ x: bot2, y: bot2 });
  });
});

describe('stores', () => {
  it('does not stack identical toasts', () => {
    useToasts.setState({ items: [] });
    const t = useToasts.getState();
    t.push('Too many guests', 'error');
    t.push('Too many guests', 'error');
    t.push('Too many guests', 'error');
    expect(useToasts.getState().items.length).toBe(1);
    t.push('Other', 'error');
    expect(useToasts.getState().items.length).toBe(2);
  });
  const entry = (id: string, o: Partial<GameEntry> & { you?: string | null; status?: string; mine?: boolean } = {}): GameEntry =>
    ({
      gameId: id, clock: null, log: [], result: o.result ?? null, ratingChanges: null, spectating: o.spectating ?? false, receivedAt: 0,
      view: { you: o.you === undefined ? 'p1' : o.you, status: o.status ?? 'playing', turn: 3, result: null, pending: o.mine ? { mine: true } : null },
    }) as never;
  it('picks the running seated game for the nav pill', () => {
    expect(pickActiveGame({ g1: entry('g1') }, [])).toMatchObject({ gameId: 'g1', myDecision: false });
    expect(pickActiveGame({ g1: entry('g1', { mine: true }) }, [])?.myDecision).toBe(true);
    expect(pickActiveGame({ g1: entry('g1', { status: 'finished' }) }, [])).toBeNull();
    expect(pickActiveGame({ g1: entry('g1', { you: null, spectating: true }) }, [])).toBeNull();
    expect(pickActiveGame({ g1: { ...entry('g1'), left: true } }, [])).toBeNull();
    const out = entry('g1') as unknown as { view: { players: { id: string; status: string }[] } };
    out.view.players = [{ id: 'p1', status: 'conceded' }];
    expect(pickActiveGame({ g1: out as never }, [])).toBeNull();
    expect(pickActiveGame({}, [{ gameId: 'g9', spectating: false }])?.gameId).toBe('g9');
    expect(pickActiveGame({}, [{ gameId: 'g9', spectating: true }])).toBeNull();
  });
});

describe('stop toggles', () => {
  it('adds and removes a step', () => {
    expect(toggleStop(['end'], 'main2')).toEqual(['end', 'main2']);
    expect(toggleStop(['end', 'main2'], 'end')).toEqual(['main2']);
  });
});
