// Hardening pass batch 20: cards that use X (ETB X, X/X tokens, divided damage, ravenous, harmonize, suspend X, miracle).
import { describe, it, expect } from 'vitest';
import type { PlayerId, ObjectId } from '@commandery/shared';
import type { GameImpl } from '../src/game.js';
import { botRespond } from '../src/bot.js';
import { chars } from '../src/characteristics.js';
import { createCardObject } from '../src/ops.js';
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
import { ctxForSource, evalNum } from '../src/values.js';
const myMain = (game: GameImpl, me: PlayerId, turnsLater: number) => {
  const t = game.g.s.turn;
  playUntil(game, (gm) => gm.g.s.turn > t + turnsLater - 1 && gm.g.s.activePlayer === me && gm.g.s.step === 'main1' && gm.g.s.stack.length === 0);
};
void myMain; void ctxForSource; void evalNum;

import { goaders, canBlock } from '../src/combat.js';
const logText = (game: GameImpl) => game.g.s.log.map((l) => String((l as { text?: string }).text ?? l));
const mine = (game: GameImpl, me: PlayerId, name: string) => game.g.s.battlefield.filter((id) => game.g.s.objects[id].controller === me && nameOf(game, id) === name);
import { canAttackAtAll } from '../src/combat.js';
import { dealDamage } from '../src/ops.js';
const xIs = (n: number): Answer => (d) => (d.kind === 'chooseNumber' && d.purpose === 'x' ? { kind: 'number', value: n } : undefined);
const tokens = (game: GameImpl, pid: PlayerId) => game.g.s.battlefield.filter((id) => game.g.s.objects[id].isToken && game.g.s.objects[id].controller === pid);
void both; void pickOpt; void createCardObject; void goaders; void canBlock;

