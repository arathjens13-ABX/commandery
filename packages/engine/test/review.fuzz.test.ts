// Independent review: malformed client input must be rejected (ok:false), never throw out of the engine
// (the server aborts the whole game on an engine exception, which would let a losing player dodge a rated loss).
import { describe, it, expect } from 'vitest';
import type { DecisionResponse, ManualOp } from '@commandery/shared';
import type { GameImpl } from '../src/game.js';
import { newGame, advanceTo, put, pend, pass } from './helpers.js';

const junk: unknown[] = [null, 1, 'x', [], {}, true, -1, 1e999, { a: 1 }];
function malformedResponses(): DecisionResponse[] {
  const out: unknown[] = [];
  const kinds = ['action', 'attackers', 'blockers', 'targets', 'cards', 'arrange', 'options', 'number', 'payMana', 'distribute', 'done', 'mulligan', 'cancel', 'bogus'];
  const fields = ['actionId', 'attacks', 'blocks', 'targets', 'cards', 'piles', 'ids', 'value', 'tap', 'usePool', 'phyrexianLife', 'amounts', 'auto', 'keep'];
  for (const k of kinds) {
    out.push({ kind: k });
    for (const f of fields) for (const j of junk) out.push({ kind: k, [f]: j });
  }
  // nested junk
  out.push({ kind: 'attackers', attacks: [null] }, { kind: 'attackers', attacks: [{}] }, { kind: 'blockers', blocks: [null] }, { kind: 'blockers', blocks: [{}] });
  out.push({ kind: 'targets', targets: { a: null } }, { kind: 'targets', targets: { a: [null] } }, { kind: 'targets', targets: { a: 'x' } });
  out.push({ kind: 'payMana', auto: false, tap: [null], usePool: {}, phyrexianLife: 0 }, { kind: 'payMana', auto: false, tap: [], usePool: null, phyrexianLife: 0 });
  out.push({ kind: 'payMana', auto: false, tap: [], usePool: { W: 'x' }, phyrexianLife: 0 }, { kind: 'payMana', auto: false, tap: [], usePool: { W: -5 }, phyrexianLife: 0 });
  out.push({ kind: 'distribute', amounts: [null] }, { kind: 'distribute', amounts: [{ ref: null, amount: 1 }] });
  out.push({ kind: 'arrange', piles: { bottom: 'x' } }, { kind: 'arrange', piles: { bottom: null } });
  out.push({ kind: 'cards', cards: [null] }, { kind: 'options', ids: [null] });
  return out as DecisionResponse[];
}

function safeRespond(game: GameImpl, resp: DecisionResponse): string | null {
  const p = game.pending()!;
  try {
    game.respond(p.player, p.decision.id, resp);
    return null;
  } catch (e) {
    return `${p.decision.kind} <- ${JSON.stringify(resp)} threw ${(e as Error).message}`;
  }
}

describe('review: malformed respond() payloads', () => {
  it('never throws, for every decision kind reachable early in a game', () => {
    const failures = new Set<string>();
    const kindsSeen = new Set<string>();
    for (const resp of malformedResponses()) {
      // mulligan decision
      const g0 = newGame({ keep: false });
      kindsSeen.add(g0.pending()!.decision.kind);
      const f0 = safeRespond(g0, resp); if (f0) failures.add(f0.split(' threw')[0].slice(0, 120) + ' threw ' + f0.split(' threw ')[1]);
      // priority / attackers / blockers
      const g = newGame();
      const me = g.g.s.activePlayer;
      put(g, me, 'Grizzly Bears'); put(g, me, 'Lightning Bolt', 'hand');
      advanceTo(g, 'main1');
      kindsSeen.add(g.pending()!.decision.kind);
      const f1 = safeRespond(g, resp); if (f1) failures.add(f1.split(' threw')[0].slice(0, 120) + ' threw ' + f1.split(' threw ')[1]);
      const g2 = newGame();
      const m2 = g2.g.s.activePlayer;
      put(g2, m2, 'Grizzly Bears');
      advanceTo(g2, 'main1');
      pass(g2);
      for (let i = 0; i < 6 && g2.pending() && g2.pending()!.decision.kind === 'priority'; i++) pass(g2);
      if (g2.pending()) { kindsSeen.add(g2.pending()!.decision.kind); const f2 = safeRespond(g2, resp); if (f2) failures.add(f2.split(' threw')[0].slice(0, 120) + ' threw ' + f2.split(' threw ')[1]); }
    }
    void pend;
    expect([...failures].slice(0, 30)).toEqual([]);
    expect(kindsSeen.size).toBeGreaterThan(1);
  }, 30000);
});

