// Hardening pass batch 17: untap-step Untaps triggers, ExcludeZone CDAs (Grist), d20 dragons.
import { describe, it, expect } from 'vitest';
import type { PlayerId, ObjectId } from '@commandery/shared';
import type { GameImpl } from '../src/game.js';
import { botRespond } from '../src/bot.js';
import { chars } from '../src/characteristics.js';
import { createCardObject } from '../src/ops.js';
import { pend, respond, drive, nameOf, namesIn } from './helpers.js';
import { setup, c } from './boardSetup.js';
const find = (game: GameImpl, name: string, pid?: PlayerId) => game.g.s.battlefield.find((id) => game.g.s.objects[id].cardId === c(name).id && (!pid || game.g.s.objects[id].controller === pid)) as ObjectId;
type Answer = (d: ReturnType<typeof pend>['decision'], gm: GameImpl) => unknown;
function act(game: GameImpl, pick: (a: { type: string; card?: string; label: string }) => boolean, answer?: Answer) {
  const d = pend(game).decision;
  if (d.kind !== 'priority') throw new Error('not priority');
  const a = d.actions.find((x) => pick(x as never));
  if (!a) throw new Error('no such action; have ' + d.actions.map((x) => x.label).join(' | '));
  respond(game, { kind: 'action', actionId: a.id });
  drive(game, (p, gm) => {
    const st = gm.g.s;
    if (p.decision.kind === 'priority' && st.stack.length === 0 && st.pending.length === 0) return 'stop';
    if (p.decision.kind === 'payMana') return { kind: 'payMana', auto: true };
    const r = answer?.(p.decision, gm);
    if (r) return r as never;
    if (p.decision.kind === 'priority') return undefined;
    return botRespond(gm, p.player as PlayerId);
  });
}
const castName = (game: GameImpl, name: string, answer?: Answer) => act(game, (a) => a.type === 'cast' && !!a.card && nameOf(game, a.card as ObjectId) === name, answer);
const activate = (game: GameImpl, id: ObjectId, answer?: Answer) => act(game, (a) => a.type === 'activate' && a.card === id, answer);
const targetIs = (want: { kind: 'object' | 'player'; id: string }): Answer => (d) => {
  if (d.kind !== 'chooseTargets') return undefined;
  const out: Record<string, { kind: 'object' | 'player'; id: string }[]> = {};
  for (const sp of d.specs) out[sp.id] = sp.legal.filter((t) => t.kind === want.kind && t.id === want.id).slice(0, 1);
  return { kind: 'targets', targets: out };
};
const both = (...fs: Answer[]): Answer => (d, gm) => { for (const f of fs) { const r = f(d, gm); if (r) return r; } return undefined; };
const pickOpt = (want: RegExp): Answer => (d) => {
  if (d.kind !== 'chooseOption') return undefined;
  const o = d.options.find((x) => want.test(x.label));
  return o ? { kind: 'options', ids: [o.id] } : undefined;
};
/** Play on (bots answer everything, no attacks unless `attack`) until `stop` says so. */
function playUntil(game: GameImpl, stop: (gm: GameImpl) => boolean, attack?: (gm: GameImpl, pid: PlayerId) => { attacker: ObjectId; target: { kind: 'player'; id: string } }[], answer?: Answer) {
  drive(game, (p, gm) => {
    if (p.decision.kind === 'priority' && stop(gm)) return 'stop';
    const r = answer?.(p.decision, gm);
    if (r) return r as never;
    if (p.decision.kind === 'declareAttackers') return { kind: 'attackers', attacks: attack?.(gm, p.player as PlayerId) ?? [] };
    if (p.decision.kind === 'declareBlockers') return { kind: 'blockers', blocks: [] };
    return botRespond(gm, p.player as PlayerId) as never;
  });
}

import { addMana } from './helpers.js';
import { ctxForSource, evalNum } from '../src/values.js';
const myMain = (game: GameImpl, me: PlayerId, turnsLater: number) => {
  const t = game.g.s.turn;
  playUntil(game, (gm) => gm.g.s.turn > t + turnsLater - 1 && gm.g.s.activePlayer === me && gm.g.s.step === 'main1' && gm.g.s.stack.length === 0);
};
void myMain; void ctxForSource; void evalNum;


