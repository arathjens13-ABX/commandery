import { describe, expect, it } from 'vitest';
import type { GameView, LogEntry, StackItemView } from '@commandery/shared';
import { condenseLog, effectOf, groupStack, nowLine } from './stackGroups';

let n = 0;
const it1 = (name: string, controller = 'a', extra: Partial<StackItemView> = {}): StackItemView => ({ id: `s${n++}`, controller, kind: 'triggered', name, text: `${name} text`, targets: [], ...extra });
const log = (texts: string[]): LogEntry[] => texts.map((text, i) => ({ seq: i + 1, turn: 1, text, kind: 'game' }));

describe('groupStack', () => {
  it('folds neighbours and keeps resolution order', () => {
    const g = groupStack([it1('Archer'), ...Array.from({ length: 7 }, () => it1('Market')), ...Array.from({ length: 5 }, () => it1('Slumlord'))]);
    expect(g.map((x) => [x.pattern[0]!.name, x.count])).toEqual([['Slumlord', 5], ['Market', 7], ['Archer', 1]]);
  });
  it('never folds items that are apart, differ in target or differ in controller', () => {
    expect(groupStack([it1('A'), it1('B'), it1('A')]).length).toBe(3);
    expect(groupStack([it1('A'), it1('A', 'b')]).length).toBe(2);
    expect(groupStack([it1('A', 'a', { targets: [{ kind: 'player', id: 'x' }] }), it1('A', 'a', { targets: [{ kind: 'player', id: 'y' }] })]).length).toBe(2);
  });
  it('folds an alternating pair', () => {
    const g = groupStack(Array.from({ length: 6 }, () => [it1('Synapse'), it1('Brood')]).flat());
    expect(g.length).toBe(1);
    expect(g[0]!.count).toBe(6);
    expect(g[0]!.pattern.map((x) => x.name)).toEqual(['Brood', 'Synapse']);
  });
  it('keeps every item and a stable key while it counts down', () => {
    const st = Array.from({ length: 4 }, () => it1('Z'));
    expect(groupStack(st)[0]!.items.length).toBe(4);
    expect(groupStack(st.slice(0, 3))[0]!.key).toBe(groupStack(st)[0]!.key);
  });
});

it('effectOf drops the condition only', () => {
  expect(effectOf('Whenever a creature dies, put a charge counter on Black Market.')).toBe('Put a charge counter on Black Market.');
  expect(effectOf('Magecraft — Whenever you cast or copy an instant or sorcery spell, Veyran gets +1/+1 until end of turn.')).toBe('Veyran gets +1/+1 until end of turn.');
  expect(effectOf('Whenever Veronica, Dissident Scribe attacks, you may discard a card.', 'Veronica, Dissident Scribe')).toBe('You may discard a card.');
  expect(effectOf('Destroy target creature.')).toBe('Destroy target creature.');
});

describe('condenseLog', () => {
  const run = (t: string[]) => condenseLog(log(t), (id) => id).map((e) => `${e.text}${e.count > 1 ? ` x${e.count}` : ''}`);
  it('shortens and merges triggers', () => expect(run(['M triggers: Whenever x, y.', 'M triggers: Whenever x, y.', 'N triggers: z'])).toEqual(['M triggers x2', 'N triggers']));
  it('keeps two abilities of one card apart and says what each is', () => {
    const got = condenseLog(log(['M triggers: Persist: when it dies, return it.', 'M triggers: When this creature dies, draw a card.', 'N triggers: Whenever x, y. (targeting A)', 'N triggers: Whenever x, y. (targeting B)']), (id) => id);
    expect(got.map((e) => [e.text, e.count, e.detail])).toEqual([['M triggers', 1, 'Persist: when it dies, return it.'], ['M triggers', 1, 'When this creature dies, draw a card.'], ['N triggers', 2, 'Whenever x, y.']]);
  });
  it('joins equal life changes', () => expect(run(['Ann loses 1 life.', 'Bob loses 1 life.', 'Cy loses 2 life.'])).toEqual(['Ann and Bob each lose 1 life, Cy loses 2 life']));
  it('adds up repeated life loss', () => expect(run(['Ann loses 1 life.', 'Bob loses 1 life.', 'Ann loses 1 life.', 'Bob loses 1 life.'])).toEqual(['Ann and Bob each lose 2 life']));
  it('reads counters in plain words', () => expect(run(['M puts 1 CHARGE counter on M.'])).toEqual(['M puts a charge counter on M']));
});

it('nowLine says whose item is next and how many follow', () => {
  const v = { you: 'a', activePlayer: 'b', step: 'main1', players: [{ id: 'a', name: 'Ann' }, { id: 'b', name: 'Bob' }], objects: {}, combat: null, stack: [it1('X'), it1('Y', 'b')] } as unknown as GameView;
  expect(nowLine(v)).toEqual({ player: 'b', subject: "Bob's", rest: 'Y trigger is next', after: '1 more after it' });
});
