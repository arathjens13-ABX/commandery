import { expect, it } from 'vitest';
import type { CardView } from '@commandery/shared';
import { displayFromView } from './CardFrame';

const archon = (extra: Partial<CardView>) => displayFromView({ id: 'o1', owner: 'a', controller: 'a', zone: 'hand', faceIndex: 0, faceDown: false, tapped: false, summoningSick: false, isToken: false, isCommander: false, damage: 0, counters: {}, keywords: ['Bestow:5 W W', 'Flying'], attachments: [], name: 'Celestial Archon', ...extra } as CardView).notes!.join('\n');

it('says when a bestow card boosts a creature', () => {
  expect(archon({})).toMatch(/cast it for its bestow cost: 5.*2 white/);
  expect(archon({ zone: 'battlefield' })).toMatch(/Not attached to a creature/);
  expect(archon({ zone: 'battlefield', attachedTo: 'o2' })).not.toMatch(/Not attached|Cast normally/);
  expect(archon({ keywords: ['Flying'] })).not.toMatch(/bestow/i);
});
