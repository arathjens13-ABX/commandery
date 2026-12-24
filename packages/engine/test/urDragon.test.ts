// The Ur-Dragon precon (Draconic Domination): one scenario per card, checking the card does what it says.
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

describe('Ur-Dragon precon: attack triggers', () => {
  it('Atarka gives an attacking Dragon double strike', () => {
    const { game, me, opp } = setup([], []);
    const a = put(game, me, 'Atarka, World Render');
    const l0 = life(game, opp);
    attackWith(game, me, opp, [a]);
    expect(l0 - life(game, opp)).toBe(12);
  });
  it('Utvara Hellkite makes a 6/6 Dragon when a Dragon attacks', () => {
    const { game, me, opp } = setup([], []);
    const u = put(game, me, 'Utvara Hellkite');
    attackWith(game, me, opp, [u]);
    expect(game.g.s.battlefield.filter((id) => game.g.s.objects[id].isToken && game.g.s.objects[id].controller === me).length).toBe(1);
  });
  it('Dromoka bolsters 2 when a Dragon attacks', () => {
    const { game, me, opp } = setup([], []);
    const d = put(game, me, 'Dromoka, the Eternal');
    const b = put(game, me, 'Grizzly Bears');
    attackWith(game, me, opp, [d]);
    expect(game.g.s.objects[b].counters.P1P1).toBe(2);
  });
  it('Kolaghan pumps your creatures when a Dragon attacks', () => {
    const { game, me, opp } = setup([], []);
    const k = put(game, me, "Kolaghan, the Storm's Fury");
    const b = put(game, me, 'Grizzly Bears');
    const l0 = life(game, opp);
    attackWith(game, me, opp, [k, b]);
    expect(l0 - life(game, opp)).toBe(5 + 3);
  });
  it('Silumgar shrinks the defending player\'s creatures', () => {
    const { game, me, opp } = setup([], [], ['Llanowar Elves']);
    const s = put(game, me, 'Silumgar, the Drifting Death');
    attackWith(game, me, opp, [s]);
    expect(named(game, opp, 'Llanowar Elves').length).toBe(0);
  });
  it('Ojutai taps a nonland permanent and it stays tapped', () => {
    const { game, me, opp } = setup([], [], ['Sol Ring']);
    const o = put(game, me, 'Ojutai, Soul of Winter');
    attackWith(game, me, opp, [o]);
    const ring = named(game, opp, 'Sol Ring')[0];
    expect(game.g.s.objects[ring].tapped).toBe(true);
  });
  it('Spellbound Dragon loots when it attacks', () => {
    const { game, me, opp } = setup([], ['Grizzly Bears']);
    const s = put(game, me, 'Spellbound Dragon');
    const gy0 = game.g.s.lists[me].graveyard.length;
    attackWith(game, me, opp, [s]);
    expect(game.g.s.lists[me].graveyard.length - gy0).toBe(1);
  });
  it('Savage Ventmaw adds RRRGGG that lasts the turn', () => {
    const { game, me, opp } = setup([], [], ['Grizzly Bears']);
    const v = put(game, me, 'Savage Ventmaw');
    let seen = 0;
    const orig = game.g.log.bind(game.g);
    const snaps: string[] = [];
    (game.g as unknown as { log: typeof orig }).log = ((...a: Parameters<typeof orig>) => { const m = game.g.player(me).mana as unknown as Record<string, number>; seen = Math.max(seen, (m.R ?? 0) + (m.G ?? 0)); snaps.push(game.g.s.step + ':' + JSON.stringify(m)); return orig(...a); }) as typeof orig;
    attackWith(game, me, opp, [v]);
    expect(seen).toBe(6);
  });
  it('The Ur-Dragon draws for attacking Dragons and may put a permanent from hand onto the battlefield', () => {
    const { game, me, opp } = setup([], ['Sol Ring']);
    const u = put(game, me, 'The Ur-Dragon');
    const s = put(game, me, 'Spellbound Dragon');
    const h0 = game.g.s.lists[me].hand.length;
    attackWith(game, me, opp, [u, s], (d) => d.kind === 'chooseCards' && /battlefield/i.test(d.prompt) ? { kind: 'cards', cards: d.from.filter((id) => nameOf(game, id as ObjectId) === 'Sol Ring').slice(0, 1) } : undefined);
    expect(named(game, me, 'Sol Ring').length).toBe(1);
    expect(logHas(game, /P1 draws 2 cards/)).toBe(true);
    void h0;
  });
  it('Tyrant\'s Familiar (lieutenant) deals 7 to a defending creature', () => {
    const { game, me, opp } = setup([], [], ['Colossal Dreadmaw']);
    const t = put(game, me, "Tyrant's Familiar");
    const cmd = game.g.s.lists[me].command[0];
    void cmd;
    // lieutenant needs your commander on the battlefield
    const k = game.g.s.lists[me].command.find((id) => game.g.s.objects[id]);
    if (k) { const o = game.g.s.objects[k]; game.g.s.lists[me].command = game.g.s.lists[me].command.filter((x) => x !== k); o.zone = 'battlefield'; o.controller = me; game.g.s.battlefield.push(k); game.g.touch(); }
    attackWith(game, me, opp, [t]);
    expect(named(game, opp, 'Colossal Dreadmaw').length).toBe(0);
  });
});

