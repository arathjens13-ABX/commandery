import { describe, expect, it } from 'vitest';
import type { GameView } from '@commandery/shared';
import { lookColor, lookKind, lookOf } from './spellLook';
import { momentsBetween } from './moments';
import { DEMO_SPELLS, withDemoSpells } from '../pages/DevFixtures';
import priority from '../../../../packages/shared/fixtures/view-priority.json';

describe('lookKind', () => {
  const cases: [string, string, string][] = [
    ['Destroy target nonblack creature.', 'shadow', 'Destroy'],
    ['Exile target creature. Its controller gains life equal to its power.', 'exile', 'Exile'],
    ["Return target creature to its owner's hand.", 'bounce', 'To hand'],
    ['Counter target spell.', 'counter', 'Counter'],
    ['Lightning Bolt deals 3 damage to any target.', 'fire', '3 damage'],
    ['Fireball deals X damage divided as you choose among any number of targets.', 'fire', 'X damage'],
    ['Target creature gets +3/+3 until end of turn.', 'pump', 'Boost'],
    ['Target creature gets -2/-2 until end of turn.', 'shrink', 'Shrink'],
    ['Gain control of target creature.', 'steal', 'Steal'],
    ["Tap target creature. It doesn't untap during its controller's next untap step.", 'tap', 'Tap'],
    ['You gain 3 life. Draw a card.', 'life', 'Gain life'],
    ['Target player sacrifices a creature.', 'shadow', 'Sacrifice'],
    ['Draw two cards.', 'arcane', ''],
  ];
  for (const [text, kind, verb] of cases) it(text, () => expect(lookKind(text)).toEqual({ kind, verb }));
});

describe('lookColor', () => {
  it('one colour, several, none', () => {
    expect(lookColor(['R'])).toBe('#ff6b3d');
    expect(lookColor(['W', 'U'])).toBe('#f2c14e');
    expect(lookColor([])).toBe('#c9d2de');
  });
  it('an ability is coloured like the permanent it comes from', () => {
    const v = { objects: { p: { colors: ['G'] } } } as unknown as GameView;
    expect(lookOf(v, { id: 's', sourceId: 'p', controller: 'a', kind: 'activated', name: 'x', text: 'Target creature gets +2/+2.', targets: [] }).color).toBe('#6ddc72');
  });
});

describe('the &spells=1 fixture', () => {
  it('casts each spell with its targets, then resolves it', () => {
    const base = priority as unknown as GameView;
    DEMO_SPELLS.forEach((name, k) => {
      const cast = withDemoSpells(base, 2 * k + 1);
      const top = cast.stack[cast.stack.length - 1]!;
      expect(top.name).toBe(name);
      for (const t of top.targets) expect(t.kind === 'player' ? cast.players.some((p) => p.id === t.id) : t.id in cast.objects || cast.stack.some((s) => s.id === t.id)).toBe(true);
      const m = momentsBetween(cast, withDemoSpells(base, 2 * k + 2));
      if (name === 'Counterspell') {
        expect(m.countered.map((c) => c.name)).toEqual(['Rampant Growth']);
        expect(m.resolved.map((s) => s.name)).toEqual(['Counterspell']);
      } else expect(m.resolved.map((s) => s.name)).toEqual([name]);
    });
  });
});
