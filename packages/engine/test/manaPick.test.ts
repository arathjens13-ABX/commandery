// Colour-split mana choices (chooseMana): Klauth, Manamorphose, Crucible with X, Gilded Lotus, Birds, Exotic Orchard,
// Firemind Vessel, Thriving lands, the Pay box's colour picker, bots, validation and the opponent's view.
import { describe, it, expect } from 'vitest';
import { suggestManaSplit, validManaPick, type Decision, type DecisionResponse, type ManaSymbol, type ObjectId, type PlayerId } from '@commandery/shared';
import type { GameImpl } from '../src/game.js';
import { botRespond } from '../src/bot.js';
import { createCardObject } from '../src/ops.js';
import { checkResponseShape } from '../src/shape.js';
import { defaultResponse } from '../src/defaults.js';
import { buildView } from '../src/view.js';
import { pend, respond, drive, nameOf, addMana, stopAt } from './helpers.js';
import { setup, c } from './boardSetup.js';
import { chars } from '../src/characteristics.js';
import { getEffect } from '../src/registry.js';
import { ctxForSource } from '../src/values.js';

type D = Decision;
type Answer = (d: D, gm: GameImpl) => DecisionResponse | undefined;
const objOf = (game: GameImpl, id: ObjectId) => game.g.s.objects[id];
const put = (game: GameImpl, pid: PlayerId, name: string, zone: 'battlefield' | 'hand' = 'battlefield') => {
  const o = createCardObject(game.g, c(name).id, pid, zone);
  o.sick = false;
  o.ctrlTs = 0;
  game.g.touch();
  game.refreshPending();
  return o.id as ObjectId;
};
const pool = (game: GameImpl, pid: PlayerId) => ({ ...game.g.player(pid).mana });
const empty = { W: 0, U: 0, B: 0, R: 0, G: 0, C: 0 };

/** Take a priority action, then answer with `answer` (bots answer the rest) until the stack is empty again. */
function act(game: GameImpl, pick: (a: { type: string; card?: string; label: string }) => boolean, answer?: Answer, seen?: D[]) {
  const d = pend(game).decision;
  if (d.kind !== 'priority') throw new Error('not priority');
  const a = d.actions.find((x) => pick(x as never));
  if (!a) throw new Error('no such action; have ' + d.actions.map((x) => x.label).join(' | '));
  respond(game, { kind: 'action', actionId: a.id });
  drive(game, (p, gm) => {
    const st = gm.g.s;
    if (p.decision.kind === 'priority' && st.stack.length === 0 && st.pending.length === 0) return 'stop';
    seen?.push(p.decision);
    if (p.decision.kind === 'payMana') return { kind: 'payMana', auto: true };
    const r = answer?.(p.decision, gm);
    if (r) return r;
    if (p.decision.kind === 'priority') return undefined;
    return botRespond(gm, p.player as PlayerId);
  });
}
const activate = (game: GameImpl, id: ObjectId, answer?: Answer, seen?: D[]) => act(game, (a) => a.type === 'activate' && a.card === id, answer, seen);
const castName = (game: GameImpl, name: string, answer?: Answer, seen?: D[]) => act(game, (a) => a.type === 'cast' && !!a.card && nameOf(game, a.card as ObjectId) === name, answer, seen);
const mana = (m: ManaSymbol[]): Answer => (d) => (d.kind === 'chooseMana' ? { kind: 'mana', mana: m } : undefined);
const firstMana = (seen: D[]) => seen.find((d) => d.kind === 'chooseMana') as Extract<D, { kind: 'chooseMana' }> | undefined;