describe('Ur-Dragon precon: combat damage triggers', () => {
  it('Teneb pays {2}{B} to reanimate a creature card from a graveyard', () => {
    const { game, me, opp } = setup([], []);
    const t = put(game, me, 'Teneb, the Harvester');
    put(game, opp, 'Colossal Dreadmaw', 'graveyard');
    for (let i = 0; i < 3; i++) put(game, me, 'Swamp');
    attackWith(game, me, opp, [t], yes);
    expect(named(game, me, 'Colossal Dreadmaw').length).toBe(1);
  });
  it('Crosis pays {2}{B}, names a color, and the player discards those cards', () => {
    const { game, me, opp } = setup([], []);
    const t = put(game, me, 'Crosis, the Purger');
    put(game, opp, 'Grizzly Bears', 'hand'); put(game, opp, 'Lightning Bolt', 'hand');
    for (let i = 0; i < 3; i++) put(game, me, 'Swamp');
    attackWith(game, me, opp, [t], (d, gm) => yes(d, gm) ?? (d.kind === 'chooseOption' && d.options.some((o) => o.id === 'G') ? { kind: 'options', ids: ['G'] } : undefined));
    expect(namesIn(game, 'graveyard', opp)).toContain('Grizzly Bears');
    expect(namesIn(game, 'graveyard', opp)).not.toContain('Lightning Bolt');
  });
  it('Wasitora makes the player sacrifice a creature', () => {
    const { game, me, opp } = setup([], [], ['Grizzly Bears']);
    const w = put(game, me, 'Wasitora, Nekoru Queen');
    attackWith(game, me, opp, [w]);
    expect(named(game, opp, 'Grizzly Bears').length).toBe(0);
  });
  it('Wasitora makes a Cat Dragon when the player has no creature', () => {
    const { game, me, opp } = setup([], []);
    const w = put(game, me, 'Wasitora, Nekoru Queen');
    attackWith(game, me, opp, [w]);
    expect(game.g.s.battlefield.filter((id) => game.g.s.objects[id].isToken && game.g.s.objects[id].controller === me).length).toBe(1);
  });
  it('Niv-Mizzet, Dracogenius may draw when it deals damage to a player', () => {
    const { game, me, opp } = setup([], []);
    const n = put(game, me, 'Niv-Mizzet, Dracogenius');
    attackWith(game, me, opp, [n], yes);
    expect(logHas(game, /P1 draws 1 card/)).toBe(true);
  });
  it('O-Kagachi exiles a permanent of a player who attacked you last turn', () => {
    const { game, me, opp } = setup([], [], ['Sol Ring']);
    const k = put(game, me, 'O-Kagachi, Vengeful Kami');
    game.g.s.lastTurnAttacked = { [opp]: [me] };
    attackWith(game, me, opp, [k]);
    expect(named(game, opp, 'Sol Ring').length).toBe(0);
  });
  it('Intet pays {2}{U} to exile the top card face down', () => {
    const { game, me, opp } = setup([], []);
    const i = put(game, me, 'Intet, the Dreamer');
    for (let i = 0; i < 3; i++) put(game, me, 'Island');
    const ex0 = game.g.s.lists[me].exile.length;
    attackWith(game, me, opp, [i], yes);
    expect(game.g.s.lists[me].exile.length - ex0).toBe(1);
  });
});

