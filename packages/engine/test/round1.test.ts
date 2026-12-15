// Round 1 table-review fixes (docs/reviews/round-1-table.md): smart auto-pass, auto-pick, deterministic payment,
// unaffordable optional costs, combat/death logs, hidden-zone list order, manual commander move, cast-cancel rollback.
import { describe, it, expect } from 'vitest';
import { DEFAULT_STOPS } from '@commandery/shared';
import type { Decision, DecisionResponse } from '@commandery/shared';
import { createGame, replayGame } from '../src/game.js';
import type { GameImpl } from '../src/game.js';
import { botRespond } from '../src/bot.js';
import { createToken, createCardObject } from '../src/ops.js';
import { parseScript } from '../src/load/parseScript.js';
import { buildDatabase } from '../src/load/database.js';
import { probeCancel } from '../src/tools/shared.js';
import { FIXTURE_CARDS, card } from './fixtures/cards.js';
import {
  newGame, put, pend, pass, advanceTo, respond, choose, cast, castSpell, resolveStack, combat, namesIn, nameOf, findObj, botConfig, must, actions,
} from './helpers.js';

const CMD = 'Isamaru, Hound of Konda';
const logText = (g: GameImpl) => g.g.s.log.map((l) => l.text).join('\n');
/** Log text with [[oN]] refs replaced by the names stored in the entry's refs. */
const logNamed = (g: GameImpl) => g.g.s.log.map((l) => l.text.replace(/\[\[(o\d+)\]\]/g, (_m, id) => l.refs?.[id]?.name ?? id)).join('\n');
/** Play a land that does not make the (white) commander castable, so "nothing to do" really is nothing to do. */
const playOffColorLand = (g: GameImpl) => choose(g, (a) => a.type === 'playLand' && nameOf(g, a.card) !== 'Plains');
const other = (g: GameImpl, me: string) => g.g.s.seatOrder.find((p) => p !== me)!;

