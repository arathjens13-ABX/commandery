// Hardening batch 47: BecomesTargetOnce, Effect-granted triggers, Activator, CountersRemain, face-down set types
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

describe('storage-counter mana (Crucible of the Spirit Dragon)', () => {
  it('choose X, remove that many counters, and spend the mana on a Dragon', () => {
    const { game, me } = setup(['Crucible of the Spirit Dragon'], ['Shivan Dragon'], []);
    const cr = game.g.s.battlefield[0];
    objOf(game, cr).counters['STORAGE'] = 6;
    game.refreshPending();
    act(game, (a) => /Add X mana/.test(a.label), (d) => {
      if (d.kind === 'chooseNumber') return { kind: 'number', value: 6 } as never;
      if (d.kind === 'chooseOption') return { kind: 'options', ids: [d.options.find((o: { label: string }) => o.label === '{R}{R}{R}{R}{R}{R}')!.id] } as never;
      return undefined as never;
    });
    expect(objOf(game, cr).counters['STORAGE'] ?? 0).toBe(0);
    expect(game.g.player(me).mana.R).toBe(6);
    castName(game, 'Shivan Dragon');
    expect(game.g.s.battlefield.some((id) => nameOf(game, id) === 'Shivan Dragon')).toBe(true);
    expect(game.g.player(me).mana.R).toBe(0);
  });

  it('auto pay spends storage counters on a Dragon (X and colours worked out)', () => {
    const { game, me } = setup(['Crucible of the Spirit Dragon', 'Mountain', 'Mountain'], ['Shivan Dragon'], []);
    const cr = find(game, 'Crucible of the Spirit Dragon');
    objOf(game, cr).counters['STORAGE'] = 4;
    game.refreshPending();
    expect(actions(game).some((a) => a.type === 'cast')).toBe(true); // castable thanks to the counters
    castName(game, 'Shivan Dragon');
    expect(game.g.s.battlefield.some((id) => nameOf(game, id) === 'Shivan Dragon')).toBe(true);
    expect(objOf(game, cr).counters['STORAGE'] ?? 0).toBe(0);
    expect(objOf(game, cr).tapped).toBe(true);
    expect(game.g.player(me).mana).toEqual({ W: 0, U: 0, B: 0, R: 0, G: 0, C: 0 });
  });
  it('removes only the counters needed', () => {
    const { game } = setup(['Crucible of the Spirit Dragon', 'Mountain', 'Mountain', 'Mountain', 'Mountain'], ['Shivan Dragon'], []);
    const cr = find(game, 'Crucible of the Spirit Dragon');
    objOf(game, cr).counters['STORAGE'] = 5;
    game.refreshPending();
    castName(game, 'Shivan Dragon');
    expect(game.g.s.battlefield.some((id) => nameOf(game, id) === 'Shivan Dragon')).toBe(true);
    const left = objOf(game, cr).counters['STORAGE'] ?? 0;
    expect(left).toBeGreaterThanOrEqual(0);
    expect(left).toBeLessThan(5);
    // 6 mana from 4 Mountains + storage: at least 2 counters removed, and the mountains + storage paid exactly 6
    const tappedMountains = named(game, game.g.s.activePlayer as PlayerId, 'Mountain').filter((id) => objOf(game, id as ObjectId).tapped).length;
    expect(tappedMountains + (5 - left)).toBe(6);
  });
  it('Dragon-only storage mana is not offered for other spells', () => {
    const { game } = setup(['Crucible of the Spirit Dragon', 'Mountain'], ['Hill Giant'], []);
    const cr = find(game, 'Crucible of the Spirit Dragon');
    objOf(game, cr).counters['STORAGE'] = 4;
    game.refreshPending();
    // Hill Giant costs {3}{R}: Mountain + Crucible's {C} is only 2 mana, and the storage mana can't be used
    expect(actions(game).some((a) => a.type === 'cast')).toBe(false);
  });
  it('unrestricted storage land pays for anything (Mercadian Bazaar)', () => {
    const { game } = setup(['Mercadian Bazaar', 'Mountain'], ['Hill Giant'], []);
    const bz = find(game, 'Mercadian Bazaar');
    objOf(game, bz).counters['STORAGE'] = 3;
    game.refreshPending();
    castName(game, 'Hill Giant');
    expect(game.g.s.battlefield.some((id) => nameOf(game, id) === 'Hill Giant')).toBe(true);
    expect(objOf(game, bz).counters['STORAGE'] ?? 0).toBe(0);
  });
  it('the pay box lists storage as one entry with units, and manual taps of it work', () => {
    const { game, me } = setup(['Crucible of the Spirit Dragon', 'Mountain', 'Mountain'], ['Shivan Dragon'], []);
    const cr = find(game, 'Crucible of the Spirit Dragon');
    objOf(game, cr).counters['STORAGE'] = 4;
    game.refreshPending();
    const d0 = pend(game).decision;
    if (d0.kind !== 'priority') throw new Error('no priority');
    respond(game, { kind: 'action', actionId: d0.actions.find((a) => a.type === 'cast')!.id });
    let checked = false;
    drive(game, (p, gm) => {
      const st = gm.g.s;
      if (p.decision.kind === 'priority' && st.stack.length === 0 && st.pending.length === 0) return 'stop';
      if (p.decision.kind === 'payMana') {
        const d = p.decision;
        const store = d.sources.filter((sc) => sc.id === cr && (sc as { units?: number }).units);
        expect(store.length).toBe(1);
        expect((store[0] as { units?: number }).units).toBe(4);
        expect(store[0].options.map((o) => o.join(''))).toEqual(['W', 'U', 'B', 'R', 'G']);
        const mts = d.sources.filter((sc) => sc.id !== cr && sc.options.some((o) => o[0] === 'R'));
        const g4 = store[0].options.findIndex((o) => o[0] === 'G');
        checked = true;
        return { kind: 'payMana', auto: false, tap: [...mts.map((m) => ({ id: m.id, ability: m.ability, option: 0 })), ...[0, 1, 2, 3].map(() => ({ id: cr, ability: store[0].ability, option: g4 }))], usePool: {}, phyrexianLife: 0 };
      }
      if (p.decision.kind === 'priority') return undefined;
      return botRespond(gm, p.player as PlayerId);
    });
    expect(checked).toBe(true);
    expect(game.g.s.battlefield.some((id) => nameOf(game, id) === 'Shivan Dragon')).toBe(true);
    expect(objOf(game, cr).counters['STORAGE'] ?? 0).toBe(0);
    expect(game.g.player(me).mana.G).toBe(0);
  });
});

