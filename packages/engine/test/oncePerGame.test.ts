import { describe, expect, it } from 'vitest';
import { Play } from './play.js';

const offered = (p: Play, name: string) => { const d = p.game.pending()!.decision; return d.kind === 'priority' && d.actions.some((a) => a.type === 'activate' && a.label.startsWith(name)); };

describe('what counts for the whole game, over several turns', () => {
  it('Approach of the Second Sun wins on a later turn', () => {
    const p = new Play({ mine: Array(7).fill('Plains'), hand: ['Approach of the Second Sun', 'Approach of the Second Sun'] });
    p.cast('Approach of the Second Sun');
    p.toMyNextTurn();
    p.cast('Approach of the Second Sun');
    expect(p.game.isOver()).toBe(true);
  });
  it.each([['Boom Scholar', 'exhaust'], ['Brave Brawler', 'power-up']])('%s: %s stays used up', (name) => {
    const p = new Play({ mine: [name, ...Array(8).fill('Mountain'), ...Array(8).fill('Forest'), ...Array(8).fill('Plains')] });
    expect(offered(p, name)).toBe(true);
    p.activate(name);
    expect(offered(p, name)).toBe(false);
    p.toMyNextTurn();
    expect(offered(p, name)).toBe(false);
  });
  it('Acrobatic Cheerleader gets its flying counter only once', () => {
    const p = new Play({ mine: ['Acrobatic Cheerleader'] });
    for (let k = 0; k < 2; k++) { p.find('Acrobatic Cheerleader').tapped = true; p.toMyNextTurn(); }
    expect(p.log().filter((l) => /Acrobatic Cheerleader triggers/.test(l))).toHaveLength(1);
    expect(p.find('Acrobatic Cheerleader').tapped).toBe(false);
  });
});