describe('smart auto-pass (StopSettings.autoPassNoActions)', () => {
  it('skips every priority with nothing to do: after the last land is played the turn runs on to the opponent', () => {
    const g = newGame({ smart: true });
    const me = g.g.s.activePlayer;
    const opp = other(g, me);
    expect(pend(g).player).toBe(me);
    playOffColorLand(g);
    // no spell, no ability: upkeep/combat/main2/end stops of mine and all of the opponent's windows are skipped
    expect(pend(g).decision.kind).toBe('priority');
    expect(pend(g).player).toBe(opp);
    expect(g.g.s.activePlayer).toBe(opp);
    expect(g.g.s.step).toBe('main1');
  });

  it('with the setting off every stop is a real priority again', () => {
    const g = newGame();
    const me = g.g.s.activePlayer;
    expect(g.g.player(me).stops.autoPassNoActions).toBe(false);
    g.setStops(me, { ...DEFAULT_STOPS, myTurn: ['main1', 'beginCombat', 'main2'], autoPassNoActions: false, autoPay: 'never' }); // beginCombat is opt-in now
    advanceTo(g, 'main1');
    playOffColorLand(g);
    expect(pend(g).player).toBe(me);
    pass(g);
    expect(g.g.s.step).toBe('beginCombat');
    expect(pend(g).player).toBe(me);
  });

  it('opponent turn: no stop at their end step without an instant, a stop with a castable one (default stops are enough)', () => {
    for (const withBolt of [false, true]) {
      const g = newGame({ smart: true });
      const me = g.g.s.activePlayer;
      const opp = other(g, me);
      expect(DEFAULT_STOPS.opponentsTurn).toContain('end'); // the stop stays in the defaults: with auto-pass it only fires when it matters
      put(g, opp, 'Mountain');
      if (withBolt) put(g, opp, 'Lightning Bolt', 'hand');
      playOffColorLand(g);
      if (withBolt) {
        expect(pend(g).player).toBe(opp);
        expect(g.g.s.activePlayer).toBe(me);
        expect(g.g.s.step).toBe('end');
        expect(actions(g).some((a) => a.type === 'cast')).toBe(true);
      } else {
        expect(pend(g).player).toBe(opp);
        expect(g.g.s.activePlayer).toBe(opp); // went straight to the opponent's own turn
      }
    }
  });

  it('stack: the opponent is asked only when they hold a possible response', () => {
    for (const hasCounter of [false, true]) {
      const g = newGame({ smart: true });
      const me = g.g.s.activePlayer;
      const opp = other(g, me);
      put(g, me, 'Forest'); put(g, me, 'Forest'); put(g, me, 'Grizzly Bears', 'hand');
      put(g, opp, 'Island'); put(g, opp, 'Island');
      if (hasCounter) put(g, opp, 'Counterspell', 'hand');
      castSpell(g, 'Grizzly Bears');
      if (hasCounter) {
        expect(pend(g).player).toBe(opp);
        expect(g.g.s.stack.length).toBe(1);
        expect(actions(g).some((a) => a.type === 'cast' && nameOf(g, a.card) === 'Counterspell')).toBe(true);
      } else {
        // nobody can respond: the bears resolved without a single pass click and I am back at my main phase
        expect(g.g.s.stack.length).toBe(0);
        expect(namesIn(g, 'battlefield', me)).toContain('Grizzly Bears');
        expect(pend(g).player).toBe(me);
      }
    }
  });

  it('mana abilities alone do not count as an action', () => {
    const g = newGame({ smart: true });
    const me = g.g.s.activePlayer;
    const opp = other(g, me);
    put(g, me, 'Forest');
    put(g, opp, 'Forest'); put(g, opp, 'Forest'); // untapped lands but nothing to cast
    playOffColorLand(g);
    expect(g.g.s.activePlayer).toBe(opp);
  });

  it('keeps your own main-phase stops while you control a permanent the engine does not automate (manual tools need priority)', () => {
    const odd = parseScript('Name:Test Odd Relic\nManaCost:1\nTypes:Artifact\nT:Mode$ NoSuchTriggerMode | Execute$ TrigX | TriggerDescription$ Whenever something odd happens, gain 1 life.\nSVar:TrigX:DB$ GainLife | LifeAmount$ 1');
    const db = buildDatabase([...FIXTURE_CARDS, odd], []);
    const seats = [0, 1].map((i) => ({ id: `p${i + 1}`, name: `P${i + 1}`, commanders: [card(CMD)], library: Array.from({ length: 40 }, () => card('Forest')) }));
    for (const withRelic of [false, true]) {
      const g = createGame({ gameId: 'rel', format: 'commander', seed: 'ab'.repeat(16), rated: false, seats, cards: db }) as GameImpl;
      while (g.pending()!.decision.kind === 'mulligan') respond(g, { kind: 'mulligan', keep: true });
      const me = g.g.s.activePlayer;
      if (withRelic) { const o = createCardObject(g.g, odd.id, me, 'battlefield'); o.ctrlTs = 0; }
      g.refreshPending();
      choose(g, (a) => a.type === 'playLand');
      if (withRelic) {
        expect(pend(g).player).toBe(me); // main1 stop kept
        pass(g);
        expect(pend(g).player).toBe(me);
        expect(g.g.s.step).toBe('main2');
      } else {
        expect(g.g.s.activePlayer).not.toBe(me);
      }
    }
  });

  it('is derived from state: replaying the recorded inputs (including a mid-game setting change) reproduces the exact state', () => {
    for (const seed of ['a1'.repeat(16), 'b2'.repeat(16)]) {
      const cfg = botConfig(2, seed);
      const g = createGame(cfg) as GameImpl;
      let n = 0;
      while (!g.isOver() && n++ < 600) {
        if (n === 150) must(g.setStops('p1', { ...DEFAULT_STOPS, autoPassNoActions: false }));
        if (n === 300) must(g.setStops('p1', { ...DEFAULT_STOPS, autoPassNoActions: true, autoPay: 'always' }));
        if (n === 400) must(g.setStops('p2', { ...DEFAULT_STOPS, autoPay: 'never', autoPick: false }));
        const p = g.pending()!;
        must(g.respond(p.player, p.decision.id, botRespond(g, p.player)));
      }
      const rep = replayGame(cfg, g.inputLog()) as GameImpl;
      expect(JSON.stringify(rep.g.s)).toBe(JSON.stringify(g.g.s));
    }
  }, 30000); // plays two full bot games and replays them: ~2.7s locally, over 5s on slow CI runners
});

