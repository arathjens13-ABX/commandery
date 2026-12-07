// Planechase and Archenemy (variant.ts) on the real card database.
import { describe, it, expect } from 'vitest';
import { createGame } from '../src/game.js';
import type { GameImpl } from '../src/game.js';
import type { GameConfig } from '../src/api.js';
import { loadDbSync } from '../src/tools/shared.js';
import { planeswalk, chaosEnsues } from '../src/variant.js';
import { eliminate } from '../src/sba.js';
import { advanceTo, keepAll } from './helpers.js';

const db = loadDbSync();
const c = (n: string) => { const d = db.byName.get(n.toLowerCase()); if (!d) throw new Error('missing ' + n); return d; };
const seat = (i: number) => ({ id: `p${i + 1}`, name: `P${i + 1}`, commanders: [c('Isamaru, Hound of Konda')], library: Array.from({ length: 40 }, () => c('Forest')) });
function game(variant: GameConfig['variant'], players = 3): GameImpl {
  const g = createGame({ gameId: 'v', format: 'commander', seed: 'cd'.repeat(16), rated: false, seats: Array.from({ length: players }, (_, i) => seat(i)), cards: db, variant }) as GameImpl;
  keepAll(g);
  return g;
}
function run(g: GameImpl, gen: Generator<unknown, void, unknown>) { for (let r = gen.next(); !r.done; r = gen.next()) { /* no decisions expected */ } void g; }

describe('planechase', () => {
  it('puts a plane face up under the active player, outside the command pile', () => {
    const g = game({ kind: 'planechase', deck: [c('Tazeem').id, c('The Dark Barony').id] });
    const s = g.g.s;
    const v = g.view(s.activePlayer);
    expect(v.variant?.kind).toBe('planechase');
    const plane = s.objects[v.variant!.plane!];
    expect(plane.controller).toBe(s.activePlayer);
    expect(v.zones[s.activePlayer].command).not.toContain(plane.id);
    expect(v.objects[plane.id]?.name).toBeDefined();
    expect(v.variant!.deckCount).toBe(1);
  });

  it('offers the planar die in a main phase, free first and {1} after', () => {
    const g = game({ kind: 'planechase' });
    advanceTo(g, 'main1');
    const p = g.pending()!;
    expect(p.decision.kind).toBe('priority');
    const die = p.decision.kind === 'priority' ? p.decision.actions.find((a) => a.type === 'special' && a.special === 'planarDie') : undefined;
    expect(die?.costText).toBe('Free');
    expect(g.respond(p.player, p.decision.id, { kind: 'action', actionId: die!.id }).ok).toBe(true);
    expect(g.g.s.variant!.rolls).toBe(1);
    expect(g.g.s.log.some((l) => /rolls the planar die/.test(l.text))).toBe(true);
    const v = g.view(p.player);
    expect(v.variant!.dieCost).toBe(1);
  });

  it('planeswalks: old plane to the bottom, PlaneswalkedTo triggers, chaos triggers the face-up plane', () => {
    const g = game({ kind: 'planechase', deck: [c('Tazeem').id, c('Turri Island').id, c('The Dark Barony').id] });
    const s = g.g.s;
    const first = s.variant!.plane!;
    const firstCard = s.objects[first].cardId;
    run(g, planeswalk(g.g, s.activePlayer));
    expect(s.variant!.plane).not.toBe(first);
    expect(s.variant!.deck.at(-1)).toBe(firstCard);
    expect(s.lists[s.activePlayer].command).toContain(s.variant!.plane);
    expect(s.lists[s.activePlayer].command).not.toContain(first);
    s.pending = [];
    chaosEnsues(g.g, s.activePlayer);
    expect(s.pending.length).toBe(1);
    expect(s.pending[0].source).toBe(s.variant!.plane);
  });

  it('moves the plane to the next active player', () => {
    const g = game({ kind: 'planechase' });
    const s = g.g.s;
    const t0 = s.activePlayer;
    let guard = 0;
    while (s.activePlayer === t0 && guard++ < 200) {
      const p = g.pending()!;
      const pass = p.decision.kind === 'priority' ? p.decision.actions.find((a) => a.type === 'pass') : undefined;
      if (!pass) { g.timeoutDefault(); continue; }
      g.respond(p.player, p.decision.id, { kind: 'action', actionId: pass.id });
    }
    expect(s.activePlayer).not.toBe(t0);
    expect(s.objects[s.variant!.plane!].controller).toBe(s.activePlayer);
  });
});

describe('archenemy', () => {
  it('the archenemy goes first with more life and sets a scheme in motion', () => {
    const g = game({ kind: 'archenemy', archenemy: 'p2', deck: [c('Feed the Machine').id, c('The Very Soil Shall Shake').id] });
    const s = g.g.s;
    expect(s.startingPlayer).toBe('p2');
    expect(s.players.find((p) => p.id === 'p2')!.life).toBe(60);
    advanceTo(g, 'main1');
    expect(s.log.some((l) => /sets (Feed the Machine|The Very Soil Shall Shake) in motion/.test(l.text))).toBe(true);
    expect(g.view('p1').variant!.archenemy).toBe('p2');
  });

  it('when the archenemy loses, everyone else wins together', () => {
    const g = game({ kind: 'archenemy', archenemy: 'p1' });
    eliminate(g.g, ['p1'], 'lost', 'test');
    expect(g.isOver()).toBe(true);
    const r = g.result()!;
    expect(r.placements[0].sort()).toEqual(['p2', 'p3']);
    expect(g.g.s.players.filter((p) => p.status === 'won').map((p) => p.id).sort()).toEqual(['p2', 'p3']);
  });

  it('is ignored in rated games', () => {
    const g = createGame({ gameId: 'v', format: 'commander', seed: 'cd'.repeat(16), rated: true, seats: [seat(0), seat(1)], cards: db, variant: { kind: 'planechase' } }) as GameImpl;
    expect(g.g.s.variant).toBeUndefined();
  });
});