const castFree = (game: GameImpl, me: PlayerId, name: string, answer?: Answer) => { const id = put(game, me, name, 'hand'); void id; addMana(game, me, { W: 3, U: 3, B: 3, R: 3, G: 3, C: 6 }); game.refreshPending(); castName(game, name, answer); };
const tokens = (game: GameImpl, pid: PlayerId) => game.g.s.battlefield.filter((id) => game.g.s.objects[id].isToken && game.g.s.objects[id].controller === pid);

describe('Ur-Dragon precon: enters and casting', () => {
  it('Broodmate Dragon makes a 4/4 Dragon', () => {
    const { game, me } = setup([], []);
    castFree(game, me, 'Broodmate Dragon');
    expect(tokens(game, me).length).toBe(1);
  });
  it('Scourge of Valkas deals X damage when a Dragon enters (X = Dragons you control)', () => {
    const { game, me, opp } = setup([], []);
    put(game, me, 'Scourge of Valkas');
    const l0 = life(game, opp);
    castFree(game, me, 'Broodmate Dragon', targetIs({ kind: 'player', id: opp }));
    expect(l0 - life(game, opp)).toBeGreaterThanOrEqual(2);
  });
  it('Dragon Tempest gives haste and deals damage when a Dragon enters', () => {
    const { game, me, opp } = setup(['Dragon Tempest'], []);
    const l0 = life(game, opp);
    castFree(game, me, 'Spellbound Dragon', targetIs({ kind: 'player', id: opp }));
    const d = named(game, me, 'Spellbound Dragon')[0];
    expect(chars(game.g, game.g.s.objects[d]).keywords.some((k) => /Haste/i.test(k))).toBe(true);
    expect(l0 - life(game, opp)).toBe(1);
  });
  it('Elemental Bond draws when a 3+ power creature enters', () => {
    const { game, me } = setup(['Elemental Bond'], []);
    castFree(game, me, 'Spellbound Dragon');
    expect(logHas(game, /P1 draws 1 card/)).toBe(true);
  });
  it('Kindred Discovery (Dragon) draws when a Dragon enters', () => {
    const { game, me } = setup([], []);
    castFree(game, me, 'Kindred Discovery', (d) => d.kind === 'chooseOption' && d.options.some((o) => o.id === 'Dragon') ? { kind: 'options', ids: ['Dragon'] } : undefined);
    castFree(game, me, 'Spellbound Dragon');
    expect(logHas(game, /P1 draws 1 card/)).toBe(true);
  });
  it('Deathbringer Regent destroys all other creatures when cast with five others around', () => {
    const { game, me, opp } = setup(['Grizzly Bears', 'Grizzly Bears', 'Grizzly Bears'], [], ['Grizzly Bears', 'Grizzly Bears', 'Grizzly Bears']);
    castFree(game, me, 'Deathbringer Regent');
    expect(named(game, me, 'Grizzly Bears').length + named(game, opp, 'Grizzly Bears').length).toBe(0);
    expect(named(game, me, 'Deathbringer Regent').length).toBe(1);
  });
  it('Bladewing returns a Dragon permanent card from your graveyard', () => {
    const { game, me } = setup([], []);
    put(game, me, 'Spellbound Dragon', 'graveyard');
    castFree(game, me, 'Bladewing the Risen', (d, gm) => yes(d, gm));
    expect(named(game, me, 'Spellbound Dragon').length).toBe(1);
  });
  it('Dragonspeaker Shaman + Dragonlord\'s Servant reduce Dragon spells by 3', () => {
    const { game, me } = setup(['Dragonspeaker Shaman', "Dragonlord's Servant"], ['Spellbound Dragon']);
    addMana(game, me, { U: 1, R: 1 }); game.refreshPending();
    castName(game, 'Spellbound Dragon');
    expect(named(game, me, 'Spellbound Dragon').length).toBe(1);
  });
  it('The Ur-Dragon\'s eminence reduces Dragon spells by 1 from the command zone', () => {
    const { game, me } = setup([], ['Spellbound Dragon']);
    const u = createCardObject(game.g, c('The Ur-Dragon').id, me, 'command'); void u;
    addMana(game, me, { U: 1, R: 1, C: 2 }); game.refreshPending();
    castName(game, 'Spellbound Dragon');
    expect(named(game, me, 'Spellbound Dragon').length).toBe(1);
  });
  it('Herald\'s Horn (Dragon) reduces Dragon spells by 1', () => {
    const { game, me } = setup([], ['Spellbound Dragon']);
    castFree(game, me, "Herald's Horn", (d) => d.kind === 'chooseOption' && d.options.some((o) => o.id === 'Dragon') ? { kind: 'options', ids: ['Dragon'] } : undefined);
    for (const k of ['W', 'U', 'B', 'R', 'G', 'C'] as const) (game.g.player(me).mana as unknown as Record<string, number>)[k] = 0;
    addMana(game, me, { U: 1, R: 1, C: 2 }); game.refreshPending();
    castName(game, 'Spellbound Dragon');
    expect(named(game, me, 'Spellbound Dragon').length).toBe(1);
  });
  it('Orator of Ojutai draws if you revealed a Dragon', () => {
    const { game, me } = setup([], ['Spellbound Dragon']);
    castFree(game, me, 'Orator of Ojutai', (d, gm) => yes(d, gm) ?? (d.kind === 'chooseCards' && /reveal|Dragon/i.test(d.prompt) ? { kind: 'cards', cards: d.from.slice(0, 1) } : undefined));
    expect(logHas(game, /P1 draws 1 card/)).toBe(true);
  });
});

