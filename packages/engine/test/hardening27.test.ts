// Hardening pass batch 27: damage redirection, attack costs and more.
import { describe, it, expect } from 'vitest';
import type { PlayerId, ObjectId } from '@commandery/shared';
import type { GameImpl } from '../src/game.js';
import { botRespond } from '../src/bot.js';
import { chars } from '../src/characteristics.js';
import { createCardObject, millCards } from '../src/ops.js';
import { buildView } from '../src/view.js';
import { performSBA } from '../src/sba.js';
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
import { canBlock, canAttackAtAll } from '../src/combat.js';
const mine = (game: GameImpl, me: PlayerId, name: string) => game.g.s.battlefield.filter((id) => game.g.s.objects[id].controller === me && nameOf(game, id) === name);
const activateLabel = (game: GameImpl, id: ObjectId, re: RegExp, answer?: Answer) => act(game, (a) => a.type === 'activate' && a.card === id && re.test(a.label), answer);

describe('batch 27', () => {
  it('Palisade Giant: damage to you is dealt to it instead', () => {
    const { game, me } = setup(['Palisade Giant', 'Prodigal Pyromancer'], []);
    const giant = find(game, 'Palisade Giant', me);
    const l0 = game.g.player(me).life;
    activate(game, find(game, 'Prodigal Pyromancer', me), targetIs({ kind: 'player', id: me }));
    expect(game.g.player(me).life).toBe(l0);
    expect(game.g.s.objects[giant].damage).toBe(1);
  });
  it('Watchful Naga: exert as it attacks, then draw; it stays tapped next untap', () => {
    const { game, me, opp } = setup(['Watchful Naga'], []);
    const naga = find(game, 'Watchful Naga', me);
    const lib0 = game.g.s.lists[me].library.length;
    playUntil(game, (gm) => gm.g.s.step === 'combatDamage' || gm.g.s.step === 'endCombat' || gm.g.s.activePlayer !== me,
      (gm, pid) => (pid === me && gm.g.s.objects[naga] ? [{ attacker: naga, target: { kind: 'player', id: opp } }] : []), pickOpt(/^yes$/i));
    expect(game.g.s.objects[naga].special?.exerted).toBeDefined();
    expect(game.g.s.lists[me].library.length).toBe(lib0 - 1);
  });
  it('CanAttackDefender: Bristlepack Sentry attacks only while you control a creature with power 4+', () => {
    const { game, me } = setup(['Bristlepack Sentry'], []);
    const ia = game.g.s.objects[find(game, 'Bristlepack Sentry', me)];
    expect(canAttackAtAll(game.g, ia)).toBe(false);
    createCardObject(game.g, c('Colossal Dreadmaw').id, me, 'battlefield'); game.g.touch();
    expect(canAttackAtAll(game.g, ia)).toBe(true);
  });
  it('Firebending: attack mana lasts through combat but not past it', () => {
    const { game, me, opp } = setup(['Fire Lord Azula'], []);
    const az = find(game, 'Fire Lord Azula', me);
    const seen: Record<string, number> = {};
    const log = game.g.log.bind(game.g);
    (game.g as any).log = (...a: any[]) => { const st = game.g.s; if (st.activePlayer === me) seen[st.step] = Math.max(seen[st.step] ?? 0, game.g.player(me).mana.R); return (log as any)(...a); };
    playUntil(game, (gm) => gm.g.s.activePlayer !== me, (gm, pid) => (pid === me && gm.g.s.objects[az] ? [{ attacker: az, target: { kind: 'player', id: opp } }] : []));
    expect(seen.combatDamage).toBe(2);
    expect(game.g.player(me).mana.R).toBe(0);
  });
  it('GainControl AllValid: Broadcast Takeover takes every artifact an opponent controls', () => {
    const { game, me, opp } = setup([], ['Broadcast Takeover'], ['Sol Ring', 'Mind Stone']);
    addMana(game, me, { R: 3, C: 2 }); game.refreshPending();
    castName(game, 'Broadcast Takeover');
    expect(mine(game, me, 'Sol Ring')).toHaveLength(1);
    expect(mine(game, me, 'Mind Stone')).toHaveLength(1);
    expect(mine(game, opp, 'Sol Ring')).toHaveLength(0);
  });
  it('PermanentCreature line: Mardu Outrider is a creature spell with a discard cost', () => {
    const { game, me } = setup([], ['Mardu Outrider', 'Lightning Bolt']);
    addMana(game, me, { B: 2, C: 1 }); game.refreshPending();
    castName(game, 'Mardu Outrider');
    expect(mine(game, me, 'Mardu Outrider')).toHaveLength(1);
    expect(namesIn(game, 'graveyard', me)).toHaveLength(1);
    expect(game.g.manualReasons).toEqual([]);
  });
  it('Mill replacement: Bruvac doubles opponent mills, not mine', () => {
    const { game, me, opp } = setup(['Bruvac the Grandiloquent'], []);
    const oppLib = game.g.s.lists[opp].library.length, myLib = game.g.s.lists[me].library.length;
    const run = (pid: PlayerId) => { const it = millCards(game.g, pid, 3); let r = it.next(); while (!r.done) r = it.next(); return r.value; };
    expect(run(opp)).toHaveLength(6);
    expect(run(me)).toHaveLength(3);
    expect(game.g.s.lists[opp].library.length).toBe(oppLib - 6);
    expect(game.g.s.lists[me].library.length).toBe(myLib - 3);
  });
});
