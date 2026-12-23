// Hardening pass batch 21: graveyard cards (cast from graveyard, graveyard abilities, counts, costs).
import { describe, it, expect } from 'vitest';
import type { PlayerId, ObjectId } from '@commandery/shared';
import type { GameImpl } from '../src/game.js';
import { botRespond } from '../src/bot.js';
import { chars } from '../src/characteristics.js';
import { createCardObject } from '../src/ops.js';
import { pend, respond, drive, nameOf, namesIn } from './helpers.js';
import { attackTargetsFor } from '../src/combat.js';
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
import { createCardObject as mk } from '../src/ops.js';
const logText = (game: GameImpl) => game.g.s.log.map((l) => String((l as { text?: string }).text ?? l));
const mine = (game: GameImpl, me: PlayerId, name: string) => game.g.s.battlefield.filter((id) => game.g.s.objects[id].controller === me && nameOf(game, id) === name);
const toGy = (game: GameImpl, pid: PlayerId, ...names: string[]) => { const ids = names.map((n) => mk(game.g, c(n).id, pid, 'graveyard').id); game.g.touch(); game.refreshPending(); return ids; };
const castAlt = (game: GameImpl, name: string, alt: RegExp, answer?: Answer) => act(game, (a) => a.type === 'cast' && !!a.card && nameOf(game, a.card as ObjectId) === name && alt.test(a.label), answer);
const activateIn = (game: GameImpl, id: ObjectId, answer?: Answer) => act(game, (a) => a.type === 'activate' && a.card === id, answer);
const hasAction = (game: GameImpl, pred: (a: { type: string; card?: string; label: string }) => boolean) => { const d = pend(game).decision; return d.kind === 'priority' && d.actions.some((a) => pred(a as never)); };
const myMain = (game: GameImpl, me: PlayerId, turnsLater: number) => {
  const t = game.g.s.turn;
  playUntil(game, (gm) => gm.g.s.turn > t + turnsLater - 1 && gm.g.s.activePlayer === me && gm.g.s.step === 'main1' && gm.g.s.stack.length === 0);
};
void both; void pickOpt; void targetIs; void activate; void castName; void createCardObject; void logText; void myMain;

