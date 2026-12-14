// Hardening batch 45: SpellAbilityCast, shared keywords, Destroyed trigger, Assimilate, ControlSpell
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
const clues = (game: GameImpl, pid: PlayerId) => game.g.s.battlefield.filter((id) => game.g.s.objects[id].controller === pid && /^Clue/.test(nameOf(game, id as ObjectId))).length;

describe('batch 45', () => {
  it('Feather: casting a noncreature spell that targets only Feather triggers', () => {
    const { game, me } = setup(['Feather, Radiant Arbiter'], []);
    const f = find(game, 'Feather, Radiant Arbiter');
    castFree(game, me, 'Giant Growth', targetIs({ kind: 'object', id: f }));
    expect(logHas(game, /triggers: Whenever you cast a noncreature spell that targets/)).toBe(true);
  });
  it("Cairn Wanderer has flying only while a creature card with flying is in a graveyard", () => {
    const { game, me, opp } = setup(['Cairn Wanderer'], []);
    const cw = objOf(game, find(game, 'Cairn Wanderer'));
    expect(chars(game.g, cw).keywords).not.toContain('Flying');
    put(game, opp, 'Serra Angel', 'graveyard');
    game.g.touch();
    const kw = chars(game.g, cw).keywords;
    expect(kw).toContain('Flying');
    expect(kw).toContain('Vigilance');
    expect(kw).not.toContain('Trample');
    void me;
  });
  it('Odric: creatures you control gain the keywords among creatures you control', () => {
    const { game, me } = setup(['Odric, Lunarch Marshal', 'Serra Angel', 'Grizzly Bears'], []);
    const odric = find(game, 'Odric, Lunarch Marshal');
    run(game, me, odric, 'PumpAll', { ValidCards: 'Creature.YouCtrl', KW: 'Flying & First Strike & Vigilance & Trample', SharedKeywordsZone: 'Battlefield', SharedRestrictions: 'Creature.YouCtrl' });
    const bear = chars(game.g, objOf(game, find(game, 'Grizzly Bears'))).keywords;
    expect(bear).toContain('Flying');
    expect(bear).toContain('Vigilance');
    expect(bear).not.toContain('Trample');
  });
  it("Karmic Justice: when an opponent's spell destroys my noncreature permanent, destroy one of theirs", () => {
    const { game, me, opp } = setup(['Karmic Justice', 'Sol Ring'], [], ['Arcane Signet']);
    const ring = find(game, 'Sol Ring', me);
    const ctx = { g: game.g, controller: opp, source: undefined, sourceName: 'test', svars: {}, targets: [{ kind: 'object', id: ring }], allTargets: {}, x: 0, remembered: [], imprinted: [], abKey: '', scratch: {}, depth: 0 } as never;
    const gen = getEffect('Destroy')!.resolve(ctx, { kind: 'DB', api: 'Destroy', params: { ValidTgts: 'Artifact' }, raw: '' });
    let r = gen.next(); while (!r.done) r = gen.next(undefined as never);
    expect(objOf(game, ring)?.zone === 'battlefield').toBe(false);
    game.refreshPending();
    playUntil(game, (gm) => gm.g.s.stack.length === 0 && gm.g.s.pending.length === 0, undefined, yes);
    expect(game.g.s.battlefield.some((id) => nameOf(game, id as ObjectId) === 'Arcane Signet')).toBe(false);
  });
  it('Assimilate the Wounded: an opponent creature that died this turn comes back as a Borg artifact creature with a +1/+1 counter', () => {
    const { game, me, opp } = setup([], [], ['Grizzly Bears']);
    const bear = find(game, 'Grizzly Bears', opp);
    sba(game);
    const ctx = { g: game.g, controller: me, source: undefined, sourceName: 'test', svars: {}, targets: [{ kind: 'object', id: bear }], allTargets: {}, x: 0, remembered: [], imprinted: [], abKey: '', scratch: {}, depth: 0 } as never;
    let gen = getEffect('Destroy')!.resolve(ctx, { kind: 'DB', api: 'Destroy', params: { ValidTgts: 'Creature' }, raw: '' });
    let r = gen.next(); while (!r.done) r = gen.next(undefined as never);
    const dead = game.g.s.lists[opp].graveyard.find((id) => nameOf(game, id as ObjectId) === 'Grizzly Bears')!;
    const ctx2 = { g: game.g, controller: me, source: undefined, sourceName: 'test', svars: {}, targets: [{ kind: 'object', id: dead }], allTargets: {}, x: 0, remembered: [], imprinted: [], abKey: '', scratch: {}, depth: 0 } as never;
    gen = getEffect('Assimilate')!.resolve(ctx2, { kind: 'DB', api: 'Assimilate', params: {}, raw: '' });
    r = gen.next(); while (!r.done) r = gen.next(undefined as never);
    const back = objOf(game, find(game, 'Grizzly Bears', me));
    const ch = chars(game.g, back);
    expect(ch.types).toContain('artifact');
    expect(ch.subtypes).toContain('Borg');
    expect(ch.subtypes).not.toContain('Bear');
    expect(back.counters.P1P1).toBe(1);
  });
  it('Sudden Substitution: gaining control of a creature spell makes it enter under my control', () => {
    const { game, me, opp } = setup([], []);
    const bearId = put(game, opp, 'Grizzly Bears', 'hand');
    const bear = objOf(game, bearId);
    game.g.s.stack.push({ id: bear.id, kind: 'spell', controller: opp, sourceId: bear.id } as never);
    bear.zone = 'stack' as never;
    const ctx = { g: game.g, controller: me, source: undefined, sourceName: 'test', svars: {}, targets: [{ kind: 'object', id: bear.id }], allTargets: {}, x: 0, remembered: [], imprinted: [], abKey: '', scratch: {}, depth: 0 } as never;
    const gen = getEffect('ControlSpell')!.resolve(ctx, { kind: 'DB', api: 'ControlSpell', params: {}, raw: '' });
    let r = gen.next(); while (!r.done) r = gen.next(undefined as never);
    expect(game.g.s.stack.find((i) => i.id === bear.id)?.controller).toBe(me);
    game.g.s.stack.pop(); bear.zone = 'hand' as never;
  });
});
