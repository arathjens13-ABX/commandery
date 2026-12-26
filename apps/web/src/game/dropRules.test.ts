import { describe, expect, it } from 'vitest';
import type { CardView, Decision } from '@commandery/shared';
import { planDrop } from './dropRules';

const card = (over: Partial<CardView> = {}): CardView => ({ id: 'c1', name: 'Manaweft Sliver', zone: 'hand', types: ['creature'], ...over }) as CardView;
const prio = (actions: unknown[]): Decision => ({ id: 1, kind: 'priority', actions, manualAllowed: true }) as unknown as Decision;
const base = { readOnly: false, menuOpen: false };

describe('planDrop: hand to battlefield', () => {
  it('casts when the game offers exactly one affordable play', () => {
    const d = prio([{ id: 'a1', type: 'cast', card: 'c1', affordable: true }]);
    expect(planDrop({ ...base, obj: card(), to: 'battlefield', decision: d })).toEqual({ kind: 'action', actionId: 'a1' });
  });
  it('casts a signature spell from the command zone, and leaves emblems alone', () => {
    const d = prio([{ id: 'a1', type: 'cast', card: 'c1', affordable: true }]);
    expect(planDrop({ ...base, obj: card({ zone: 'command', types: ['instant'] }), to: 'battlefield', decision: d })).toEqual({ kind: 'action', actionId: 'a1' });
    expect(planDrop({ ...base, obj: card({ zone: 'command', types: [] }), to: 'battlefield', decision: d }).kind).not.toBe('action');
  });
  it('plays a land through the land drop', () => {
    const d = prio([{ id: 'p1', type: 'playLand', card: 'c1' }]);
    expect(planDrop({ ...base, obj: card({ types: ['land'] }), to: 'battlefield', decision: d })).toEqual({ kind: 'action', actionId: 'p1' });
  });
  it('never moves a card the game offers no action for (the free-cast bug)', () => {
    const d = prio([{ id: 'x', type: 'cast', card: 'other' }]);
    const p = planDrop({ ...base, obj: card(), to: 'battlefield', decision: d });
    expect(p.kind).toBe('refuse');
    expect(planDrop({ ...base, obj: card({ types: ['land'] }), to: 'battlefield', decision: prio([]) }).kind).toBe('refuse');
  });
  it('refuses when it is not your priority', () => {
    expect(planDrop({ ...base, obj: card(), to: 'battlefield', decision: null }).kind).toBe('refuse');
    const d = { id: 2, kind: 'declareAttackers', attackers: [] } as unknown as Decision;
    expect(planDrop({ ...base, obj: card(), to: 'battlefield', decision: d }).kind).toBe('refuse');
  });
  it('shows the menu (click) for unaffordable or several actions, nothing when it is already open', () => {
    const unaff = prio([{ id: 'a1', type: 'cast', card: 'c1', affordable: false }]);
    expect(planDrop({ ...base, obj: card(), to: 'battlefield', decision: unaff })).toEqual({ kind: 'click' });
    const many = prio([{ id: 'a1', type: 'cast', card: 'c1' }, { id: 'a2', type: 'activate', card: 'c1' }]);
    expect(planDrop({ ...base, obj: card(), to: 'battlefield', decision: prio([{ id: 'a1', type: 'cast', card: 'c1' }, { id: 'a3', type: 'cast', card: 'c1' }]) })).toEqual({ kind: 'click' });
    expect(planDrop({ ...base, obj: card(), to: 'battlefield', decision: many }).kind).toBe('action');
    expect(planDrop({ ...base, menuOpen: true, obj: card(), to: 'battlefield', decision: unaff })).toEqual({ kind: 'none' });
  });
  it('moves freely while resolving a manual effect', () => {
    const d = { id: 3, kind: 'manualResolve' } as unknown as Decision;
    expect(planDrop({ ...base, obj: card(), to: 'battlefield', decision: d })).toEqual({ kind: 'manual', op: { op: 'move', card: 'c1', to: 'battlefield', position: undefined } });
  });
});

describe('planDrop: your commander from the command zone', () => {
  const cmdr = card({ zone: 'command', isCommander: true });
  it('casts it when the game offers that, and never moves it for free', () => {
    expect(planDrop({ ...base, obj: cmdr, to: 'battlefield', decision: prio([{ id: 'a1', type: 'cast', card: 'c1' }]) })).toEqual({ kind: 'action', actionId: 'a1' });
    expect(planDrop({ ...base, obj: cmdr, to: 'battlefield', decision: prio([]) }).kind).toBe('refuse');
    expect(planDrop({ ...base, obj: cmdr, to: 'battlefield', decision: null }).kind).toBe('refuse');
  });
});

describe('planDrop: other moves', () => {
  it('asks before moving a permanent to the graveyard or exile', () => {
    for (const to of ['graveyard', 'exile', 'hand', 'library'] as const) {
      const p = planDrop({ ...base, obj: card({ zone: 'battlefield' }), to, decision: prio([]) });
      expect(p.kind).toBe('manual');
      expect(p.kind === 'manual' && p.confirm?.title).toMatch(/^Move Manaweft Sliver to /);
    }
  });
  it('does nothing for read-only views, same-zone drops and unknown cards', () => {
    expect(planDrop({ ...base, readOnly: true, obj: card(), to: 'graveyard', decision: prio([]) })).toEqual({ kind: 'none' });
    expect(planDrop({ ...base, obj: card(), to: 'hand', decision: prio([]) })).toEqual({ kind: 'none' });
    expect(planDrop({ ...base, obj: undefined, to: 'hand', decision: prio([]) })).toEqual({ kind: 'none' });
  });
});
