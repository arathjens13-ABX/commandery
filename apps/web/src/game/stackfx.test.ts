import { describe, expect, it } from 'vitest';
import type { GameView } from '@commandery/shared';
import { arrowItem, newSpotlightItems } from './StackFx';

const item = (id: string, controller: string, kind = 'spell', targets: unknown[] = []) => ({ id, controller, kind, name: id, text: '', targets }) as never;
const view = (stack: unknown[]): GameView => ({ you: 'a', stack } as unknown as GameView);

describe('target arrows', () => {
  const t = [{ kind: 'player', id: 'a' }];
  it('uses the hovered item, else the top of the stack, and only when it has targets', () => {
    const v = view([item('s1', 'b', 'spell', t), item('s2', 'b', 'triggered')]);
    expect(arrowItem(v, null)).toBeNull();
    expect(arrowItem(v, 's1')?.id).toBe('s1');
    expect(arrowItem(view([item('s1', 'b', 'spell', t)]), null)?.id).toBe('s1');
  });
});

describe('cast spotlight', () => {
  it("spotlights only new opponent spells and abilities, not triggers or my own", () => {
    const v = view([item('old', 'b'), item('mine', 'a'), item('trig', 'b', 'triggered'), item('new', 'b'), item('abil', 'c', 'activated')]);
    expect(newSpotlightItems(new Set(['old']), v).map((x) => x.id)).toEqual(['new', 'abil']);
  });
});
