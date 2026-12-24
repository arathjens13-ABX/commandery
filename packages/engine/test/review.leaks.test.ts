// Independent review: hidden-information probes. Every assertion here is a property that must hold for a fair game.
import { describe, it, expect } from 'vitest';
import type { GameView, PlayerId } from '@commandery/shared';
import { createGame } from '../src/game.js';
import type { GameImpl } from '../src/game.js';
import { botConfig, newGame, put, advanceTo, castSpell, resolveStack, addMana } from './helpers.js';
import { botRespond as respondBot } from '../src/bot.js';

const SECRET_KEYS = /"(seed|rng|rngState|aux|passwordHash)"/;

function hiddenFor(game: GameImpl, viewer: PlayerId | null): Set<string> {
  // objects whose identity the viewer must not be able to see right now (white-box)
  const s = game.g.s;
  const out = new Set<string>();
  const pend = game.pending();
  const mine = new Set<string>();
  if (pend && pend.player === viewer) {
    const d = pend.decision as { from?: string[]; cards?: string[]; hand?: string[] };
    for (const id of [...(d.from ?? []), ...(d.cards ?? []), ...(d.hand ?? [])]) mine.add(id);
  }
  for (const o of Object.values(s.objects)) {
    if (mine.has(o.id)) continue;
    const shown = s.revealed.some((r) => r.cards.includes(o.id) && (r.to === 'all' || (viewer && (r.to.includes(viewer) || r.by === viewer))));
    if (o.zone === 'library') { if (!shown) out.add(o.id); }
    else if (o.zone === 'hand' && o.owner !== viewer && !s.revealed.some((r) => r.cards.includes(o.id) && (r.to === 'all' || (viewer && r.to.includes(viewer))))) out.add(o.id);
    else if (o.faceDown && ['battlefield', 'stack'].includes(o.zone) && o.controller !== viewer) out.add(o.id);
  }
  return out;
}

describe('review: view redaction over full bot games', () => {
  it('never exposes hidden objects, seeds, or other players\' decision details in any view', () => {
    for (const seed of ['aa'.repeat(16), 'bb'.repeat(16)]) {
      const game = createGame(botConfig(4, seed)) as GameImpl;
      let steps = 0;
      while (game.pending() && steps++ < 1500) {
        if (steps % 7 === 0) {
          for (const viewer of [...(['p1', 'p2', 'p3', 'p4'] as PlayerId[]), null]) {
            const v: GameView = game.view(viewer);
            const json = JSON.stringify(v);
            expect(json).not.toMatch(SECRET_KEYS);
            expect(json).not.toContain(seed);
            const hidden = hiddenFor(game, viewer);
            for (const id of Object.keys(v.objects)) {
              if (hidden.has(id)) {
                const c = v.objects[id];
                expect(c.cardId, `${viewer} sees cardId of hidden ${id}`).toBeUndefined();
                expect(c.name, `${viewer} sees name of hidden ${id}`).toBeUndefined();
              }
            }
            // zone lists must not list hidden ids at all for hand (library has only a count)
            for (const p of Object.keys(v.zones)) {
              for (const id of v.zones[p].hand) expect(hidden.has(id), `hand id ${id} of ${p} leaked to ${viewer}`).toBe(false);
              expect((v.zones[p] as unknown as { library?: unknown }).library).toBeUndefined();
            }
            // pending decisions of other players carry no payload
            if (v.pending && !v.pending.mine) expect(Object.keys(v.pending).sort()).toEqual(['kind', 'mine', 'player', 'prompt']);
            // private log lines are filtered
            for (const e of v.log) if (e.visibleTo) expect(viewer && e.visibleTo.includes(viewer)).toBeTruthy();
            // public log refs must not resolve a hidden-zone object that is STILL hidden
            for (const e of v.log) for (const [oid, ref] of Object.entries(e.refs ?? {})) if (hidden.has(oid)) expect(ref.cardId, `log ref ${oid} leaks to ${viewer}: ${e.text}`).toBeUndefined();
          }
        }
        const p = game.pending()!;
        const resp = respondBot(game, p.player);
        if (!game.respond(p.player, p.decision.id, resp).ok) game.timeoutDefault();
      }
    }
  }, 60_000); // two full 4-player bot games: ~2s locally, over 5s on CI runners since the bots got smarter (#28)
});

