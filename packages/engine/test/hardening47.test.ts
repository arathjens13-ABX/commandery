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
const clues = (game: GameImpl, pid: PlayerId) => game.g.s.battlefield.filter((id) => game.g.s.objects[id].controller === pid && /^Clue/.test(nameOf(game, id as ObjectId))).length;

describe('batch 47', () => {
  it('Professor Hojo: one of my creatures becoming the target of an activated ability triggers once', () => {
    const { game, me, opp } = setup(['Professor Hojo', 'Grizzly Bears'], [], ['Prodigal Sorcerer']);
    const bear = find(game, 'Grizzly Bears', me);
    const item = { id: 'x1', kind: 'activated', controller: opp, sourceId: find(game, 'Prodigal Sorcerer', opp), targets: { '': [{ kind: 'object', id: bear }] } } as never;
    announceTargets(game.g, item, false);
    expect(game.g.s.pending.filter((p) => /become the target/i.test(p.desc ?? '')).length).toBe(1);
    game.g.s.pending.length = 0;
    announceTargets(game.g, { ...(item as object), kind: 'spell' } as never, false);
    expect(game.g.s.pending.length).toBe(0);
  });
  it('Mathas: the bounty creature gains the death trigger from the effect', () => {
    const { game, me, opp } = setup(['Mathas, Fiend Seeker'], [], ['Grizzly Bears']);
    const bear = find(game, 'Grizzly Bears', opp);
    const m = find(game, 'Mathas, Fiend Seeker', me);
    const face = game.g.face(objOf(game, m));
    const ctx = { g: game.g, controller: me, source: objOf(game, m), sourceName: 'Mathas', svars: face.svars, targets: [{ kind: 'object', id: bear }], allTargets: {}, x: 0, remembered: [], imprinted: [], abKey: '', scratch: {}, depth: 0 } as never;
    const gen = getEffect('Effect')!.resolve(ctx, { kind: 'DB', api: 'Effect', params: { RememberObjects: 'Targeted', StaticAbilities: 'MathasStatic', Duration: 'Permanent' }, raw: '' });
    let r = gen.next(); while (!r.done) r = gen.next(undefined as never);
    expect(chars(game.g, objOf(game, bear)).triggers.some((t) => t.params.Execute === 'MathasPayoffDraw')).toBe(true);
  });
  it("Xantcha: an opponent may activate its ability", () => {
    const { game, me, opp } = setup([], [], ['Xantcha, Sleeper Agent']);
    const x = find(game, 'Xantcha, Sleeper Agent', opp);
    addMana(game, me, { C: 3 }); game.refreshPending();
    expect(actions(game).some((a) => a.type === 'activate' && a.card === x)).toBe(true);
  });
  it('Skullbriar keeps its counters when it dies', () => {
    const { game, me } = setup(['Skullbriar, the Walking Grave'], []);
    const s = objOf(game, find(game, 'Skullbriar, the Walking Grave'));
    s.counters.P1P1 = 3;
    run(game, me, s.id, 'Destroy', { Defined: 'Self' });
    const gy = game.g.s.lists[me].graveyard.map((id) => objOf(game, id as ObjectId)).find((o) => nameOf(game, o.id as ObjectId) === 'Skullbriar, the Walking Grave')!;
    expect(gy.counters.P1P1).toBe(3);
  });
  it('Missy-style FaceDownSetType: face down as a Forest land', () => {
    const { game, me } = setup([], []);
    const card = put(game, me, 'Grizzly Bears', 'graveyard');
    const ctx = { g: game.g, controller: me, source: undefined, sourceName: 'test', svars: {}, targets: [{ kind: 'object', id: card }], allTargets: {}, x: 0, remembered: [], imprinted: [], abKey: '', scratch: {}, depth: 0 } as never;
    const gen = getEffect('ChangeZone')!.resolve(ctx, { kind: 'DB', api: 'ChangeZone', params: { Defined: 'Targeted', Origin: 'Graveyard', Destination: 'Battlefield', FaceDown: 'True', FaceDownSetType: 'Land & Forest' }, raw: '' });
    let r = gen.next(); while (!r.done) r = gen.next(undefined as never);
    const o = objOf(game, game.g.s.battlefield.find((id) => game.g.s.objects[id].faceDown)! as ObjectId);
    const ch = chars(game.g, o);
    expect(ch.types).toEqual(['land']);
    expect(ch.subtypes).toEqual(['Forest']);
    expect(ch.power).toBeNull();
  });
});
