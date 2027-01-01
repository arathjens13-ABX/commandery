// Mothdust Changeling, Mirror Entity
import { describe, it, expect } from 'vitest';
import { BOT_LEVELS, type BotLevel, type PlayerId } from '@commandery/shared';
import type { GameImpl } from '../src/game.js';
import { botRespond } from '../src/bot.js';
import { createCardObject } from '../src/ops.js';
import { drive } from './helpers.js';
import { c, setup } from './boardSetup.js';

const many = (n: string, k: number) => Array.from({ length: k }, () => n);
interface Use { name: string; turn: number; step: string; active: PlayerId; power?: number }
function play(level: BotLevel, mine: string[], theirs: string[], turns = 1, hand: string[] = [], prep?: (game: GameImpl, me: PlayerId) => void) {
  const { game, me, opp } = setup(mine, [], theirs);
  for (const p of game.g.alivePlayers()) for (const id of game.g.s.lists[p.id].hand.splice(0)) delete game.g.s.objects[id];
  for (const p of [me, opp]) { game.g.s.lists[p].library.length = 0; for (let i = 0; i < 20; i++) createCardObject(game.g, c('Gigantosaurus').id, p, 'library'); }
  for (const n of hand) createCardObject(game.g, c(n).id, me, 'hand');
  prep?.(game, me);
  game.g.touch(); game.refreshPending();
  const uses: Use[] = [];
  const end = game.g.s.turn + turns;
  drive(game, (p, gm) => {
    if (gm.g.s.turn >= end) return 'stop';
    const r = botRespond(gm, p.player as PlayerId, level);
    const d = p.decision;
    if (d.kind === 'priority' && r.kind === 'action' && p.player === me) {
      const a = d.actions.find((x) => x.id === r.actionId);
      if (a?.type === 'activate') uses.push({ name: gm.g.nameOf(gm.g.s.objects[a.card]), turn: gm.g.s.turn, step: gm.g.s.step, active: gm.g.s.activePlayer as PlayerId });
    }
    return r as never;
  });
  const names = game.g.battlefieldOf(me).map((o) => game.g.nameOf(o));
  const of = (name: string) => uses.filter((u) => u.name === name);
  return { game, me, opp, uses, names, of };
}
const perTurn = (u: Use[]) => Math.max(0, ...Object.values(u.reduce<Record<number, number>>((a, x) => ({ ...a, [x.turn]: (a[x.turn] ?? 0) + 1 }), {})));

describe.each(BOT_LEVELS)('%s bot', (level) => {
  const acts = level !== 'easy'; // easy bots skip things at random
  it('gives Mothdust Changeling flying once, before its own attack', () => {
    const r = play(level, ['Mothdust Changeling', ...many('Grizzly Bears', 6), ...many('Island', 3)], ['Hill Giant'], 3, ['Island', 'Divination']);
    const u = r.of('Mothdust Changeling');
    expect(perTurn(u)).toBeLessThanOrEqual(1);
    for (const x of u) expect([x.active, x.step]).toEqual([r.me, 'main1']);
    if (acts) expect(u.length).toBeGreaterThan(0);
  });
  it('leaves Mothdust Changeling alone when it flies already or cannot attack', () => {
    expect(play(level, ['Mothdust Changeling', 'Levitation', ...many('Grizzly Bears', 3)], []).of('Mothdust Changeling')).toEqual([]);
    const sick = play(level, ['Mothdust Changeling', ...many('Grizzly Bears', 3)], [], 1, [], (g, me) => { const o = g.g.battlefieldOf(me).find((x) => g.g.nameOf(x) === 'Mothdust Changeling')!; o.ctrlTs = g.g.ts(); });
    expect(sick.of('Mothdust Changeling')).toEqual([]);
  });
  it.each(['Swiftfoot Boots', 'Lightning Greaves', 'Drudge Skeletons', 'Mutavault', "Smuggler's Copter", 'Shifting Ceratops', 'Morphling'])('uses %s without pointless repeats', (card) => {
    const r = play(level, [card, 'Craw Wurm', 'Grizzly Bears', ...many('Breeding Pool', 4), ...many('Blood Crypt', 4)], ['Hill Giant'], 2);
    const most = card === 'Morphling' ? 8 : card === 'Swiftfoot Boots' || card === 'Lightning Greaves' ? 2 : 1;
    expect(perTurn(r.of(card))).toBeLessThanOrEqual(most);
    if (acts && card !== 'Shifting Ceratops') expect(r.of(card).length).toBeGreaterThan(0);
    if (card === 'Morphling') expect(r.names).toContain('Morphling');
  });
  it('still pumps more than once', () => {
    const r = play(level, ['Shivan Dragon', ...many('Mountain', 5)], []);
    if (acts) expect(perTurn(r.of('Shivan Dragon'))).toBeGreaterThan(1);
  });
  it('never shrinks or kills its own board with Mirror Entity', () => {
    for (const lands of [0, 1, 2]) {
      const team = ['Mirror Entity', 'Craw Wurm', 'Colossal Dreadmaw', 'Grizzly Bears'];
      const r = play(level, [...team, ...many('Plains', lands)], ['Gigantosaurus'], 2, []);
      expect(r.of('Mirror Entity')).toEqual([]);
    }
    for (const n of [4, 6, 8]) expect(play(level, ['Mirror Entity', 'Craw Wurm', 'Grizzly Bears', 'Hill Giant', ...many('Plains', n)], [], 1).names).toEqual(expect.arrayContaining(['Mirror Entity', 'Craw Wurm', 'Grizzly Bears', 'Hill Giant']));
  });
  it('uses Mirror Entity for all its mana when that makes a small team bigger', () => {
    const r = play(level, ['Mirror Entity', ...many('Memnite', 4), ...many('Plains', 4)], [], 1, []);
    expect(perTurn(r.of('Mirror Entity'))).toBeLessThanOrEqual(1);
    if (acts) { expect(r.of('Mirror Entity').length).toBe(1); expect(r.game.g.player(r.opp).life).toBeLessThanOrEqual(40 - 5 * 4); }
    expect(r.names.filter((n) => n === 'Memnite').length).toBe(4);
  });
  it.each([['Crypt Rats', 'Swamp'], ['Pestilence', 'Swamp'], ['Pyrohemia', 'Mountain'], ['Chimeric Staff', 'Swamp'], ['Flowstone Hellion', 'Mountain']])('does not lose its own creatures to %s', (card, land) => {
    const team = many('Grizzly Bears', 4);
    const r = play(level, [card, ...team, ...many(land, 5)], ['Gigantosaurus'], 2);
    for (const n of new Set([card, 'Grizzly Bears'])) expect(r.names.filter((x) => x === n).length).toBe([card, ...team].filter((x) => x === n).length);
  });
  it('casts Toxic Deluge only for an X that helps', () => {
    const bad = play(level, ['Craw Wurm', 'Colossal Dreadmaw', ...many('Swamp', 4)], ['Grizzly Bears'], 1, ['Toxic Deluge']);
    expect(bad.names).toEqual(expect.arrayContaining(['Craw Wurm', 'Colossal Dreadmaw']));
    const good = play(level, ['Grizzly Bears', ...many('Swamp', 4)], ['Craw Wurm', 'Colossal Dreadmaw', 'Hill Giant'], 1, ['Toxic Deluge']);
    if (level === 'normal') expect(good.game.g.battlefieldOf(good.opp)).toEqual([]);
  });
});
