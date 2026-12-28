import type { CardView } from '@commandery/shared';
import { describe, expect, it } from 'vitest';
import { WAYS, wayOf } from './kin';

const card = (types: string, o: Partial<CardView> = {}) => ({ subtypes: types.split(' ').filter(Boolean), colors: [], keywords: [], power: 2, ...o }) as unknown as CardView;

describe('wayOf', () => {
  it.each([
    ['Dragon', 'breath'], ['Cat Warrior', 'claws'], ['Human Soldier', 'blades'], ['Elf Archer', 'arrows'], ['Elf Warrior', 'blades'], ['Human Wizard', 'spell'],
    ['Angel', 'light'], ['Vampire Knight', 'shade'], ['Snake Shaman', 'venom'], ['Giant Warrior', 'quake'], ['Merfolk Wizard', 'spell'], ['Merfolk Soldier', 'wave'],
    ['Treefolk Druid', 'roots'], ['Goblin Wizard', 'mob'], ['Insect', 'swarm'], ['Construct', 'shots'], ['Zombie Dragon', 'breath'],
  ])('%s fights with %s', (types, way) => expect(wayOf(card(types))).toBe(way));

  it('sorts elementals by colour', () => {
    expect(wayOf(card('Elemental', { colors: ['R'] }))).toBe('breath');
    expect(wayOf(card('Elemental', { colors: ['U'] }))).toBe('wave');
    expect(wayOf(card('Elemental', { colors: ['G'] }))).toBe('roots');
  });

  it('always has an answer', () => {
    for (const o of [undefined, card(''), card('Shapeshifter', { power: 9 }), card('Nothing', { keywords: ['Reach'] })]) expect(WAYS).toContain(wayOf(o));
  });
});
