// Whose things a bot aims at, and what it does with explored cards. From AGR's game report 4 (2026-12-27): a Merfolk bot paid for
// Rogue's Passage to make an opponent's creature unblockable, moved a graft counter onto an opponent's creature, and put every
// nonland card it explored into its graveyard.
import { describe, it, expect } from 'vitest';
import { BOT_LEVELS, type BotLevel, type ObjectId, type PlayerId } from '@commandery/shared';
import type { GameImpl } from '../src/game.js';
import { botRespond } from '../src/bot.js';
import { createCardObject } from '../src/ops.js';
import { drive } from './helpers.js';
import { c, setup } from './boardSetup.js';

const FORESTS = (n: number) => Array.from({ length: n }, () => 'Forest');
const mana = (...cs: string[]) => cs.flatMap((x) => [x, x, x]);
type Said = { who: PlayerId; prompt: string; kind: string; targets: string[]; ids: string[]; step: string; active: PlayerId };

/** All seats played by bots of `level` from my main phase until `until`; returns what everybody answered. */
function watch(game: GameImpl, level: BotLevel, until: (g: GameImpl) => boolean): Said[] {
  const said: Said[] = [];
  drive(game, (p, gm) => {
    if (until(gm)) return 'stop';
    const d = p.decision;
    const r = botRespond(gm, p.player as PlayerId, level);
    const side = (t: { kind: string; id: string }) => (t.kind === 'player' ? t.id : `${gm.g.nameOf(gm.g.s.objects[t.id])}@${gm.g.s.objects[t.id].controller}`);
    said.push({ who: p.player as PlayerId, prompt: 'prompt' in d ? String(d.prompt) : '', kind: d.kind, step: gm.g.s.step, active: gm.g.s.activePlayer as PlayerId,
      targets: r.kind === 'targets' ? Object.values(r.targets).flat().map(side) : [], ids: r.kind === 'options' ? r.ids : r.kind === 'action' ? [r.actionId] : [] });
    return r as never;
  });
  return said;
}
const emptyHands = (game: GameImpl) => { for (const p of game.g.alivePlayers()) for (const id of game.g.s.lists[p.id].hand.splice(0)) delete game.g.s.objects[id]; };
function board(mine: string[], hand: string[], theirs: string[], prep?: (game: GameImpl, me: PlayerId, opp: PlayerId) => void) {
  const s = setup(mine, [], theirs);
  emptyHands(s.game);
  for (const n of hand) createCardObject(s.game.g, c(n).id, s.me, 'hand');
  prep?.(s.game, s.me, s.opp);
  s.game.g.touch(); s.game.refreshPending();
  return s;
}
const next = (n: number) => { let start: number | undefined; return (g: GameImpl) => { start ??= g.g.s.turn; return g.g.s.turn >= start + n; }; };
const tap = (game: GameImpl, who: PlayerId, name: string) => { game.g.battlefieldOf(who).find((o) => game.g.nameOf(o) === name)!.tapped = true; };