describe('review: malformed manual() ops and setStops()', () => {
  it('never throws and never corrupts life/state with non-numeric deltas', () => {
    const g = newGame();
    advanceTo(g, 'main1');
    const me = g.g.s.activePlayer;
    const other = me === 'p1' ? 'p2' : 'p1';
    const oid = g.g.s.lists[me].library[g.g.s.lists[me].library.length - 1];
    const hid = g.g.s.lists[me].hand[0];
    const bad: unknown[] = [
      { op: 'life', player: me, delta: 'x' }, { op: 'life', player: me, delta: null }, { op: 'life', player: me, delta: 1e308 }, { op: 'life', player: 'nobody', delta: 1 },
      { op: 'commanderDamage', player: me, commanderKey: 'k', delta: 'x' }, { op: 'commanderDamage', player: 'zzz', commanderKey: 'k', delta: 1 },
      { op: 'counter', target: null, counter: 'x', delta: 1 }, { op: 'counter', target: { kind: 'player', id: me }, counter: 5, delta: 1 }, { op: 'counter', target: { kind: 'player', id: me }, counter: 'poison', delta: 'x' },
      { op: 'move', card: hid, to: 'bogus' }, { op: 'move', card: hid, to: 'stack' }, { op: 'move', card: oid, to: 'battlefield', position: 'x' }, { op: 'move', card: null, to: 'hand' }, { op: 'move', card: {}, to: 'hand' },
      { op: 'draw', count: 'x' }, { op: 'draw', count: null }, { op: 'draw', count: 1e9 }, { op: 'mill', count: {} }, { op: 'createToken', tokenScript: {}, count: 1 }, { op: 'createToken', tokenScript: 'x', count: 'y' },
      { op: 'reveal', cards: 'abc', to: 'all' }, { op: 'reveal', cards: [hid], to: 'x' }, { op: 'reveal', cards: [hid], to: null }, { op: 'reveal', cards: null, to: 'all' }, { op: 'reveal', cards: [hid], to: [other, 5] },
      { op: 'lookAtTop', count: 'x' }, { op: 'lookAtTop', count: -5 }, { op: 'note', text: 5 }, { op: 'note' }, { op: 'addMana', mana: null }, { op: 'addMana', mana: { W: 'x' } }, { op: 'addMana', mana: { W: 1e9 } },
      { op: 'gainControl', card: hid, controller: 'zz' }, { op: 'attach', card: hid, to: 'nope' }, { op: 'createCopyToken', of: hid, count: 'x' }, { op: 'transform', card: 7 },
      { op: 'tap', card: hid, tapped: 'maybe' }, null, 5, 'x', {}, { op: 5 }, { op: '__proto__' }, { op: 'constructor' },
    ];
    const failures: string[] = [];
    for (const op of bad) {
      const gg = newGame();
      advanceTo(gg, 'main1');
      const m = gg.g.s.activePlayer;
      const ob = JSON.parse(JSON.stringify(op ?? null), (k, v) => (v === 'PLACEHOLDER' ? m : v));
      try {
        gg.manual(m, ob as ManualOp);
        const pl = gg.g.player(m);
        if (typeof pl.life !== 'number' || !Number.isFinite(pl.life)) failures.push(`state corrupt after ${JSON.stringify(op)}: life=${String(pl.life)}`);
        // drive any follow-up prompt to completion with the default response so state can be inspected
        for (const k of Object.keys(pl.mana)) { const v = (pl.mana as unknown as Record<string, unknown>)[k]; if (typeof v !== 'number' || !Number.isFinite(v)) failures.push(`mana corrupt after ${JSON.stringify(op)}: ${k}=${String(v)}`); }
        gg.view(m);
      } catch (e) {
        failures.push(`${JSON.stringify(op)} threw ${(e as Error).message}`);
      }
    }
    for (const stops of [null, {}, { myTurn: 'x', opponentsTurn: [] }, { myTurn: [], opponentsTurn: null }, { myTurn: [1, 2], opponentsTurn: ['zzz'] }]) {
      try { g.setStops(me, stops as never); g.view(me); } catch (e) { failures.push(`setStops ${JSON.stringify(stops)} threw ${(e as Error).message}`); }
    }
    void other;
    expect(failures).toEqual([]);
  });
});

