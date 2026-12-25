import { describe, it, expect } from 'vitest';
import { stopAt, newGame, put, namesIn, advanceTo, advanceToTurn, objs, life, combat, status, nameOf, drive, pend, respond, castSpell, resolveStack, actions, pass, setLife, findObj, choose, cast } from './helpers.js';
import type { Decision } from '@commandery/shared';

const CMD = 'Isamaru, Hound of Konda';

describe('commander rules', () => {
  it('the view says what the commander costs now and what is in the way of casting it', () => {
    const g = newGame();
    const me = g.g.s.activePlayer;
    const opp = me === 'p1' ? 'p2' : 'p1';
    const mine = (viewer: string | null = me) => g.view(viewer).players.find((p) => p.id === me)!.commanders[0]!;
    const offered = () => actions(g).some((a) => a.type === 'cast' && nameOf(g, a.card) === CMD);
    advanceTo(g, 'main1');
    expect(offered()).toBe(false);
    expect(mine()).toMatchObject({ tax: 0, cost: '{W}', castWait: 'mana' });
    for (let i = 0; i < 3; i++) put(g, me, 'Plains');
    g.g.touch();
    expect(mine()).toMatchObject({ cost: '{W}' });
    expect(mine().castWait).toBeUndefined();
    // the reason is only the owner's business; the cost is public
    expect(mine(opp)).toMatchObject({ cost: '{W}' });
    expect(mine(opp).castWait).toBeUndefined();
    // tax is part of the cost
    const p = g.g.player(me);
    p.cmdrCasts[p.commanderKeys[0]!] = 2;
    g.g.touch();
    expect(mine()).toMatchObject({ tax: 4, cost: '{4}{W}', castWait: 'mana' });
    p.cmdrCasts[p.commanderKeys[0]!] = 0;
    advanceToTurn(g, g.g.s.turn + 1);
    expect(mine()).toMatchObject({ castWait: 'timing' });
    advanceToTurn(g, g.g.s.turn + 1);
    castSpell(g, CMD);
    resolveStack(g);
    expect(mine()).toMatchObject({ zone: 'battlefield', tax: 2 });
    expect(mine().cost).toBeUndefined();
  });

  it('commander tax: 0 the first time, +2 after each cast; dying asks about the command zone (CR 903.9a)', () => {
    const g = newGame();
    const me = g.g.s.activePlayer;
    const opp = me === 'p1' ? 'p2' : 'p1';
    for (let i = 0; i < 5; i++) put(g, me, 'Plains');
    for (let i = 0; i < 2; i++) put(g, opp, 'Mountain');
    put(g, opp, 'Lightning Bolt', 'hand'); put(g, opp, 'Lightning Bolt', 'hand');
    stopAt(g, opp, ['main1', 'main2', 'end']);
    advanceTo(g, 'main1');
    const castAct = () => actions(g).find((a) => a.type === 'cast' && nameOf(g, a.card) === CMD) as Extract<ReturnType<typeof actions>[number], { type: 'cast' }>;
    expect(castAct()).toBeTruthy();
    expect(castAct().costText).toBe('{W}');
    castSpell(g, CMD);
    resolveStack(g);
    expect(namesIn(g, 'battlefield', me)).toContain(CMD);
    expect(g.g.s.players.find((p) => p.id === me)!.cmdrCasts[g.g.s.players.find((p) => p.id === me)!.commanderKeys[0]]).toBe(1);
    // opponent bolts the commander at instant speed
    pass(g);
    expect(pend(g).player).toBe(opp);
    const cmdId = findObj(g, me, CMD, 'battlefield')!;
    castSpell(g, 'Lightning Bolt', { obj: cmdId });
    let askedZone = false;
    resolveStack(g, (p) => {
      if (p.decision.kind === 'chooseOption' && p.decision.purpose === 'commanderZone') { askedZone = true; expect(p.player).toBe(me); return { kind: 'options', ids: ['yes'] }; }
      return undefined;
    });
    expect(askedZone).toBe(true);
    expect(namesIn(g, 'command', me)).toContain(CMD);
    expect(namesIn(g, 'graveyard', me)).not.toContain(CMD);
    // next turn of the owner: the cost is now {2}{W}
    advanceToTurn(g, g.g.s.turn + 2);
    expect(g.g.s.activePlayer).toBe(me);
    expect(castAct().costText).toMatch(/\{2\}\{W\}/);
    expect(castAct().costText).toMatch(/tax/i);
  });

  it('declining the command zone leaves the commander in the graveyard', () => {
    const g = newGame();
    const me = g.g.s.activePlayer;
    const opp = me === 'p1' ? 'p2' : 'p1';
    const cmd = put(g, me, CMD, 'battlefield');
    // mark the freshly made object as the commander (setup helper puts a second copy; use the real one instead)
    g.g.s.objects[cmd].commanderKey = g.g.player(me).commanderKeys[0];
    put(g, opp, 'Mountain'); put(g, opp, 'Lightning Bolt', 'hand');
    stopAt(g, opp, ['main1']);
    advanceTo(g, 'main1'); pass(g);
    castSpell(g, 'Lightning Bolt', { obj: cmd });
    resolveStack(g, (p) => (p.decision.kind === 'chooseOption' && p.decision.purpose === 'commanderZone' ? { kind: 'options', ids: ['no'] } : undefined));
    expect(namesIn(g, 'graveyard', me)).toContain(CMD);
  });

  it('21 combat damage from one commander eliminates the player (CR 903.10a)', () => {
    const g = newGame();
    const me = g.g.s.activePlayer;
    const opp = me === 'p1' ? 'p2' : 'p1';
    const cmd = put(g, me, CMD, 'battlefield');
    const key = g.g.player(me).commanderKeys[0];
    g.g.s.objects[cmd].commanderKey = key;
    g.g.player(opp).cmdrDamage[key] = 19; // Isamaru hits for 2
    advanceTo(g, 'main1');
    combat(g, { attacks: [{ attacker: cmd, target: { kind: 'player', id: opp } }] });
    expect(g.g.player(opp).cmdrDamage[key]).toBe(21);
    expect(status(g, opp)).toBe('lost');
    expect(g.isOver()).toBe(true);
    expect(g.result()!.winner).toBe(me);
  });

  it('4 players: an eliminated player leaves, their permanents go away, and the game continues', () => {
    const g = newGame({ players: 4 });
    const order = g.g.s.seatOrder;
    const me = g.g.s.activePlayer;
    const victim = order[(order.indexOf(me) + 2) % 4];
    const bears = put(g, victim, 'Grizzly Bears');
    put(g, victim, 'Forest', 'hand');
    advanceTo(g, 'main1');
    setLife(g, victim, 0);
    pass(g); // any priority pass reaches a checkpoint (CR 704.3)
    expect(status(g, victim)).toBe('lost');
    expect(g.g.s.objects[bears]).toBeUndefined();
    expect(g.g.s.lists[victim].hand.length).toBe(0);
    expect(g.g.s.lists[victim].library.length).toBe(0);
    expect(g.isOver()).toBe(false);
    // turn order skips the dead player over a whole round
    const seen = new Set<string>();
    const t0 = g.g.s.turn;
    drive(g, (p) => {
      seen.add(g.g.s.activePlayer);
      return g.g.s.turn >= t0 + 6 ? 'stop' : undefined;
    });
    expect(seen.has(victim)).toBe(false);
    expect(seen.size).toBe(3);
  });

  it('the last player standing wins with placement groups', () => {
    const g = newGame({ players: 3 });
    const order = g.g.s.seatOrder;
    advanceTo(g, 'main1');
    const [a, b, c] = order;
    setLife(g, b, 0); setLife(g, c, 0);
    pass(g);
    drive(g, () => undefined, 200);
    expect(g.isOver()).toBe(true);
    expect(g.result()!.winner).toBe(a);
    expect(g.result()!.placements[0]).toEqual([a]);
    expect(g.result()!.placements.flat().sort()).toEqual([...order].sort());
  });

  it('conceding eliminates the player immediately', () => {
    const g = newGame({ players: 3 });
    const order = g.g.s.seatOrder;
    const other = order.find((p) => p !== g.g.s.activePlayer)!;
    const r = g.concede(other);
    expect(r.ok).toBe(true);
    expect(status(g, other)).toBe('conceded');
    expect(g.isOver()).toBe(false);
  });
});
