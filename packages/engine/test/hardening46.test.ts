// Hardening batch 46: CopyPermanent grants, non-legendary spell copies, second SVar checks, token blockers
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

describe('batch 46', () => {
  it('CopyPermanent AddTriggers/AddTypes with & (Brenard-style): the copy gets the named ability and types', () => {
    const { game, me } = setup(['Grizzly Bears'], []);
    const bear = find(game, 'Grizzly Bears');
    run(game, me, bear, 'CopyPermanent', { Defined: 'Self', SetPower: '1', SetToughness: '1', AddTypes: 'Food & Golem & Artifact & Creature', AddAbilities: 'FoodSac', AddTriggers: 'TrigLeave' }, {
      FoodSac: 'AB$ GainLife | Cost$ 2 T Sac<1/CARDNAME> | LifeAmount$ 3 | SpellDescription$ You gain 3 life.',
      TrigLeave: 'Mode$ ChangesZone | Origin$ Battlefield | Destination$ Any | ValidCard$ Card.Self | Execute$ TrigDraw | TriggerDescription$ When this leaves, draw a card.',
      TrigDraw: 'DB$ Draw',
    });
    const tok = objOf(game, game.g.s.battlefield.find((id) => game.g.s.objects[id].isToken)! as ObjectId);
    const ch = chars(game.g, tok);
    expect(ch.types).toContain('artifact');
    expect(ch.subtypes).toEqual(expect.arrayContaining(['Food', 'Golem', 'Bear']));
    expect(ch.power).toBe(1);
    expect(ch.abilities.some((a) => a.api === 'GainLife')).toBe(true);
    expect(ch.triggers.some((t) => t.params.Execute === 'TrigDraw')).toBe(true);
  });
  it('Blood Baron of Vizkopa: the bonus needs both 30+ life and an opponent at 10 or less', () => {
    const { game, me, opp } = setup(['Blood Baron of Vizkopa'], []);
    const bb = objOf(game, find(game, 'Blood Baron of Vizkopa'));
    game.g.player(me).life = 30; game.g.player(opp).life = 20; game.g.touch();
    expect(chars(game.g, bb).power).toBe(4);
    game.g.player(opp).life = 10; game.g.touch();
    expect(chars(game.g, bb).power).toBe(10);
  });
  it('Aether Snap removes every kind of counter', () => {
    const { game, me } = setup(['Grizzly Bears'], []);
    const b = objOf(game, find(game, 'Grizzly Bears'));
    b.counters = { P1P1: 2, STUN: 1 };
    run(game, me, undefined, 'RemoveCounterAll', { ValidCards: 'Permanent', AllCounterTypes: 'True' });
    expect(Object.values(b.counters).reduce((a, n) => a + n, 0)).toBe(0);
  });
  it("Angelic Arbiter: an opponent who cast a spell this turn can't attack", () => {
    const { game, me, opp } = setup(['Angelic Arbiter'], [], ['Grizzly Bears']);
    const bear = objOf(game, find(game, 'Grizzly Bears', opp));
    expect(queryStatic(game.g, 'CantAttack', bear, {})).toBe(false);
    (game.g.s.turnInfo.cast[opp] ??= []).push('x' as never); game.g.touch();
    expect(queryStatic(game.g, 'CantAttack', bear, {})).toBe(true);
    void me;
  });
  it("Brimaz: the token enters blocking the attacker", () => {
    const { game, me, opp } = setup(['Brimaz, King of Oreskos'], [], ['Grizzly Bears']);
    const bear = find(game, 'Grizzly Bears', opp);
    game.g.s.combat = { attackers: [{ id: bear, target: { kind: 'player', id: me }, defender: me, blockedBy: [], blocked: false }], attackersDeclared: true, blockersDeclared: true, blocks: {}, dealtFirstStrike: [] };
    const brimaz = find(game, 'Brimaz, King of Oreskos');
    const ctx = { g: game.g, controller: me, source: objOf(game, brimaz), sourceName: 'Brimaz', svars: {}, targets: [], allTargets: {}, x: 0, remembered: [], imprinted: [], abKey: '', scratch: {}, depth: 0, event: { type: 'AttackerBlocked', card: bear, attackers: [bear] } } as never;
    const gen = getEffect('Token')!.resolve(ctx, { kind: 'DB', api: 'Token', params: { TokenScript: 'w_1_1_cat_soldier_vigilance', TokenOwner: 'You', TokenBlocking: 'TriggeredAttacker' }, raw: '' });
    let r = gen.next(); while (!r.done) r = gen.next(undefined as never);
    expect(game.g.s.combat!.attackers[0].blockedBy.length).toBe(1);
    void opp;
  });
});
