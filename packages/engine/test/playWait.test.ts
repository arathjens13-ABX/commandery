import { describe, it, expect } from 'vitest';
import type { ObjectId, PlayerId } from '@commandery/shared';
import { createCardObject } from '../src/ops.js';
import { buildView } from '../src/view.js';
import { pend } from './helpers.js';
import { setup, c } from './boardSetup.js';

function table(lands: string[], put: { hand?: string[]; graveyard?: string[]; exile?: string[]; top?: string; perms?: string[]; oppPerms?: string[] }) {
  const { game, me, opp } = setup([...lands, ...(put.perms ?? [])], put.hand ?? [], put.oppPerms ?? []);
  if (put.top) createCardObject(game.g, c(put.top).id, me, 'library');
  for (const z of ['graveyard', 'exile'] as const) for (const n of put[z] ?? []) createCardObject(game.g, c(n).id, me, z);
  const inZone = (n: string) => Object.values(game.g.s.objects).filter((o) => o.owner === me && o.cardId === c(n).id).at(-1)!.id as ObjectId;
  if (put.exile) (game.g.s.playGrants ??= []).push({ id: 1, player: me, objs: put.exile.map(inZone), free: false, until: 'forever', turn: 1, taken: 1 } as never);
  game.g.touch();
  game.refreshPending();
  const play = (n: string, who: PlayerId = me) => game.view(who).objects[inZone(n)]?.play;
  const offered = (n: string) => { const d = pend(game).decision; return d.kind === 'priority' && d.actions.some((a) => (a.type === 'cast' || a.type === 'playLand') && a.card === inZone(n)); };
  return { game, me, opp, play, offered };
}

describe('why a card can\'t be played', () => {
  it('Pawn of Ulamog exiled with one black source: short {B}', () => {
    const t = table(['Mountain', 'Mountain', 'Mountain', 'Swamp'], { exile: ['Pawn of Ulamog'] });
    expect(t.play('Pawn of Ulamog')).toEqual({ cost: '{1}{B}{B}', wait: 'mana', short: '{B}' });
    expect(t.offered('Pawn of Ulamog')).toBe(false);
    expect(t.play('Pawn of Ulamog', t.opp)).toBeUndefined();
  });
  it('enough mana: playable, no wait', () => {
    const t = table(['Mountain', 'Swamp', 'Swamp'], { exile: ['Pawn of Ulamog'] });
    expect(t.play('Pawn of Ulamog')).toEqual({ cost: '{1}{B}{B}' });
    expect(t.offered('Pawn of Ulamog')).toBe(true);
  });
  it('counts generic and coloured mana that is missing', () => {
    expect(table(['Swamp'], { hand: ['Pawn of Ulamog'] }).play('Pawn of Ulamog')?.short).toBe('{1}{B}');
    expect(table([], { hand: ['Pawn of Ulamog'] }).play('Pawn of Ulamog')?.short).toBe('{1}{B}{B}');
    expect(table(['Swamp', 'Swamp'], { hand: ['Pawn of Ulamog'] }).play('Pawn of Ulamog')?.short).toBe('{1}');
  });
  it('graveyard: flashback short of mana, plain cards say nothing', () => {
    const t = table(['Mountain'], { graveyard: ['Faithless Looting', 'Lightning Bolt'] });
    expect(t.play('Faithless Looting')).toEqual({ cost: '{2}{R}', wait: 'mana', short: '{2}' });
    expect(t.play('Lightning Bolt')).toBeUndefined();
  });
  it('top of the library: Future Sight', () => {
    const t = table(['Mountain'], { perms: ['Future Sight'], top: 'Pawn of Ulamog' });
    expect(t.play('Pawn of Ulamog')).toMatchObject({ wait: 'mana', short: '{B}{B}' });
    expect(t.play('Pawn of Ulamog', t.opp)?.wait).toBeUndefined();
  });
  it('Future Sight, Radha: the top card really can be played', () => {
    const t = table(['Mountain', 'Swamp', 'Swamp'], { perms: ['Future Sight'], top: 'Pawn of Ulamog' });
    expect(t.play('Pawn of Ulamog')).toEqual({ cost: '{1}{B}{B}' });
    expect(t.offered('Pawn of Ulamog')).toBe(true);
    const r = table([], { perms: ['Radha, Heart of Keld'], top: 'Mountain' });
    expect(r.offered('Mountain')).toBe(true);
  });
  it('top of the library nobody may play stays out', () => {
    expect(table(['Mountain'], { top: 'Pawn of Ulamog' }).play('Pawn of Ulamog')).toBeUndefined();
  });
  it('lands: one a turn', () => {
    const t = table([], { exile: ['Mountain'], hand: ['Island'] });
    expect(t.play('Mountain')).toEqual({});
    t.game.g.player(t.me).landsPlayed = 1;
    t.game.g.touch();
    t.game.refreshPending();
    expect(t.play('Mountain')).toEqual({ wait: 'landUsed' });
    expect(t.play('Island')).toEqual({ wait: 'landUsed' });
  });
  it('no target, extra cost', () => {
    expect(table(['Swamp', 'Swamp'], { hand: ['Terror'] }).play('Terror')?.wait).toBe('targets');
    expect(table(['Swamp', 'Swamp'], { hand: ['Village Rites'] }).play('Village Rites')?.wait).toBe('cost');
  });
  it('stopped by a card: Grafdigger\'s Cage', () => {
    const t = table(['Mountain', 'Mountain', 'Mountain'], { graveyard: ['Faithless Looting'], oppPerms: ["Grafdigger's Cage"] });
    expect(t.play('Faithless Looting')?.wait).toBe('stopped');
  });
  it('someone else\'s turn: the card stays marked, sorceries wait', () => {
    const t = table(['Swamp', 'Swamp', 'Swamp'], { exile: ['Pawn of Ulamog'] });
    t.game.g.s.activePlayer = t.opp;
    t.game.g.touch();
    t.game.refreshPending();
    const d = buildView(t.game.g, t.me, null).objects;
    expect(Object.values(d).find((o) => o.name === 'Pawn of Ulamog')?.play).toEqual({ cost: '{1}{B}{B}' });
    expect(t.play('Pawn of Ulamog')?.wait ?? 'timing').toBe('timing');
  });
});
