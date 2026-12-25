import { describe, it, expect } from 'vitest';
import { createGame, replayGame } from '../src/game.js';
import type { GameImpl } from '../src/game.js';
import { botRespond } from '../src/bot.js';
import { newGame, put, pend, pass, advanceTo, botConfig, respond, life, findObj, stopAt, namesIn, resolveStack, castSpell, must, drive } from './helpers.js';
import { checkInvariants } from '../src/tools/shared.js';
import { SEED } from './helpers.js';

function playBots(game: GameImpl, maxSteps = 60000): number {
  let n = 0;
  while (!game.isOver() && n++ < maxSteps) {
    const p = game.pending()!;
    const r = botRespond(game, p.player);
    const res = game.respond(p.player, p.decision.id, r);
    if (!res.ok) throw new Error('bot response rejected: ' + res.error + ' ' + JSON.stringify(r) + ' ' + p.decision.kind);
    const inv = checkInvariants(game);
    if (inv.length) throw new Error('invariant: ' + inv.join('; '));
  }
  return n;
}

describe('bot', () => {
  it('plays a full 2-player game to completion with legal responses only', () => {
    for (const seed of ['aa'.repeat(16), 'bb'.repeat(16), 'cc'.repeat(16)]) {
      const g = createGame(botConfig(2, seed)) as GameImpl;
      playBots(g);
      expect(g.isOver()).toBe(true);
      expect(g.result()).not.toBeNull();
      expect(g.result()!.placements.flat().length).toBe(2);
    }
  });

  it('plays a 4-player game without errors until the turn cap', () => {
    const g = createGame(botConfig(4, 'dd'.repeat(16))) as GameImpl;
    let n = 0;
    while (!g.isOver() && g.g.s.turn < 60 && n++ < 80000) {
      const p = g.pending()!;
      const res = g.respond(p.player, p.decision.id, botRespond(g, p.player));
      expect(res.ok).toBe(true);
    }
    expect(checkInvariants(g)).toEqual([]);
  });
});

describe('determinism and replay', () => {
  it('replayGame(config, inputLog) reproduces the identical final state, view and log', () => {
    const cfg = botConfig(3, 'ee'.repeat(16));
    const g = createGame(cfg) as GameImpl;
    let n = 0;
    while (!g.isOver() && g.g.s.turn < 40 && n++ < 60000) {
      const p = g.pending()!;
      must(g.respond(p.player, p.decision.id, botRespond(g, p.player)));
    }
    const r = replayGame(cfg, g.inputLog()) as GameImpl;
    expect(JSON.stringify(r.g.s)).toBe(JSON.stringify(g.g.s));
    expect(JSON.stringify(r.view('p1'))).toBe(JSON.stringify(g.view('p1')));
    expect(r.log(null)).toEqual(g.log(null));
    expect(r.isOver()).toBe(g.isOver());
    expect(r.version()).toBe(g.version());
    expect(r.digest()).toBe(g.digest());
  });

  it('the digest tells apart what matters for the game and ignores the rest', () => {
    const g = createGame(botConfig(2, 'ab'.repeat(16))) as GameImpl;
    const d = g.digest();
    g.g.log('only words');
    g.g.touch();
    expect(g.digest()).toBe(d);
    const s = g.g.s;
    const changes: [() => void, () => void][] = [
      [() => { s.players[1].life--; }, () => { s.players[1].life++; }],
      [() => { s.rng[2]++; }, () => { s.rng[2]--; }],
      [() => { s.nextDecision++; }, () => { s.nextDecision--; }],
      [() => { s.lists.p1.library.reverse(); }, () => { s.lists.p1.library.reverse(); }],
    ];
    for (const [change, restore] of changes) {
      change();
      expect(g.digest()).not.toBe(d);
      restore();
      expect(g.digest()).toBe(d);
    }
  });

  it('the same seed gives the same game; a different seed differs', () => {
    const run = (seed: string) => {
      const g = createGame(botConfig(2, seed)) as GameImpl;
      let n = 0;
      while (!g.isOver() && g.g.s.turn < 8 && n++ < 20000) { const p = g.pending()!; must(g.respond(p.player, p.decision.id, botRespond(g, p.player))); }
      return JSON.stringify(g.g.s.lists);
    };
    expect(run('11'.repeat(16))).toBe(run('11'.repeat(16)));
    expect(run('11'.repeat(16))).not.toBe(run('22'.repeat(16)));
  });
});

