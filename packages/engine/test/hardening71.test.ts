// Hardening batch 56: WitherDamage, SurveilNum, ability RaiseCost, Recover.
import { describe, it, expect } from 'vitest';
import type { PlayerId, ObjectId } from '@commandery/shared';
import type { GameImpl } from '../src/game.js';
import { botRespond } from '../src/bot.js';
import { chars } from '../src/characteristics.js';
import { createCardObject, dealDamage, tapObject } from '../src/ops.js';
import { evalNum } from '../src/values.js';
import { getEffect } from '../src/registry.js';
import { buildView } from '../src/view.js';
import { performSBA } from '../src/sba.js';
import { queryStatic } from '../src/statics.js';
import { matchesFilter, filterCtxFor } from '../src/filters.js';
import { announceTargets } from '../src/targeting.js';
import { goaders } from '../src/combat.js';
import { pend, respond, drive, nameOf, namesIn, stopAt } from './helpers.js';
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
const life = (game: GameImpl, pid: PlayerId) => game.g.player(pid).life;
const named = (game: GameImpl, pid: PlayerId, name: string) => game.g.s.battlefield.filter((id) => game.g.s.objects[id].controller === pid && nameOf(game, id as ObjectId) === name);
const ready = (game: GameImpl, id: ObjectId) => { game.g.s.objects[id].sick = false; game.g.touch(); game.refreshPending(); return id; };
const put = (game: GameImpl, pid: PlayerId, name: string, zone: 'battlefield' | 'hand' | 'graveyard' | 'library' = 'battlefield') => { const o = createCardObject(game.g, c(name).id, pid, zone); o.sick = false; o.ctrlTs = 0; game.g.touch(); game.refreshPending(); return o.id as ObjectId; };
const yes: Answer = (d) => d.kind === 'chooseOption' && d.options.some((o) => /^(yes|pay)$/i.test(o.id)) ? { kind: 'options', ids: [d.options.find((o) => /^(yes|pay)$/i.test(o.id))!.id] } : undefined;
/** Attack `opp` with `ids` this turn and play on until my turn ends. */
function attackWith(game: GameImpl, me: PlayerId, opp: PlayerId, ids: ObjectId[], answer?: Answer) {
  let done = false;
  playUntil(game, (gm) => gm.g.s.activePlayer !== me, (gm, pid) => { if (pid !== me || done) return []; done = true; return ids.map((a) => ({ attacker: a, target: { kind: 'player' as const, id: opp } })); }, answer);
}
const actions = (game: GameImpl) => { const d = pend(game).decision; return d.kind === 'priority' ? d.actions : []; };
const logHas = (game: GameImpl, re: RegExp) => game.g.s.log.some((l) => re.test(l.text));
const dump = (game: GameImpl, n = 20) => require('fs').writeFileSync('/tmp/ur-dbg.txt', JSON.stringify(game.g.s.log.slice(-n).map((l) => l.text), null, 1));