describe('batch 20: X cards', () => {
  it('Gadwick, the Wizened: the enters trigger draws the X paid', () => {
    const { game, me } = setup([], ['Gadwick, the Wizened']);
    addMana(game, me, { U: 3, C: 3 }); game.refreshPending();
    const h0 = game.g.s.lists[me].hand.length;
    castName(game, 'Gadwick, the Wizened', xIs(3));
    expect(game.g.manualReasons).toEqual([]);
    expect(game.g.s.lists[me].hand.length).toBe(h0 - 1 + 3);
  });

  it('Hydra Broodmaster: monstrosity X makes X X/X Hydras', () => {
    const { game, me } = setup(['Hydra Broodmaster'], []);
    addMana(game, me, { G: 1, C: 6 }); game.refreshPending();
    act(game, (a) => a.type === 'activate' && a.card === find(game, 'Hydra Broodmaster', me), xIs(3));
    expect(game.g.manualReasons).toEqual([]);
    const toks = tokens(game, me);
    expect(toks.length).toBe(3);
    expect(chars(game.g, game.g.s.objects[toks[0]]).power).toBe(3);
  });

  it('Forked Bolt: damage divided between two targets', () => {
    const { game, me, opp } = setup([], ['Forked Bolt'], ['Llanowar Elves', 'Grizzly Bears']);
    const elves = find(game, 'Llanowar Elves', opp); const bears = find(game, 'Grizzly Bears', opp);
    addMana(game, me, { R: 1 }); game.refreshPending();
    castName(game, 'Forked Bolt', (d) => {
      if (d.kind === 'chooseTargets') {
        const out: Record<string, { kind: 'object' | 'player'; id: string }[]> = {};
        for (const sp of d.specs) out[sp.id] = sp.legal.filter((t) => t.id === elves || t.id === bears);
        return { kind: 'targets', targets: out };
      }
      return undefined;
    });
    expect(game.g.manualReasons).toEqual([]);
    expect(mine(game, opp, 'Llanowar Elves').length).toBe(0);
    expect(game.g.s.objects[bears].damage).toBe(1);
  });

  it('Disintegrate exiles the creature instead of letting it die', () => {
    const { game, me, opp } = setup([], ['Disintegrate'], ['Grizzly Bears']);
    addMana(game, me, { R: 1, C: 3 }); game.refreshPending();
    castName(game, 'Disintegrate', both(xIs(3), targetIs({ kind: 'object', id: find(game, 'Grizzly Bears', opp) })));
    expect(game.g.manualReasons).toEqual([]);
    expect(namesIn(game, 'exile', opp)).toContain('Grizzly Bears');
    expect(namesIn(game, 'graveyard', opp)).not.toContain('Grizzly Bears');
  });

  it('Hormagaunt Horde: ravenous X=5 enters with 5 counters and draws', () => {
    const { game, me } = setup([], ['Hormagaunt Horde']);
    addMana(game, me, { G: 1, C: 5 }); game.refreshPending();
    const h0 = game.g.s.lists[me].hand.length;
    castName(game, 'Hormagaunt Horde', xIs(5));
    expect(game.g.manualReasons).toEqual([]);
    const o = game.g.s.objects[find(game, 'Hormagaunt Horde', me)];
    expect(o.counters.P1P1).toBe(5);
    expect(game.g.s.lists[me].hand.length).toBe(h0 - 1 + 1);
  });

  it('Mammoth Bellow: harmonize from the graveyard, tapping a creature to pay less', () => {
    const { game, me } = setup(['Craw Wurm'], []);
    createCardObject(game.g, c('Mammoth Bellow').id, me, 'graveyard');
    addMana(game, me, { G: 1, U: 1, R: 1, C: 2 }); game.refreshPending(); // {5}{G}{U}{R} - 4 (Craw Wurm's power) = {1}{G}{U}{R}
    act(game, (a) => a.type === 'cast' && /harmonize/i.test(a.label), (d) => (d.kind === 'chooseCards' && /Harmonize/.test(d.prompt) ? { kind: 'cards', cards: [find(game, 'Craw Wurm', me)] } : undefined));
    expect(game.g.manualReasons).toEqual([]);
    expect(game.g.s.objects[find(game, 'Craw Wurm', me)].tapped).toBe(true);
    expect(tokens(game, me).length).toBe(1);
    expect(namesIn(game, 'exile', me)).toContain('Mammoth Bellow');
  });

  it('Droning Bureaucrats: creatures with mana value X can\'t attack', () => {
    const { game, me } = setup(['Droning Bureaucrats', 'Grizzly Bears', 'Hill Giant'], []);
    addMana(game, me, { C: 2 }); game.refreshPending();
    act(game, (a) => a.type === 'activate' && a.card === find(game, 'Droning Bureaucrats', me), xIs(2));
    expect(game.g.manualReasons).toEqual([]);
    expect(canAttackAtAll(game.g, game.g.s.objects[find(game, 'Grizzly Bears', me)])).toBe(false);
    expect(canAttackAtAll(game.g, game.g.s.objects[find(game, 'Hill Giant', me)])).toBe(true);
  });

  it('Protean Hydra: damage is prevented and removes counters', () => {
    const { game, me } = setup([], ['Protean Hydra']);
    addMana(game, me, { G: 1, C: 4 }); game.refreshPending();
    castName(game, 'Protean Hydra', xIs(4));
    const hy = find(game, 'Protean Hydra', me);
    expect(game.g.s.objects[hy].counters.P1P1).toBe(4);
    const gen = dealDamage(game.g, null, { kind: 'object', id: hy }, 2);
    let r = gen.next(); while (!r.done) r = gen.next(undefined as never);
    expect(game.g.s.objects[hy].damage).toBe(0);
    expect(game.g.s.objects[hy].counters.P1P1).toBe(2);
  });

  it('Aeon Chronicler: suspend X exiles it with X time counters; removing one draws', () => {
    const { game, me } = setup([], ['Aeon Chronicler']);
    addMana(game, me, { U: 1, C: 5 }); game.refreshPending();
    act(game, (a) => a.type === 'activate' && /suspend/i.test(a.label), xIs(2));
    const ex = game.g.s.lists[me].exile.map((id) => game.g.s.objects[id]).find((o) => nameOf(game, o.id) === 'Aeon Chronicler')!;
    expect(ex.counters.TIME).toBe(2);
    myMain(game, me, 2);
    expect(game.g.manualReasons).toEqual([]);
    const ex2 = game.g.s.lists[me].exile.map((id) => game.g.s.objects[id]).find((o) => nameOf(game, o.id) === 'Aeon Chronicler')!;
    expect(ex2.counters.TIME).toBe(1);
    expect(logText(game).some((l) => /draws 1 card/.test(l))).toBe(true);
  });

  it('Entreat the Angels: miracle when drawn first', () => {
    const { game, me } = setup(['Plains', 'Plains', 'Plains', 'Plains'], [], [], ['Entreat the Angels']);
    playUntil(game, (gm) => gm.g.s.turn > 2 && gm.g.s.activePlayer === me && gm.g.s.step === 'main1', undefined, (d) => {
      if (d.kind === 'chooseOption' && /Miracle|miracle/.test(d.prompt)) return { kind: 'options', ids: [d.options.find((o) => /yes/i.test(o.id))?.id ?? d.options[0].id] };
      if (d.kind === 'chooseNumber' && d.purpose === 'x') return { kind: 'number', value: 2 };
      if (d.kind === 'payMana') return { kind: 'payMana', auto: true };
      return undefined;
    });
    expect(game.g.manualReasons).toEqual([]);
    expect(logText(game).some((l) => /reveals .*miracle/.test(l))).toBe(true);
    expect(tokens(game, me).length).toBe(2);
  });
});
