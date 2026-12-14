import { describe, expect, it } from 'vitest';
import { cantBlockReason, combatLines, combatTraits, outcomeText, previewBlock } from './combatRead';

const cr = (id: string, power: number, toughness: number, keywords: string[] = [], extra: Record<string, unknown> = {}) =>
  ({ id, power, toughness, keywords, damage: 0, colors: [], text: '', faceDown: false, ...extra }) as never;

describe('combatTraits', () => {
  it('spells out combat keywords, most dangerous first', () => {
    const t = combatTraits(cr('a', 2, 2, ['Flying', 'Lifelink', 'Deathtouch', 'First Strike', 'Hexproof']));
    expect(t.map((x) => x.label)).toEqual(['Deathtouch', 'First strike', 'Flying', 'Lifelink']);
    expect(t[0]!.tone).toBe('lethal');
  });
  it('flags keywords that are not on the printed card as gained', () => {
    const face = { oracle: 'Trample', power: '2', toughness: '2' };
    const t = combatTraits(cr('a', 4, 4, ['Trample', 'Deathtouch']), face);
    expect(t.find((x) => x.key === 'deathtouch')!.gained).toBe(true);
    expect(t.find((x) => x.key === 'trample')!.gained).toBe(false);
    expect(t.find((x) => x.key === 'pump')!.label).toBe('+2/+2');
  });
  it('reads counts and protection', () => {
    const t = combatTraits(cr('a', 2, 2, ['Bushido:2', 'Protection from red', 'Toxic:1']));
    expect(t.map((x) => x.label)).toEqual(['Protection from red', 'Toxic 1', 'Bushido 2']);
  });
});

describe('combatLines', () => {
  it('keeps combat sentences and drops keyword lines and reminder text', () => {
    const text = 'Flying, deathtouch\nWhenever this creature becomes blocked, it gets +2/+0 until end of turn. (Reminder.)\nT: Add G.';
    expect(combatLines(text)).toEqual(['Whenever this creature becomes blocked, it gets +2/+0 until end of turn.']);
  });
});

describe('previewBlock', () => {
  it('bears trade', () => {
    const o = previewBlock(cr('a', 2, 2), [cr('b', 2, 2)]);
    expect(o.attacker).toBe('dies');
    expect(o.blockers.b).toBe('dies');
  });
  it('deathtouch kills a big blocker', () => {
    const o = previewBlock(cr('a', 1, 1, ['Deathtouch']), [cr('b', 5, 5)]);
    expect(o.blockers.b).toBe('dies');
    expect(o.attacker).toBe('dies');
  });
  it('first strike kills before the blocker hits back', () => {
    const o = previewBlock(cr('a', 2, 2, ['First Strike']), [cr('b', 2, 2)]);
    expect(o.blockers.b).toBe('dies');
    expect(o.attacker).toBe('lives');
  });
  it('a first-strike blocker beats a normal attacker', () => {
    const o = previewBlock(cr('a', 3, 2), [cr('b', 2, 2, ['First Strike'])]);
    expect(o.attacker).toBe('dies');
    expect(o.blockers.b).toBe('lives');
  });
  it('trample + deathtouch sends all but 1 through', () => {
    const o = previewBlock(cr('a', 6, 6, ['Trample', 'Deathtouch']), [cr('b', 1, 4)]);
    expect(o.trample).toBe(5);
    expect(o.blockers.b).toBe('dies');
  });
  it('indestructible survives', () => {
    const o = previewBlock(cr('a', 2, 2, ['Indestructible']), [cr('b', 5, 5)]);
    expect(o.attacker).toBe('lives');
  });
  it('double strike kills a 2/4 with 2 power', () => {
    const o = previewBlock(cr('a', 2, 2, ['Double Strike']), [cr('b', 1, 4)]);
    expect(o.blockers.b).toBe('dies');
    expect(o.attacker).toBe('lives');
  });
  it('double block: attacker kills as many as it can, lifelink counts', () => {
    const o = previewBlock(cr('a', 3, 3, ['Lifelink']), [cr('b', 1, 1), cr('c', 2, 2)]);
    expect(o.blockers).toEqual({ b: 'dies', c: 'dies' });
    expect(o.attacker).toBe('dies');
    expect(o.lifeGain).toBe(3);
  });
  it('protection from the blocker color prevents its damage', () => {
    const o = previewBlock(cr('a', 2, 2, ['Protection from red']), [cr('b', 3, 3, [], { colors: ['R'] })]);
    expect(o.attacker).toBe('lives');
  });
  it('damage already marked counts', () => {
    const o = previewBlock(cr('a', 1, 1), [cr('b', 1, 3, [], { damage: 2 })]);
    expect(o.blockers.b).toBe('dies');
  });
  it('flags combat triggers as a caveat and words the outcome', () => {
    const o = previewBlock(cr('a', 2, 2, [], { text: 'Whenever this creature attacks, draw a card.' }), [cr('b', 1, 1)], (x: { text?: string }) => !!x.text);
    expect(o.caveat).toBe(true);
    expect(outcomeText(o, (id) => id.toUpperCase(), 'a')).toBe('B dies, A survives');
  });
});

describe('cantBlockReason', () => {
  it('names flying', () => {
    expect(cantBlockReason(cr('a', 1, 1, ['Flying']), cr('b', 1, 1))).toBe('it has flying');
    expect(cantBlockReason(cr('a', 1, 1, ['Flying']), cr('b', 1, 1, ['Reach']))).toBe('a card effect stops it');
  });
});