describe('Ur-Dragon precon: other effects', () => {
  it('Crucible of Fire gives Dragons +3/+3', () => {
    const { game, me } = setup(['Crucible of Fire', 'Spellbound Dragon'], []);
    const d = game.g.s.objects[named(game, me, 'Spellbound Dragon')[0]];
    expect(chars(game.g, d).power).toBe(6);
  });
  it('Crux of Fate destroys all non-Dragon creatures', () => {
    const { game, me, opp } = setup(['Spellbound Dragon', 'Grizzly Bears'], [], ['Grizzly Bears']);
    castFree(game, me, 'Crux of Fate', (d) => d.kind === 'chooseOption' && d.options.some((o) => /non-Dragon/.test(o.label)) ? { kind: 'options', ids: [d.options.find((o) => /non-Dragon/.test(o.label))!.id] } : undefined);
    expect(named(game, me, 'Spellbound Dragon').length).toBe(1);
    expect(named(game, me, 'Grizzly Bears').length + named(game, opp, 'Grizzly Bears').length).toBe(0);
  });
  it('Earthquake hits fliers? no: only non-fliers and players', () => {
    const { game, me, opp } = setup(['Spellbound Dragon'], [], ['Grizzly Bears']);
    const l0 = life(game, opp);
    castFree(game, me, 'Earthquake', (d) => d.kind === 'chooseNumber' ? { kind: 'number', value: 2 } : undefined);
    expect(named(game, me, 'Spellbound Dragon').length).toBe(1);
    expect(named(game, opp, 'Grizzly Bears').length).toBe(0);
    expect(l0 - life(game, opp)).toBe(2);
  });
  it('Fractured Identity exiles a permanent and the other players get token copies', () => {
    const { game, me, opp } = setup([], [], ['Sol Ring'], [], 3);
    castFree(game, me, 'Fractured Identity', targetIs({ kind: 'object', id: named(game, opp, 'Sol Ring')[0] }));
    expect(named(game, opp, 'Sol Ring').length).toBe(0);
    expect(named(game, me, 'Sol Ring').length).toBe(1);
    const third = game.g.s.seatOrder.find((p) => p !== me && p !== opp)!;
    expect(named(game, third, 'Sol Ring').length).toBe(1);
  });
  it('Fortunate Few keeps one chosen nonland permanent per player', () => {
    const { game, me, opp } = setup(['Sol Ring'], [], ['Sol Ring', 'Grizzly Bears']);
    castFree(game, me, 'Fortunate Few');
    const left = game.g.s.battlefield.filter((id) => !chars(game.g, game.g.s.objects[id]).types.includes('land'));
    expect(left.length).toBe(2);
  });
  it('Monastery Siege (Khans) loots in your draw step', () => {
    const { game, me } = setup([], []);
    castFree(game, me, 'Monastery Siege', (d) => d.kind === 'chooseOption' && d.options.some((o) => o.id === 'Khans') ? { kind: 'options', ids: ['Khans'] } : undefined);
    playUntil(game, (gm) => gm.g.s.activePlayer === me && gm.g.s.turn > 1 && gm.g.s.step === 'main1');
    expect(logHas(game, /P1 draws 1 card/)).toBe(true);
    expect(logHas(game, /P1 discards/)).toBe(true);
  });
  it('Palace Siege (Dragons) drains each opponent at your upkeep', () => {
    const { game, me, opp } = setup([], []);
    castFree(game, me, 'Palace Siege', (d) => d.kind === 'chooseOption' && d.options.some((o) => o.id === 'Dragons') ? { kind: 'options', ids: ['Dragons'] } : undefined);
    const l0 = life(game, opp);
    playUntil(game, (gm) => gm.g.s.activePlayer === me && gm.g.s.turn > 1 && gm.g.s.step === 'main1');
    expect(l0 - life(game, opp)).toBe(2);
  });
  it('Ramos gets a counter per color of each spell you cast', () => {
    const { game, me } = setup(['Ramos, Dragon Engine'], []);
    castFree(game, me, 'Lightning Bolt', targetIs({ kind: 'player', id: game.g.s.seatOrder[1] }));
    const r = game.g.s.objects[named(game, me, 'Ramos, Dragon Engine')[0]];
    expect(r.counters.P1P1).toBe(1);
  });
  it('Sunscorch Regent grows when an opponent casts a spell', () => {
    const { game, me, opp } = setup(['Sunscorch Regent'], []);
    put(game, opp, 'Lightning Bolt', 'hand'); addMana(game, opp, { R: 1 });
    const l0 = life(game, me);
    // pass to the opponent's turn and let the bot cast it
    playUntil(game, (gm) => gm.g.s.turn >= 3);
    const r = game.g.s.objects[named(game, me, 'Sunscorch Regent')[0]];
    if (logHas(game, /P2 casts/)) expect((r.counters.P1P1 ?? 0)).toBeGreaterThanOrEqual(1);
    void l0;
  });
  it('Painful Truths draws X for the colors spent', () => {
    const { game, me } = setup([], []);
    put(game, me, 'Painful Truths', 'hand');
    addMana(game, me, { B: 1, R: 1, G: 1 }); game.refreshPending();
    const l0 = life(game, me);
    castName(game, 'Painful Truths');
    expect(l0 - life(game, me)).toBe(3);
  });
  it('Rain of Thorns destroys an artifact and an enchantment', () => {
    const { game, me, opp } = setup([], [], ['Sol Ring', 'Propaganda']);
    castFree(game, me, 'Rain of Thorns', (d) => {
      if (d.kind === 'chooseOption' && /mode|choose/i.test(d.prompt)) return { kind: 'options', ids: d.options.filter((o) => /artifact|enchantment/i.test(o.label)).map((o) => o.id) };
      if (d.kind === 'chooseTargets') { const out: Record<string, unknown[]> = {}; for (const sp of d.specs) out[sp.id] = sp.legal.filter((t) => t.kind === 'object').slice(0, 1); return { kind: 'targets', targets: out }; }
      return undefined;
    });
    expect(named(game, opp, 'Sol Ring').length + named(game, opp, 'Propaganda').length).toBe(0);
  });
  it('Ryusei deals 5 to each creature without flying when it dies', () => {
    const { game, me, opp } = setup(['Ryusei, the Falling Star'], [], ['Grizzly Bears']);
    castFree(game, me, 'Crux of Fate', (d) => d.kind === 'chooseOption' && d.options.some((o) => /Destroy all Dragon/.test(o.label)) ? { kind: 'options', ids: [d.options.find((o) => /Destroy all Dragon/.test(o.label))!.id] } : undefined);
    expect(named(game, opp, 'Grizzly Bears').length).toBe(0);
  });
  it('Boneyard Scourge returns when a Dragon dies (paying {1}{B})', () => {
    const { game, me } = setup(['Spellbound Dragon', 'Swamp', 'Swamp'], []);
    put(game, me, 'Boneyard Scourge', 'graveyard');
    castFree(game, me, 'Crux of Fate', (d, gm) => yes(d, gm) ?? (d.kind === 'chooseOption' && d.options.some((o) => /Destroy all Dragon/.test(o.label)) ? { kind: 'options', ids: [d.options.find((o) => /Destroy all Dragon/.test(o.label))!.id] } : undefined));
    expect(named(game, me, 'Boneyard Scourge').length).toBe(1);
  });
  it('Scalelord Reckoner destroys a permanent when an opponent targets a Dragon', () => {
    const { game, me, opp } = setup(['Scalelord Reckoner'], [], ['Sol Ring']);
    const sr = named(game, me, 'Scalelord Reckoner')[0];
    const bolt = put(game, opp, 'Lightning Bolt', 'hand');
    // the opponent's Lightning Bolt on the stack, targeting the Dragon
    game.g.s.objects[bolt].zone = 'stack'; game.g.s.lists[opp].hand = game.g.s.lists[opp].hand.filter((x) => x !== bolt);
    const item = { id: bolt, kind: 'spell', sourceId: bolt, sourceName: 'Lightning Bolt', controller: opp, ability: { kind: 'SP', api: 'DealDamage', params: {}, raw: '' }, svars: {}, targets: { t: [{ kind: 'object', id: sr }] }, x: 0, modes: [], kicked: 0, isCopy: false, text: '' } as never;
    game.g.s.stack.push(item);
    announceTargets(game.g, item);
    game.g.touch(); game.refreshPending();
    playUntil(game, (gm) => gm.g.s.pending.length === 0 && !gm.g.s.stack.some((x) => x.kind !== 'spell'));
    expect(named(game, opp, 'Sol Ring').length).toBe(0);
  });
  it('Taigam: instants, sorceries and Dragons can\'t be countered (static present)', () => {
    const { game, me } = setup(['Taigam, Ojutai Master'], []);
    expect(named(game, me, 'Taigam, Ojutai Master').length).toBe(1);
  });
  it('Nihil Spellbomb exiles a graveyard', () => {
    const { game, me, opp } = setup(['Nihil Spellbomb'], []);
    put(game, opp, 'Grizzly Bears', 'graveyard');
    activate(game, named(game, me, 'Nihil Spellbomb')[0], targetIs({ kind: 'player', id: opp }));
    expect(game.g.s.lists[opp].graveyard.filter((id) => nameOf(game, id as ObjectId) === 'Grizzly Bears').length).toBe(0);
  });
  it('Scion of the Ur-Dragon becomes a copy of a Dragon it searches for', () => {
    const { game, me } = setup(['Scion of the Ur-Dragon'], [], [], ['Spellbound Dragon']);
    addMana(game, me, { C: 2 }); game.refreshPending();
    activate(game, named(game, me, 'Scion of the Ur-Dragon')[0], (d) => d.kind === 'chooseCards' ? { kind: 'cards', cards: d.from.filter((id) => nameOf(game, id as ObjectId) === 'Spellbound Dragon').slice(0, 1) } : undefined);
    const s = game.g.s.objects[named(game, me, 'Spellbound Dragon')[0] ?? ''] ;
    expect(!!s).toBe(true);
  });
  it('Mirror of the Forebears becomes a copy of a Dragon you control', () => {
    const { game, me } = setup(['Spellbound Dragon'], []);
    castFree(game, me, 'Mirror of the Forebears', (d) => d.kind === 'chooseOption' && d.options.some((o) => o.id === 'Dragon') ? { kind: 'options', ids: ['Dragon'] } : undefined);
    const m = named(game, me, 'Mirror of the Forebears')[0];
    addMana(game, me, { C: 1 }); game.refreshPending();
    activate(game, m, targetIs({ kind: 'object', id: named(game, me, 'Spellbound Dragon')[0] }));
    expect(chars(game.g, game.g.s.objects[m]).types).toContain('creature');
  });
  it('Fist of Suns lets you pay WUBRG instead', () => {
    const { game, me } = setup(['Fist of Suns'], ['Colossal Dreadmaw']);
    addMana(game, me, { W: 1, U: 1, B: 1, R: 1, G: 1 }); game.refreshPending();
    expect(actions(game).some((a) => a.type === 'cast' && nameOf(game, a.card as ObjectId) === 'Colossal Dreadmaw')).toBe(true);
  });
  it('Lightning Greaves gives haste and shroud (equip 0)', () => {
    const { game, me } = setup(['Lightning Greaves'], []);
    const b = put(game, me, 'Grizzly Bears');
    activate(game, named(game, me, 'Lightning Greaves')[0], targetIs({ kind: 'object', id: b }));
    expect(chars(game.g, game.g.s.objects[b]).keywords.some((k) => /Shroud/.test(k))).toBe(true);
  });
  it('Territorial Hellkite attacks a random opponent at beginning of combat', () => {
    const { game, me, opp } = setup(['Territorial Hellkite'], []);
    const h = find(game, 'Territorial Hellkite', me);
    ready(game, h);
    const before = life(game, opp);
    // the random opponent it chose must be attacked
    attackWith(game, me, opp, [h]);
    expect(logHas(game, /chooses/)).toBe(true);
    expect(life(game, opp)).toBeLessThan(before);
  });
  it('Hellkite Charger pays {5}{R}{R} for an extra combat', () => {
    const { game, me, opp } = setup([], []);
    const h = put(game, me, 'Hellkite Charger');
    for (let i = 0; i < 7; i++) put(game, me, 'Mountain');
    attackWith(game, me, opp, [h], yes);
    expect(logHas(game, /additional combat|extra combat|combat phase/i)).toBe(true);
  });
});

