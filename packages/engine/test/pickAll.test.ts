// Effects that let you take several cards ask once, for all of them, and check the picks as a set (shared/pickRule.ts).
import { describe, it, expect } from 'vitest';
import { fitPicks, pickMissing, pickProblem, type Decision, type ObjectId, type PlayerId } from '@commandery/shared';
import type { GameImpl } from '../src/game.js';
import { botRespond } from '../src/bot.js';
import { defaultResponse } from '../src/defaults.js';
import { validateResponse } from '../src/validate.js';
import { createCardObject } from '../src/ops.js';
import { addMana, drive, nameOf, namesIn, pend, respond } from './helpers.js';
import { c, setup } from './boardSetup.js';

const put = (game: GameImpl, me: PlayerId, name: string, zone: 'hand' | 'graveyard') => { createCardObject(game.g, c(name).id, me, zone); game.g.touch(); };

type Pick = Extract<Decision, { kind: 'chooseCards' }>;
type Want = string[] | ((d: Pick, game: GameImpl) => ObjectId[] | undefined);

/** Cast `name` for free mana; answer my card choices with `want`, and record them. */
function cast(game: GameImpl, me: PlayerId, name: string, want: Want): Pick[] {
  put(game, me, name, 'hand');
  addMana(game, me, { W: 4, U: 4, B: 4, R: 4, G: 4, C: 8 });
  game.refreshPending();
  const d = pend(game).decision;
  if (d.kind !== 'priority') throw new Error('no priority');
  const a = d.actions.find((x) => x.type === 'cast' && nameOf(game, x.card) === name)!;
  const asked: Pick[] = [];
  respond(game, { kind: 'action', actionId: a.id });
  drive(game, (p, gm) => {
    const q = p.decision;
    if (q.kind === 'priority' && !gm.g.s.stack.length && !gm.g.s.pending.length) return 'stop';
    if (q.kind === 'priority') return undefined;
    if (q.kind === 'payMana') return { kind: 'payMana', auto: true };
    if (q.kind === 'chooseCards' && p.player === me && q.purpose !== 'additionalCost') {
      asked.push(q);
      // whatever the bot or the timeout would answer is always legal
      expect(validateResponse(gm.g, q, undefined, botRespond(gm, me))).toBeNull();
      expect(validateResponse(gm.g, q, undefined, defaultResponse(q))).toBeNull();
      const ids = typeof want === 'function' ? want(q, gm) : ids4(gm, q, want);
      if (ids) return { kind: 'cards', cards: ids };
    }
    return botRespond(gm, p.player as PlayerId);
  });
  return asked;
}
/** The candidates with these names, a different card for each. */
function ids4(game: GameImpl, d: Pick, names: string[]): ObjectId[] {
  const left = [...d.from];
  return names.map((n) => { const i = left.findIndex((id) => nameOf(game, id) === n); if (i < 0) throw new Error(`${n} is not on offer: ${d.from.map((x) => nameOf(game, x))}`); return left.splice(i, 1)[0]; });
}
const refuse = (game: GameImpl, d: Pick, names: string[]) => validateResponse(game.g, d, undefined, { kind: 'cards', cards: ids4(game, d, names) });
const mine = (game: GameImpl, me: PlayerId) => game.g.battlefieldOf(me).map((o) => nameOf(game, o.id));

