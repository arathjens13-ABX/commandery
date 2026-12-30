import { describe, expect, it } from 'vitest';
import type { GameView } from '@commandery/shared';
import { nextPlayer, passOutcome, pendingVerb } from './turnCues';

const player = (id: string, status: 'playing' | 'lost' = 'playing') => ({ id, name: id.toUpperCase(), status }) as never;
const view = (o: Partial<GameView> = {}): GameView =>
  ({ you: 'a', activePlayer: 'a', step: 'main1', stack: [], combat: null, objects: {}, players: [player('a'), player('b'), player('c')], ...o }) as GameView;

describe('passOutcome', () => {
  it('names the top of the stack', () => {
    expect(passOutcome(view({ stack: [{ name: 'Sol Ring' }, { name: 'Counterspell' }] as never }))).toBe('Counterspell resolves');
    expect(passOutcome(view({ stack: [{ name: 'Mulldrifter', kind: 'spell' }] as never }))).toBe('Mulldrifter resolves');
    expect(passOutcome(view({ stack: [{ name: 'Mulldrifter', kind: 'triggered' }] as never }))).toBe('Mulldrifter trigger resolves');
    expect(passOutcome(view({ stack: [{ name: 'Walking Ballista', kind: 'activated' }] as never }))).toBe('Walking Ballista ability resolves');
  });
  it('names the next step', () => {
    expect(passOutcome(view({ step: 'main1' }))).toBe('go to combat');
    expect(passOutcome(view({ step: 'upkeep' }))).toBe('go to draw step');
  });
  it('skips first-strike damage unless a creature in combat has it', () => {
    const combat = { attackers: [{ id: 'x', target: { kind: 'player', id: 'b' }, blockedBy: [] }] } as never;
    expect(passOutcome(view({ step: 'declareBlockers', combat }))).toBe('go to combat damage');
    const objects = { x: { keywords: ['First strike'] } } as never;
    expect(passOutcome(view({ step: 'declareBlockers', combat, objects }))).toBe('go to first-strike damage');
  });
  it('says whose turn comes next at the end step, skipping players who are out', () => {
    expect(passOutcome(view({ step: 'end' }))).toBe("B's turn starts");
    expect(passOutcome(view({ step: 'end', activePlayer: 'c' }))).toBe('your turn starts');
    const players = [player('a'), player('b', 'lost'), player('c')];
    expect(nextPlayer(view({ players }), 'a')).toBe('c');
  });
  it('says no attackers means no blocks or damage', () => {
    expect(passOutcome(view({ step: 'declareAttackers' }))).toBe('go to end of combat (no attackers)');
    expect(passOutcome(view({ step: 'declareBlockers', combat: { attackers: [] } as never }))).toBe('go to end of combat (no attackers)');
  });
});

describe('pendingVerb', () => {
  it('describes what an opponent is doing', () => {
    expect(pendingVerb('chooseTargets')).toBe('choosing targets');
    expect(pendingVerb('declareBlockers')).toBe('declaring blockers');
  });
});