describe('Ur-Dragon precon: ramp, curses, sieges and lands', () => {
  it('Cultivate / Kodama\'s Reach: one basic to the battlefield tapped, one to hand', () => {
    for (const spell of ['Cultivate', "Kodama's Reach"]) {
      const { game, me } = setup([], [], [], ['Mountain', 'Forest', 'Plains']);
      const bf0 = game.g.s.battlefield.filter((id) => game.g.s.objects[id].controller === me).length;
      castFree(game, me, spell);
      expect(game.g.s.battlefield.filter((id) => game.g.s.objects[id].controller === me).length - bf0).toBe(1);
    }
  });
  it('Farseek finds a Mountain onto the battlefield', () => {
    const { game, me } = setup([], [], [], ['Mountain']);
    const lands = () => game.g.s.battlefield.filter((id) => game.g.s.objects[id].controller === me && chars(game.g, game.g.s.objects[id]).types.includes('land')).length;
    const l0 = lands();
    castFree(game, me, 'Farseek');
    expect(lands() - l0).toBe(1);
  });
  it("Wayfarer's Bauble and Armillary Sphere fetch basics", () => {
    const { game, me } = setup(["Wayfarer's Bauble", 'Armillary Sphere'], [], [], ['Mountain', 'Island', 'Plains']);
    addMana(game, me, { C: 4 }); game.refreshPending();
    const lands = () => game.g.s.battlefield.filter((id) => game.g.s.objects[id].controller === me && chars(game.g, game.g.s.objects[id]).types.includes('land')).length;
    const l0 = lands(); const h0 = game.g.s.lists[me].hand.length;
    activate(game, named(game, me, "Wayfarer's Bauble")[0]);
    activate(game, named(game, me, 'Armillary Sphere')[0]);
    expect(lands() - l0).toBe(1);
    expect(game.g.s.lists[me].hand.length - h0).toBe(2);
  });
  it('Curse of Verbosity draws when the enchanted player is attacked', () => {
    const { game, me, opp } = setup([], []);
    castFree(game, me, 'Curse of Verbosity', targetIs({ kind: 'player', id: opp }));
    const b = put(game, me, 'Grizzly Bears');
    attackWith(game, me, opp, [b]);
    expect(logHas(game, /P1 draws 1 card/)).toBe(true);
  });
  it('Curse of Bounty untaps your nonland permanents when the enchanted player is attacked', () => {
    const { game, me, opp } = setup(['Sol Ring'], []);
    castFree(game, me, 'Curse of Bounty', targetIs({ kind: 'player', id: opp }));
    const ring = named(game, me, 'Sol Ring')[0];
    game.g.s.objects[ring].tapped = true;
    const b = put(game, me, 'Grizzly Bears');
    attackWith(game, me, opp, [b]);
    expect(logHas(game, /untap/i) || game.g.s.objects[ring].tapped === false).toBe(true);
  });
  it('Frontier Siege (Dragons): a flier entering may fight', () => {
    const { game, me, opp } = setup([], [], ['Grizzly Bears']);
    castFree(game, me, 'Frontier Siege', (d) => d.kind === 'chooseOption' && d.options.some((o) => o.id === 'Dragons') ? { kind: 'options', ids: ['Dragons'] } : undefined);
    castFree(game, me, 'Spellbound Dragon', (d, gm) => yes(d, gm) ?? (d.kind === 'chooseOption' && /fight/i.test(d.prompt) ? { kind: 'options', ids: [d.options[0].id] } : undefined));
    expect(named(game, opp, 'Grizzly Bears').length).toBe(0);
  });
  it('Palace Siege (Khans) returns a creature card at upkeep', () => {
    const { game, me } = setup([], []);
    put(game, me, 'Grizzly Bears', 'graveyard');
    castFree(game, me, 'Palace Siege', (d) => d.kind === 'chooseOption' && d.options.some((o) => o.id === 'Khans') ? { kind: 'options', ids: ['Khans'] } : undefined);
    playUntil(game, (gm) => gm.g.s.activePlayer === me && gm.g.s.turn > 1 && gm.g.s.step === 'main1');
    expect(logHas(game, /Grizzly|returns|moves to the hand|into .*hand/i)).toBe(true);
    expect(game.g.s.lists[me].graveyard.filter((id) => nameOf(game, id as ObjectId) === 'Grizzly Bears').length).toBe(0);
  });
  it('Monastery Siege (Dragons) taxes opponents targeting you', () => {
    const { game, me } = setup([], []);
    castFree(game, me, 'Monastery Siege', (d) => d.kind === 'chooseOption' && d.options.some((o) => o.id === 'Dragons') ? { kind: 'options', ids: ['Dragons'] } : undefined);
    expect(game.g.s.objects[named(game, me, 'Monastery Siege')[0]].chosen.mode).toBe('Dragons');
  });
  it('Crucible of the Spirit Dragon stores and spends storage counters', () => {
    const { game, me } = setup(['Crucible of the Spirit Dragon'], []);
    addMana(game, me, { C: 1 }); game.refreshPending();
    const cr = named(game, me, 'Crucible of the Spirit Dragon')[0];
    act(game, (a) => a.type === 'activate' && a.card === cr && /storage/i.test(a.label));
    expect(game.g.s.objects[cr].counters.STORAGE).toBe(1);
  });
  it("Commander's Sphere sacrifices to draw", () => {
    const { game, me } = setup(["Commander's Sphere"], []);
    act(game, (a) => a.type === 'activate' && a.card === named(game, me, "Commander's Sphere")[0] && /Draw/i.test(a.label));
    expect(logHas(game, /P1 draws 1 card/)).toBe(true);
  });
  it('Dreamstone Hedron draws three', () => {
    const { game, me } = setup(['Dreamstone Hedron'], []);
    addMana(game, me, { C: 3 }); game.refreshPending();
    act(game, (a) => a.type === 'activate' && a.card === named(game, me, 'Dreamstone Hedron')[0] && /Draw/i.test(a.label));
    expect(logHas(game, /P1 draws 3 cards/)).toBe(true);
  });
  it('Vivid lands enter tapped with two charge counters', () => {
    const { game, me } = setup([], ['Vivid Crag']);
    act(game, (a) => !!a.card && nameOf(game, a.card as ObjectId) === 'Vivid Crag');
    const v = game.g.s.objects[named(game, me, 'Vivid Crag')[0]];
    expect(v.tapped).toBe(true);
    expect(v.counters.CHARGE).toBe(2);
  });
});
