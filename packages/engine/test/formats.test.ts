// Brawl and Oathbreaker: the rules that differ from Commander (CR 903.12; oathbreakermtg.org/rules, rule numbers 906.x).
import { describe, it, expect } from 'vitest';
import { DEFAULT_STOPS, type FormatId, type ZoneName } from '@commandery/shared';
import { createGame, type GameImpl } from '../src/game.js';
import { createCardObject } from '../src/ops.js';
import { matchesFilter, filterCtxFor } from '../src/filters.js';
import { loadDbSync } from '../src/tools/shared.js';
import { actions, addMana, advanceTo, advanceToTurn, castSpell, combat, keepAll, life, nameOf, objs, pend, resolveStack, respond, status } from './helpers.js';

const db = loadDbSync();
const card = (n: string) => { const c = db.byName.get(n.toLowerCase()); if (!c) throw new Error(`missing ${n}`); return c; };

const findObj = (g: GameImpl, pid: string, name: string, zone: ZoneName) => objs(g, zone, pid).find((id) => nameOf(g, id) === name);

const CHANDRA = 'Chandra, Torch of Defiance', BOLT = 'Lightning Bolt';

function game(format: FormatId, commanders: string[], o: { players?: number; keep?: boolean; basic?: string } = {}) {
  const seats = Array.from({ length: o.players ?? 2 }, (_, i) => ({ id: `p${i + 1}`, name: `P${i + 1}`, commanders: commanders.map(card), library: Array.from({ length: 40 }, () => card(o.basic ?? 'Mountain')) }));
  const g = createGame({ gameId: 'f', format, seed: 'c0ffee00'.repeat(4), rated: false, seats, cards: db }) as GameImpl;
  if (o.keep !== false) keepAll(g);
  const me = g.g.s.activePlayer, opp = g.g.s.seatOrder.find((x) => x !== me)!;
  for (const p of g.g.s.seatOrder) g.setStops(p, { ...DEFAULT_STOPS, autoPassNoActions: false, autoPay: 'always' });
  const put = (pid: string, name: string, zone: 'battlefield' | 'hand' = 'battlefield') => { const x = createCardObject(g.g, card(name).id, pid, zone); x.ctrlTs = 0; return x.id; };
  const mana = (pid = me) => { addMana(g, pid, { W: 9, U: 9, B: 9, R: 9, G: 9, C: 9 }); g.refreshPending(); };
  const offered = () => [...new Set(actions(g).filter((a) => a.type === 'cast').map((a) => nameOf(g, (a as { card: string }).card)))];
  const shown = (name: string, pid = me) => g.view(pid).players.find((p) => p.id === pid)!.commanders.find((c) => c.name === name)!;
  return { g, me, opp, put, mana, offered, shown };
}

/** My turn, my Oathbreaker on the battlefield. */
function led(commanders = [CHANDRA, BOLT], o: { players?: number } = {}) {
  const t = game('oathbreaker', commanders, o);
  advanceTo(t.g, 'main1');
  t.mana();
  castSpell(t.g, commanders[0]!);
  resolveStack(t.g);
  t.mana();
  return t;
}