const castFree = (game: GameImpl, me: PlayerId, name: string, answer?: Answer) => { const id = put(game, me, name, 'hand'); void id; addMana(game, me, { W: 3, U: 3, B: 3, R: 3, G: 3, C: 6 }); game.refreshPending(); castName(game, name, answer); };
const tokens = (game: GameImpl, pid: PlayerId) => game.g.s.battlefield.filter((id) => game.g.s.objects[id].isToken && game.g.s.objects[id].controller === pid);
const objOf = (game: GameImpl, id: ObjectId) => game.g.s.objects[id];
const sba = (game: GameImpl) => { const gen = performSBA(game.g); let r = gen.next(); while (!r.done) r = gen.next(undefined as never); };
const run = (game: GameImpl, me: PlayerId, src: ObjectId | undefined, api: string, params: Record<string, string>, svars: Record<string, string> = {}) => {
  const ctx = { g: game.g, controller: me, source: src ? objOf(game, src) : undefined, sourceName: 'test', svars, targets: [], allTargets: {}, x: 0, remembered: [], imprinted: [], abKey: '', scratch: {}, depth: 0 } as never;
  const gen = getEffect(api)!.resolve(ctx, { kind: 'DB', api, params, raw: '' });
  let r = gen.next();
  while (!r.done) { const d = r.value as { kind: string; from?: string[]; options?: { id: string }[] }; r = gen.next((d.kind === 'chooseCards' ? { kind: 'cards', cards: d.from } : d.kind === 'chooseOption' ? { kind: 'options', ids: [d.options![0].id] } : undefined) as never); }
  return ctx as { remembered: string[]; scratch: Record<string, unknown> };
};
const tapObjectDirect = (game: GameImpl, id: ObjectId, untapFirst: boolean, attacker = false) => { const o = objOf(game, id); if (untapFirst || o.tapped) o.tapped = false; tapObject(game.g, o, true, { attacker }); game.g.touch(); game.refreshPending(); };
describe('Mana Drain end to end', () => {
  const drainAt = (spellName: string, cmc: number, counterTwice = false) => {
    const { game, me } = setup(['Island', 'Island', 'Island', 'Island', 'Island', 'Island', 'Island'], []);
    put(game, me, 'Mana Drain', 'hand');
    if (counterTwice) put(game, me, 'Mana Drain', 'hand');
    const spell = put(game, me, spellName, 'hand');
    addMana(game, me, { W: 5, U: counterTwice ? 4 : 2 });
    game.refreshPending();
    let drains = 0;
    const answer: Answer = (d, gm) => {
      if (d.kind === 'priority' && gm.g.s.stack.length > 0 && drains < (counterTwice ? 2 : 1)) {
        const topIsSpell = gm.g.s.stack[gm.g.s.stack.length - 1];
        const a = d.actions.find((x) => x.type === 'cast' && nameOf(gm, x.card as ObjectId) === 'Mana Drain');
        if (a && topIsSpell) { drains++; return { kind: 'action', actionId: a.id } as never; }
      }
      if (d.kind === 'chooseTargets') {
        const top = game.g.s.stack.find((i) => i.kind === 'spell' && nameOf(game, i.sourceId as ObjectId) !== 'Mana Drain');
        const out: Record<string, { kind: 'object' | 'player'; id: string }[]> = {};
        for (const sp of d.specs) out[sp.id] = sp.legal.filter((t) => t.kind === 'object' && (top ? t.id === top.sourceId || t.id === (top as { id: string }).id : true)).slice(0, 1);
        return { kind: 'targets', targets: out } as never;
      }
      return undefined;
    };
    castName(game, spellName, answer);
    return { game, me, spell, drains };
  };
  it('counters the spell (it goes to the graveyard) and later adds {C} equal to its mana value at the next main phase', () => {
    const { game, me, spell } = drainAt('Serra Angel', 5);
    expect(game.g.s.battlefield.some((id) => nameOf(game, id as ObjectId) === 'Serra Angel')).toBe(false);
    expect(game.g.s.lists[me].graveyard.some((id) => nameOf(game, id as ObjectId) === 'Serra Angel')).toBe(true);
    void spell;
    // the delayed trigger waits for the next main phase of mine; main2 this turn counts
    expect(game.g.s.delayed.length).toBeGreaterThan(0);
    let c = 0;
    { const m = game.g.player(me).mana as unknown as Record<string, number>; let v = m.C ?? 0; Object.defineProperty(m, 'C', { get: () => v, set: (x: number) => { v = x; c = Math.max(c, x); }, configurable: true, enumerable: true }); }
    // main2 priority is not always surfaced: remember the biggest colourless pool seen at any decision while my turn plays out
    playUntil(game, (gm) => { c = Math.max(c, gm.g.player(me).mana.C ?? 0); return gm.g.s.activePlayer !== me; });
    if (process.env.DBG) require('fs').writeFileSync('/tmp/drain.txt', JSON.stringify({ c, step: game.g.s.step, ap: game.g.s.activePlayer, log: game.g.s.log.map((l) => l.text) }, null, 1));
    expect(c).toBe(5);
  });
  it("countering the OPPONENT's spell on their turn adds the mana at the beginning of MY next main phase (not before, not later)", () => {
    const { game, me, opp } = setup(['Island', 'Island'], []);
    put(game, me, 'Mana Drain', 'hand');
    // run to the opponent's first main phase
    drive(game, (p, gm) => (gm.g.s.activePlayer === opp && gm.g.s.step === 'main1' && p.decision.kind === 'priority' && p.player === opp ? 'stop' : undefined));
    expect(game.g.s.activePlayer).toBe(opp);
    const angel = put(game, opp, 'Serra Angel', 'hand'); // {3}{W}{W}
    addMana(game, opp, { W: 5 });
    game.refreshPending();
    const a = actions(game).find((x) => x.type === 'cast' && x.card === angel);
    expect(a).toBeTruthy();
    respond(game, { kind: 'action', actionId: a!.id });
    let c = 0, atMyMain1 = 0, drained = false;
    { const m = game.g.player(me).mana as unknown as Record<string, number>; let v = m.C ?? 0; Object.defineProperty(m, 'C', { get: () => v, set: (x: number) => { v = x; c = Math.max(c, x); if (x > 0 && game.g.s.activePlayer === me) atMyMain1 = x; }, configurable: true, enumerable: true }); }
    drive(game, (p, gm) => {
      if (gm.g.s.activePlayer === me && gm.g.s.turn > 2) return 'stop';
      if (p.decision.kind === 'payMana') return { kind: 'payMana', auto: true } as never;
      if (p.player === me && p.decision.kind === 'priority' && gm.g.s.stack.length > 0 && !drained) {
        const md = p.decision.actions.find((x) => x.type === 'cast' && nameOf(gm, x.card as ObjectId) === 'Mana Drain');
        if (md) { drained = true; addMana(gm, me, { U: 2 }); gm.refreshPending(); return { kind: 'action', actionId: md.id } as never; }
      }
      if (p.decision.kind === 'chooseTargets') {
        const out: Record<string, { kind: 'object' | 'player'; id: string }[]> = {};
        for (const sp of p.decision.specs) out[sp.id] = sp.legal.filter((t) => t.kind === 'object' && nameOf(gm, t.id as ObjectId) === 'Serra Angel').slice(0, 1);
        return { kind: 'targets', targets: out } as never;
      }
      return undefined;
    });
    expect(drained).toBe(true);
    expect(game.g.s.battlefield.some((id) => nameOf(game, id as ObjectId) === 'Serra Angel')).toBe(false);
    expect(c).toBe(5);
    expect(atMyMain1).toBe(5);
  });
  it('Plasm Capture and Scattering Stroke: the delayed trigger carries the countered spell\'s mana value', () => {
    const { game, me } = setup(['Island', 'Island'], []);
    const spell = put(game, me, 'Serra Angel', 'hand');
    void spell;
    const gen = getEffect('DelayedTrigger')!.resolve({ g: game.g, controller: me, source: undefined, sourceName: 'Plasm Capture', svars: { AddMana: 'DB$ Mana | Produced$ C | Amount$ X', X: 'Count$TriggerRememberAmount' }, targets: [], allTargets: {}, x: 0, remembered: [], imprinted: [], abKey: '', scratch: { rememberedNumber: 5 }, depth: 0 } as never, { kind: 'DB', api: 'DelayedTrigger', params: { Mode: 'Phase', Phase: 'Main1', ValidPlayer: 'You', Execute: 'AddMana', RememberNumber: 'True' }, raw: '' });
    let r = gen.next(); while (!r.done) r = gen.next(undefined as never);
    expect(game.g.s.delayed[game.g.s.delayed.length - 1].svars.__TriggerRememberAmount).toBe('5');
  });
});
