// Hardening pass batch 10: value expressions, ChooseNumber, Populate, RearrangeTopOfLibrary, RemoveFromCombat, unless costs.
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



const ctxOf = (game: GameImpl, id: ObjectId) => ctxForSource(game.g, game.g.mustObj(id));

describe('player-property counts and other value expressions', () => {
  it('PlayerCount…$HasProperty counts the monarch, corrupted players and players dealt combat damage', () => {
    const { game, me, opp } = setup(['Grizzly Bears'], []);
    const ctx = ctxOf(game, find(game, 'Grizzly Bears'));
    expect(evalNum(ctx, 'PlayerCountPlayers$HasPropertyisMonarch')).toBe(0);
    game.g.s.monarch = opp;
    expect(evalNum(ctx, 'PlayerCountPlayers$HasPropertyisMonarch')).toBe(1);
    game.g.player(opp).poison = 3;
    expect(evalNum(ctx, 'PlayerCountOpponents$HasPropertyIsCorrupted')).toBe(1);
    expect(evalNum(ctx, 'PlayerCountOpponents$HasPropertyHasCardsInHand_Card_GE1')).toBe(game.g.s.lists[opp].hand.length >= 1 ? 1 : 0);
    expect(evalNum(ctx, 'PlayerCountRegisteredOpponents$HasPropertywasDealtCombatDamageThisTurn')).toBe(0);
    game.g.s.turnInfo.tally = { [`cdmg:${opp}`]: 2 };
    expect(evalNum(ctx, 'PlayerCountRegisteredOpponents$HasPropertywasDealtCombatDamageThisTurn')).toBe(1);
    expect(evalNum(ctx, 'PlayerCountOpponents$HasPropertywithMoreLandsThanYou')).toBe(0);
    void me;
  });
  it('Count$MaxOppDamageThisTurn (Lightning Phoenix) and Count$ValidAll (commander in the command zone)', () => {
    const { game, opp } = setup(['Grizzly Bears'], []);
    const ctx = ctxOf(game, find(game, 'Grizzly Bears'));
    expect(evalNum(ctx, 'Count$MaxOppDamageThisTurn')).toBe(0);
    game.g.s.turnInfo.damageDealtToPlayers[opp] = 4;
    expect(evalNum(ctx, 'Count$MaxOppDamageThisTurn')).toBe(4);
    // Kenrith (mana value 5) waits in the command zone
    expect(evalNum(ctx, 'Count$ValidAll Card.IsCommander+YouOwn$GreatestCardManaCost')).toBe(5);
  });
  it('Manaplasm gets +X/+X for the mana value of the spell you cast (TriggeredSpellAbility$CardManaCostLKI)', () => {
    const { game, me } = setup(['Manaplasm', 'Forest', 'Forest'], ['Grizzly Bears']);
    addMana(game, me, { G: 2 }); game.refreshPending();
    castName(game, 'Grizzly Bears');
    expect(game.g.manualReasons.length).toBe(0);
    expect(chars(game.g, game.g.mustObj(find(game, 'Manaplasm'))).power).toBe(1 + 2);
  });
});

describe('ChooseNumber, Populate, RearrangeTopOfLibrary', () => {
  it('Menacing Ogre: secret numbers revealed together; the highest loses that much life and Ogre gets two counters', () => {
    const { game, me } = setup([], ['Menacing Ogre']);
    addMana(game, me, { R: 2, C: 3 }); game.refreshPending();
    const life0 = game.g.player(me).life;
    castName(game, 'Menacing Ogre', (d, gm) => (d.kind === 'chooseNumber' && (gm.g.s.players.find((p) => p.id === me)!, true) && d.prompt.includes('secretly') && pend(gm).player === me ? { kind: 'number', value: 3 } : undefined));
    expect(game.g.manualReasons.length).toBe(0);
    expect(game.g.player(me).life).toBe(life0 - 3);
    expect(game.g.mustObj(find(game, 'Menacing Ogre')).counters.P1P1).toBe(2);
    expect(game.g.s.log.map((l) => l.text).join('\n')).toMatch(/chose 3/);
  });
  it('Populate copies a creature token you control', () => {
    const { game, me } = setup(['Forest', 'Forest', 'Forest', 'Forest', 'Forest'], ["Coursers' Accord"]);
    addMana(game, me, { G: 1, W: 1, C: 4 }); game.refreshPending();
    castName(game, "Coursers' Accord");
    expect(game.g.manualReasons.length).toBe(0);
    const centaurs = game.g.battlefieldOf(me).filter((o) => o.token && chars(game.g, o).subtypes.includes('Centaur'));
    expect(centaurs.length).toBe(2);
  });
  it('Sage Owl puts the top four back in the order you choose', () => {
    const { game, me } = setup([], ['Sage Owl'], [], ['Island', 'Grizzly Bears', 'Plains', 'Mountain']);
    addMana(game, me, { U: 1, C: 1 }); game.refreshPending();
    const top4 = game.g.s.lists[me].library.slice(-4).reverse();
    castName(game, 'Sage Owl', (d) => (d.kind === 'arrange' ? { kind: 'arrange', piles: { top: [...d.cards].reverse() } } : undefined));
    expect(game.g.manualReasons.length).toBe(0);
    expect(game.g.s.lists[me].library.slice(-4).reverse()).toEqual([...top4].reverse());
  });
});

