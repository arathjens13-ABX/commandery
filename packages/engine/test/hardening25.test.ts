// Hardening pass batch 25: reveal, name a card, clash, party, exchange control, speed, ability triggers, roles, mutate.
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
import { canBlock } from '../src/combat.js';
import { legalActions } from '../src/cast.js';
const mine = (game: GameImpl, me: PlayerId, name: string) => game.g.s.battlefield.filter((id) => game.g.s.objects[id].controller === me && nameOf(game, id) === name);
const activateLabel = (game: GameImpl, id: ObjectId, re: RegExp, answer?: Answer) => act(game, (a) => a.type === 'activate' && a.card === id && re.test(a.label), answer);
void both; void pickOpt; void activate; void createCardObject; void find; void canBlock; void namesIn; void playUntil;
const yes = (re: RegExp): Answer => (d) => {
  if (d.kind !== 'chooseOption') return undefined;
  const o = d.options.find((x) => re.test(x.label));
  return o ? { kind: 'options', ids: [o.id] } : undefined;
};

describe('batch 25: reveal, names, clash, party, speed, mutate', () => {
  it('Monstrous Rage creates a Monster Role attached to the creature', () => {
    const { game, me } = setup(['Grizzly Bears'], ['Monstrous Rage']);
    const bears = mine(game, me, 'Grizzly Bears')[0];
    addMana(game, me, { R: 2 }); game.refreshPending();
    castName(game, 'Monstrous Rage', targetIs({ kind: 'object', id: bears }));
    expect(game.g.manualReasons).toEqual([]);
    const role = game.g.s.battlefield.find((id) => game.g.s.objects[id].attachedTo === bears);
    expect(role).toBeDefined();
    const ch = chars(game.g, game.g.s.objects[bears]);
    expect([ch.power, ch.toughness]).toEqual([5, 3]);
    expect(ch.keywords).toContain('Trample');
  });

  it('Burning-Tree Shaman pings a player who activates a non-mana ability', () => {
    const { game, me } = setup(['Burning-Tree Shaman', 'Aeromunculus'], []);
    const aero = mine(game, me, 'Aeromunculus')[0];
    addMana(game, me, { G: 4, U: 4, C: 4 }); game.refreshPending();
    const l0 = game.g.player(me).life;
    activate(game, aero);
    expect(game.g.manualReasons).toEqual([]);
    expect(game.g.player(me).life).toBe(l0 - 1);
  });

  it('Malakir Blood-Priest counts the party', () => {
    const { game, me, opp } = setup(['Changeling Outcast', 'Elvish Warrior'], ['Malakir Blood-Priest']);
    addMana(game, me, { B: 2 }); game.refreshPending();
    const o0 = game.g.player(opp).life;
    castName(game, 'Malakir Blood-Priest');
    expect(game.g.manualReasons).toEqual([]);
    // Blood-Priest is the Cleric, Elvish Warrior the Warrior, the changeling fills Rogue (or Wizard): a party of 3
    expect(game.g.player(opp).life).toBe(o0 - 3);
  });

  it('Weed Strangle clashes and gains life when you win', () => {
    const { game, me, opp } = setup([], ['Weed Strangle'], ['Serra Angel'], ['Craw Wurm']);
    const angel = find(game, 'Serra Angel', opp);
    addMana(game, me, { B: 2, C: 3 }); game.refreshPending();
    const l0 = game.g.player(me).life;
    castName(game, 'Weed Strangle', targetIs({ kind: 'object', id: angel }));
    expect(game.g.manualReasons).toEqual([]);
    expect(game.g.player(me).life).toBe(l0 + 4);
  });

  it('Switcheroo exchanges control of two creatures', () => {
    const { game, me, opp } = setup(['Grizzly Bears'], ['Switcheroo'], ['Serra Angel']);
    const bears = mine(game, me, 'Grizzly Bears')[0];
    const angel = find(game, 'Serra Angel', opp);
    addMana(game, me, { U: 1, C: 4 }); game.refreshPending();
    castName(game, 'Switcheroo', (d) => (d.kind === 'chooseTargets' ? { kind: 'targets', targets: Object.fromEntries(d.specs.map((sp) => [sp.id, sp.legal.filter((t) => t.id === bears || t.id === angel)])) } : undefined));
    expect(game.g.manualReasons).toEqual([]);
    expect(game.g.s.objects[angel].controller).toBe(me);
    expect(game.g.s.objects[bears].controller).toBe(opp);
  });

  it('Pithing Needle names a card and stops its activated abilities', () => {
    const { game, me } = setup(['Aeromunculus'], ['Pithing Needle']);
    const aero = mine(game, me, 'Aeromunculus')[0];
    addMana(game, me, { G: 4, U: 4, C: 4 }); game.refreshPending();
    castName(game, 'Pithing Needle', (d) => (d.kind === 'chooseOption' && /card name/.test((d as { prompt?: string }).prompt ?? '') ? { kind: 'options', ids: ['Aeromunculus'] } : undefined));
    expect(game.g.manualReasons).toEqual([]);
    const needle = mine(game, me, 'Pithing Needle')[0];
    expect(game.g.s.objects[needle].chosen.name).toBe('Aeromunculus');
    expect(legalActions(game.g, me).some((a) => a.action.type === 'activate' && a.action.card === aero)).toBe(false);
  });

  it('Speed: Start your engines gives speed 1, and damaging an opponent raises it once a turn', () => {
    const { game, me, opp } = setup(['Burnout Bashtronaut'], ['Lightning Bolt', 'Lightning Bolt']);
    addMana(game, me, { R: 2 }); game.refreshPending();
    castName(game, 'Lightning Bolt', targetIs({ kind: 'player', id: opp }));
    castName(game, 'Lightning Bolt', targetIs({ kind: 'player', id: opp }));
    expect(game.g.player(me).speed).toBe(2);
  });

  it('Mutate: Gemrazer merges on top of a creature, triggers, and both cards die together', () => {
    const { game, me, opp } = setup(['Grizzly Bears'], ['Gemrazer', 'Murder'], ['Sol Ring']);
    const bears = mine(game, me, 'Grizzly Bears')[0];
    const ring = find(game, 'Sol Ring', opp);
    addMana(game, me, { G: 4, B: 4, C: 4 }); game.refreshPending();
    act(game, (a) => a.type === 'cast' && /mutate/.test(a.label), both(targetIs({ kind: 'object', id: bears }), yes(/^Over/), targetIs({ kind: 'object', id: ring })));
    expect(game.g.manualReasons).toEqual([]);
    const ch = chars(game.g, game.g.s.objects[bears]);
    expect(ch.name).toBe('Gemrazer');
    expect([ch.power, ch.toughness]).toEqual([4, 4]);
    expect(ch.keywords).toContain('Trample');
    expect(game.g.s.objects[ring]?.zone ?? 'gone').not.toBe('battlefield');
    castName(game, 'Murder', targetIs({ kind: 'object', id: bears }));
    const gy = game.g.s.lists[me].graveyard.map((id) => nameOf(game, id));
    expect(gy).toEqual(expect.arrayContaining(['Grizzly Bears', 'Gemrazer']));
  });
});