describe('view redaction', () => {
  it('hides opponents hands/libraries and never leaks the seed', () => {
    const cfg = botConfig(2, 'f0'.repeat(16));
    const g = createGame(cfg) as GameImpl;
    while (g.pending()!.decision.kind === 'mulligan') { const p = g.pending()!; respond(g, { kind: 'mulligan', keep: true }); void p; }
    const v1 = g.view('p1');
    const v2 = g.view('p2');
    const vs = g.view(null);
    for (const [v, me] of [[v1, 'p1'], [v2, 'p2']] as const) {
      const other = me === 'p1' ? 'p2' : 'p1';
      expect(v.you).toBe(me);
      expect(v.zones[me].hand.length).toBe(7);
      expect(v.zones[other].hand).toEqual([]);
      expect(v.players.find((p) => p.id === other)!.handCount).toBe(7);
      expect(v.zones[other].libraryCount).toBeGreaterThan(0);
      // no object of the opponent's hand or either library is present in `objects`
      const s = g.g.s;
      for (const id of s.lists[other].hand) expect(v.objects[id]).toBeUndefined();
      for (const id of s.lists[other].library) expect(v.objects[id]).toBeUndefined();
      for (const id of s.lists[me].library) expect(v.objects[id]).toBeUndefined();
    }
    expect(vs.you).toBeNull();
    expect(vs.zones.p1.hand).toEqual([]);
    expect(vs.zones.p2.hand).toEqual([]);
    for (const v of [v1, v2, vs]) {
      const json = JSON.stringify(v) + JSON.stringify(g.log(v.you));
      expect(json).not.toContain(cfg.seed);
      expect(json).not.toMatch(/"seed"|"rng"/);
    }
    // pending decisions of the other player are public-safe
    const pend1 = g.pending()!;
    const watcher = pend1.player === 'p1' ? v2 : v1;
    expect(watcher.pending && watcher.pending.mine === false).toBe(true);
  });

  it('library searches expose candidates only to the searching player while pending', () => {
    const g = newGame({ libSize: 30 });
    const me = g.g.s.activePlayer;
    const opp = me === 'p1' ? 'p2' : 'p1';
    for (let i = 0; i < 3; i++) put(g, me, 'Forest');
    put(g, me, 'Cultivate', 'hand');
    advanceTo(g, 'main1');
    castSpell(g, 'Cultivate');
    let checked = false;
    resolveStack(g, (p) => {
      if (p.decision.kind === 'chooseCards' && !checked) {
        checked = true;
        const mine = g.view(me);
        const theirs = g.view(opp);
        const spec = g.view(null);
        for (const id of p.decision.from) { expect(mine.objects[id]).toBeDefined(); expect(theirs.objects[id]).toBeUndefined(); expect(spec.objects[id]).toBeUndefined(); }
        expect(theirs.pending && theirs.pending.mine).toBe(false);
        return { kind: 'cards', cards: [] };
      }
      return undefined;
    });
    expect(checked).toBe(true);
  });
});

describe('manual tools (PLAN 4.7)', () => {
  it('self-scope ops are allowed for the priority holder; others are refused', () => {
    const g = newGame({ rated: false });
    const me = g.g.s.activePlayer;
    const opp = me === 'p1' ? 'p2' : 'p1';
    const l0 = life(g, me);
    expect(g.manual(opp, { op: 'life', player: opp, delta: -1 }).ok).toBe(false); // not their priority
    expect(g.manual(me, { op: 'life', player: me, delta: -3 }).ok).toBe(true);
    expect(life(g, me)).toBe(l0 - 3);
    expect(g.pending()!.player).toBe(me); // the suspended priority decision is restored
  });

  it('rated games refuse manual changes to another player', () => {
    const g = newGame({ rated: true });
    const me = g.g.s.activePlayer;
    const opp = me === 'p1' ? 'p2' : 'p1';
    const r = g.manual(me, { op: 'life', player: opp, delta: -5 });
    expect(r.ok).toBe(false);
    expect(life(g, opp)).toBe(40);
  });

  it('unrated games ask the affected player for consent, who may deny or allow', () => {
    const g = newGame({ rated: false });
    const me = g.g.s.activePlayer;
    const opp = me === 'p1' ? 'p2' : 'p1';
    expect(g.manual(me, { op: 'life', player: opp, delta: -5 }).ok).toBe(true);
    let p = pend(g);
    expect(p.player).toBe(opp);
    expect(p.decision.kind).toBe('chooseOption');
    respond(g, { kind: 'options', ids: ['no'] });
    expect(life(g, opp)).toBe(40);
    expect(pend(g).player).toBe(me);
    expect(g.manual(me, { op: 'life', player: opp, delta: -5 }).ok).toBe(true);
    p = pend(g);
    expect(p.player).toBe(opp);
    respond(g, { kind: 'options', ids: ['yes'] });
    expect(life(g, opp)).toBe(35);
    expect(g.log(null).some((l) => l.kind === 'manual')).toBe(true);
  });

  it('manual ops are recorded and replayable', () => {
    const cfg = botConfig(2, '77'.repeat(16));
    const g = createGame(cfg) as GameImpl;
    while (g.pending()!.decision.kind === 'mulligan') respond(g, { kind: 'mulligan', keep: true });
    const me = g.pending()!.player;
    must(g.manual(me, { op: 'life', player: me, delta: 5 }));
    must(g.manual(me, { op: 'note', text: 'hello' }));
    const r = replayGame(cfg, g.inputLog()) as GameImpl;
    expect(r.g.player(me).life).toBe(45);
    expect(JSON.stringify(r.g.s)).toBe(JSON.stringify(g.g.s));
  });
});
