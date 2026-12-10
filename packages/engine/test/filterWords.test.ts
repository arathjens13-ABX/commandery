// Filter words that used to be read as creature types and matched nothing (StrictlyOther, AttachedBy, Outlaw, ...).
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
const mine = (game: GameImpl, me: PlayerId, name: string) => game.g.s.battlefield.filter((id) => game.g.s.objects[id].controller === me && nameOf(game, id) === name);
const activateLabel = (game: GameImpl, id: ObjectId, re: RegExp, answer?: Answer) => act(game, (a) => a.type === 'activate' && a.card === id && re.test(a.label), answer);
import { matchesFilter, filterCtxFor } from '../src/filters.js';

describe('filter words that are properties, not types', () => {
  it('Deathbringer Regent destroys all other creatures', () => {
    const bears = ['Grizzly Bears', 'Grizzly Bears', 'Grizzly Bears'];
    const { game, me, opp } = setup(['Llanowar Elves', 'Llanowar Elves'], ['Deathbringer Regent'], bears);
    addMana(game, me, { B: 2, C: 5 }); game.refreshPending();
    castName(game, 'Deathbringer Regent');
    expect(mine(game, opp, 'Grizzly Bears')).toHaveLength(0);
    expect(mine(game, me, 'Llanowar Elves')).toHaveLength(0);
    expect(mine(game, me, 'Deathbringer Regent')).toHaveLength(1);
  });
  it('Deathbringer Regent does nothing with only four other creatures', () => {
    const { game, me, opp } = setup(['Llanowar Elves'], ['Deathbringer Regent'], ['Grizzly Bears', 'Grizzly Bears', 'Grizzly Bears']);
    addMana(game, me, { B: 2, C: 5 }); game.refreshPending();
    castName(game, 'Deathbringer Regent');
    expect(mine(game, opp, 'Grizzly Bears')).toHaveLength(3);
  });
  it('AttachedBy, AttachedTo <spec>, StrictlySelf, YouDontOwn', () => {
    const { game, me, opp } = setup(['Grizzly Bears', 'Spirit Loop'], [], ['Llanowar Elves']);
    const bears = find(game, 'Grizzly Bears', me); const loop = find(game, 'Spirit Loop', me); const elves = find(game, 'Llanowar Elves', opp);
    game.g.s.objects[loop].attachedTo = bears;
    const o = (id: ObjectId) => game.g.s.objects[id];
    const fc = filterCtxFor(game.g, me, o(loop));
    expect(matchesFilter(fc, 'Card.AttachedBy', o(bears))).toBe(true);
    expect(matchesFilter(fc, 'Card.AttachedBy', o(elves))).toBe(false);
    expect(matchesFilter(fc, 'Aura.AttachedTo Creature', o(loop))).toBe(true);
    expect(matchesFilter(fc, 'Card.StrictlySelf', o(loop))).toBe(true);
    expect(matchesFilter(fc, 'Creature.StrictlyOther', o(bears))).toBe(true);
    expect(matchesFilter(fc, 'Creature.YouDontOwn', o(bears))).toBe(false);
    expect(matchesFilter(fc, 'Creature.YouDontOwn', o(elves))).toBe(true);
  });
});

describe('exile target player\'s graveyard (ChangeZoneAll targets players)', () => {
  it('Nihil Spellbomb: sacrifice to exile a graveyard, then pay {B} to draw', () => {
    const { game, me, opp } = setup(['Nihil Spellbomb'], []);
    for (let i = 0; i < 3; i++) createCardObject(game.g, c('Grizzly Bears').id, opp, 'graveyard');
    addMana(game, me, { B: 1 }); game.refreshPending();
    const hand0 = namesIn(game, 'hand', me).length;
    activate(game, find(game, 'Nihil Spellbomb', me), both(targetIs({ kind: 'player', id: opp }), pickOpt(/^(yes|pay)/i)));
    expect(namesIn(game, 'graveyard', opp)).toHaveLength(0);
    expect(namesIn(game, 'graveyard', me)).toContain('Nihil Spellbomb');
    expect(namesIn(game, 'hand', me)).toHaveLength(hand0 + 1);
  });
  it('Bojuka Bog exiles only the target player\'s graveyard', () => {
    const { game, me, opp } = setup([], ['Bojuka Bog']);
    for (let i = 0; i < 2; i++) createCardObject(game.g, c('Grizzly Bears').id, opp, 'graveyard');
    createCardObject(game.g, c('Llanowar Elves').id, me, 'graveyard');
    game.refreshPending();
    act(game, (a) => a.type === 'playLand' && !!a.card && nameOf(game, a.card as ObjectId) === 'Bojuka Bog', targetIs({ kind: 'player', id: opp }));
    expect(namesIn(game, 'graveyard', opp)).toHaveLength(0);
    expect(namesIn(game, 'graveyard', me)).toEqual(['Llanowar Elves']);
  });
});
