// Hardening batch 36 and AGR bug reports (Old Stickfingers, Paradigm).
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
import { canBlock, canAttackAtAll } from '../src/combat.js';

const life = (game: GameImpl, pid: PlayerId) => game.g.player(pid).life;
const named = (game: GameImpl, pid: PlayerId, name: string) => game.g.s.battlefield.filter((id) => game.g.s.objects[id].controller === pid && nameOf(game, id as ObjectId) === name);
const actions = (game: GameImpl) => { const d = pend(game).decision; return d.kind === 'priority' ? d.actions : []; };

describe('AGR bugs', () => {
  it('Old Stickfingers mills until X creature cards when cast', () => {
    const { game, me } = setup([], ['Old Stickfingers']);
    for (let i = 0; i < 6; i++) { createCardObject(game.g, c('Island').id, me, 'library'); createCardObject(game.g, c('Grizzly Bears').id, me, 'library'); }
    game.g.touch();
    addMana(game, me, { B: 1, G: 1, C: 2 }); game.refreshPending();
    castName(game, 'Old Stickfingers', (d) => d.kind === 'chooseNumber' ? { kind: 'number', value: 2 } : undefined);
    expect(namesIn(game, 'graveyard', me).filter((n) => n === 'Grizzly Bears').length).toBe(2);
  });
});

describe('Paradigm', () => {
  it('exiles the spell, then offers a free copy at each of your first main phases', () => {
    const { game, me } = setup([], ['Germination Practicum']);
    for (let i = 0; i < 10; i++) { createCardObject(game.g, c('Island').id, me, 'library'); createCardObject(game.g, c('Island').id, game.g.s.seatOrder[1], 'library'); }
    game.g.touch();
    addMana(game, me, { G: 2, C: 4 }); game.refreshPending();
    castName(game, 'Germination Practicum');
    expect(namesIn(game, 'exile', me)).toContain('Germination Practicum');
    let offers = 0;
    const startTurn = game.g.s.turn;
    drive(game, (p, gm) => {
      if (offers >= 2 && p.decision.kind === 'priority' && gm.g.s.stack.length === 0) return 'stop';
      if (p.player === me && p.decision.kind === 'chooseOption' && /Germination Practicum/.test(p.decision.prompt + JSON.stringify(p.decision.options))) { offers++; return { kind: 'options', ids: [p.decision.options[0].id] }; }
      return botRespond(gm, p.player as PlayerId) as never;
    });
    expect(offers).toBe(2);
    expect(namesIn(game, 'exile', me)).toContain('Germination Practicum');
  });
});

describe('Auras that enchant players (Ur-Dragon precon curses)', () => {
  it('Curse of Opulence attaches to the target player', () => {
    const { game, me, opp } = setup([], ['Curse of Opulence']);
    addMana(game, me, { R: 1 }); game.refreshPending();
    castName(game, 'Curse of Opulence', targetIs({ kind: 'player', id: opp }));
    const curse = find(game, 'Curse of Opulence', me);
    expect(curse).toBeTruthy();
    expect(game.g.s.objects[curse].attachedTo).toBe(opp);
  });
  it('Curse of Opulence makes a Gold token when the enchanted player is attacked', () => {
    const { game, me, opp } = setup(['Grizzly Bears'], ['Curse of Opulence']);
    game.g.s.objects[find(game, 'Grizzly Bears', me)].sick = false;
    addMana(game, me, { R: 1 }); game.refreshPending();
    castName(game, 'Curse of Opulence', targetIs({ kind: 'player', id: opp }));
    const bear = find(game, 'Grizzly Bears', me);
    let attacked = false;
    playUntil(game, (gm) => attacked && gm.g.s.step !== 'declareAttackers' && gm.g.s.stack.length === 0, (gm, pid) => { if (pid !== me || attacked) return []; attacked = true; return [{ attacker: bear, target: { kind: 'player', id: opp } }]; });
    expect(game.g.s.battlefield.filter((id) => game.g.s.objects[id].controller === me && /Gold/.test(nameOf(game, id as ObjectId))).length).toBe(1);
  });
});

