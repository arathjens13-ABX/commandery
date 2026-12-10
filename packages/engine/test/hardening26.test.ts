// Hardening pass batch 26: choose a source, chosen-card effects, ... .
import { describe, it, expect } from 'vitest';
import type { PlayerId, ObjectId } from '@commandery/shared';
import type { GameImpl } from '../src/game.js';
import { botRespond } from '../src/bot.js';
import { chars } from '../src/characteristics.js';
import { createCardObject } from '../src/ops.js';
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
import { canBlock } from '../src/combat.js';
const mine = (game: GameImpl, me: PlayerId, name: string) => game.g.s.battlefield.filter((id) => game.g.s.objects[id].controller === me && nameOf(game, id) === name);
const activateLabel = (game: GameImpl, id: ObjectId, re: RegExp, answer?: Answer) => act(game, (a) => a.type === 'activate' && a.card === id && re.test(a.label), answer);

describe('batch 26', () => {
  it('Circle of Protection: Red prevents the next damage from the chosen red source, once', () => {
    const { game, me } = setup(['Circle of Protection: Red', 'Prodigal Pyromancer', 'Prodigal Sorcerer'], []);
    addMana(game, me, { C: 1 }); game.refreshPending();
    const pyro = find(game, 'Prodigal Pyromancer', me);
    activate(game, find(game, 'Circle of Protection: Red', me), (d) => {
      if (d.kind !== 'chooseCards') return undefined;
      return { kind: 'cards', ids: [pyro] };
    });
    const l0 = game.g.player(me).life;
    activate(game, pyro, targetIs({ kind: 'player', id: me }));
    expect(game.g.player(me).life).toBe(l0);
    game.g.s.objects[pyro].tapped = false; game.refreshPending();
    activate(game, pyro, targetIs({ kind: 'player', id: me }));
    expect(game.g.player(me).life).toBe(l0 - 1);
  });
  it('MayLookAt: top of library shown to you (Vizier) or to everyone (Courser)', () => {
    const { game, me, opp } = setup(['Vizier of the Menagerie'], []);
    const top = game.g.s.lists[me].library.at(-1)!;
    expect(buildView(game.g, me, null).objects[top]?.name).toBeTruthy();
    expect(buildView(game.g, opp, null).objects[top]?.name).toBeFalsy();
    createCardObject(game.g, c('Courser of Kruphix').id, me, 'battlefield'); game.g.touch();
    expect(buildView(game.g, opp, null).objects[top]?.name).toBeTruthy();
  });
  it('Soulbond: Silverblade Paladin pairs with a creature that enters, both get double strike', () => {
    const { game, me } = setup(['Silverblade Paladin'], ['Grizzly Bears']);
    addMana(game, me, { G: 2 }); game.refreshPending();
    castName(game, 'Grizzly Bears', pickOpt(/^yes$/i));
    const bears = find(game, 'Grizzly Bears', me); const pal = find(game, 'Silverblade Paladin', me);
    expect(game.g.s.objects[pal].special?.pairedWith).toBe(bears);
    expect(chars(game.g, game.g.s.objects[bears]).keywords.some((k) => /double strike/i.test(k))).toBe(true);
    expect(chars(game.g, game.g.s.objects[pal]).keywords.some((k) => /double strike/i.test(k))).toBe(true);
  });
  it('Soulbond: pairing ends when the partner leaves', () => {
    const { game, me } = setup(['Silverblade Paladin', 'Grizzly Bears'], []);
    const bears = find(game, 'Grizzly Bears', me); const pal = find(game, 'Silverblade Paladin', me);
    game.g.s.objects[pal].special = { pairedWith: bears }; game.g.s.objects[bears].special = { pairedWith: pal };
    game.g.touch();
    expect(chars(game.g, game.g.s.objects[pal]).keywords.some((k) => /double strike/i.test(k))).toBe(true);
    delete game.g.s.objects[bears].special;
    game.g.touch();
    expect(chars(game.g, game.g.s.objects[pal]).keywords.some((k) => /double strike/i.test(k))).toBe(false);
  });
  it('Power-up: once only, and cheaper by its mana cost the turn it entered', () => {
    const { game, me } = setup([], ['Brave Brawler']);
    addMana(game, me, { W: 2 }); game.refreshPending();
    castName(game, 'Brave Brawler');
    const bb = find(game, 'Brave Brawler', me);
    addMana(game, me, { C: 3 }); game.refreshPending();
    activate(game, bb);
    expect(game.g.s.objects[bb].counters.P1P1).toBe(2);
    addMana(game, me, { W: 5 }); game.refreshPending();
    const d = pend(game).decision as { kind: string; actions?: { type: string; card?: string }[] };
    expect(d.actions?.some((a) => a.type === 'activate' && a.card === bb)).toBe(false);
  });
  it('Empower Jace: creates the Jace token the first time, then adds loyalty', () => {
    const { game, me } = setup(['Inspired Tethermage'], []);
    const tm = find(game, 'Inspired Tethermage', me);
    addMana(game, me, { C: 6 }); game.refreshPending();
    activate(game, tm);
    const jace = () => game.g.s.battlefield.map((id) => game.g.s.objects[id]).find((o) => o.isToken && o.controller === me && chars(game.g, o).subtypes.includes('Jace'));
    expect(jace()?.counters.LOYALTY).toBe(2);
    addMana(game, me, { C: 6 }); game.refreshPending();
    activate(game, tm);
    expect(jace()?.counters.LOYALTY).toBe(4);
    expect(game.g.s.objects[tm].counters.P1P1).toBe(2);
  });
  it('Optional additional cost: Burning Curiosity with blight 1 exiles three, without exiles two', () => {
    for (const pay of [true, false]) {
      const { game, me } = setup(['Grizzly Bears'], ['Burning Curiosity']);
      addMana(game, me, { R: 1, C: 2 }); game.refreshPending();
      const ex0 = namesIn(game, 'exile', me).length;
      castName(game, 'Burning Curiosity', pickOpt(pay ? /^yes$/i : /^no$/i));
      expect(namesIn(game, 'exile', me).length - ex0).toBe(pay ? 3 : 2);
      expect(game.g.s.objects[find(game, 'Grizzly Bears', me)].counters.M1M1 ?? 0).toBe(pay ? 1 : 0);
    }
  });
  it('Alternate additional cost: Bone Shards by discarding a card instead of sacrificing', () => {
    const { game, me, opp } = setup(['Llanowar Elves'], ['Bone Shards', 'Lightning Bolt'], ['Grizzly Bears']);
    addMana(game, me, { B: 1 }); game.refreshPending();
    let offered: string[] = [];
    castName(game, 'Bone Shards', both((d) => {
      if (d.kind !== 'chooseOption' || !/additional cost/.test(d.prompt)) return undefined;
      offered = d.options.map((o) => o.label);
      return { kind: 'options', ids: [d.options.find((o) => /Discard/.test(o.label))!.id] };
    }, targetIs({ kind: 'object', id: find(game, 'Grizzly Bears', opp) })));
    expect(offered).toEqual(['Sacrifice a creature', 'Discard a card']);
    expect(mine(game, opp, 'Grizzly Bears')).toHaveLength(0);
    expect(mine(game, me, 'Llanowar Elves')).toHaveLength(1);
    expect(namesIn(game, 'graveyard', me)).toHaveLength(2);
  });
  it('Control Magic: you control the enchanted creature, and it goes back when the aura leaves', () => {
    const { game, me, opp } = setup([], ['Control Magic'], ['Grizzly Bears']);
    addMana(game, me, { U: 2, C: 2 }); game.refreshPending();
    const bears = find(game, 'Grizzly Bears', opp);
    castName(game, 'Control Magic', targetIs({ kind: 'object', id: bears }));
    expect(game.g.s.objects[bears].controller).toBe(me);
    const cm = find(game, 'Control Magic', me);
    game.g.s.objects[cm].attachedTo = undefined;
    const it = performSBA(game.g);
    for (let r = it.next(); !r.done; r = it.next(undefined as never)) { /* no decisions expected */ }
    expect(namesIn(game, 'graveyard', me)).toContain('Control Magic');
    expect(game.g.s.objects[bears].controller).toBe(opp);
  });
});