describe('batch 17', () => {
  it('Mesmeric Orb: permanents untapping in the untap step make their controller mill', () => {
    const { game, me } = setup(['Mesmeric Orb', 'Forest', 'Forest'], []);
    for (const id of game.g.s.battlefield) if (game.g.s.objects[id].controller === me && /forest/.test(game.g.s.objects[id].cardId ?? '')) game.g.s.objects[id].tapped = true;
    game.g.touch(); game.refreshPending();
    const gy0 = game.g.s.lists[me].graveyard.length;
    myMain(game, me, 1);
    expect(game.g.manualReasons).toEqual([]);
    expect(game.g.s.lists[me].graveyard.length - gy0).toBe(2);
  });
  it('Grist, the Hunger Tide: a creature everywhere except the battlefield', () => {
    const { game, me } = setup(['Grist, the Hunger Tide'], ['Grist, the Hunger Tide']);
    const onBf = find(game, 'Grist, the Hunger Tide', me);
    expect(chars(game.g, game.g.mustObj(onBf)).types).not.toContain('creature');
    expect(chars(game.g, game.g.mustObj(onBf)).types).toContain('planeswalker');
    const inHand = game.g.s.lists[me].hand.find((id) => game.g.s.objects[id].cardId === c('Grist, the Hunger Tide').id)!;
    const ch = chars(game.g, game.g.mustObj(inHand));
    expect(ch.types).toContain('creature');
    expect(ch.subtypes).toContain('Insect');
    expect(ch.power).toBe(1);
  });
  it('Ancient Bronze Dragon: the d20 result goes on up to two target creatures automatically', () => {
    const { game, me, opp } = setup(['Ancient Bronze Dragon', 'Grizzly Bears'], []);
    const dragon = find(game, 'Ancient Bronze Dragon', me);
    const bears = find(game, 'Grizzly Bears', me);
    playUntil(game, (gm) => gm.g.s.activePlayer === me && gm.g.s.step === 'main1');
    playUntil(game, (gm) => gm.g.s.activePlayer !== me, (gm, pid) => (pid === me ? [{ attacker: dragon, target: { kind: 'player' as const, id: opp } }] : []), (d) => {
      if (d.kind !== 'chooseTargets') return undefined;
      const out: Record<string, { kind: 'object' | 'player'; id: string }[]> = {};
      for (const sp of d.specs) out[sp.id] = sp.legal.filter((t) => t.id === dragon || t.id === bears);
      return { kind: 'targets', targets: out };
    });
    expect(game.g.manualReasons).toEqual([]);
    const n = game.g.mustObj(bears).counters['P1P1'] ?? 0;
    expect(n).toBeGreaterThanOrEqual(1);
    expect(n).toBeLessThanOrEqual(20);
    expect(game.g.mustObj(dragon).counters['P1P1']).toBe(n);
  });
  it('Ancient Copper Dragon: creates Treasures equal to the d20 result', () => {
    const { game, me, opp } = setup(['Ancient Copper Dragon'], []);
    const dragon = find(game, 'Ancient Copper Dragon', me);
    playUntil(game, (gm) => gm.g.s.activePlayer === me && gm.g.s.step === 'main1');
    playUntil(game, (gm) => gm.g.s.activePlayer !== me, (gm, pid) => (pid === me ? [{ attacker: dragon, target: { kind: 'player' as const, id: opp } }] : []));
    expect(game.g.manualReasons).toEqual([]);
    // the bot then spends the Treasures (Kenrith), so read the creation off the log
    const line = game.g.s.log.map((l) => String((l as { text?: string }).text ?? l)).find((l) => /creates \d+ Treasure/.test(l));
    expect(line).toBeTruthy();
    const n = parseInt(/creates (\d+) Treasure/.exec(line!)![1], 10);
    expect(n).toBeGreaterThanOrEqual(1);
    expect(n).toBeLessThanOrEqual(20);
  });
  it('Solitude: evoke by exiling a white card, the enters trigger still happens, then it is sacrificed', () => {
    const { game, me, opp } = setup([], ['Solitude', 'Serra Angel'], ['Grizzly Bears']);
    const bears = find(game, 'Grizzly Bears', opp);
    const d = pend(game).decision;
    if (d.kind !== 'priority') throw new Error('not priority');
    const ev = d.actions.find((a) => a.type === 'cast' && /evoke/.test(a.label));
    if (!ev) throw new Error(d.actions.map((a) => a.label).join(' | '));
    act(game, (a) => a.label === ev.label, targetIs({ kind: 'object', id: bears }));
    expect(game.g.manualReasons).toEqual([]);
    expect(namesIn(game, 'exile')).toEqual(expect.arrayContaining(['Serra Angel', 'Grizzly Bears']));
    expect(namesIn(game, 'graveyard', me)).toContain('Solitude');
    expect(game.g.player(opp).life).toBe(42);
  });
  it('bots playing Boros Garrison return another land, not the Garrison', () => {
    const { game, me } = setup(['Mountain', 'Plains'], ['Boros Garrison']);
    act(game, (a) => a.type === 'playLand' && !!a.card && nameOf(game, a.card as ObjectId) === 'Boros Garrison');
    expect(namesIn(game, 'battlefield', me)).toContain('Boros Garrison');
    expect(namesIn(game, 'hand', me).filter((n) => n === 'Mountain' || n === 'Plains').length).toBe(1);
  });
  it('Journey to Eternity: when the enchanted creature dies, it returns and the Aura comes back transformed into Atzal', () => {
    const { game, me } = setup(['Grizzly Bears'], ['Journey to Eternity', 'Murder']);
    const bears = find(game, 'Grizzly Bears', me);
    addMana(game, me, { B: 4, G: 2, C: 2 }); game.refreshPending();
    castName(game, 'Journey to Eternity', targetIs({ kind: 'object', id: bears }));
    castName(game, 'Murder', targetIs({ kind: 'object', id: bears }));
    expect(game.g.manualReasons).toEqual([]);
    const bf = namesIn(game, 'battlefield', me);
    if (!bf.includes('Atzal, Cave of Eternity')) throw new Error(JSON.stringify(bf) + game.g.s.log.slice(-10).map((l) => String((l as { text?: string }).text ?? l)).join('\n'));
    expect(bf).toContain('Grizzly Bears');
  });
  it("Legion's Landing transforms when you attack with three or more creatures", () => {
    const { game, me, opp } = setup(["Legion's Landing", 'Grizzly Bears', 'Grizzly Bears', 'Grizzly Bears'], []);
    const bears = game.g.s.battlefield.filter((id) => game.g.s.objects[id].cardId === c('Grizzly Bears').id);
    playUntil(game, (gm) => gm.g.s.activePlayer === me && gm.g.s.step === 'main1');
    playUntil(game, (gm) => gm.g.s.activePlayer !== me, (gm, pid) => (pid === me ? bears.map((a) => ({ attacker: a, target: { kind: 'player' as const, id: opp } })) : []));
    expect(game.g.manualReasons).toEqual([]);
    expect(namesIn(game, 'battlefield', me)).toContain('Adanto, the First Fort');
  });
  it('Westvale Abbey transforms into Ormendahl by sacrificing five creatures', () => {
    const { game, me } = setup(['Westvale Abbey', 'Grizzly Bears', 'Grizzly Bears', 'Grizzly Bears', 'Grizzly Bears', 'Grizzly Bears'], []);
    addMana(game, me, { C: 5 }); game.refreshPending();
    const abbey = find(game, 'Westvale Abbey', me);
    act(game, (a) => a.type === 'activate' && a.card === abbey && /Ormendahl|transform/i.test(a.label));
    expect(game.g.manualReasons).toEqual([]);
    expect(namesIn(game, 'battlefield', me)).toContain('Ormendahl, Profane Prince');
    expect(namesIn(game, 'battlefield', me)).not.toContain('Grizzly Bears');
  });
  it('a modal double-faced card can be played as its land back face', () => {
    const { game, me } = setup([], ['Shatterskull Smashing']);
    act(game, (a) => a.type === 'playLand' && /Shatterskull, the Hammer Pass/.test(a.label), pickOpt(/./));
    expect(game.g.manualReasons).toEqual([]);
    expect(namesIn(game, 'battlefield', me)).toContain('Shatterskull, the Hammer Pass');
  });
  it('More Than Meets the Eye casts the converted face, and living metal makes it a creature on your turn only', () => {
    const { game, me } = setup([], ['Blitzwing, Cruel Tormentor']);
    addMana(game, me, { B: 1, C: 3 }); game.refreshPending();
    act(game, (a) => a.type === 'cast' && /converted/.test(a.label));
    expect(game.g.manualReasons).toEqual([]);
    const bw = game.g.s.battlefield.find((id) => game.g.s.objects[id].cardId === c('Blitzwing, Cruel Tormentor').id)!;
    expect(chars(game.g, game.g.mustObj(bw)).name).toBe('Blitzwing, Adaptive Assailant');
    expect(chars(game.g, game.g.mustObj(bw)).types).toContain('creature');
    playUntil(game, (gm) => gm.g.s.activePlayer !== me && gm.g.s.step === 'main1');
    expect(chars(game.g, game.g.mustObj(bw)).types).not.toContain('creature');
  });
  it('Craft: Inverted Iceberg exiles itself and an artifact from the graveyard and returns as Iceberg Titan', () => {
    const { game, me } = setup(['Inverted Iceberg'], []);
    createCardObject(game.g, c('Sol Ring').id, me, 'graveyard');
    addMana(game, me, { U: 2, C: 4 }); game.refreshPending();
    const ice = find(game, 'Inverted Iceberg', me);
    act(game, (a) => a.type === 'activate' && a.card === ice && /Craft/.test(a.label));
    expect(game.g.manualReasons).toEqual([]);
    expect(namesIn(game, 'battlefield', me)).toContain('Iceberg Titan');
    expect(namesIn(game, 'exile', me)).toContain('Sol Ring');
  });
});
