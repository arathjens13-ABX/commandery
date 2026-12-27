import { describe, expect, it } from 'vitest';
import type { GameView, LogEntry, StackItemView } from '@commandery/shared';
import { condenseLog, effectOf, groupStack, nowLine, timesWhy } from './stackGroups';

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

describe('why a trigger happened several times', () => {
  const by = (name: string, id = name) => ({ by: { id, name } });
  it('names the doubler, or the separate causes, and tells them apart', () => {
    expect(timesWhy([by('Elf'), { ...by('Elf'), extraFrom: 'Panharmonicon' }])).toBe('2 times because of Panharmonicon');
    expect(timesWhy([by('Elf'), { ...by('Elf'), extraFrom: 'Panharmonicon' }, { ...by('Elf'), extraFrom: 'Yarrok' }])).toBe('3 times because of Panharmonicon and Yarrok');
    // two Lathlisses see one Dragon enter, and Roaming Throne doubles both
    expect(timesWhy([by('Dragon'), { ...by('Dragon'), extraFrom: 'Roaming Throne' }, by('Dragon'), { ...by('Dragon'), extraFrom: 'Roaming Throne' }])).toBe('4 times: 2, and 2 more because of Roaming Throne');
    expect(timesWhy([by('Dragon'), by('Bear')])).toBe('2 times, for Dragon and Bear');
    expect(timesWhy([by('Bear', '1'), by('Bear', '2'), by('Dragon')])).toBe('3 times, for Bear ×2 and Dragon');
    expect(timesWhy([by('Dragon'), { ...by('Dragon'), extraFrom: 'Finality' }, by('Bear'), { ...by('Bear'), extraFrom: 'Finality' }])).toBe('4 times: for Dragon and Bear, and again because of Finality');
    expect(timesWhy([by('A'), by('B'), by('C'), by('D'), by('E')])).toBe('5 times, for A, B, C and 2 more');
  });
  it('says nothing it is not sure of', () => {
    expect(timesWhy([by('Elf')])).toBeUndefined();
    expect(timesWhy([{}, {}])).toBeUndefined();
    expect(timesWhy([by('Elf'), by('Elf')])).toBeUndefined();
    expect(timesWhy([{ ...by('Elf'), extraFrom: 'Panharmonicon' }])).toBe('again because of Panharmonicon');
  });
  it('puts it in the feed line with working links, instead of ×2', () => {
    const line = (seq: number, src: string, name: string, extraFrom?: string): LogEntry => ({ seq, turn: 1, kind: 'game', text: '[[o1]] triggers: Whenever x, y.', by: `[[${src}]]`, extraFrom, refs: { o1: { name: 'Gnawbone' }, [src]: { name }, ...(extraFrom ? { o9: { name: 'Finality' } } : {}) } });
    const two = condenseLog([line(1, 'o1', 'Gnawbone'), line(2, 'o2', 'Bear')], (id) => id);
    expect(two.map((e) => [e.text, e.counted, e.count, Object.keys(e.entry.refs!)])).toEqual([['[[o1]] triggers 2 times, for [[o1]] and [[o2]]', true, 2, ['o1', 'o2']]]);
    const dbl = condenseLog([line(1, 'o1', 'Gnawbone'), line(2, 'o1', 'Gnawbone', '[[o9]]')], (id) => id);
    expect(dbl[0]!.text).toBe('[[o1]] triggers 2 times because of [[o9]]');
  });
});
