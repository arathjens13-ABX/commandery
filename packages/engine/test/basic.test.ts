import { describe, it, expect } from 'vitest';
import type { Decision } from '@commandery/shared';
import { advanceToTurn, newGame, pend, put, namesIn, cast, playLand, advanceTo, resolveStack, actions, castSpell, targetObj, life, objs, findObj, respond, must, pass, drive, choose, nameOf } from './helpers.js';
import { createGame } from '../src/game.js';
import { card } from './fixtures/cards.js';

describe('mulligans (PLAN 0.3, CR 103.5)', () => {
  it('free first mulligan: new 7, nothing to bottom; second mulligan bottoms 1', () => {
    const g = newGame({ keep: false, players: 2 });
    const first = pend(g);
    expect(first.decision.kind).toBe('mulligan');
    const d = first.decision as Extract<Decision, { kind: 'mulligan' }>;
    expect(d.freeMulligan).toBe(true);
    expect(d.hand.length).toBe(7);
    const mp = first.player;
    respond(g, { kind: 'mulligan', keep: false });
    const d2 = pend(g).decision as Extract<Decision, { kind: 'mulligan' }>;
    expect(pend(g).player).toBe(mp);
    expect(d2.mulligansTaken).toBe(1);
    expect(d2.freeMulligan).toBe(false);
    expect(d2.hand.length).toBe(7);
    respond(g, { kind: 'mulligan', keep: false });
    expect(g.pending()!.decision.kind).toBe('mulligan');
    respond(g, { kind: 'mulligan', keep: true });
    // other player now chooses; keep
    let guard = 0;
    while (pend(g).decision.kind === 'mulligan' && guard++ < 4) respond(g, { kind: 'mulligan', keep: true });
    const arr = pend(g);
    expect(arr.decision.kind).toBe('arrange');
    expect(arr.player).toBe(mp);
    const ad = arr.decision as Extract<Decision, { kind: 'arrange' }>;
    expect(ad.piles[0].min).toBe(1); // 2 mulligans, first one free
    const libBefore = g.g.s.lists[mp].library.length;
    respond(g, { kind: 'arrange', piles: { bottom: [ad.cards[0]] } });
    expect(g.g.s.lists[mp].hand.length).toBe(6);
    expect(g.g.s.lists[mp].library.length).toBe(libBefore + 1);
    expect(g.g.s.lists[mp].library[g.g.s.lists[mp].library.length - 1]).not.toBe(undefined);
  });

  it('the starting player skips the first draw only in 2-player games', () => {
    const g2 = newGame({ players: 2 });
    const first2 = g2.g.s.startingPlayer;
    advanceTo(g2, 'main1');
    expect(g2.g.s.lists[first2].hand.length).toBe(7);
    const g4 = newGame({ players: 4 });
    const first4 = g4.g.s.startingPlayer;
    advanceTo(g4, 'main1');
    expect(g4.g.s.lists[first4].hand.length).toBe(8);
  });
});

describe('land drops', () => {
  it('only one land per turn and only in own main phase with an empty stack', () => {
    const g = newGame();
    const me = g.g.s.activePlayer;
    put(g, me, 'Forest', 'hand');
    put(g, me, 'Mountain', 'hand');
    advanceTo(g, 'main1');
    expect(actions(g).filter((a) => a.type === 'playLand').length).toBeGreaterThanOrEqual(2);
    const before = objs(g, 'battlefield', me).length;
    choose(g, (a) => a.type === 'playLand');
    expect(objs(g, 'battlefield', me).length).toBe(before + 1);
    expect(actions(g).some((a) => a.type === 'playLand')).toBe(false);
    // next turn we can play again
    advanceToTurn(g, g.g.s.turn + 2); // opponent's turn passes through
    expect(g.g.s.activePlayer).toBe(me);
    expect(actions(g).some((a) => a.type === 'playLand')).toBe(true);
  });
});

describe('mana payment', () => {
  it('auto-pays generic and colored costs from lands', () => {
    const g = newGame();
    const me = g.g.s.activePlayer;
    put(g, me, 'Forest'); put(g, me, 'Forest'); put(g, me, 'Mountain');
    put(g, me, 'Grizzly Bears', 'hand');
    advanceTo(g, 'main1');
    castSpell(g, 'Grizzly Bears');
    resolveStack(g);
    expect(namesIn(g, 'battlefield', me)).toContain('Grizzly Bears');
    expect(objs(g, 'battlefield', me).filter((id) => g.g.s.objects[id].tapped).length).toBe(2);
  });

  it('pays phyrexian mana with life when no colored source is available', () => {
    const g = newGame();
    const me = g.g.s.activePlayer;
    const bear = put(g, me, 'Grizzly Bears');
    put(g, me, 'Mutagenic Growth', 'hand');
    advanceTo(g, 'main1');
    const l0 = life(g, me);
    castSpell(g, 'Mutagenic Growth', { obj: bear });
    resolveStack(g);
    expect(life(g, me)).toBe(l0 - 2);
    expect(namesIn(g, 'graveyard', me)).toContain('Mutagenic Growth');
  });

  it('pays hybrid mana with either color', async () => {
    const { parseScript } = await import('../src/load/parseScript.js');
    const { buildDatabase } = await import('../src/load/database.js');
    const { FIXTURE_CARDS } = await import('./fixtures/cards.js');
    const hy = parseScript('Name:Hybrid Bear\nManaCost:W/U W/U\nTypes:Creature Bear\nPT:2/2');
    const db = buildDatabase([...FIXTURE_CARDS, hy], []);
    const seats = [0, 1].map((i) => ({ id: `p${i + 1}`, name: `P${i + 1}`, commanders: [card('Isamaru, Hound of Konda')], library: Array.from({ length: 40 }, () => card('Plains')) }));
    const g = createGame({ gameId: 'h', format: 'commander', seed: 'ab'.repeat(16), rated: false, seats, cards: db }) as import('../src/game.js').GameImpl;
    while (g.pending()!.decision.kind === 'mulligan') respond(g, { kind: 'mulligan', keep: true });
    const me = g.g.s.activePlayer;
    const { createCardObject } = await import('../src/ops.js');
    createCardObject(g.g, hy.id, me, 'hand');
    for (const n of ['Plains', 'Island']) { const o = createCardObject(g.g, card(n).id, me, 'battlefield'); o.ctrlTs = 0; }
    g.refreshPending();
    advanceTo(g, 'main1');
    castSpell(g, 'Hybrid Bear');
    resolveStack(g);
    expect(namesIn(g, 'battlefield', me)).toContain('Hybrid Bear');
  });

  it('manual payment via explicit taps is validated', () => {
    const g = newGame();
    const me = g.g.s.activePlayer;
    const f1 = put(g, me, 'Forest'); const f2 = put(g, me, 'Forest');
    put(g, me, 'Grizzly Bears', 'hand');
    advanceTo(g, 'main1');
    cast(g, 'Grizzly Bears');
    const d = pend(g).decision;
    expect(d.kind).toBe('payMana');
    if (d.kind !== 'payMana') return;
    const p = pend(g);
    const bad = g.respond(p.player, d.id, { kind: 'payMana', auto: false, tap: [{ id: f1, ability: 0, option: 0 }], usePool: {}, phyrexianLife: 0 });
    expect(bad.ok).toBe(false);
    const good = g.respond(p.player, d.id, { kind: 'payMana', auto: false, tap: [{ id: f1, ability: 0, option: 0 }, { id: f2, ability: 0, option: 0 }], usePool: {}, phyrexianLife: 0 });
    expect(good.ok).toBe(true);
  });
});