describe.each(BOT_LEVELS)('%s bot', (level) => {
  it("Rogue's Passage goes on its own attacker, before its own attack only", () => {
    const { game, me } = board([...FORESTS(5), "Rogue's Passage", 'Craw Wurm', 'Elvish Mystic'], [], ['Colossal Dreadmaw', 'Hill Giant']);
    const all = watch(game, level, next(3)).filter((x) => x.who === me && x.targets.length);
    if (level !== 'easy') expect(all.length).toBeGreaterThan(0);
    for (const x of all) { expect(x.targets[0]).toMatch(new RegExp(`@${me}$`)); expect([x.active, x.step]).toEqual([me, 'main1']); }
    if (level !== 'easy') expect(all[0].targets).toEqual([`Craw Wurm@${me}`]);
  });
  it("Rogue's Passage stays unused with nothing to attack with", () => {
    const { game, me } = board([...FORESTS(5), "Rogue's Passage"], [], ['Colossal Dreadmaw']);
    expect(watch(game, level, next(2)).filter((x) => x.who === me && x.targets.length)).toEqual([]);
  });
  it.each([['Chaos Warp', mana('Mountain')], ['Control Magic', mana('Island', 'Island')], ['Turn to Frog', mana('Island')], ['Word of Seizing', mana('Mountain', 'Mountain')]] as [string, string[]][])('%s goes on an opponent\'s permanent', (card, lands) => {
    const { game, me, opp } = board([...lands, 'Craw Wurm'], [card], ['Colossal Dreadmaw']);
    const aimed = watch(game, level, next(4)).filter((x) => x.who === me && x.targets.length);
    for (const x of aimed) expect(x.targets[0]).toMatch(new RegExp(`@${opp}$`));
    if (card === 'Control Magic' && level !== 'easy') expect(aimed.length).toBeGreaterThan(0);
  });
  it('a good Aura goes on its own creature, a bad one on an opponent\'s', () => {
    for (const [card, lands, good] of [['Rancor', mana('Forest'), true], ['Pacifism', mana('Plains'), false]] as [string, string[], boolean][]) {
      const { game, me, opp } = board([...lands, 'Craw Wurm'], [card], ['Colossal Dreadmaw']);
      for (const x of watch(game, level, next(2)).filter((q) => q.who === me && q.targets.length)) expect(x.targets[0]).toMatch(new RegExp(`@${good ? me : opp}$`));
    }
  });
  it('graft: helps its own creature, not an opponent\'s', () => {
    const counters = (game: GameImpl, who: PlayerId, name: string) => game.g.battlefieldOf(who).find((o) => game.g.nameOf(o) === name)?.counters.P1P1 ?? 0;
    for (const own of [true, false]) {
      const { game, me, opp } = board([...FORESTS(2), 'Llanowar Reborn'], [], [], (gm, m, o) => {
        gm.g.battlefieldOf(m).find((x) => gm.g.nameOf(x) === 'Llanowar Reborn')!.counters.P1P1 = 1;
        for (let i = 0; i < 2; i++) createCardObject(gm.g, c('Forest').id, own ? m : o, 'battlefield');
        createCardObject(gm.g, c('Grizzly Bears').id, own ? m : o, 'hand');
      });
      const asked = watch(game, level, (g) => g.g.battlefieldOf(own ? me : opp).some((o) => g.g.nameOf(o) === 'Grizzly Bears') && !g.g.s.stack.length && g.pending()?.decision.kind === 'priority').filter((x) => /Graft/i.test(x.prompt));
      expect(asked.length).toBeGreaterThan(0);
      expect(asked[0].ids).toEqual([own ? 'yes' : 'no']);
      expect(counters(game, own ? me : opp, 'Grizzly Bears')).toBe(own ? 1 : 0);
    }
  });
  it('explore: digs on, and keeps a good last card for its next draw', () => {
    const run = (lands: number, last: string) => {
      const { game, me } = board([...FORESTS(lands), 'Hakbal of the Surging Soul', 'Merrow Reejerey', 'Merfolk of the Pearl Trident'], [], [], (gm, m) => {
        gm.g.s.lists[m].library.length = 0;
        for (const n of ['Forest', 'Forest', last, 'Hill Giant', 'Hill Giant']) createCardObject(gm.g, c(n).id, m, 'library');
      });
      return watch(game, level, (g) => g.g.s.step === 'declareAttackers' || g.g.s.step === 'main2').filter((x) => x.who === me && /^Explore/.test(x.prompt)).map((x) => x.ids[0]);
    };
    expect(run(6, 'Craw Wurm')).toEqual(['yes', 'yes', 'no']);
    expect(run(3, 'Craw Wurm')).toEqual(['yes', 'yes', 'yes']); // short on lands
    expect(run(8, 'Arcane Signet')).toEqual(['yes', 'yes', 'yes']); // too late for more mana
  });
  it('Merrow Reejerey taps an opponent\'s untapped creature, else untaps its own things', () => {
    const run = (theirs: string[], tapped: boolean) => {
      const { game, me, opp } = board([...mana('Island'), 'Merrow Reejerey'], ['Merfolk of the Pearl Trident'], theirs, (gm, _m, o) => { if (tapped) for (const n of theirs) tap(gm, o, n); });
      const said = watch(game, level, (g) => g.g.s.step !== 'main1');
      return { target: said.find((x) => x.who === me && x.targets.length)!.targets[0], option: said.find((x) => /^Tap or untap/.test(x.prompt))!.ids[0], me, opp };
    };
    const a = run(['Hill Giant'], false);
    expect(a.target).toMatch(new RegExp(`@${a.opp}$`)); expect(a.option).toBe('tap');
    const b = run(['Hill Giant'], true);
    expect(b.target).toMatch(new RegExp(`@${b.me}$`)); expect(b.option).toBe('untap');
    if (level !== 'easy') expect(b.target).toBe(`Island@${b.me}`);
  });
});