describe('oathbreaker', () => {
  it('starts at 20 life with both cards in the command zone, and with two players the first one draws too', () => {
    const { g, me, opp, shown } = game('oathbreaker', [CHANDRA, BOLT]);
    expect([life(g, me), life(g, opp)]).toEqual([20, 20]);
    expect(objs(g, 'command', me)).toHaveLength(2);
    expect(shown(CHANDRA).signatureOf).toBeUndefined();
    expect(shown(BOLT).signatureOf).toBe(shown(CHANDRA).key);
    advanceTo(g, 'main1');
    expect(objs(g, 'hand', me)).toHaveLength(8);
  });

  it('the first mulligan is free', () => {
    const { g } = game('oathbreaker', [CHANDRA, BOLT], { keep: false });
    respond(g, { kind: 'mulligan', keep: false });
    keepAll(g);
    expect(g.g.s.log.filter((l) => /takes a mulligan|on the bottom/.test(l.text))).toHaveLength(1);
  });

  it('906.4a: the signature spell waits for its Oathbreaker, then costs {2} more each time and goes back to the command zone', () => {
    const { g, me, opp, mana, offered, shown } = game('oathbreaker', [CHANDRA, BOLT]);
    advanceTo(g, 'main1');
    mana();
    expect(offered()).toEqual([CHANDRA]);
    expect(shown(BOLT)).toMatchObject({ cost: '{R}', castWait: 'oathbreaker', tax: 0 });
    castSpell(g, CHANDRA);
    expect(offered()).not.toContain(BOLT); // still on the stack
    resolveStack(g);
    mana();
    expect(shown(BOLT).castWait).toBeUndefined();
    for (const [n, cost] of [[1, '{2}{R}'], [2, '{4}{R}']] as const) {
      castSpell(g, BOLT, { player: opp });
      expect(findObj(g, me, BOLT, 'command')).toBeUndefined();
      resolveStack(g);
      expect(life(g, opp)).toBe(20 - 3 * n);
      expect(findObj(g, me, BOLT, 'command')).toBeTruthy();
      expect(objs(g, 'graveyard', me)).toHaveLength(0);
      expect(shown(BOLT)).toMatchObject({ timesCastFromCommandZone: n, tax: 2 * n, cost });
      mana();
    }
    expect(shown(CHANDRA).tax).toBe(2); // each has its own tax
  });

  it('the signature spell waits again when the Oathbreaker is gone or someone else has it', () => {
    const { g, me, opp, put, mana, offered, shown } = led();
    expect(offered()).toContain(BOLT);
    const pw = g.g.obj(findObj(g, me, CHANDRA, 'battlefield')!)!;
    pw.controller = opp;
    g.g.touch(); g.refreshPending();
    expect(offered()).not.toContain(BOLT);
    pw.controller = me;
    g.g.touch(); g.refreshPending();
    expect(offered()).toContain(BOLT);
    put(me, "Hero's Downfall", 'hand');
    g.refreshPending();
    castSpell(g, "Hero's Downfall", { obj: pw.id });
    resolveStack(g, (p) => (p.decision.kind === 'chooseOption' && p.decision.purpose === 'commanderZone' ? { kind: 'options', ids: ['yes'] } : undefined));
    expect(findObj(g, me, CHANDRA, 'command')).toBeTruthy();
    mana();
    expect(offered()).toEqual([CHANDRA]);
    expect(shown(BOLT).castWait).toBe('oathbreaker');
    expect(shown(CHANDRA)).toMatchObject({ tax: 2, cost: '{4}{R}{R}' });
  });

  it('906.12: a countered, returned or exiled signature spell goes to the command zone without a question', () => {
    for (const answer of ['Counterspell', 'Remand', 'Dissipate']) {
      const { g, me, opp, put, mana } = led();
      put(opp, answer, 'hand');
      castSpell(g, BOLT, { player: opp });
      const spell = g.g.s.stack[0]!.id;
      respond(g, { kind: 'action', actionId: actions(g).find((a) => a.type === 'pass')!.id });
      mana(opp);
      g.refreshPending();
      castSpell(g, answer, { obj: spell });
      resolveStack(g);
      expect(life(g, opp), answer).toBe(20);
      expect(findObj(g, me, BOLT, 'command'), answer).toBeTruthy();
      for (const z of ['graveyard', 'exile', 'hand'] as const) expect(findObj(g, me, BOLT, z), answer).toBeUndefined();
    }
  });

  it('906.12a: buyback, and effects that exile spells, change nothing about it', () => {
    const { g, me, opp, put, mana } = led(['Jace Beleren', 'Capsize']);
    put(opp, 'Rest in Peace');
    const land = put(opp, 'Island');
    g.g.touch(); g.refreshPending();
    castSpell(g, 'Capsize', { obj: land }, 'buyback');
    resolveStack(g);
    expect(findObj(g, me, 'Capsize', 'command')).toBeTruthy();
    expect(findObj(g, me, 'Capsize', 'hand')).toBeUndefined();
    expect(findObj(g, opp, 'Island', 'hand')).toBeTruthy();
    mana();
    castSpell(g, 'Capsize', { obj: findObj(g, opp, 'Rest in Peace', 'battlefield')! });
    resolveStack(g);
    expect(findObj(g, me, 'Capsize', 'command')).toBeTruthy();
  });

  it('is not a commander, and the Oathbreaker is', () => {
    const { g, me } = led();
    const isCommander = (id: string) => matchesFilter(filterCtxFor(g.g, me, g.g.obj(id)!), 'Card.IsCommander', g.g.obj(id)!);
    expect(isCommander(findObj(g, me, CHANDRA, 'battlefield')!)).toBe(true);
    expect(isCommander(findObj(g, me, BOLT, 'command')!)).toBe(false);
    expect(g.view(me).objects[findObj(g, me, BOLT, 'command')!]!.isCommander).toBe(false);
    // the deck list a player sees leaves both out
    expect(g.view(me).players.find((p) => p.id === me)!.deckList!.map((c) => c.name)).toEqual(['Mountain']);
  });

  it('906.4b: two Oathbreakers have a signature spell each, and only the one on the battlefield allows its own', () => {
    // listed the other way round: only Rowan can have the red spell
    const { g, me, mana, offered, shown } = game('oathbreaker', ['Will Kenrith', 'Rowan Kenrith', BOLT, 'Opt']);
    expect(objs(g, 'command', me)).toHaveLength(4);
    expect(shown(BOLT).signatureOf).toBe(shown('Rowan Kenrith').key);
    expect(shown('Opt').signatureOf).toBe(shown('Will Kenrith').key);
    advanceTo(g, 'main1');
    mana();
    castSpell(g, 'Rowan Kenrith');
    resolveStack(g, (p) => (p.decision.kind === 'chooseOption' ? { kind: 'options', ids: [p.decision.options.at(-1)!.id] } : undefined));
    mana();
    expect(offered()).toContain(BOLT);
    expect(offered()).not.toContain('Opt');
  });

  it('a player who leaves takes the signature spell along, and the game goes on', () => {
    const { g, me, opp } = led([CHANDRA, BOLT], { players: 3 });
    castSpell(g, BOLT, { player: opp });
    g.concede(me);
    expect(status(g, me)).not.toBe('playing');
    expect(g.g.s.status).toBe('playing');
    expect(Object.values(g.g.s.objects).filter((o) => o.owner === me)).toHaveLength(0);
  });
});