describe('end-of-turn storage nudge', () => {
  // everyone just passes priority (bots would use the land themselves); other decisions: `answer`, else the bot's answer
  const toNextTurn = (game: GameImpl, me: PlayerId, answer?: Answer) => drive(game, (p, gm) => {
    if (p.decision.kind === 'priority') return gm.g.s.activePlayer !== me && gm.g.s.step === 'main1' ? 'stop' : undefined;
    const r = answer?.(p.decision, gm);
    if (r) return r as never;
    if (p.decision.kind === 'declareAttackers') return { kind: 'attackers', attacks: [] };
    return botRespond(gm, p.player as PlayerId) as never;
  });
  it('offers the next player to store a counter at the end step, paying {1} with auto pay', () => {
    const { game, me, opp } = setup([], [], ['Crucible of the Spirit Dragon', 'Forest', 'Mountain']);
    const cr = find(game, 'Crucible of the Spirit Dragon', opp);
    const asked: string[] = [];
    toNextTurn(game, me, (d) => {
      if (d.kind === 'chooseOption' && d.purpose === 'storeCounter') { asked.push(d.prompt); return { kind: 'options', ids: ['store'] }; }
      return undefined;
    });
    expect(asked.length).toBe(1);
    expect(asked[0]).toMatch(/storage counter on Crucible of the Spirit Dragon\? \(0 → 1/);
    expect(objOf(game, cr).counters['STORAGE']).toBe(1);
    expect(logHas(game, /stores a storage counter/)).toBe(true);
  });
  it('"Not now" leaves it alone, and it is not asked again that turn', () => {
    const { game, me, opp } = setup([], [], ['Crucible of the Spirit Dragon', 'Forest']);
    const cr = find(game, 'Crucible of the Spirit Dragon', opp);
    let n = 0;
    toNextTurn(game, me, (d) => (d.kind === 'chooseOption' && d.purpose === 'storeCounter' ? (n++, { kind: 'options', ids: ['skip'] }) : undefined));
    expect(n).toBe(1);
    expect(objOf(game, cr).counters['STORAGE'] ?? 0).toBe(0);
  });
  it('autoStore names store without asking; storeNudge false turns it off', () => {
    const { game, me, opp } = setup([], [], ['Crucible of the Spirit Dragon', 'Forest']);
    const cr = find(game, 'Crucible of the Spirit Dragon', opp);
    game.g.player(opp).stops.autoStore = ['crucible of the spirit dragon'];
    let n = 0;
    toNextTurn(game, me, (d) => (d.kind === 'chooseOption' && d.purpose === 'storeCounter' ? (n++, { kind: 'options', ids: ['skip'] }) : undefined));
    expect(n).toBe(0);
    expect(objOf(game, cr).counters['STORAGE']).toBe(1);
    const t2 = setup([], [], ['Crucible of the Spirit Dragon', 'Forest']);
    t2.game.g.player(t2.opp).stops.storeNudge = false;
    let m = 0;
    toNextTurn(t2.game, t2.me, (d) => (d.kind === 'chooseOption' && d.purpose === 'storeCounter' ? (m++, undefined) : undefined));
    expect(m).toBe(0);
  });
  it('no offer when the cost cannot be paid', () => {
    const { game, me } = setup([], [], ['Crucible of the Spirit Dragon']);
    let n = 0;
    toNextTurn(game, me, (d) => (d.kind === 'chooseOption' && d.purpose === 'storeCounter' ? (n++, undefined) : undefined));
    expect(n).toBe(0);
  });
  it('free storage lands (Mercadian Bazaar: {T}) are offered too', () => {
    const { game, me, opp } = setup([], [], ['Mercadian Bazaar']);
    const bz = find(game, 'Mercadian Bazaar', opp);
    toNextTurn(game, me, (d) => (d.kind === 'chooseOption' && d.purpose === 'storeCounter' ? { kind: 'options', ids: ['store'] } : undefined));
    expect(objOf(game, bz).counters['STORAGE']).toBe(1);
  });
});