describe('several cards in one go', () => {
  it('Tiamat: five Dragons with different names, one window', () => {
    const lib = ['Shivan Dragon', 'Shivan Dragon', 'Furnace Whelp', 'Dragon Whelp', 'Bogardan Hellkite', 'Steel Hellkite', 'Thunder Dragon', 'Tiamat', 'Grizzly Bears'];
    const { game, me } = setup([], [], [], lib);
    const five = ['Shivan Dragon', 'Furnace Whelp', 'Dragon Whelp', 'Bogardan Hellkite', 'Steel Hellkite'];
    const asked = cast(game, me, 'Tiamat', (d, gm) => {
      expect(d.from.map((id) => nameOf(gm, id))).not.toContain('Tiamat');
      expect(refuse(gm, d, ['Shivan Dragon', 'Shivan Dragon'])).toBe('same name');
      expect(refuse(gm, d, [...five, 'Thunder Dragon'])).toMatch(/between 0 and 5/);
      return ids4(gm, d, five);
    });
    expect(asked.map((d) => [d.min, d.max])).toEqual([[0, 5]]);
    expect(namesIn(game, 'hand', me)).toEqual(expect.arrayContaining(five));
  });

  it('Tiamat: fewer names than five lowers the limit, and taking none is fine', () => {
    const { game, me } = setup([], [], [], ['Shivan Dragon', 'Shivan Dragon', 'Furnace Whelp']);
    const asked = cast(game, me, 'Tiamat', []);
    expect(asked.length).toBe(1);
    expect(asked[0].max).toBe(2);
    expect(namesIn(game, 'hand', me)).not.toContain('Shivan Dragon');
  });

  it('Conflux: a card of each colour', () => {
    const lib = ['Serra Angel', 'Counterspell', 'Doom Blade', 'Lightning Bolt', 'Grizzly Bears', 'Shock'];
    const { game, me } = setup([], [], [], lib);
    const asked = cast(game, me, 'Conflux', (d, gm) => { expect(refuse(gm, d, ['Shock', 'Lightning Bolt'])).toMatch(/one of each/); return ids4(gm, d, lib.slice(0, 5)); });
    expect(asked.length).toBe(1);
    expect(namesIn(game, 'hand', me)).toEqual(expect.arrayContaining(lib.slice(0, 5)));
  });

  it("Gaea's Balance: a land of each type, though the script searches five times", () => {
    const lib = ['Plains', 'Island', 'Mountain', 'Swamp', 'Forest', 'Forest'];
    const { game, me } = setup(['Wastes', 'Wastes', 'Wastes', 'Wastes', 'Wastes'], [], [], lib);
    const asked = cast(game, me, "Gaea's Balance", (d, gm) => { expect(refuse(gm, d, ['Forest', 'Forest'])).toMatch(/one of each/); return ids4(gm, d, lib.slice(0, 5)); });
    expect(asked.length).toBe(1);
    expect(mine(game, me)).toEqual(expect.arrayContaining(lib.slice(0, 5)));
  });

  it("Firemind's Foresight: instants of mana value 3, 2 and 1 together", () => {
    const lib = ['Dismiss', 'Cancel', 'Counterspell', 'Shock', 'Lightning Bolt'];
    const { game, me } = setup([], [], [], lib);
    const want = ['Cancel', 'Counterspell', 'Shock'];
    const asked = cast(game, me, "Firemind's Foresight", (d, gm) => { expect(refuse(gm, d, ['Shock', 'Lightning Bolt'])).toMatch(/one of each/); return ids4(gm, d, want); });
    expect(asked.length).toBe(1);
    expect(namesIn(game, 'hand', me)).toEqual(expect.arrayContaining(want));
  });

  it('Doubling Chant: one card per creature with that name', () => {
    const { game, me } = setup(['Grizzly Bears', 'Grizzly Bears', 'Hill Giant'], [], [], ['Grizzly Bears', 'Grizzly Bears', 'Grizzly Bears', 'Hill Giant']);
    const want = ['Grizzly Bears', 'Grizzly Bears', 'Hill Giant'];
    const asked = cast(game, me, 'Doubling Chant', (d, gm) => { expect(refuse(gm, d, ['Grizzly Bears', 'Grizzly Bears', 'Grizzly Bears'])).not.toBeNull(); return ids4(gm, d, want); });
    expect(asked.length).toBe(1);
    expect(mine(game, me).length).toBe(6);
  });

  it('Threats Undetected and Seasons Past: different powers, different mana values', () => {
    const a = setup([], [], [], ['Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Craw Wurm', 'Balduvian Bears']);
    const t = cast(a.game, a.me, 'Threats Undetected', (d, gm) => { expect(refuse(gm, d, ['Grizzly Bears', 'Balduvian Bears'])).toBe('same power'); return ids4(gm, d, ['Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Craw Wurm']); });
    expect(t.length).toBe(1);
    expect(['Grizzly Bears', 'Hill Giant', 'Serra Angel', 'Craw Wurm'].filter((n) => namesIn(a.game, 'hand', a.me).includes(n)).length).toBe(2);
    const b = setup([], []);
    for (const n of ['Shock', 'Lightning Bolt', 'Cancel']) put(b.game, b.me, n, 'graveyard');
    const s = cast(b.game, b.me, 'Seasons Past', (d, gm) => { expect(refuse(gm, d, ['Shock', 'Lightning Bolt'])).toBe('same mana value'); return ids4(gm, d, ['Shock', 'Cancel']); });
    expect(s.length).toBe(1);
    expect(namesIn(b.game, 'hand', b.me)).toEqual(expect.arrayContaining(['Shock', 'Cancel']));
    expect(a.game.g.manualReasons.concat(b.game.g.manualReasons)).toEqual([]);
  });

  it('Tragic Arrogance: one window per player for one permanent of each kind', () => {
    const { game, me, opp } = setup(['Grizzly Bears', 'Hill Giant', 'Sol Ring', 'Forest'], [], ['Serra Angel', 'Craw Wurm', 'Pacifism']);
    const asked = cast(game, me, 'Tragic Arrogance', (d, gm) => {
      const names = d.from.map((id) => nameOf(gm, id));
      expect(d.min).toBe(d.max);
      return ids4(gm, d, names.includes('Sol Ring') ? ['Hill Giant', 'Sol Ring'] : ['Craw Wurm', ...names.filter((n) => n === 'Pacifism')]);
    });
    expect(asked.length).toBe(2);
    expect(mine(game, me).sort()).toEqual(['Forest', 'Hill Giant', 'Sol Ring']);
    expect(mine(game, opp)).toContain('Craw Wurm');
    expect(mine(game, opp)).not.toContain('Serra Angel');
  });

  it('Global Ruin: a dual land may answer for two types, but every type needs an answer', () => {
    const { game, me } = setup(['Tundra', 'Plains', 'Island', 'Forest', 'Forest'], []);
    const asked = cast(game, me, 'Global Ruin', (d, gm) => {
      expect(refuse(gm, d, ['Tundra'])).toBe('still to choose: Forest');
      expect(refuse(gm, d, ['Plains', 'Island', 'Forest', 'Forest'])).not.toBeNull();
      return ids4(gm, d, ['Tundra', 'Forest']);
    });
    expect(asked.length).toBe(1);
    expect(mine(game, me).sort()).toEqual(['Forest', 'Tundra']);
  });

  it('Slaughter the Strong: too much power is refused, not trimmed', () => {
    const { game, me } = setup(['Grizzly Bears', 'Grizzly Bears', 'Hill Giant'], []);
    const asked = cast(game, me, 'Slaughter the Strong', (d, gm) => { expect(refuse(gm, d, ['Grizzly Bears', 'Hill Giant'])).toMatch(/over 4/); return ids4(gm, d, ['Grizzly Bears', 'Grizzly Bears']); });
    expect(asked.length).toBe(1);
    expect(mine(game, me)).toEqual(['Grizzly Bears', 'Grizzly Bears']);
  });

  it('Invoke Calamity: both spells picked at once, cast in that order', () => {
    const { game, me, opp } = setup([], []);
    for (const n of ['Divination', 'Shock', 'Lava Axe']) put(game, me, n, 'graveyard');
    const before = game.g.player(opp).life;
    const asked = cast(game, me, 'Invoke Calamity', (d, gm) => { expect(refuse(gm, d, ['Divination', 'Lava Axe'])).toMatch(/over 6/); return ids4(gm, d, ['Shock', 'Divination']); });
    expect(asked.length).toBe(1);
    // the last one cast resolves first
    const log = game.g.s.log.map((l) => l.text).join('\n');
    expect(log).toMatch(/draws 2 cards[\s\S]*Shock deals 2 damage/);
    expect(game.g.player(opp).life).toBe(before - 2);
  });
});

describe('pick rules', () => {
  it('one-of-each rules find an assignment when a card fits several kinds', () => {
    const rule = { text: '', slots: { labels: ['artifact', 'creature'], of: { both: [0, 1], art: [0], bear: [1] } } };
    expect(pickProblem(rule, ['both', 'art'])).toBeNull();
    expect(pickProblem(rule, ['both', 'bear'])).toBeNull();
    expect(pickProblem(rule, ['both', 'bear', 'art'])).not.toBeNull();
  });
  it('fitPicks keeps the favourites that go together, and covers every type when it has to', () => {
    const d = { text: '', distinct: { what: 'name', key: { a: 'x', b: 'x', c: 'y' } } };
    expect(fitPicks(d, ['a', 'b', 'c'], 2)).toEqual(['a', 'c']);
    const cover = { text: '', slots: { labels: ['Plains', 'Island'], cover: true, of: { t: [0, 1], p: [0], i: [1] } } };
    expect(pickMissing(cover, ['t', 'p', 'i'], fitPicks(cover, ['p', 't', 'i'], 1))).toBeNull();
  });
});