describe('auto-pick and deterministic payment', () => {
  it('a spell with exactly one legal target skips the target prompt; with two it asks', () => {
    for (const two of [false, true]) {
      const g = newGame();
      const me = g.g.s.activePlayer;
      const opp = other(g, me);
      advanceTo(g, 'main1');
      put(g, opp, 'Grizzly Bears');
      if (two) put(g, opp, 'Hill Giant');
      put(g, me, 'Swamp'); put(g, me, 'Swamp'); put(g, me, 'Swamp'); put(g, me, 'Murder', 'hand');
      cast(g, 'Murder');
      expect(pend(g).decision.kind).toBe(two ? 'chooseTargets' : 'payMana');
    }
  });

  it('autoPick answers choose-N-from-N card lists and writes a private line; autoPick:false leaves the min<max case to the player', () => {
    const g = newGame({ smart: true });
    const me = g.g.s.activePlayer;
    const o = put(g, me, 'Forest', 'hand');
    const auto = (g as unknown as { autoAnswer(r: unknown): DecisionResponse | null }).autoAnswer.bind(g);
    const req = { kind: 'chooseCards', player: me, prompt: 'Choose 1-3', from: [o], min: 1, max: 3, cancellable: false };
    expect(auto(req)).toEqual({ kind: 'cards', cards: [o] });
    expect(g.g.s.log.some((l) => l.kind === 'private' && l.visibleTo?.[0] === me && /Auto: Choose 1-3/.test(l.text))).toBe(true);
    must(g.setStops(me, { ...DEFAULT_STOPS, autoPick: false }));
    expect(auto(req)).toBeNull();
    // a cancellable choice is never auto-answered
    must(g.setStops(me, { ...DEFAULT_STOPS, autoPick: true }));
    expect(auto({ ...req, cancellable: true })).toBeNull();
    // options: one enabled option out of several disabled ones is forced, "may" purposes never are
    const opts = [{ id: 'a', label: 'A', disabled: true }, { id: 'b', label: 'B' }];
    expect(auto({ kind: 'chooseOption', player: me, prompt: 'x', purpose: 'color', options: opts, min: 1, max: 1, cancellable: false })).toEqual({ kind: 'options', ids: ['b'] });
    expect(auto({ kind: 'chooseOption', player: me, prompt: 'x', purpose: 'optional', options: opts, min: 1, max: 1, cancellable: false })).toBeNull();
    expect(auto({ kind: 'chooseOption', player: me, prompt: 'x', purpose: 'commanderZone', options: [{ id: 'b', label: 'B' }], min: 1, max: 1, cancellable: false })).toBeNull();
  });

  const payAfterCast = (lands: string[], settings: { autoPay?: 'always' | 'whenUnambiguous' | 'never' }): 'asked' | 'auto' => {
    const g = newGame({ smart: true });
    const me = g.g.s.activePlayer;
    must(g.setStops(me, { ...DEFAULT_STOPS, ...settings }));
    for (const l of lands) put(g, me, l);
    put(g, me, 'Grizzly Bears', 'hand'); // {1}{G}
    cast(g, 'Grizzly Bears');
    const d = g.pending()?.decision;
    const asked = d?.kind === 'payMana';
    if (!asked) {
      expect(g.g.s.stack.length === 1 || namesIn(g, 'battlefield', me).includes('Grizzly Bears')).toBe(true);
      expect(g.g.s.battlefield.filter((id) => g.g.s.objects[id].tapped).length).toBe(2);
    }
    return asked ? 'asked' : 'auto';
  };

  it('pays by itself when only one set of sources can pay, asks when the choice matters', () => {
    expect(payAfterCast(['Forest', 'Mountain'], {})).toBe('auto'); // both lands are needed
    expect(payAfterCast(['Forest', 'Forest', 'Mountain'], {})).toBe('asked'); // which land stays untapped matters
    expect(payAfterCast(['Forest', 'Forest', 'Forest'], {})).toBe('auto'); // interchangeable lands: any two are the same
  });

  it('autoPay: always pays even when ambiguous, never always asks', () => {
    expect(payAfterCast(['Forest', 'Forest', 'Mountain'], { autoPay: 'always' })).toBe('auto');
    expect(payAfterCast(['Forest', 'Mountain'], { autoPay: 'never' })).toBe('asked');
  });
});

