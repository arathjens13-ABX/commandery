import { describe, expect, it } from 'vitest';
import type { GameView } from '@commandery/shared';
import { playMotion } from './motion';
import { zoneOfPermanent, zonedBattlefield } from './helpers';

type O = { zone: string; cardId?: string; controller?: string; types?: string[]; name?: string; attachedTo?: string; isToken?: boolean };
const view = (version: number, objects: Record<string, O>, opts: { stack?: GameView['stack']; hands?: Record<string, number> } = {}): GameView => {
  const objs = Object.fromEntries(Object.entries(objects).map(([id, o]) => [id, { id, controller: 'me', owner: 'me', name: id, ...o }]));
  const zones: Record<string, { hand: string[]; battlefield: string[]; graveyard: string[]; exile: string[]; command: string[] }> = {};
  for (const pid of ['me', 'opp']) zones[pid] = { hand: [], battlefield: [], graveyard: [], exile: [], command: [] };
  for (const o of Object.values(objs)) if (o.zone in zones[o.controller]!) (zones[o.controller] as unknown as Record<string, string[]>)[o.zone]!.push(o.id);
  const players = ['me', 'opp'].map((id) => ({ id, handCount: opts.hands?.[id] ?? zones[id]!.hand.length }));
  return { gameId: 'g', version, you: 'me', objects: objs, zones, stack: opts.stack ?? [], players } as unknown as GameView;
};

describe('zoned play areas', () => {
  it('puts each permanent in one zone, creature first', () => {
    expect(zoneOfPermanent({ types: ['artifact', 'creature'] })).toBe('creatures');
    expect(zoneOfPermanent({ types: ['artifact', 'land'] })).toBe('lands');
    expect(zoneOfPermanent({ types: ['enchantment', 'artifact'] })).toBe('artifacts');
    expect(zoneOfPermanent({ types: ['enchantment'] })).toBe('enchantments');
    expect(zoneOfPermanent({ types: ['planeswalker'] })).toBe('planeswalkers');
    expect(zoneOfPermanent({ types: ['battle'] })).toBe('planeswalkers');
    expect(zoneOfPermanent({ types: [] })).toBe('planeswalkers');
  });
  it('keeps attachments with their host', () => {
    const v = view(1, { bear: { zone: 'battlefield', types: ['creature'] }, aura: { zone: 'battlefield', types: ['enchantment'], attachedTo: 'bear' }, ring: { zone: 'battlefield', types: ['artifact'] } });
    const z = zonedBattlefield(v, 'me');
    expect(z.creatures).toEqual(['bear']);
    expect(z.enchantments).toEqual([]);
    expect(z.artifacts).toEqual(['ring']);
  });
});

describe('card play motion', () => {
  it('flies a cast spell from my hand to the stack', () => {
    const a = view(1, { h1: { zone: 'hand', cardId: 'bolt' } });
    const b = view(2, { s1: { zone: 'stack', cardId: 'bolt' } }, { stack: [{ id: 'st', sourceId: 's1', cardId: 'bolt', controller: 'me', kind: 'spell', name: 'Bolt', text: '', targets: [] }] });
    const m = playMotion(a, b);
    expect(m.moves).toHaveLength(1);
    expect(m.moves[0]).toMatchObject({ from: { kind: 'obj', id: 'h1' }, to: { kind: 'stack', id: 'st' }, show: 's1' });
  });
  it('flies a resolved permanent from the stack, a land from hand, drops a returned card in place, and pops a token', () => {
    const st = [{ id: 'st', sourceId: 's1', cardId: 'ring', controller: 'me', kind: 'spell' as const, name: 'Ring', text: '', targets: [] }];
    const a = view(1, { s1: { zone: 'stack', cardId: 'ring' }, h1: { zone: 'hand', cardId: 'forest' } }, { stack: st });
    const b = view(2, { b1: { zone: 'battlefield', cardId: 'ring' }, b2: { zone: 'battlefield', cardId: 'forest' }, t1: { zone: 'battlefield', isToken: true }, r1: { zone: 'battlefield', cardId: 'bear' } });
    const m = playMotion(a, b);
    expect(m.moves.map((x) => [x.from, x.to])).toEqual([
      [{ kind: 'stack', id: 'st' }, { kind: 'obj', id: 'b1' }],
      [{ kind: 'obj', id: 'h1' }, { kind: 'obj', id: 'b2' }],
    ]);
    expect(Object.fromEntries(m.entered)).toEqual({ b1: 'fly', b2: 'fly', r1: 'drop', t1: 'pop' });
  });
  it("starts an opponent's land drop at their seat, and marks my new hand cards as drawn", () => {
    const a = view(1, {}, { hands: { opp: 3 } });
    const b = view(2, { ol: { zone: 'battlefield', controller: 'opp', cardId: 'island' }, d1: { zone: 'hand' } }, { hands: { opp: 2 } });
    const m = playMotion(a, b);
    expect(m.moves[0]).toMatchObject({ from: { kind: 'player', id: 'opp' }, to: { kind: 'obj', id: 'ol' } });
    expect(m.entered.get('d1')).toBe('draw');
  });
  it('does nothing for the first view, another game, or an older view', () => {
    const a = view(2, { h1: { zone: 'hand' } });
    expect(playMotion(null, a).moves).toEqual([]);
    expect(playMotion(a, { ...view(3, { b: { zone: 'battlefield' } }), gameId: 'x' } as GameView).entered.size).toBe(0);
    expect(playMotion(a, view(1, { b: { zone: 'battlefield' } })).entered.size).toBe(0);
  });
});

import { mapTableKey, QUICK_TOKENS } from './TableKit';
describe('table hotkeys and quick tokens', () => {
  it('maps letters to table actions, not while typing or with modifiers', () => {
    expect(mapTableKey({ key: 'd' }, false)).toBe('draw');
    expect(mapTableKey({ key: 'T' }, false)).toBe('tap');
    expect(mapTableKey({ key: 'u' }, false)).toBe('untapAll');
    expect(mapTableKey({ key: 'd' }, true)).toBeNull();
    expect(mapTableKey({ key: 'd', ctrlKey: true }, false)).toBeNull();
    expect(mapTableKey({ key: 'q' }, false)).toBeNull();
  });
  it('quick token ids are unique', () => {
    expect(new Set(QUICK_TOKENS.map((t) => t.id)).size).toBe(QUICK_TOKENS.length);
  });
});
