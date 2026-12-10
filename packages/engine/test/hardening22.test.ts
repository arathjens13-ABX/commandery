// Hardening pass batch 22: doublers and replacement effects (counters, tokens, draws, life gain, damage).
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
const logText = (game: GameImpl) => game.g.s.log.map((l) => String((l as { text?: string }).text ?? l));
const mine = (game: GameImpl, me: PlayerId, name: string) => game.g.s.battlefield.filter((id) => game.g.s.objects[id].controller === me && nameOf(game, id) === name);
const xIs = (n: number): Answer => (d) => (d.kind === 'chooseNumber' && d.purpose === 'x' ? { kind: 'number', value: n } : undefined);
const tokens = (game: GameImpl, pid: PlayerId) => game.g.s.battlefield.filter((id) => game.g.s.objects[id].isToken && game.g.s.objects[id].controller === pid).map((id) => nameOf(game, id));
void both; void pickOpt; void activate; void createCardObject; void find;

describe('batch 22: doublers and replacement effects', () => {
  it('Hardened Scales: Walking Ballista enters with one extra counter', () => {
    const { game, me } = setup(['Hardened Scales'], ['Walking Ballista']);
    addMana(game, me, { C: 4 }); game.refreshPending();
    castName(game, 'Walking Ballista', xIs(2));
    expect(game.g.manualReasons).toEqual([]);
    expect(game.g.s.objects[mine(game, me, 'Walking Ballista')[0]].counters.P1P1).toBe(3);
  });

  it('Doubling Season doubles tokens and proliferated counters', () => {
    const { game, me, opp } = setup(['Doubling Season', 'Grizzly Bears'], ['Raise the Alarm', 'Volt Charge']);
    const bears = mine(game, me, 'Grizzly Bears')[0];
    game.g.s.objects[bears].counters.P1P1 = 1;
    addMana(game, me, { W: 1, R: 2, C: 4 }); game.refreshPending();
    castName(game, 'Raise the Alarm');
    expect(tokens(game, me).length).toBe(4);
    castName(game, 'Volt Charge', (d, gm) => {
      if (d.kind === 'chooseTargets') return targetIs({ kind: 'player', id: opp })(d, gm);
      if (d.kind === 'chooseCards') return { kind: 'cards', cards: d.from.filter((id) => id === bears) };
      return undefined;
    });
    expect(game.g.manualReasons).toEqual([]);
    expect(game.g.s.objects[bears].counters.P1P1).toBe(3);
  });

  it('Chatterfang adds that many Squirrels', () => {
    const { game, me } = setup(['Chatterfang, Squirrel General'], ['Raise the Alarm']);
    addMana(game, me, { W: 1, C: 1 }); game.refreshPending();
    castName(game, 'Raise the Alarm');
    expect(game.g.manualReasons).toEqual([]);
    const t = tokens(game, me);
    expect(t.filter((n) => /Soldier/.test(n)).length).toBe(2);
    expect(t.filter((n) => /Squirrel/.test(n)).length).toBe(2);
  });

  it('Academy Manufactor turns a Clue into a Clue, a Food and a Treasure', () => {
    const { game, me } = setup(['Academy Manufactor'], ['Thraben Inspector']);
    addMana(game, me, { W: 1 }); game.refreshPending();
    castName(game, 'Thraben Inspector');
    expect(game.g.manualReasons).toEqual([]);
    expect(tokens(game, me).sort()).toEqual(['Clue Token', 'Food Token', 'Treasure Token']);
  });

  it('Vorinclex doubles counters you put', () => {
    const { game, me } = setup(['Vorinclex, Monstrous Raider'], ['Walking Ballista']);
    addMana(game, me, { C: 4 }); game.refreshPending();
    castName(game, 'Walking Ballista', xIs(2));
    expect(game.g.s.objects[mine(game, me, 'Walking Ballista')[0]].counters.P1P1).toBe(4);
  });

  it('Laboratory Maniac wins instead of drawing from an empty library', () => {
    const { game, me } = setup(['Laboratory Maniac'], ['Divination']);
    game.g.s.lists[me].library = [];
    game.g.touch();
    addMana(game, me, { U: 1, C: 2 }); game.refreshPending();
    castName(game, 'Divination');
    expect(game.g.manualReasons).toEqual([]);
    expect(game.g.player(me).status).not.toBe('lost');
    expect(game.g.s.status).toBe('finished');
  });

  it('Notion Thief: an opponent\'s extra draws go to you', () => {
    const { game, me, opp } = setup(['Notion Thief'], ['Prosperity']);
    addMana(game, me, { U: 1, C: 2 }); game.refreshPending();
    const mh = game.g.s.lists[me].hand.length; const oh = game.g.s.lists[opp].hand.length;
    castName(game, 'Prosperity', xIs(2));
    expect(game.g.manualReasons).toEqual([]);
    expect(game.g.s.lists[opp].hand.length).toBe(oh);
    expect(game.g.s.lists[me].hand.length).toBe(mh - 1 + 4);
  });

  it('Boon Reflection doubles life gained', () => {
    const { game, me } = setup(['Boon Reflection'], ['Healing Salve']);
    addMana(game, me, { W: 1 }); game.refreshPending();
    const l0 = game.g.player(me).life;
    castName(game, 'Healing Salve', (d, gm) => (d.kind === 'chooseOption' ? { kind: 'options', ids: [d.options.find((o) => /life/i.test(o.label))?.id ?? d.options[0].id] } : d.kind === 'chooseTargets' ? targetIs({ kind: 'player', id: me })(d, gm) : undefined));
    expect(game.g.manualReasons).toEqual([]);
    expect(game.g.player(me).life).toBe(l0 + 6);
  });

  it('Furnace of Rath doubles damage', () => {
    const { game, me, opp } = setup(['Furnace of Rath'], ['Lightning Bolt']);
    addMana(game, me, { R: 1 }); game.refreshPending();
    const l0 = game.g.player(opp).life;
    castName(game, 'Lightning Bolt', targetIs({ kind: 'player', id: opp }));
    expect(game.g.player(opp).life).toBe(l0 - 6);
    void logText;
  });
});