describe('unless costs that name an SVar', () => {
  it("Thassa's Rebuff counters unless its controller pays X = your devotion to blue", () => {
    const { game, me } = setup(['Merfolk Looter'], ['Grizzly Bears', "Thassa's Rebuff"]);
    addMana(game, me, { G: 2, U: 2, C: 2 }); game.refreshPending();
    let prompt = '';
    castName(game, 'Grizzly Bears', (d, gm) => {
      if (d.kind === 'priority' && gm.g.s.stack.length === 1) {
        const a = d.actions.find((x) => x.type === 'cast' && !!x.card && nameOf(gm, x.card as ObjectId) === "Thassa's Rebuff");
        return a ? { kind: 'action', actionId: a.id } : undefined;
      }
      if (d.kind === 'chooseTargets') { const out: Record<string, unknown[]> = {}; for (const sp of d.specs) out[sp.id] = sp.legal.filter((t) => t.kind === 'object').slice(0, 1); return { kind: 'targets', targets: out }; }
      if (d.kind === 'chooseOption' && /pay/.test(d.prompt)) { prompt = d.prompt; return { kind: 'options', ids: ['no'] }; }
      return undefined;
    });
    expect(game.g.manualReasons.length).toBe(0);
    expect(prompt).toMatch(/pay 1\?/);
    expect(namesIn(game, 'graveyard', me)).toContain('Grizzly Bears');
  });
});

describe('Mana Leak asks the countered spell’s controller to pay', () => {
  it('the opponent (not the Mana Leak caster) gets the "pay 3?" prompt', () => {
    const { game, me, opp } = setup([], ['Grizzly Bears', 'Mana Leak']);
    createCardObject(game.g, c('Lightning Bolt').id, opp, 'hand');
    addMana(game, me, { G: 2, U: 2, C: 2 }); addMana(game, opp, { R: 1, C: 3 }); game.refreshPending();
    const payers: string[] = [];
    castName(game, 'Grizzly Bears', (d, gm) => {
      const who = pend(gm).player;
      if (d.kind === 'priority' && who === opp && gm.g.s.stack.length === 1) {
        const a = d.actions.find((x) => x.type === 'cast' && !!x.card && nameOf(gm, x.card as ObjectId) === 'Lightning Bolt');
        return a ? { kind: 'action', actionId: a.id } : undefined;
      }
      if (d.kind === 'priority' && who === me && gm.g.s.stack.length === 2) {
        const a = d.actions.find((x) => x.type === 'cast' && !!x.card && nameOf(gm, x.card as ObjectId) === 'Mana Leak');
        return a ? { kind: 'action', actionId: a.id } : undefined;
      }
      if (d.kind === 'chooseTargets' && who === me) {
        const bolt = gm.g.s.stack.find((i) => nameOf(gm, i.id) === 'Lightning Bolt')!.id;
        const out: Record<string, unknown[]> = {}; for (const sp of d.specs) out[sp.id] = sp.legal.filter((t) => t.id === bolt).slice(0, 1); return { kind: 'targets', targets: out };
      }
      if (d.kind === 'chooseTargets' && who === opp) {
        const out: Record<string, unknown[]> = {}; for (const sp of d.specs) out[sp.id] = sp.legal.filter((t) => t.kind === 'player' && t.id === me).slice(0, 1); return { kind: 'targets', targets: out };
      }
      if (d.kind === 'chooseOption' && /pay 3/.test(d.prompt)) { payers.push(who); return { kind: 'options', ids: ['no'] }; }
      return undefined;
    });
    expect(payers).toEqual([opp]);
    expect(namesIn(game, 'graveyard', opp)).toContain('Lightning Bolt');
  });
});