describe('batch 21: graveyard cards', () => {
  it('Uro escapes from the graveyard and stays (escaped)', () => {
    const { game, me } = setup([], [], [], ['Forest', 'Forest', 'Forest']);
    const [uro] = toGy(game, me, 'Uro, Titan of Nature\'s Wrath', 'Grizzly Bears', 'Grizzly Bears', 'Forest', 'Swamp', 'Island');
    void uro;
    addMana(game, me, { G: 2, U: 2 }); game.refreshPending();
    castAlt(game, 'Uro, Titan of Nature\'s Wrath', /escape/i);
    expect(game.g.manualReasons).toEqual([]);
    expect(mine(game, me, 'Uro, Titan of Nature\'s Wrath').length).toBe(1);
    expect(game.g.s.lists[me].graveyard.length).toBe(0);
    expect(game.g.s.lists[me].exile.length).toBe(5);
  });

  it('Raven\'s Crime: retrace by discarding a land card', () => {
    const { game, me, opp } = setup([], ['Forest']);
    toGy(game, me, 'Raven\'s Crime');
    addMana(game, me, { B: 1 }); game.refreshPending();
    const oh = game.g.s.lists[opp].hand.length;
    castAlt(game, 'Raven\'s Crime', /retrace/i, targetIs({ kind: 'player', id: opp }));
    expect(game.g.manualReasons).toEqual([]);
    expect(namesIn(game, 'graveyard', me)).toContain('Raven\'s Crime');
    expect(game.g.s.lists[me].graveyard.length).toBe(2); // plus the discarded land
    expect(game.g.s.lists[opp].hand.length).toBe(oh - 1);
  });

  it('Chemister\'s Insight: jump-start discards a card, draws two, then is exiled', () => {
    const { game, me } = setup([], ['Grizzly Bears']);
    toGy(game, me, 'Chemister\'s Insight');
    addMana(game, me, { U: 1, C: 3 }); game.refreshPending();
    const h0 = game.g.s.lists[me].hand.length;
    castAlt(game, 'Chemister\'s Insight', /jump-start/i, (d, gm) => (d.kind === 'chooseCards' && d.purpose === 'additionalCost' ? { kind: 'cards', cards: d.from.filter((id) => nameOf(gm, id as ObjectId) === 'Grizzly Bears') } : undefined));
    expect(game.g.manualReasons).toEqual([]);
    expect(game.g.s.lists[me].hand.length).toBe(h0 - 1 + 2);
    expect(namesIn(game, 'exile', me)).toContain('Chemister\'s Insight');
    expect(namesIn(game, 'graveyard', me)).toContain('Grizzly Bears');
  });

  it('Spring // Mind: the aftermath half is cast from the graveyard and exiled', () => {
    const { game, me } = setup([], []);
    toGy(game, me, 'Spring // Mind');
    addMana(game, me, { U: 2, C: 4 }); game.refreshPending();
    const h0 = game.g.s.lists[me].hand.length;
    expect(hasAction(game, (a) => a.type === 'cast' && /Spring/.test(a.label) && !/Mind/.test(a.label))).toBe(false);
    act(game, (a) => a.type === 'cast' && /^Cast Mind \(aftermath\)/.test(a.label));
    expect(game.g.manualReasons).toEqual([]);
    expect(game.g.s.lists[me].hand.length).toBe(h0 + 2);
    expect(namesIn(game, 'exile', me)).toContain('Spring');
  });

  it('Prison Break: mayhem only after it was discarded this turn', () => {
    const { game, me } = setup([], ['Prison Break', 'Raven\'s Crime']);
    toGy(game, me, 'Grizzly Bears');
    addMana(game, me, { B: 2, C: 3 }); game.refreshPending();
    expect(hasAction(game, (a) => a.type === 'cast' && /mayhem/i.test(a.label))).toBe(false);
    castName(game, 'Raven\'s Crime', (d, gm) => {
      if (d.kind === 'chooseTargets') return targetIs({ kind: 'player', id: me })(d, gm);
      if (d.kind === 'chooseCards') return { kind: 'cards', cards: d.from.filter((id) => nameOf(gm, id as ObjectId) === 'Prison Break').slice(0, 1) };
      return undefined;
    });
    expect(namesIn(game, 'graveyard', me)).toContain('Prison Break');
    castAlt(game, 'Prison Break', /mayhem/i, (d, gm) => (d.kind === 'chooseTargets' ? { kind: 'targets', targets: Object.fromEntries(d.specs.map((sp) => [sp.id, sp.legal.filter((t) => t.kind === 'object' && nameOf(gm, t.id as ObjectId) === 'Grizzly Bears').slice(0, 1)])) } : undefined));
    expect(game.g.manualReasons).toEqual([]);
    const bears = mine(game, me, 'Grizzly Bears');
    expect(bears.length).toBe(1);
    expect(game.g.s.objects[bears[0]].counters.P1P1).toBe(1);
  });

  it('Sacred Cat embalm makes a white Zombie token copy and exiles the card', () => {
    const { game, me } = setup([], []);
    const [cat] = toGy(game, me, 'Sacred Cat');
    addMana(game, me, { W: 1 }); game.refreshPending();
    activateIn(game, cat);
    expect(game.g.manualReasons).toEqual([]);
    const tok = mine(game, me, 'Sacred Cat');
    expect(tok.length).toBe(1);
    const ch = chars(game.g, game.g.s.objects[tok[0]]);
    expect(game.g.s.objects[tok[0]].isToken).toBe(true);
    expect(ch.colors).toEqual(['W']);
    expect(ch.subtypes).toContain('Zombie');
    expect(namesIn(game, 'exile', me)).toContain('Sacred Cat');
  });

  it('Steadfast Sentinel eternalize makes a black 4/4 Zombie copy', () => {
    const { game, me } = setup([], []);
    const [s] = toGy(game, me, 'Steadfast Sentinel');
    addMana(game, me, { W: 2, C: 4 }); game.refreshPending();
    activateIn(game, s);
    expect(game.g.manualReasons).toEqual([]);
    const tok = mine(game, me, 'Steadfast Sentinel');
    const ch = chars(game.g, game.g.s.objects[tok[0]]);
    expect([ch.power, ch.toughness]).toEqual([4, 4]);
    expect(ch.colors).toEqual(['B']);
  });

  it('Briarblade Adept encore: one hasty copy per opponent, sacrificed at end of turn', () => {
    const { game, me } = setup([], [], [], [], 3);
    const [b] = toGy(game, me, 'Briarblade Adept');
    addMana(game, me, { B: 1, C: 3 }); game.refreshPending();
    activateIn(game, b);
    expect(game.g.manualReasons).toEqual([]);
    const toks = mine(game, me, 'Briarblade Adept');
    expect(toks.length).toBe(2);
    expect(chars(game.g, game.g.s.objects[toks[0]]).keywords).toContain('Haste');
    // each copy may only attack the opponent it was made for
    const opps = game.g.opponents(me);
    for (const t of toks) {
      const only = attackTargetsFor(game.g, game.g.s.objects[t]);
      expect(only.length).toBe(1);
      expect(opps).toContain(only[0].id);
    }
    expect(new Set(toks.map((t) => attackTargetsFor(game.g, game.g.s.objects[t])[0].id)).size).toBe(2);
    // goaded copies must attack: send each at a different opponent
    playUntil(game, (gm) => gm.g.s.activePlayer !== me, (gm, pid) => (pid === me ? mine(gm, me, 'Briarblade Adept').map((id, i) => ({ attacker: id, target: { kind: 'player' as const, id: gm.g.opponents(me)[i % 2] } })) : []));
    expect(mine(game, me, 'Briarblade Adept').length).toBe(0);
  });

  it('Sliver Gravemother gives Slivers in the graveyard encore {X} (their mana value)', () => {
    const { game, me } = setup(['Sliver Gravemother'], [], [], [], 3);
    const [m] = toGy(game, me, 'Muscle Sliver');
    addMana(game, me, { C: 2 }); game.refreshPending();
    activateIn(game, m);
    expect(game.g.manualReasons).toEqual([]);
    expect(mine(game, me, 'Muscle Sliver').length).toBe(2);
    expect(namesIn(game, 'exile', me)).toContain('Muscle Sliver');
  });

  it('Deadbridge Goliath scavenge puts five +1/+1 counters on a creature', () => {
    const { game, me } = setup(['Grizzly Bears'], []);
    const [d] = toGy(game, me, 'Deadbridge Goliath');
    const bears = mine(game, me, 'Grizzly Bears')[0];
    addMana(game, me, { G: 2, C: 4 }); game.refreshPending();
    activateIn(game, d, targetIs({ kind: 'object', id: bears }));
    expect(game.g.manualReasons).toEqual([]);
    expect(game.g.s.objects[bears].counters.P1P1).toBe(5);
  });

  it('Golgari Thug dredges back instead of a draw', () => {
    const { game, me } = setup([], ['Divination'], [], ['Forest', 'Forest', 'Forest', 'Forest', 'Forest', 'Forest']);
    toGy(game, me, 'Golgari Thug');
    addMana(game, me, { U: 1, C: 2 }); game.refreshPending();
    const h0 = game.g.s.lists[me].hand.length;
    let asked = 0;
    castName(game, 'Divination', (d, gm) => {
      if (d.kind === 'chooseCards' && d.from.some((id) => nameOf(gm, id as ObjectId) === 'Golgari Thug')) { asked++; return { kind: 'cards', cards: asked === 1 ? d.from.filter((id) => nameOf(gm, id as ObjectId) === 'Golgari Thug') : [] }; }
      return undefined;
    });
    expect(game.g.manualReasons).toEqual([]);
    expect(namesIn(game, 'hand', me)).toContain('Golgari Thug');
    expect(game.g.s.lists[me].hand.length).toBe(h0 - 1 + 2);
    expect(namesIn(game, 'graveyard', me).filter((n) => n === 'Forest').length).toBe(4);
  });

  it('Thief of Hope soulshift returns a Spirit from the graveyard when it dies', () => {
    const { game, me } = setup(['Thief of Hope'], ['Lightning Bolt']);
    const [kami] = toGy(game, me, 'Hearth Kami');
    const thief = mine(game, me, 'Thief of Hope')[0];
    addMana(game, me, { R: 1 }); game.refreshPending();
    castName(game, 'Lightning Bolt', (d) => (d.kind === 'chooseTargets' ? { kind: 'targets', targets: Object.fromEntries(d.specs.map((sp) => [sp.id, sp.legal.filter((t) => t.id === thief || t.id === kami).slice(0, 1)])) } : undefined));
    expect(game.g.manualReasons).toEqual([]);
    expect(namesIn(game, 'hand', me)).toContain('Hearth Kami');
  });

  it('Riveteers Requisitioner blitz: haste, sacrificed at end step, draws a card', () => {
    const { game, me } = setup([], ['Riveteers Requisitioner']);
    addMana(game, me, { R: 1, C: 2 }); game.refreshPending();
    castAlt(game, 'Riveteers Requisitioner', /blitz/i);
    expect(game.g.manualReasons).toEqual([]);
    const r = mine(game, me, 'Riveteers Requisitioner')[0];
    expect(chars(game.g, game.g.s.objects[r]).keywords).toContain('Haste');
    playUntil(game, (gm) => gm.g.s.activePlayer !== me);
    expect(mine(game, me, 'Riveteers Requisitioner').length).toBe(0);
    expect(logText(game)).toContain('P1 draws 1 card.');
  });

  it('Rise from the Grave: the creature returns as a black Zombie', () => {
    const { game, me, opp } = setup([], ['Rise from the Grave']);
    const [angel] = toGy(game, opp, 'Serra Angel');
    addMana(game, me, { B: 1, C: 4 }); game.refreshPending();
    castName(game, 'Rise from the Grave', targetIs({ kind: 'object', id: angel }));
    expect(game.g.manualReasons).toEqual([]);
    const a = mine(game, me, 'Serra Angel')[0];
    const ch = chars(game.g, game.g.s.objects[a]);
    expect(ch.subtypes).toEqual(expect.arrayContaining(['Angel', 'Zombie']));
    expect(ch.colors).toEqual(expect.arrayContaining(['W', 'B']));
  });

  it('Karador lets you cast only one creature spell from the graveyard each turn', () => {
    const { game, me } = setup(['Karador, Ghost Chieftain'], []);
    toGy(game, me, 'Grizzly Bears', 'Llanowar Elves');
    addMana(game, me, { G: 4, C: 2 }); game.refreshPending();
    castName(game, 'Grizzly Bears');
    expect(mine(game, me, 'Grizzly Bears').length).toBe(1);
    expect(hasAction(game, (a) => a.type === 'cast' && !!a.card && nameOf(game, a.card as ObjectId) === 'Llanowar Elves')).toBe(false);
  });

  it('Thelon of Havenwood: exile a Fungus card from any graveyard as a cost', () => {
    const { game, me, opp } = setup(['Thelon of Havenwood', 'Thallid'], []);
    toGy(game, opp, 'Thallid Germinator');
    addMana(game, me, { B: 1, G: 1 }); game.refreshPending();
    activateIn(game, mine(game, me, 'Thelon of Havenwood')[0]);
    expect(game.g.manualReasons).toEqual([]);
    expect(namesIn(game, 'exile', opp)).toContain('Thallid Germinator');
    expect(game.g.s.objects[mine(game, me, 'Thallid')[0]].counters.SPORE).toBeGreaterThanOrEqual(1);
  });
});
