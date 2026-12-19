// Hardening batch 73: Amplify, Increment, Tiered, CantBlockUnless.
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

const counters = (game: GameImpl, id: ObjectId, k = 'P1P1') => game.g.s.objects[id]?.counters?.[k] ?? 0;
describe('Amplify / Increment', () => {
  it('Amplify 1: one counter per creature card in hand that shares a type', () => {
    for (const [hand, want] of [[[], 0], [['Aven Warhawk'], 1], [['Aven Warhawk', 'Serra Angel', 'Grizzly Bears'], 1], [['Aven Warhawk', 'Aven Warhawk', 'Aven Warhawk'], 3]] as const) {
      const { game, me } = setup([], []);
      for (const h of hand) put(game, me, h, 'hand');
      castFree(game, me, 'Aven Warhawk');
      expect(counters(game, find(game, 'Aven Warhawk', me))).toBe(want);
    }
  });
  it('Increment: grows only when more mana was spent than its power or toughness', () => {
    const { game, me } = setup(['Ambitious Augmenter', 'Island', 'Island', 'Island', 'Island'], ['Shock', 'Counterspell', 'Divination']);
    const aug = find(game, 'Ambitious Augmenter', me);
    // 1 mana (R) spell vs a 1/1: 1 is not greater than 1
    const lands = game.g.s.battlefield.filter((id) => nameOf(game, id as ObjectId) === 'Island') as ObjectId[];
    void lands;
    addMana(game, me, { U: 1, R: 3 }); game.refreshPending();
    castName(game, 'Shock', targetIs({ kind: 'player', id: 'p2' }));
    expect(counters(game, aug)).toBe(0);
    addMana(game, me, { U: 3 }); game.refreshPending();
    castName(game, 'Divination');
    dbg2({ aug: objOf(game, aug)?.counters, log: game.g.s.log.slice(-8).map((l) => l.text) });
    expect(counters(game, aug)).toBe(1);
  });
});
describe('CantBlockUnless', () => {
  const blockWith = (game: GameImpl, me: PlayerId, opp: PlayerId, atk: ObjectId, blk: ObjectId, pay: boolean) => {
    let blocked = false;
    playUntil(game, (gm) => gm.g.s.activePlayer !== me, (gm, pid) => (pid === me ? [{ attacker: atk, target: { kind: 'player' as const, id: opp } }] : []), (d) => {
      if (d.kind === 'declareBlockers') { blocked = true; return { kind: 'blockers', blocks: [{ blocker: blk, attacker: atk }] }; }
      if (d.kind === 'chooseOption' && d.options.some((o) => /^(yes|pay)$/i.test(o.id))) return { kind: 'options', ids: [d.options.find((o) => /^(yes|no|pay|decline)$/i.test(o.id) && (pay ? /^(yes|pay)$/i : /^(no|decline)$/i).test(o.id))!.id] };
      return undefined;
    });
    return blocked;
  };
  it('Archangel of Tithes attacking: blockers need {1}; paid blocks, unpaid does not', () => {
    for (const pay of [true, false]) {
      const { game, me, opp } = setup(['Archangel of Tithes'], [], ['Serra Angel', 'Island', 'Island']);
      const atk = find(game, 'Archangel of Tithes', me); ready(game, atk);
      const blk = find(game, 'Serra Angel', opp);
      blockWith(game, me, opp, atk, blk, pay);
      const blockedEvent = game.g.s.log.some((l) => /is blocked by/.test(l.text));
      dbg2({ pay, blockedEvent, log: game.g.s.log.slice(-12).map((l) => l.text) });
      expect(blockedEvent).toBe(pay);
    }
  });
});
const dbg2 = (o: unknown) => require('fs').appendFileSync('/tmp/t73.txt', JSON.stringify(o) + '\n');
describe('Tiered', () => {
  it("Cloud's Limit Break: Cross-Slash (free tier) kills one tapped creature; Omnislash costs more and kills all tapped", () => {
    for (const tier of ['Cross-Slash', 'Omnislash'] as const) {
      const { game, me, opp } = setup([], [], ['Serra Angel', 'Hill Giant']);
      for (const id of named(game, opp, 'Serra Angel').concat(named(game, opp, 'Hill Giant'))) objOf(game, id as ObjectId).tapped = true;
      game.g.touch();
      put(game, me, "Cloud's Limit Break", 'hand');
      addMana(game, me, tier === 'Cross-Slash' ? { W: 2 } : { W: 5, C: 5 }); game.refreshPending();
      castName(game, "Cloud's Limit Break", both(pickOpt(new RegExp(tier, 'i')), (d) => {
        if (d.kind === 'chooseTargets') { const out: Record<string, { kind: 'object'; id: string }[]> = {}; for (const sp of d.specs) out[sp.id] = sp.legal.slice(0, 1) as never; return { kind: 'targets', targets: out }; }
        return undefined;
      }));
      const left = named(game, opp, 'Serra Angel').length + named(game, opp, 'Hill Giant').length;
      dbg2({ tier, left, log: game.g.s.log.slice(-5).map((l) => l.text) });
      expect(left).toBe(tier === 'Cross-Slash' ? 1 : 0);
    }
  });
});
