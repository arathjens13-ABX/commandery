// AGR 2026-12-13: lands with charge counters (Vivid lands, Gemstone Mine, Tendo Ice Bridge) end to end.
import { describe, it, expect } from 'vitest';
import type { PlayerId, ObjectId } from '@commandery/shared';
import type { GameImpl } from '../src/game.js';
import { botRespond } from '../src/bot.js';
import { chars } from '../src/characteristics.js';
import { createCardObject, dealDamage } from '../src/ops.js';
import { evalNum } from '../src/values.js';
import { getEffect } from '../src/registry.js';
import { buildView } from '../src/view.js';
import { performSBA } from '../src/sba.js';
import { queryStatic } from '../src/statics.js';
import { matchesFilter, filterCtxFor } from '../src/filters.js';
import { announceTargets } from '../src/targeting.js';
import { manaSources } from '../src/cast.js';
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

const counters = (game: GameImpl, id: ObjectId, k: string) => game.g.s.objects[id]?.counters[k] ?? 0;
const handCast = (game: GameImpl, me: PlayerId, name: string) => { put(game, me, name, 'hand'); castName(game, name); };

describe('Lands with charge counters', () => {
  it('Vivid Crag pays {R} from its own colour and keeps its counters', () => {
    const { game, me } = setup([], []);
    const v = put(game, me, 'Vivid Crag'); game.g.s.objects[v].counters.CHARGE = 2;
    handCast(game, me, 'Shock');
    expect(namesIn(game, 'battlefield', me)).toContain('Vivid Crag');
    expect(game.g.s.objects[v].tapped).toBe(true);
    expect(counters(game, v, 'CHARGE')).toBe(2);
  });
  it('Vivid Crag pays {G} by removing a charge counter', () => {
    const { game, me } = setup([], []);
    const v = put(game, me, 'Vivid Crag'); game.g.s.objects[v].counters.CHARGE = 2;
    handCast(game, me, 'Llanowar Elves');
    expect(game.g.s.objects[v].tapped).toBe(true);
    expect(counters(game, v, 'CHARGE')).toBe(1);
  });
  it('with no charge counters it only offers its own colour', () => {
    const { game, me } = setup([], []);
    const v = put(game, me, 'Vivid Crag');
    const srcs = manaSources(game.g, me).filter((s) => s.obj.id === v);
    expect(srcs.flatMap((s) => s.options.map((o) => o.join('')))).toEqual(['R']);
    put(game, me, 'Llanowar Elves', 'hand');
    expect(actions(game).some((a) => a.type === 'cast' && a.label.startsWith('Llanowar Elves') && (a as { affordable?: boolean }).affordable !== false)).toBe(false);
  });
  it('Gemstone Mine gives any colour three times, then is sacrificed', () => {
    const { game, me } = setup([], []);
    const m = put(game, me, 'Gemstone Mine'); game.g.s.objects[m].counters.MINING = 3;
    for (let i = 0; i < 3; i++) {
      game.g.s.objects[m].tapped = false; game.g.touch(); game.refreshPending();
      handCast(game, me, 'Llanowar Elves');
    }
    expect(namesIn(game, 'battlefield', me)).not.toContain('Gemstone Mine');
    expect(namesIn(game, 'graveyard', me)).toContain('Gemstone Mine');
  });
  it('Tendo Ice Bridge and Crystal Quarry-style lands: counter only spent for a colour', () => {
    const { game, me } = setup([], []);
    const t = put(game, me, 'Tendo Ice Bridge'); game.g.s.objects[t].counters.CHARGE = 1;
    handCast(game, me, 'Ornithopter');
    expect(counters(game, t, 'CHARGE')).toBe(1);
    game.g.s.objects[t].tapped = false; game.g.touch(); game.refreshPending();
    handCast(game, me, 'Llanowar Elves');
    expect(counters(game, t, 'CHARGE')).toBe(0);
    game.g.s.objects[t].tapped = false; game.g.touch(); game.refreshPending();
    expect(manaSources(game.g, me).filter((s) => s.obj.id === t).flatMap((s) => s.options.map((o) => o.join('')))).toEqual(['C']);
  });
});