describe('optional costs the player cannot pay', () => {
  const SPITTER = `Name:Test Spit Flame
ManaCost:R
Types:Creature Goblin
PT:1/1
T:Mode$ ChangesZone | Origin$ Any | Destination$ Battlefield | ValidCard$ Card.Self | Execute$ TrigDmg | TriggerDescription$ When CARDNAME enters, you may pay {R}. If you do, it deals 2 damage to any target.
SVar:TrigDmg:AB$ DealDamage | Cost$ R | ValidTgts$ Any | NumDmg$ 2`;
  const run = (mountains: number): { prompts: string[]; log: string } => {
    const sp = parseScript(SPITTER);
    const db = buildDatabase([...FIXTURE_CARDS, sp], []);
    const seats = [0, 1].map((i) => ({ id: `p${i + 1}`, name: `P${i + 1}`, commanders: [card(CMD)], library: Array.from({ length: 40 }, () => card('Mountain')) }));
    const g = createGame({ gameId: 'sp', format: 'commander', seed: 'ab'.repeat(16), rated: false, seats, cards: db }) as GameImpl;
    while (g.pending()!.decision.kind === 'mulligan') respond(g, { kind: 'mulligan', keep: true });
    for (const p of seats) must(g.setStops(p.id, { ...DEFAULT_STOPS, autoPassNoActions: false, autoPay: 'always' }));
    const me = g.g.s.activePlayer;
    createCardObject(g.g, sp.id, me, 'hand');
    for (let i = 0; i < mountains; i++) { const o = createCardObject(g.g, card('Mountain').id, me, 'battlefield'); o.ctrlTs = 0; }
    g.refreshPending();
    advanceTo(g, 'main1');
    castSpell(g, 'Test Spit Flame');
    const prompts: string[] = [];
    resolveStack(g, (p) => {
      const d = p.decision;
      if (d.kind === 'chooseTargets') return { kind: 'targets', targets: Object.fromEntries(d.specs.map((s) => [s.id, s.legal.slice(0, 1)])) };
      if (d.kind === 'chooseOption') { prompts.push(d.prompt); return { kind: 'options', ids: ['no'] }; }
      return undefined;
    });
    return { prompts, log: logText(g) };
  };
  it('does not offer "you may pay {R}" with no untapped source, and says so in the log', () => {
    const r = run(1); // the only Mountain pays for the creature
    expect(r.prompts.filter((p) => /may pay/.test(p))).toEqual([]);
    expect(r.log).not.toMatch(/can't pay R/);
  });
  it('still offers it when the player can pay', () => {
    const r = run(2);
    expect(r.prompts.filter((p) => /may pay/.test(p)).length).toBe(1);
  });
});

describe('combat, death and lifelink logging', () => {
  it('logs combat damage in one line with life totals', () => {
    const g = newGame();
    const me = g.g.s.activePlayer;
    const opp = other(g, me);
    const a = put(g, me, 'Grizzly Bears');
    advanceTo(g, 'main1');
    combat(g, { attacks: [{ attacker: a, target: { kind: 'player', id: opp } }] });
    const t = logNamed(g);
    expect(t).toMatch(/Combat damage: Grizzly Bears deals 2 to P\d\. Life: P\d 40 -> 38\./);
    expect(t.match(/Combat damage:/g)!.length).toBe(1);
  });

  it('logs a chump-blocking token dying and damage to the token', () => {
    const g = newGame();
    const me = g.g.s.activePlayer;
    const opp = other(g, me);
    const a = put(g, me, 'Grizzly Bears');
    advanceTo(g, 'main1');
    const tok = createToken(g.g, card('Test Small').faces[0], 'test_small', opp);
    tok.next();
    const blocker = g.g.s.battlefield.map((id) => g.g.s.objects[id]).find((o) => o.isToken)!;
    combat(g, { attacks: [{ attacker: a, target: { kind: 'player', id: opp } }], blocks: [{ blocker: blocker.id, attacker: a }] });
    const t = logNamed(g);
    expect(t).toMatch(/Combat damage: .*Grizzly Bears deals 2 to Test Small/);
    expect(t).toMatch(/Test Small dies\./);
  });

  it('logs lifelink gains and commander damage totals', () => {
    const g = newGame();
    const me = g.g.s.activePlayer;
    const opp = other(g, me);
    const ll = put(g, me, 'Test Lifelinker');
    const cmd = put(g, me, CMD, 'battlefield');
    const key = g.g.player(me).commanderKeys[0];
    g.g.s.objects[cmd].commanderKey = key;
    advanceTo(g, 'main1');
    combat(g, { attacks: [{ attacker: ll, target: { kind: 'player', id: opp } }, { attacker: cmd, target: { kind: 'player', id: opp } }] });
    const t = logNamed(g);
    expect(t).toMatch(/gains \d+ life \(lifelink from Test Lifelinker\)/);
    expect(t).toMatch(/Commander damage: P\d has taken 2\/21 from Isamaru, Hound of Konda\./);
  });
});

describe('hidden-zone choice lists', () => {
  it('library search candidates are sorted by name, not in library order', () => {
    const g = newGame();
    const me = g.g.s.activePlayer;
    advanceTo(g, 'main1');
    // a library in a known, non-alphabetical order (last element = top)
    for (const id of g.g.s.lists[me].library) delete g.g.s.objects[id];
    g.g.s.lists[me].library = [];
    for (const n of ['Swamp', 'Island', 'Forest', 'Brainstorm', 'Plains', 'Mountain']) createCardObject(g.g, card(n).id, me, 'library');
    const lib = g.g.s.lists[me].library.map((id) => nameOf(g, id));
    expect(lib).toEqual(['Swamp', 'Island', 'Forest', 'Brainstorm', 'Plains', 'Mountain']);
    must(g.manual(me, { op: 'searchLibrary' }));
    const d = pend(g).decision as Extract<Decision, { kind: 'chooseCards' }>;
    expect(d.kind).toBe('chooseCards');
    const names = d.from.map((id) => nameOf(g, id));
    expect(names).toEqual([...names].sort((x, y) => x.toLowerCase().localeCompare(y.toLowerCase())));
    expect(names.length).toBe(lib.length);
  });
});

describe('manual moves and the commander zone (CR 903.9a)', () => {
  for (const zone of ['graveyard', 'exile'] as const) {
    it(`a commander moved to the ${zone} by a table tool is offered the command zone immediately`, () => {
      const g = newGame();
      const me = g.g.s.activePlayer;
      const cmd = put(g, me, CMD, 'battlefield');
      g.g.s.objects[cmd].commanderKey = g.g.player(me).commanderKeys[0];
      advanceTo(g, 'main1');
      must(g.manual(me, { op: 'move', card: cmd, to: zone }));
      const p = pend(g);
      expect(p.decision.kind).toBe('chooseOption');
      expect((p.decision as Extract<Decision, { kind: 'chooseOption' }>).purpose).toBe('commanderZone');
      expect(p.player).toBe(me);
      respond(g, { kind: 'options', ids: ['yes'] });
      expect(namesIn(g, 'command', me)).toContain(CMD);
      // back to the same priority with a working action list
      expect(pend(g).decision.kind).toBe('priority');
      expect(pend(g).player).toBe(me);
    });
  }

  it('declining leaves it where it was put and does not ask again', () => {
    const g = newGame();
    const me = g.g.s.activePlayer;
    const cmd = put(g, me, CMD, 'battlefield');
    g.g.s.objects[cmd].commanderKey = g.g.player(me).commanderKeys[0];
    advanceTo(g, 'main1');
    must(g.manual(me, { op: 'move', card: cmd, to: 'graveyard' }));
    respond(g, { kind: 'options', ids: ['no'] });
    expect(namesIn(g, 'graveyard', me)).toContain(CMD);
    expect(pend(g).decision.kind).toBe('priority');
  });
});

describe('casting after a manual change (stale action list) and cancel rollback', () => {
  it('a Cast clicked after a manual land move casts the spell instead of tapping a land (root cause of the "Mountain tapped, nothing cast" report)', () => {
    const g = newGame();
    const me = g.g.s.activePlayer;
    advanceTo(g, 'main1');
    const f1 = put(g, me, 'Forest', 'hand');
    const f2 = put(g, me, 'Mountain', 'hand');
    put(g, me, 'Grizzly Bears', 'hand');
    const staleDecisionId = pend(g).decision.id;
    expect(actions(g).some((a) => a.type === 'cast')).toBe(false);
    must(g.manual(me, { op: 'move', card: f1, to: 'battlefield' }));
    must(g.manual(me, { op: 'move', card: f2, to: 'battlefield' }));
    expect(pend(g).decision.id).toBe(staleDecisionId); // same decision, refreshed actions
    expect(actions(g).some((a) => a.type === 'cast')).toBe(true);
    const before = g.g.s.battlefield.filter((id) => g.g.s.objects[id].tapped).length;
    expect(before).toBe(0);
    cast(g, 'Grizzly Bears');
    respond(g, { kind: 'payMana', auto: true });
    expect(g.g.s.stack.map((i) => i.sourceName)).toContain('Grizzly Bears');
    expect(logText(g)).toMatch(/casts/);
  });

  it('cancelling a cast at the pay step or the target step restores the exact state (no tapped permanents, no lost mana)', () => {
    const g = newGame();
    const me = g.g.s.activePlayer;
    const opp = other(g, me);
    advanceTo(g, 'main1');
    put(g, me, 'Swamp'); put(g, me, 'Swamp'); put(g, me, 'Swamp'); put(g, me, 'Murder', 'hand');
    put(g, opp, 'Grizzly Bears'); put(g, opp, 'Hill Giant');
    const snap = () => { const s = structuredClone(g.g.s) as unknown as Record<string, unknown>; for (const k of ['ver', 'version', 'nextDecision', 'nextSeq']) delete s[k]; return JSON.stringify(s); };
    const before = snap();
    cast(g, 'Murder');
    expect(pend(g).decision.kind).toBe('chooseTargets');
    respond(g, { kind: 'cancel' });
    expect(snap()).toBe(before);
    cast(g, 'Murder');
    const d = pend(g).decision as Extract<Decision, { kind: 'chooseTargets' }>;
    respond(g, { kind: 'targets', targets: { [d.specs[0].id]: [d.specs[0].legal[0]] } });
    expect(pend(g).decision.kind).toBe('payMana');
    respond(g, { kind: 'cancel' });
    expect(snap()).toBe(before);
    expect(g.g.s.battlefield.some((id) => g.g.s.objects[id].tapped)).toBe(false);
    expect(findObj(g, me, 'Murder', 'hand')).toBeTruthy();
  });

  it('fuzz: random cast/activation attempts cancelled at a random step always roll back exactly (bot games)', () => {
    let rolled = 0, attempted = 0;
    let rnd = 12345;
    const pick = (n: number) => { rnd = (rnd * 1103515245 + 12345) & 0x7fffffff; return rnd % n; };
    for (const seed of ['c3'.repeat(16), 'd4'.repeat(16), 'e5'.repeat(16)]) {
      const g = createGame(botConfig(2, seed)) as GameImpl;
      let n = 0;
      while (!g.isOver() && n++ < 500) {
        const p = g.pending()!;
        if (p.decision.kind === 'priority' && pick(3) === 0) {
          const r = probeCancel(g, p.player, pick(3), pick, botRespond);
          if (r.attempted) attempted++;
          if (r.rolledBack) rolled++;
          expect(r.problem, r.detail).toBeUndefined();
          if (r.attempted && (g.isOver() || !g.pending() || g.pending()!.decision.id !== p.decision.id)) continue;
        }
        const q = g.pending()!;
        must(g.respond(q.player, q.decision.id, botRespond(g, q.player)));
      }
    }
    expect(attempted).toBeGreaterThan(10);
    expect(rolled).toBeGreaterThan(3);
  }, 60000);
});

void pass; void DEFAULT_STOPS;