describe('brawl', () => {
  it('starts at 25 life, a planeswalker can lead, and the starting player skips their first draw', () => {
    const { g, me, opp, mana, offered } = game('brawl', [CHANDRA]);
    expect([life(g, me), life(g, opp)]).toEqual([25, 25]);
    advanceTo(g, 'main1');
    expect(objs(g, 'hand', me)).toHaveLength(7);
    mana();
    expect(offered()).toEqual([CHANDRA]);
    advanceToTurn(g, 2);
    expect(objs(g, 'hand', opp)).toHaveLength(8);
  });

  it('the first mulligan is free, and commander damage does not kill', () => {
    const { g } = game('brawl', ['Isamaru, Hound of Konda'], { keep: false, basic: 'Plains' });
    respond(g, { kind: 'mulligan', keep: false });
    keepAll(g);
    expect(g.g.s.log.filter((l) => /takes a mulligan|on the bottom/.test(l.text))).toHaveLength(1);
    const me = g.g.s.activePlayer, opp = me === 'p1' ? 'p2' : 'p1';
    advanceTo(g, 'main1');
    addMana(g, me, { W: 1 });
    g.refreshPending();
    castSpell(g, 'Isamaru, Hound of Konda');
    resolveStack(g);
    const dog = findObj(g, me, 'Isamaru, Hound of Konda', 'battlefield')!;
    g.g.obj(dog)!.ctrlTs = 0;
    g.g.player(opp).cmdrDamage[g.g.player(me).commanderKeys[0]!] = 30;
    g.g.touch();
    combat(g, { attacks: [{ attacker: dog, target: { kind: 'player', id: opp } }], until: 'main2' });
    expect(status(g, opp)).toBe('playing');
  });
});
