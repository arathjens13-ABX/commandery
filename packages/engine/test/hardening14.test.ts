// Hardening pass batch 14: Riot (also granted by Rhythm of the Wild), Myriad.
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


describe('batch 14', () => {
  it('Zhur-Taa Goblin: riot can give a +1/+1 counter', () => {
    const { game, me } = setup([], ['Zhur-Taa Goblin']);
    addMana(game, me, { R: 2, G: 2 }); game.refreshPending();
    castName(game, 'Zhur-Taa Goblin', pickOpt(/counter/));
    const gob = find(game, 'Zhur-Taa Goblin', me);
    expect(game.g.mustObj(gob).counters['P1P1']).toBe(1);
    expect(chars(game.g, game.g.mustObj(gob)).keywords).not.toContain('Haste');
  });
  it('Zhur-Taa Goblin: riot can give haste instead', () => {
    const { game, me } = setup([], ['Zhur-Taa Goblin']);
    addMana(game, me, { R: 2, G: 2 }); game.refreshPending();
    castName(game, 'Zhur-Taa Goblin', pickOpt(/Haste/));
    const gob = find(game, 'Zhur-Taa Goblin', me);
    expect(game.g.mustObj(gob).counters['P1P1'] ?? 0).toBe(0);
    expect(chars(game.g, game.g.mustObj(gob)).keywords).toContain('Haste');
    myMain(game, me, 1);
    expect(chars(game.g, game.g.mustObj(find(game, 'Zhur-Taa Goblin', me))).keywords).toContain('Haste');
  });
  it('Rhythm of the Wild: nontoken creatures you control enter with riot', () => {
    const { game, me } = setup(['Rhythm of the Wild'], ['Grizzly Bears', 'Llanowar Elves']);
    addMana(game, me, { G: 6 }); game.refreshPending();
    castName(game, 'Grizzly Bears', pickOpt(/counter/));
    const bears = find(game, 'Grizzly Bears', me);
    expect(game.g.mustObj(bears).counters['P1P1']).toBe(1);
    expect(chars(game.g, game.g.mustObj(bears)).power).toBe(3);
    castName(game, 'Llanowar Elves', pickOpt(/Haste/));
    const elves = find(game, 'Llanowar Elves', me);
    expect(chars(game.g, game.g.mustObj(elves)).keywords).toContain('Haste');
  });
  it('Battle Angels of Tyr: myriad copies attack each other opponent and are exiled at end of combat', () => {
    const { game, me, opp } = setup(['Battle Angels of Tyr'], [], [], [], 4);
    const angel = find(game, 'Battle Angels of Tyr', me);
    const tokens = () => game.g.s.battlefield.filter((id) => game.g.s.objects[id].isToken);
    playUntil(game, (gm) => gm.g.s.activePlayer === me && gm.g.s.step === 'main1');
    const others = game.g.s.seatOrder.filter((p) => p !== me);
    playUntil(game, (gm) => gm.g.s.activePlayer !== me, (gm, pid) => (pid === me ? [{ attacker: angel, target: { kind: 'player', id: opp } }] : []));
    const made = game.g.s.log.filter((l) => /\(myriad\)/.test(String((l as { text?: string }).text ?? l)));
    expect(made.length).toBe(2);
    expect(game.g.manualReasons).toEqual([]);
    for (const p of others) expect(game.g.player(p).life).toBe(36);
    expect(tokens().length).toBe(0);
  });
  it('Atarka, World Render: each attacking Dragon gains double strike', () => {
    const { game, me, opp } = setup(['Atarka, World Render', 'Shivan Dragon', 'Grizzly Bears'], []);
    const atarka = find(game, 'Atarka, World Render', me);
    const shivan = find(game, 'Shivan Dragon', me);
    const bears = find(game, 'Grizzly Bears', me);
    playUntil(game, (gm) => gm.g.s.activePlayer === me && gm.g.s.step === 'main1');
    const life0 = game.g.player(opp).life;
    playUntil(game, (gm) => gm.g.s.activePlayer !== me, (gm, pid) => (pid === me ? [atarka, shivan, bears].map((a) => ({ attacker: a, target: { kind: 'player' as const, id: opp } })) : []));
    if (life0 - game.g.player(opp).life !== 24) throw new Error(game.g.s.log.slice(-12).map((l) => String((l as { text?: string }).text ?? l)).join('\n'));
  });
  it('Atarka, World Render: works while Atarka itself stays home (summoning sick)', () => {
    const { game, me, opp } = setup(['Shivan Dragon'], []);
    const shivan = find(game, 'Shivan Dragon', me);
    playUntil(game, (gm) => gm.g.s.activePlayer === me && gm.g.s.step === 'main1');
    const at = createCardObject(game.g, c('Atarka, World Render').id, me, 'battlefield');
    at.ctrlTs = game.g.ts() + 5; game.g.touch(); game.refreshPending();
    const life0 = game.g.player(opp).life;
    playUntil(game, (gm) => gm.g.s.activePlayer !== me, (gm, pid) => (pid === me ? [{ attacker: shivan, target: { kind: 'player' as const, id: opp } }] : []));
    if (life0 - game.g.player(opp).life !== 10) throw new Error(game.g.s.log.slice(-12).map((l) => String((l as { text?: string }).text ?? l)).join('\n'));
  });
});