describe('review: log leaks', () => {
  it('Brainstorm does not announce the cards put back from hand to the other players', () => {
    const g = newGame();
    const me = g.g.s.activePlayer;
    const opp = me === 'p1' ? 'p2' : 'p1';
    put(g, me, 'Island');
    put(g, me, 'Brainstorm', 'hand');
    put(g, me, 'Serra Angel', 'hand');
    put(g, me, 'Test Big', 'hand');
    advanceTo(g, 'main1');
    castSpell(g, 'Brainstorm');
    resolveStack(g, (p2, gm) => {
      const d = p2.decision as { kind: string; from?: string[]; cards?: string[]; piles?: { id: string }[]; min?: number };
      if (d.kind === 'chooseCards') {
        const want = gm.g.s.lists[me].hand.filter((id) => ['Serra Angel', 'Test Big'].includes(gm.g.nameOf(gm.g.s.objects[id]))).slice(0, d.min);
        return { kind: 'cards', cards: want };
      }
      if (d.kind === 'arrange') return { kind: 'arrange', piles: { [d.piles![0].id]: d.cards! } };
      return undefined;
    });
    void addMana;
    const log = JSON.stringify(g.log(opp));
    expect(log).not.toMatch(/Serra Angel/);
    expect(log).not.toMatch(/Test Big/);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// Real card database + precon decks: scan every public log line at the moment it is written.
import { loadDbSync, loadPrecons, seatFromPrecon } from '../src/tools/shared.js';
import { nextU32, seedFromString } from '../src/rng.js';

describe('review: real precon games never publish hidden-zone identities in the public log', () => {
  it('scans public log refs while playing bot-vs-bot games (log refs of live hand/library objects must be revealed)', () => {
    const db = loadDbSync();
    const precons = loadPrecons();
    const rs = seedFromString('review-leaks');
    const pick = (n: number) => nextU32(rs) % n;
    const offenders = new Map<string, string>();
    for (let gi = 0; gi < 12; gi++) {
      const seats = [] as NonNullable<ReturnType<typeof seatFromPrecon>>[];
      while (seats.length < 3) { const s = seatFromPrecon(db, precons[pick(precons.length)], `p${seats.length + 1}`); if (s) seats.push(s); }
      const game = createGame({ gameId: `rl${gi}`, format: 'commander', seed: `rl-${gi}-` + 'cd'.repeat(16), rated: false, seats, randomizeFirst: true, cards: db }) as GameImpl;
      let seen = game.g.s.log.length;
      let steps = 0;
      while (!game.isOver() && game.g.s.turn <= 18 && steps++ < 20000) {
        const p = game.pending();
        if (!p) break;
        let resp;
        try { resp = respondBot(game, p.player); } catch { resp = undefined; }
        const r = resp ? game.respond(p.player, p.decision.id, resp) : { ok: false as const };
        if (!r.ok) game.timeoutDefault();
        const log = game.g.s.log;
        for (; seen < log.length; seen++) {
          const e = log[seen];
          if (e.visibleTo) continue;
          for (const oid of Object.keys(e.refs ?? {})) {
            const o = game.g.s.objects[oid];
            if (!o) continue;
            const revealed = game.g.s.revealed.some((rv) => rv.to === 'all' && rv.cards.includes(oid));
            // a land bounced from the battlefield by a "return a land you control" ETB is public information (it was on the table)
            const bouncedLand = /into the hand\.$/.test(e.text) && !!db.byId.get(e.refs![oid].cardId ?? '')?.faces[0]?.typeLine?.includes('Land');
            // ChangeZone names a card moving to a hand / library only when it came from a public zone (a milled card put into hand,
            // "put target permanent on top of its owner's library"); hidden-origin moves are logged as "a card" (approved by AGR, Dec 2026)
            const publicOrigin = /^\w+ puts \[\[o\d+\]\] into the hand\.$|^\[\[o\d+\]\] moves to the (library|hand)\.$/.test(e.text);
            if ((o.zone === 'hand' || o.zone === 'library') && !revealed && e.refs![oid].cardId && !bouncedLand && !publicOrigin) offenders.set(e.text.replace(/\[\[o\d+\]\]/g, 'X'), `${o.zone}: ${e.refs![oid].name}`);
          }
        }
      }
    }
    expect([...offenders.entries()]).toEqual([]);
  }, 120_000);
});

describe('review: manual tools must not read other players\' hidden cards', () => {
  it('createCopyToken of an opponent\'s hand / library card is refused (rated and unrated) and exposes nothing', () => {
    for (const rated of [true, false]) {
      const g = newGame({ rated });
      advanceTo(g, 'main1');
      const me = g.g.s.activePlayer;
      const opp = me === 'p1' ? 'p2' : 'p1';
      const targets = [g.g.s.lists[opp].hand[0], g.g.s.lists[opp].library[g.g.s.lists[opp].library.length - 1]];
      for (const id of targets) {
        const bfBefore = g.g.s.battlefield.length;
        const r = g.manual(me, { op: 'createCopyToken', of: id, count: 1 });
        // either refused outright, or (unrated) routed through the owner's consent prompt - never executed silently
        if (r.ok) {
          const p = g.pending()!;
          expect(p.player).toBe(opp);
          expect(p.decision.kind).toBe('chooseOption');
        }
        expect(g.g.s.battlefield.length).toBe(bfBefore);
        if (r.ok) { const p = g.pending()!; g.respond(p.player, p.decision.id, { kind: 'options', ids: ['no'] }); }
      }
    }
  });
});

describe('review: manual move face-down keeps the identity secret', () => {
  it('moving a hand card to the battlefield face down does not name it in the public log or opponent view', () => {
    const g = newGame();
    advanceTo(g, 'main1');
    const me = g.g.s.activePlayer;
    const opp = me === 'p1' ? 'p2' : 'p1';
    const id = put(g, me, 'Serra Angel', 'hand');
    expect(g.manual(me, { op: 'move', card: id, to: 'battlefield', faceDown: true }).ok).toBe(true);
    const ov = JSON.stringify(g.view(opp));
    expect(ov).not.toMatch(/Serra Angel/);
    expect(JSON.stringify(g.log(opp))).not.toMatch(/Serra Angel/);
    expect(JSON.stringify(g.log(null))).not.toMatch(/Serra Angel/);
    // the owner can still see it
    const bf = g.g.s.battlefield.find((x) => g.g.s.objects[x].faceDown)!;
    expect(g.view(me).objects[bf].cardId).toBe('serra-angel');
    expect(g.view(opp).objects[bf].cardId).toBeUndefined();
  });
});

describe('review: face-down cards in exile', () => {
  it('are nameless to everyone but the player allowed to look, while the rest of the pile stays public', () => {
    const game = newGame({ players: 3 });
    const secret = put(game, 'p1', 'Lightning Bolt', 'exile');
    const open = put(game, 'p1', 'Forest', 'exile');
    const o = game.g.s.objects[secret]!;
    o.faceDown = true;
    o.special = { ...o.special, lookBy: 'p2' };
    for (const viewer of ['p1', 'p3', null] as (PlayerId | null)[]) {
      const v = game.view(viewer);
      expect(v.zones.p1!.exile).toContain(secret);
      expect(v.objects[secret]).toMatchObject({ faceDown: true });
      expect(v.objects[secret]!.name).toBeUndefined();
      expect(v.objects[secret]!.cardId).toBeUndefined();
      expect(v.objects[open]!.name).toBe('Forest');
    }
    expect(game.view('p2').objects[secret]!.name).toBe('Lightning Bolt');
  });
});
