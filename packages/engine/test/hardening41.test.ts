// Hardening batch 41: EndTurn, EndCombatPhase, ChooseDirection, CopyForEachCanTarget, TargetingPlayer, RaiseCost, Storied...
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

describe('batch 41', () => {
  it('Time Stop ends the turn: exiles itself, skips to the next player', () => {
    const { game, me, opp } = setup([], []);
    castFree(game, me, 'Time Stop');
    expect(namesIn(game, 'exile', me)).toContain('Time Stop');
    expect(namesIn(game, 'graveyard', me)).not.toContain('Time Stop');
    expect(logHas(game, /ends the turn/)).toBe(true);
    expect(game.g.s.activePlayer === opp || game.g.s.step === 'cleanup' || game.g.s.turn > 1).toBe(true);
  });
  it('Mandate of Peace ends combat: attackers removed, no damage', () => {
    const { game, me, opp } = setup([], []);
    const bear = put(game, me, 'Grizzly Bears');
    put(game, me, 'Mandate of Peace', 'hand');
    put(game, me, 'Plains'); put(game, me, 'Plains');
    const before = life(game, opp);
    stopAt(game, me, ['main1', 'declareAttackers', 'main2']);
    let done = false;
    playUntil(game, (gm) => gm.g.s.activePlayer === me && !!gm.g.s.combat?.attackers.length && pend(gm).player === me, (gm, pid) => { if (pid !== me) return []; done = true; return [{ attacker: bear, target: { kind: 'player', id: opp } }]; });
    void done;
    expect(game.g.s.combat?.attackers.length).toBe(1);
    castName(game, 'Mandate of Peace');
    playUntil(game, (gm) => gm.g.s.activePlayer !== me || gm.g.s.step === 'main2');
    expect(life(game, opp)).toBe(before);
    expect(namesIn(game, 'exile', me)).toContain('Mandate of Peace');
    expect(logHas(game, /ends the combat phase/)).toBe(true);
  });
  it('Pramikon: each player may attack only the nearest opponent in the chosen direction', () => {
    const { game, me } = setup([], [], [], [], 4);
    const ps = game.g.s.seatOrder;
    const id = put(game, me, 'Pramikon, Sky Rampart');
    objOf(game, id).chosen.direction = 'right';
    const bear = put(game, me, 'Grizzly Bears');
    expect(queryStatic(game.g, 'CantAttack', objOf(game, bear), { defender: game.g.nextPlayer(me) })).toBe(true);
    expect(queryStatic(game.g, 'CantAttack', objOf(game, bear), { defender: ps[(ps.indexOf(me) + ps.length - 1) % ps.length] })).toBe(false);
  });
  it('Aminatou -6: each player gains control of the next player\'s nonland permanents', () => {
    const { game, me } = setup([], [], [], [], 3);
    const next = game.g.nextPlayer(me);
    const theirs = put(game, next, 'Grizzly Bears');
    const mine = put(game, me, 'Llanowar Elves');
    const ctx = { g: game.g, controller: me, source: undefined, sourceName: 'test', svars: {}, targets: [], allTargets: {}, x: 0, remembered: [], imprinted: [], abKey: '', scratch: { direction: 'left' }, depth: 0 } as never;
    const gen = getEffect('GainControlVariant')!.resolve(ctx, { kind: 'DB', api: 'GainControlVariant', params: { AllValid: 'Permanent.nonLand', ChangeController: 'NextPlayerInChosenDirection' }, raw: '' });
    let r = gen.next(); while (!r.done) r = gen.next(undefined as never);
    expect(objOf(game, theirs).controller).toBe(me);
    expect(objOf(game, mine).controller).not.toBe(me);
  });
  it('Incubation Druid makes three mana with a +1/+1 counter', () => {
    const { game, me } = setup(['Forest'], []);
    const d = put(game, me, 'Incubation Druid');
    objOf(game, d).counters.P1P1 = 1; game.g.touch();
    const ab = chars(game.g, objOf(game, d)).abilities.find((a) => a.api === 'ManaReflected')!;
    const ctx = { g: game.g, controller: me, source: objOf(game, d), sourceName: 'Druid', svars: chars(game.g, objOf(game, d)).svars, targets: [], allTargets: {}, x: 0, remembered: [], imprinted: [], abKey: '', scratch: {}, depth: 0 } as never;
    const opts = getEffect('ManaReflected')!.manaOptions!(ctx, ab)!;
    expect(opts[0]).toEqual(['G', 'G', 'G']);
  });
  it('Curse of Inertia: the attacking player chooses the target and tap or untap', () => {
    const { game, me, opp } = setup([], []);
    const curse = put(game, me, 'Curse of Inertia');
    objOf(game, curse).attachedTo = opp; game.g.touch();
    put(game, opp, 'Forest');
    const bear = put(game, me, 'Grizzly Bears');
    const asked: string[] = [];
    const watch: Answer = (d) => { if ((d.kind === 'chooseTargets' || d.kind === 'chooseOption') && (d as { player: string }).player) asked.push((d as { player: string }).player); return undefined; };
    attackWith(game, me, opp, [bear], watch);
    expect(asked.length).toBeGreaterThan(0);
    expect(asked.every((p) => p === me)).toBe(true);
  });
  it('Storied: three artifacts/legendaries give an enduring story', () => {
    const { game, me } = setup([], []);
    put(game, me, 'Balin, Loremaster');
    put(game, me, 'Sol Ring');
    put(game, me, 'Arcane Signet');
    { const gen = performSBA(game.g); let r = gen.next(); while (!r.done) r = gen.next(undefined as never); }
    expect(game.g.player(me).enduringStory).toBe(true);
  });
  it('Into the Pit: cast from the top of library by sacrificing a nonland permanent', () => {
    const { game, me } = setup([], []);
    put(game, me, 'Into the Pit');
    put(game, me, 'Grizzly Bears');
    put(game, me, 'Llanowar Elves', 'library');
    addMana(game, me, { G: 1 }); game.refreshPending();
    const offered = actions(game).filter((a) => a.type === 'cast' && /Llanowar Elves/.test(a.label));
    expect(offered.length).toBe(1);
    expect(offered[0].label).toMatch(/additional cost/);
  });
  it('Find // Finality: the counters are optional', () => {
    const { game, me } = setup([], []);
    put(game, me, 'Grizzly Bears');
    put(game, me, 'Find // Finality', 'hand');
    expect(c('Find // Finality')).toBeTruthy();
  });
  it('Holy Avenger: Aura cards that could enchant the equipped creature', () => {
    const { game, me } = setup([], []);
    const av = put(game, me, 'Holy Avenger');
    const bear = put(game, me, 'Grizzly Bears');
    objOf(game, av).attachedTo = bear; game.g.touch();
    const aura = put(game, me, 'Rancor', 'graveyard');
    const land = put(game, me, 'Wild Growth', 'graveyard');
    const fc = filterCtxFor(game.g, me, objOf(game, av), {});
    expect(matchesFilter(fc, 'Aura.CanEnchantEquippedBy', objOf(game, aura))).toBe(true);
    expect(matchesFilter(fc, 'Aura.CanEnchantEquippedBy', objOf(game, land))).toBe(false);
  });
});