describe('batch 36', () => {
  it('Activation$ Threshold: Cephalid Coliseum needs seven cards in your graveyard', () => {
    const { game, me } = setup(['Cephalid Coliseum'], []);
    const cc = find(game, 'Cephalid Coliseum', me);
    addMana(game, me, { U: 1 }); game.refreshPending();
    const can = () => actions(game).some((a) => a.type === 'activate' && a.card === cc && /draws three/i.test(a.label));
    expect(can()).toBe(false);
    for (let i = 0; i < 7; i++) createCardObject(game.g, c('Island').id, me, 'graveyard');
    game.g.touch(); game.refreshPending();
    expect(can()).toBe(true);
  });
  it('Proliferate Amount: proliferates that many times', () => {
    const { game, me } = setup(['Grizzly Bears'], []);
    const bear = game.g.s.objects[find(game, 'Grizzly Bears', me)];
    bear.counters.P1P1 = 1;
    const ctx = { g: game.g, controller: me, source: bear, svars: {}, targets: [], remembered: [], imprinted: [], scratch: {}, sourceName: 'x' } as never;
    const ab = { kind: 'DB', api: 'Proliferate', params: { Amount: '3' }, raw: '' };
    const it2 = (getEffect('Proliferate')!.resolve as (c: never, a: never) => Generator<unknown, void, unknown>)(ctx, ab as never);
    let r = it2.next();
    while (!r.done) { const d = r.value as { kind: string; from?: string[] }; r = it2.next(d.kind === 'chooseCards' ? { kind: 'cards', cards: d.from } : { kind: 'options', ids: [] }); }
    expect(bear.counters.P1P1).toBe(4);
  });
  it('ManaNotSpent: Court Hussar is sacrificed unless {W} was spent', () => {
    const { game, me } = setup([], ['Court Hussar']);
    addMana(game, me, { U: 1, C: 2 }); game.refreshPending();
    castName(game, 'Court Hussar');
    expect(named(game, me, 'Court Hussar').length).toBe(0);
  });
  it('attackedYouTheirLastTurn and the Oreskos Explorer count', () => {
    const { game, me, opp } = setup(['Plains'], []);
    const fc = filterCtxFor(game.g, me, game.g.s.objects[find(game, 'Plains', me)]);
    expect(matchesFilter(fc, 'Player.attackedYouTheirLastTurn', opp)).toBe(false);
    game.g.s.lastTurnAttacked = { [opp]: [me] };
    expect(matchesFilter(fc, 'Player.attackedYouTheirLastTurn', opp)).toBe(true);
    createCardObject(game.g, c('Forest').id, opp, 'battlefield'); createCardObject(game.g, c('Forest').id, opp, 'battlefield');
    const ctx = { g: game.g, controller: me, source: game.g.s.objects[find(game, 'Plains', me)] } as never;
    expect(evalNum(ctx, 'PlayerCountPropertywithAtLeast1MoreLandsThanYou$Amount')).toBe(1);
  });
  it('TokenCreatedOnce OnlyFirst: Akim makes a Bird only the first time each turn', () => {
    const { game, me } = setup(['Akim, the Soaring Wind'], ['Raise the Alarm', 'Raise the Alarm']);
    addMana(game, me, { W: 2, C: 2 }); game.refreshPending();
    castName(game, 'Raise the Alarm');
    castName(game, 'Raise the Alarm');
    const birds = game.g.s.battlefield.filter((id) => game.g.s.objects[id].controller === me && /Bird/.test(nameOf(game, id as ObjectId)));
    expect(birds.length).toBe(1);
  });
});

describe('AGR bugs 2', () => {
  it('Propaganda only taxes attacks on its controller', () => {
    const { game, me, opp } = setup([], [], [], [], 3);
    const third = game.g.s.seatOrder.find((p) => p !== me && p !== opp)!;
    createCardObject(game.g, c('Propaganda').id, opp, 'battlefield');
    const bear = createCardObject(game.g, c('Grizzly Bears').id, me, 'battlefield'); bear.sick = false;
    game.g.touch(); game.refreshPending();
    let prompts = 0;
    let attacked = false;
    playUntil(game, (gm) => attacked && gm.g.s.step !== 'declareAttackers', (gm, pid) => { if (pid !== me || attacked) return []; attacked = true; return [{ attacker: bear.id, target: { kind: 'player', id: third } }]; }, (d, gm) => { if (pend(gm).player === me && d.kind === 'chooseOption' && /Attacking/.test(d.prompt)) prompts++; return undefined; });
    expect(prompts).toBe(0);
    expect(game.g.s.log.some((l) => /attacks .* with/.test(l.text))).toBe(true);
  });
  it('Frontier Siege (Khans) adds {G}{G} at the beginning of each of your main phases', () => {
    const { game, me } = setup([], ['Frontier Siege']);
    for (let i = 0; i < 10; i++) { createCardObject(game.g, c('Island').id, me, 'library'); createCardObject(game.g, c('Island').id, game.g.s.seatOrder[1], 'library'); }
    addMana(game, me, { G: 1, C: 3 }); game.refreshPending();
    castName(game, 'Frontier Siege', (d) => d.kind === 'chooseOption' && d.options.some((o) => o.id === 'Khans') ? { kind: 'options', ids: ['Khans'] } : undefined);
    const fs = game.g.s.objects[find(game, 'Frontier Siege', me)];
    expect(fs.chosen.mode).toBe('Khans');
    let g2 = -1;
    playUntil(game, (gm) => { if (gm.g.s.activePlayer === me && gm.g.s.turn > 1 && gm.g.s.step === 'main1' && gm.g.s.stack.length === 0) { g2 = (gm.g.player(me).mana as unknown as Record<string, number>).G ?? 0; return true; } return false; });
    expect(g2).toBe(2);
  });
});