describe('chooseMana: colour split instead of every combination', () => {
  it('Klauth attacks: X = total power, any split of colours, spend note shown, mana stays through combat', () => {
    // an instant in hand keeps priority stops from being skipped, so the pool can be looked at in later steps
    const { game, me, opp } = setup([], ['Lightning Bolt']);
    const turn = game.g.s.turn;
    const snaps: { step: string; mana: ReturnType<typeof pool> }[] = [];
    const klauth = put(game, me, 'Klauth, Unrivaled Ancient');
    const bears = put(game, me, 'Grizzly Bears');
    stopAt(game, me, ['main1', 'declareAttackers', 'combatDamage', 'main2', 'end']);
    let asked: Extract<D, { kind: 'chooseMana' }> | undefined;
    let attacked = false;
    drive(game, (p, gm) => {
      const st = gm.g.s;
      if (asked && p.player === me && st.turn === turn) snaps.push({ step: st.step, mana: pool(gm, me) });
      if (asked && p.decision.kind === 'priority' && st.stack.length === 0 && st.pending.length === 0) return 'stop';
      if (p.decision.kind === 'declareAttackers' && p.player === me && !attacked) {
        attacked = true;
        return { kind: 'attackers', attacks: [klauth, bears].map((a) => ({ attacker: a, target: { kind: 'player' as const, id: opp } })) };
      }
      if (p.decision.kind === 'chooseMana') {
        asked = p.decision;
        return { kind: 'mana', mana: ['U', 'B', 'R', 'R', 'R', 'G'] };
      }
      if (p.decision.kind === 'declareAttackers') return { kind: 'attackers', attacks: [] };
      if (p.decision.kind === 'declareBlockers') return { kind: 'blockers', blocks: [] };
      return botRespond(gm, p.player as PlayerId);
    });
    expect(asked).toBeDefined();
    expect(asked!.amount).toBe(6); // Klauth 4 + Bears 2
    expect(asked!.colors).toEqual(['W', 'U', 'B', 'R', 'G']);
    expect(asked!.oneColor).toBeFalsy();
    expect(asked!.note).toMatch(/Spend this mana only to cast spells/);
    expect(asked!.note).toMatch(/don't lose this mana/);
    expect(snaps.length).toBeGreaterThan(0);
    expect(snaps[0].mana).toEqual({ W: 0, U: 1, B: 1, R: 3, G: 1, C: 0 });
    // keep passing: the mana is still there in later steps of the same turn (until end of turn)
    drive(game, (p, gm) => {
      const st = gm.g.s;
      if (st.turn !== turn) return 'stop';
      if (p.player === me) snaps.push({ step: st.step, mana: pool(gm, me) });
      if (p.decision.kind === 'declareBlockers') return { kind: 'blockers', blocks: [] };
      if (p.decision.kind === 'priority' && p.player === me) return { kind: 'action', actionId: p.decision.actions.find((a) => a.type === 'pass')!.id };
      return botRespond(gm, p.player as PlayerId);
    });
    const later = snaps.filter((x) => x.step === 'main2' || x.step === 'end' || x.step === 'combatDamage');
    expect(later.length).toBeGreaterThan(0);
    for (const x of later) expect(x.mana.R).toBe(3);
  });

  it('Klauth with hundreds of power attacking asks straight away (every colour combination used to be listed, which ran the server out of memory)', () => {
    const { game, me, opp } = setup([], ['Giant Growth']);
    const klauth = put(game, me, 'Klauth, Unrivaled Ancient');
    game.g.s.objects[klauth].counters.P1P1 = 396;
    game.g.touch();
    stopAt(game, me, ['main1', 'declareAttackers', 'combatDamage', 'main2', 'end']);
    let asked = 0;
    let after: ReturnType<typeof pool> | undefined;
    drive(game, (p, gm) => {
      if (asked) { after = pool(gm, me); return 'stop'; }
      if (p.decision.kind === 'declareAttackers') return { kind: 'attackers', attacks: p.player === me ? [{ attacker: klauth, target: { kind: 'player' as const, id: opp } }] : [] };
      if (p.decision.kind === 'chooseMana') { asked = p.decision.amount; return { kind: 'mana', mana: [...Array(150).fill('W'), ...Array(250).fill('G')] }; }
      return botRespond(gm, p.player as PlayerId);
    });
    expect(asked).toBe(400);
    expect(after).toMatchObject({ W: 150, G: 250 });
  });

  it('a mana ability making a large amount in any combination is listed up to a limit and still offers every split', () => {
    const { game, me } = setup([], ['Giant Growth']);
    const id = put(game, me, 'Crucible of the Spirit Dragon');
    game.g.s.objects[id].counters.STORAGE = 200;
    game.g.touch(); game.refreshPending();
    const ctx = ctxForSource(game.g, game.g.mustObj(id), {});
    ctx.x = 200;
    const ab = chars(game.g, game.g.mustObj(id)).abilities.find((a) => a.api === 'Mana' && a.params.Amount === 'X')!;
    const opts = getEffect('Mana')!.manaOptions!(ctx, ab)!;
    expect(opts.length).toBe(260);
    expect(opts.every((o) => o.length === 200)).toBe(true);
    expect(getEffect('Mana')!.manaPick!(ctx, ab)).toMatchObject({ amount: 200, colors: ['W', 'U', 'B', 'R', 'G'] });
  });

  it('Klauth with X = 8: a split far down the old 260-entry list (all green) is allowed', () => {
    const { game, me, opp } = setup([], ['Giant Growth']);
    const klauth = put(game, me, 'Klauth, Unrivaled Ancient');
    const a2 = put(game, me, 'Grizzly Bears');
    const a3 = put(game, me, 'Grizzly Bears');
    stopAt(game, me, ['main1', 'declareAttackers', 'combatDamage', 'main2', 'end']);
    let attacked = false;
    let amount = 0;
    let got: DecisionResponse | undefined;
    let after: ReturnType<typeof pool> | undefined;
    drive(game, (p, gm) => {
      if (amount) { after = pool(gm, me); return 'stop'; }
      if (p.decision.kind === 'declareAttackers' && p.player === me && !attacked) {
        attacked = true;
        return { kind: 'attackers', attacks: [klauth, a2, a3].map((a) => ({ attacker: a, target: { kind: 'player' as const, id: opp } })) };
      }
      if (p.decision.kind === 'chooseMana') { amount = p.decision.amount; got = { kind: 'mana', mana: Array(p.decision.amount).fill('G') }; return got; }
      if (p.decision.kind === 'declareAttackers') return { kind: 'attackers', attacks: [] };
      if (p.decision.kind === 'declareBlockers') return { kind: 'blockers', blocks: [] };
      return botRespond(gm, p.player as PlayerId);
    });
    expect(amount).toBe(8);
    expect(got).toBeDefined();
    expect(after!.G).toBe(8);
  });

  it('Manamorphose (a spell): two mana in any combination, then draws', () => {
    const { game, me } = setup([], ['Manamorphose']);
    addMana(game, me, { R: 2 });
    game.refreshPending();
    const seen: D[] = [];
    castName(game, 'Manamorphose', mana(['U', 'G']), seen);
    const d = firstMana(seen)!;
    expect(d.amount).toBe(2);
    expect(d.cancellable).toBe(false);
    expect(seen.some((x) => x.kind === 'chooseOption')).toBe(false);
    expect(pool(game, me)).toEqual({ ...empty, U: 1, G: 1 });
  });

  it('rejects a wrong answer (too few, a colour that is not allowed, a number of mana that is not X)', () => {
    const { game, me } = setup([], ['Manamorphose']);
    addMana(game, me, { R: 2 });
    game.refreshPending();
    const d0 = pend(game).decision;
    if (d0.kind !== 'priority') throw new Error('x');
    respond(game, { kind: 'action', actionId: d0.actions.find((a) => a.label.includes('Manamorphose'))!.id });
    drive(game, (p) => (p.decision.kind === 'chooseMana' ? 'stop' : p.decision.kind === 'payMana' ? { kind: 'payMana', auto: true } : botRespond(game, p.player as PlayerId)));
    const p = pend(game);
    expect(p.decision.kind).toBe('chooseMana');
    expect(game.respond(p.player, p.decision.id, { kind: 'mana', mana: ['U'] }).ok).toBe(false);
    expect(game.respond(p.player, p.decision.id, { kind: 'mana', mana: ['U', 'C'] }).ok).toBe(false);
    expect(game.respond(p.player, p.decision.id, { kind: 'mana', mana: ['U', 'U', 'U'] }).ok).toBe(false);
    expect(game.respond(p.player, p.decision.id, { kind: 'options', ids: ['0'] }).ok).toBe(false);
    expect(game.respond(p.player, p.decision.id, { kind: 'cancel' }).ok).toBe(false);
    expect(game.respond(p.player, p.decision.id, { kind: 'mana', mana: ['B', 'B'] }).ok).toBe(true);
    expect(pool(game, me).B).toBe(2);
    void me;
  });

  it('Gilded Lotus by hand: three of ONE colour; mixed colours are refused; cancel leaves it untapped', () => {
    const { game, me } = setup(['Gilded Lotus'], []);
    const lotus = game.g.s.battlefield.find((id) => nameOf(game, id as ObjectId) === 'Gilded Lotus') as ObjectId;
    // cancel first
    const d0 = pend(game).decision;
    if (d0.kind !== 'priority') throw new Error('x');
    respond(game, { kind: 'action', actionId: d0.actions.find((a) => a.type === 'activate' && a.card === lotus)!.id });
    let p = pend(game);
    expect(p.decision.kind).toBe('chooseMana');
    const d = p.decision as Extract<D, { kind: 'chooseMana' }>;
    expect(d.oneColor).toBe(true);
    expect(d.amount).toBe(3);
    expect(game.respond(p.player, d.id, { kind: 'mana', mana: ['B', 'B', 'G'] }).ok).toBe(false);
    expect(game.respond(p.player, d.id, { kind: 'cancel' }).ok).toBe(true);
    expect(objOf(game, lotus).tapped).toBe(false);
    expect(pool(game, me)).toEqual(empty);
    // then for real
    activate(game, lotus, mana(['B', 'B', 'B']));
    expect(objOf(game, lotus).tapped).toBe(true);
    expect(pool(game, me)).toEqual({ ...empty, B: 3 });
    p = pend(game);
    expect(p.decision.kind).toBe('priority');
  });

  it('Birds of Paradise by hand: one mana of any colour is a one-click colour pick', () => {
    const { game, me } = setup(['Birds of Paradise'], []);
    const birds = game.g.s.battlefield.find((id) => nameOf(game, id as ObjectId) === 'Birds of Paradise') as ObjectId;
    objOf(game, birds).sick = false;
    game.refreshPending();
    const seen: D[] = [];
    activate(game, birds, mana(['U']), seen);
    const d = firstMana(seen)!;
    expect(d.amount).toBe(1);
    expect(d.colors).toEqual(['W', 'U', 'B', 'R', 'G']);
    expect(pool(game, me)).toEqual({ ...empty, U: 1 });
  });

  it('Crucible of the Spirit Dragon, X = 10: choose X, then any split (all green was past the old list cap)', () => {
    const { game, me } = setup(['Crucible of the Spirit Dragon'], []);
    const cr = game.g.s.battlefield[0] as ObjectId;
    objOf(game, cr).counters['STORAGE'] = 10;
    game.refreshPending();
    const seen: D[] = [];
    act(game, (a) => /Add X mana/.test(a.label), (d) => (d.kind === 'chooseNumber' ? { kind: 'number', value: 10 } : d.kind === 'chooseMana' ? { kind: 'mana', mana: Array(10).fill('G') } : undefined), seen);
    const d = firstMana(seen)!;
    expect(d.amount).toBe(10);
    expect(d.note).toMatch(/Dragon/);
    expect(objOf(game, cr).counters['STORAGE'] ?? 0).toBe(0);
    expect(pool(game, me)).toEqual({ ...empty, G: 10 });
  });

  it('Exotic Orchard: one pick among the colours an opponent’s lands could make', () => {
    const { game, me } = setup(['Exotic Orchard'], [], ['Island', 'Mountain']);
    const orch = game.g.s.battlefield.find((id) => nameOf(game, id as ObjectId) === 'Exotic Orchard') as ObjectId;
    const seen: D[] = [];
    activate(game, orch, mana(['R']), seen);
    const d = firstMana(seen)!;
    expect(d.colors).toEqual(['U', 'R']);
    expect(d.amount).toBe(1);
    expect(pool(game, me)).toEqual({ ...empty, R: 1 });
  });

  it('Firemind Vessel: two mana of DIFFERENT colours (it made nothing before)', () => {
    const { game, me } = setup(['Firemind Vessel'], []);
    const v = game.g.s.battlefield[0] as ObjectId;
    const d0 = pend(game).decision;
    if (d0.kind !== 'priority') throw new Error('x');
    respond(game, { kind: 'action', actionId: d0.actions.find((a) => a.type === 'activate' && a.card === v)!.id });
    const p = pend(game);
    const d = p.decision as Extract<D, { kind: 'chooseMana' }>;
    expect(d.kind).toBe('chooseMana');
    expect(d.different).toBe(true);
    expect(game.respond(p.player, d.id, { kind: 'mana', mana: ['R', 'R'] }).ok).toBe(false);
    expect(game.respond(p.player, d.id, { kind: 'mana', mana: ['W', 'R'] }).ok).toBe(true);
    expect(pool(game, me)).toEqual({ ...empty, W: 1, R: 1 });
  });

  it('Thriving Grove: {G} or the chosen colour (the chosen colour was missing before)', () => {
    const { game, me } = setup(['Thriving Grove'], []);
    const tg = game.g.s.battlefield[0] as ObjectId;
    objOf(game, tg).tapped = false;
    objOf(game, tg).chosen.color = 'U';
    game.refreshPending();
    const seen: D[] = [];
    activate(game, tg, mana(['U']), seen);
    expect(firstMana(seen)!.colors).toEqual(['U', 'G']);
    expect(pool(game, me)).toEqual({ ...empty, U: 1 });
  });

  it('Pay box: a "two mana in any combination" source can be paid with a colour split', () => {
    const { game, me } = setup(['Key to the Archive', 'Forest'], ['Coiling Oracle']);
    const key = game.g.s.battlefield.find((id) => nameOf(game, id as ObjectId) === 'Key to the Archive') as ObjectId;
    game.g.player(me).stops.autoPay = 'never';
    game.refreshPending();
    const d0 = pend(game).decision;
    if (d0.kind !== 'priority') throw new Error('x');
    respond(game, { kind: 'action', actionId: d0.actions.find((a) => a.label.includes('Coiling Oracle'))!.id });
    drive(game, (p) => (p.decision.kind === 'payMana' ? 'stop' : botRespond(game, p.player as PlayerId)));
    const p = pend(game);
    const d = p.decision as Extract<D, { kind: 'payMana' }>;
    expect(d.kind).toBe('payMana');
    const src = d.sources.find((s) => s.id === key)!;
    expect(src.pick).toMatchObject({ amount: 2, colors: ['W', 'U', 'B', 'R', 'G'] });
    // a split that does not pay ({G}{U} needs a U) and a malformed split are refused
    expect(game.respond(p.player, d.id, { kind: 'payMana', auto: false, tap: [{ id: key, ability: src.ability, option: 0, mana: ['G', 'G'] }], usePool: {}, phyrexianLife: 0 }).ok).toBe(false);
    expect(game.respond(p.player, d.id, { kind: 'payMana', auto: false, tap: [{ id: key, ability: src.ability, option: 0, mana: ['U'] }], usePool: {}, phyrexianLife: 0 }).ok).toBe(false);
    expect(game.respond(p.player, d.id, { kind: 'payMana', auto: false, tap: [{ id: key, ability: src.ability, option: 0, mana: ['U', 'G'] }], usePool: {}, phyrexianLife: 0 }).ok).toBe(true);
    drive(game, (q, gm) => (q.decision.kind === 'priority' && gm.g.s.stack.length === 0 ? 'stop' : botRespond(gm, q.player as PlayerId)));
    expect(game.g.s.battlefield.some((id) => nameOf(game, id as ObjectId) === 'Coiling Oracle')).toBe(true);
    expect(objOf(game, key).tapped).toBe(true);
    const forest = game.g.s.battlefield.find((id) => nameOf(game, id as ObjectId) === 'Forest') as ObjectId;
    expect(objOf(game, forest).tapped).toBe(false);
  });

  it('Pay box: auto pay still uses a combination source', () => {
    const { game } = setup(['Key to the Archive'], ['Coiling Oracle']);
    const key = game.g.s.battlefield[0] as ObjectId;
    castName(game, 'Coiling Oracle');
    expect(game.g.s.battlefield.some((id) => nameOf(game, id as ObjectId) === 'Coiling Oracle')).toBe(true);
    expect(objOf(game, key).tapped).toBe(true);
  });

  it('bots split by what the cards in their hand want, not all white', () => {
    const { game, me } = setup([], ['Manamorphose', 'Counterspell', 'Mana Leak']);
    addMana(game, me, { R: 2 });
    game.refreshPending();
    const seen: D[] = [];
    castName(game, 'Manamorphose', undefined, seen);
    const d = firstMana(seen)!;
    // bot answered: 3 blue pips in hand (Counterspell, Mana Leak); Kenrith in the command zone wants one W
    expect(pool(game, me).U).toBeGreaterThanOrEqual(1);
    expect(pool(game, me).W + pool(game, me).U + pool(game, me).B + pool(game, me).R + pool(game, me).G).toBe(d.amount);
    expect(pool(game, me).U).toBe(2);
  });

  it('default/timeout answer, response shapes and the opponent’s waiting text', () => {
    const d = { id: 1, player: 'p1', prompt: 'x', kind: 'chooseMana', amount: 3, colors: ['R', 'G'], cancellable: false } as Extract<D, { kind: 'chooseMana' }>;
    const r = defaultResponse(d);
    expect(r.kind === 'mana' && validManaPick(d, r.mana)).toBe(true);
    expect(checkResponseShape({ kind: 'mana', mana: ['R', 'G'] })).toBeNull();
    expect(checkResponseShape({ kind: 'mana', mana: ['X'] })).not.toBeNull();
    expect(checkResponseShape({ kind: 'mana', mana: 'RG' })).not.toBeNull();
    expect(checkResponseShape({ kind: 'payMana', auto: false, tap: [{ id: 'o1', ability: 0, option: 0, mana: ['Q'] }], usePool: {}, phyrexianLife: 0 })).not.toBeNull();
    const { game, opp, me } = setup([], ['Manamorphose']);
    addMana(game, me, { R: 2 });
    game.refreshPending();
    const d0 = pend(game).decision;
    if (d0.kind !== 'priority') throw new Error('x');
    respond(game, { kind: 'action', actionId: d0.actions.find((a) => a.label.includes('Manamorphose'))!.id });
    drive(game, (p) => (p.decision.kind === 'chooseMana' ? 'stop' : p.decision.kind === 'payMana' ? { kind: 'payMana', auto: true } : botRespond(game, p.player as PlayerId)));
    const v = buildView(game.g, opp, game.pending());
    expect(v.pending?.mine).toBe(false);
    expect(v.pending && 'prompt' in v.pending && v.pending.prompt).toMatch(/choosing mana colors/);
  });

  it('suggestManaSplit covers coloured demand first, then the most-wanted colour', () => {
    expect(suggestManaSplit({ amount: 5, colors: ['W', 'U', 'B', 'R', 'G'] }, { R: 2, G: 1 })).toEqual(['R', 'R', 'R', 'R', 'G']);
    expect(suggestManaSplit({ amount: 2, colors: ['W', 'U', 'B', 'R', 'G'] }, { R: 2, G: 2 })).toEqual(['R', 'G']);
    expect(suggestManaSplit({ amount: 3, colors: ['R', 'G'] }, {})).toEqual(['R', 'R', 'R']);
    expect(suggestManaSplit({ amount: 3, colors: ['W', 'U', 'B', 'R', 'G'], oneColor: true }, { B: 1, G: 3 })).toEqual(['G', 'G', 'G']);
    expect(suggestManaSplit({ amount: 2, colors: ['W', 'U', 'B', 'R', 'G'], different: true }, { G: 3 })).toEqual(['W', 'G']);
    expect(validManaPick({ amount: 2, colors: ['W', 'U', 'B', 'R', 'G'], different: true }, ['G', 'G'])).toBe(false);
  });
});