describe('review: shape-valid but nonsensical manual ops', () => {
  it('random manual ops from a seated player never throw and keep structural invariants', async () => {
    const { checkInvariants } = await import('../src/tools/shared.js');
    const zones = ['library', 'hand', 'battlefield', 'graveyard', 'exile', 'command', 'stack'] as const;
    const failures: string[] = [];
    let seed = 12345;
    const rnd = (n: number) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % n; };
    for (let round = 0; round < 40; round++) {
      const g = newGame({ players: 3 });
      advanceTo(g, 'main1');
      const me = g.g.s.activePlayer;
      put(g, me, 'Grizzly Bears'); put(g, me, 'Serra Angel', 'hand');
      const all = Object.keys(g.g.s.objects);
      const players = g.g.s.players.map((p) => p.id);
      for (let i = 0; i < 12; i++) {
        const pe = g.pending();
        if (!pe) break;
        if (pe.player !== me && pe.decision.kind !== 'chooseOption') break;
        const card = all[rnd(all.length)];
        const ops: unknown[] = [
          { op: 'move', card, to: zones[rnd(zones.length)], position: rnd(2) ? 'top' : 'bottom', faceDown: !!rnd(2) },
          { op: 'tap', card, tapped: !!rnd(2) }, { op: 'transform', card }, { op: 'turnFaceUp', card }, { op: 'attach', card, to: rnd(2) ? all[rnd(all.length)] : null },
          { op: 'gainControl', card, controller: players[rnd(players.length)] }, { op: 'counter', target: { kind: 'object', id: card }, counter: 'P1P1', delta: rnd(5) - 2 },
          { op: 'reveal', cards: [card], to: rnd(2) ? 'all' : [players[rnd(players.length)]] }, { op: 'createCopyToken', of: card, count: 2 }, { op: 'untapAll' }, { op: 'shuffle' },
          { op: 'draw', count: rnd(4) }, { op: 'mill', count: rnd(4) }, { op: 'lookAtTop', count: rnd(5) }, { op: 'searchLibrary' },
        ];
        try {
          g.manual(me, ops[rnd(ops.length)] as ManualOp);
          // answer any consent / arrange / search prompt with defaults
          for (let k = 0; k < 5 && g.pending() && g.pending()!.decision.kind !== 'priority'; k++) {
            const d = g.pending()!;
            const { defaultResponse } = await import('../src/defaults.js');
            g.respond(d.player, d.decision.id, defaultResponse(d.decision, g.pendingAux()));
          }
          for (const v of players) g.view(v);
          g.view(null);
        } catch (e) { failures.push(`${(e as Error).message}`); break; }
      }
      const inv = checkInvariants(g);
      if (inv.length) failures.push(...inv.slice(0, 3));
    }
    expect([...new Set(failures)].slice(0, 10)).toEqual([]);
  }, 60_000);
});

describe('review: manual tools in RATED games (documented design, see PLAN 0.2)', () => {
  it('rated games refuse resource-creating table tools at plain priority (life/draw/tokens/mana/search)', () => {
    const g = newGame({ rated: true });
    advanceTo(g, 'main1');
    const me = g.g.s.activePlayer;
    const before = g.g.player(me).life;
    expect(g.manual(me, { op: 'life', player: me, delta: 100 }).ok).toBe(false);
    expect(g.manual(me, { op: 'draw', count: 5 }).ok).toBe(false);
    expect(g.manual(me, { op: 'addMana', mana: { G: 5 } }).ok).toBe(false);
    expect(g.manual(me, { op: 'createToken', tokenScript: 'w_1_1_soldier', count: 3 }).ok).toBe(false);
    expect(g.manual(me, { op: 'searchLibrary' }).ok).toBe(false);
    expect(g.manual(me, { op: 'note', text: 'ok' }).ok).toBe(true);
    expect(g.g.player(me).life).toBe(before);
    const opp = me === 'p1' ? 'p2' : 'p1';
    // ...but another player's life/cards are refused in rated games
    expect(g.manual(me, { op: 'life', player: opp, delta: -100 }).ok).toBe(false);
    const oppHand = g.g.s.lists[opp].hand[0];
    expect(g.manual(me, { op: 'move', card: oppHand, to: 'graveyard' }).ok).toBe(false);
    expect(g.manual(me, { op: 'reveal', cards: [oppHand], to: 'all' }).ok).toBe(false);
  });
});
