// Multiplayer bot politics: bots spread pressure across the table instead of all piling on the first seat, hold grudges,
// and team up on the archenemy in Archenemy.
import { describe, it, expect } from 'vitest';
import type { PlayerId, ObjectId } from '@commandery/shared';
import { createGame } from '../src/game.js';
import type { GameImpl } from '../src/game.js';
import { botRespond } from '../src/bot.js';
import { newPolitics, observe, targetPreference, foes, friendly, personalityOf, PERSONALITIES } from '../src/botPolitics.js';
import { loadDbSync, loadPrecons, seatFromPrecon } from '../src/tools/shared.js';
import { setup } from './boardSetup.js';

const db = loadDbSync();
const precons = loadPrecons();

/** Play a 4-player all-bot precon game for `turns` turns; tally which player each attack went at. */
function tally(i: number, turns: number, variant?: { kind: 'archenemy'; archenemy: PlayerId }) {
  const seats = [];
  for (let k = 0; seats.length < 4; k++) {
    const s = seatFromPrecon(db, precons[(i * 7 + k * 13) % precons.length], `p${seats.length + 1}`);
    if (s) seats.push(s);
  }
  const game = createGame({ gameId: `pol-${i}`, format: 'commander', seed: `pol-${i}-` + 'cd'.repeat(16), rated: false, seats, cards: db, variant }) as GameImpl;
  const hits: Record<string, number> = {};
  const byAttacker: Record<string, Set<string>> = {};
  const pairs: [string, string][] = [];
  let steps = 0;
  while (!game.isOver() && game.g.s.turn <= turns && ++steps < 60000) {
    const p = game.pending();
    if (!p) break;
    const r = botRespond(game, p.player as PlayerId);
    if (r.kind === 'attackers') {
      for (const a of r.attacks) {
        if (a.target.kind !== 'player') continue;
        hits[a.target.id] = (hits[a.target.id] ?? 0) + 1;
        (byAttacker[p.player] ??= new Set()).add(a.target.id);
        // a goaded creature with only a teammate to attack is not the bot's choice
        const may = p.decision.kind === 'declareAttackers' ? p.decision.attackers.find((x) => x.id === a.attacker) : undefined;
        if (variant && may?.mustAttack && !may.canAttack.some((t) => t.id === variant.archenemy)) continue;
        pairs.push([p.player, a.target.id]);
      }
    }
    game.respond(p.player, p.decision.id, r);
  }
  return { hits, byAttacker, pairs, game };
}

describe('bot politics', () => {
  it('spreads attacks around a 4-bot table instead of all going at the first seat', () => {
    const total: Record<string, number> = {};
    let botsFightingBots = 0;
    for (let i = 0; i < 4; i++) {
      const { hits, byAttacker } = tally(i, 40);
      for (const [p, n] of Object.entries(hits)) total[p] = (total[p] ?? 0) + n;
      // some bot other than p1 attacked some player other than p1
      if (Object.entries(byAttacker).some(([a, ts]) => a !== 'p1' && [...ts].some((t) => t !== 'p1'))) botsFightingBots++;
    }
    const all = Object.values(total).reduce((a, b) => a + b, 0);
    expect(all).toBeGreaterThan(10);
    // with four players each one takes about a quarter; never most of them
    expect((total.p1 ?? 0) / all).toBeLessThan(0.5);
    expect(botsFightingBots).toBeGreaterThanOrEqual(3);
  }, 120000);

  it('in Archenemy, the team only attacks the archenemy', () => {
    for (const i of [1, 2]) {
      const { pairs } = tally(i, 40, { kind: 'archenemy', archenemy: 'p2' });
      expect(pairs.length).toBeGreaterThan(0);
      // the team never swings at each other; the archenemy swings at anyone
      expect(pairs.filter(([from, to]) => from !== 'p2' && to !== 'p2')).toEqual([]);
    }
  }, 120000);

  it('Archenemy team: teammates are friendly, the archenemy is the only foe', () => {
    const seats = [];
    for (let k = 0; seats.length < 3; k++) { const s = seatFromPrecon(db, precons[k], `p${seats.length + 1}`); if (s) seats.push(s); }
    const game = createGame({ gameId: 'ae', format: 'commander', seed: 'ae-' + 'cd'.repeat(16), rated: false, seats, cards: db, variant: { kind: 'archenemy', archenemy: 'p1' } }) as GameImpl;
    expect(foes(game.g, 'p2')).toEqual(['p1']);
    expect(friendly(game.g, 'p2', 'p3')).toBe(true);
    expect(foes(game.g, 'p1').sort()).toEqual(['p2', 'p3']);
    expect(friendly(game.g, 'p1', 'p2')).toBe(false);
  });

  it('holds a grudge against the player who attacked it', () => {
    const { game, me } = setup([], [], [], [], 4);
    const g = game.g;
    const others = g.alivePlayers().map((p) => p.id).filter((p) => p !== me) as PlayerId[];
    const pol = newPolitics();
    pol.personality = 'vengeful';
    // fake an attack on me by the third player's creature
    const attacker = others[2];
    const before = targetPreference(g, pol, me);
    const bear = g.battlefieldOf(attacker)[0] ?? null;
    const id = (bear?.id ?? 'x') as ObjectId;
    g.s.combat = { attackers: [{ id, target: { kind: 'player', id: me }, defender: me, blockedBy: [], blocked: false }], attackersDeclared: true, blockersDeclared: false, blocks: {}, dealtFirstStrike: [] };
    if (!bear) g.s.objects[id] = { ...g.s.objects[g.battlefieldOf(me)[0]?.id ?? Object.keys(g.s.objects)[0]], id, controller: attacker };
    observe(g, pol, me);
    observe(g, pol, me); // the same attack counts once
    const after = targetPreference(g, pol, me);
    g.s.combat = null;
    expect(pol.grudge[attacker]).toBeGreaterThan(0);
    expect(Object.keys(pol.grudge)).toEqual([attacker]);
    expect(after.get(attacker)).toBe(1);
    expect(after.get(attacker)!).toBeGreaterThanOrEqual(before.get(attacker)!);
  });

  it('gives the bots at one table different personalities, and varies them between games', () => {
    const { game } = setup([], [], [], [], 4);
    const seats = ['p1', 'p2', 'p3', 'p4'] as PlayerId[];
    expect(new Set(seats.map((p) => personalityOf(game.g, newPolitics(), p))).size).toBe(PERSONALITIES.length);
    const firstSeat = new Set<string>();
    for (let i = 0; i < 24; i++) { game.g.s.gameId = `g${i}`; firstSeat.add(personalityOf(game.g, newPolitics(), 'p1')); }
    expect(firstSeat.size).toBeGreaterThan(1);
  });
});
