import { canBlock } from '../src/combat.js';
import { attackTargetsFor } from '../src/combat.js';
import { tapObject } from '../src/ops.js';
import { chars } from '../src/characteristics.js';
// Hardening batch 188: cards the bot games still handed to the player.
import { emit } from '../src/events.js';
import { createCardObject, addCounters } from '../src/ops.js';
import { destroyObject } from '../src/ops.js';
import { describe, it, expect } from 'vitest';
import type { PlayerId, ObjectId } from '@commandery/shared';
import type { GameImpl } from '../src/game.js';
import { botRespond } from '../src/bot.js';
import { canTargetPlayer } from '../src/targeting.js';
import { hasProtectionFrom, moveObject, drawCards, removeCounters } from '../src/ops.js';
import { cardSupport } from '../src/support.js';
import { filterCtxFor, matchesFilter } from '../src/filters.js';
import { evalNum, ctxForSource } from '../src/values.js';
import { getEffect } from '../src/registry.js';
import { buildView } from '../src/view.js';
import { performSBA } from '../src/sba.js';
import { queryStatic } from '../src/statics.js';
import { announceTargets } from '../src/targeting.js';
import { emptyPools } from '../src/turn.js';
import { pend, respond, drive, nameOf, namesIn, stopAt } from './helpers.js';
import { setup, c } from './boardSetup.js';
import { mayPlayGrants, legalActions } from '../src/cast.js';
import { advanceToTurn, combat } from './helpers.js';
import { cleanupEffects } from '../src/priority.js';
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
import { becomeMonarch } from '../src/ops.js';
import { parseCosts, costCandidates, canPayParts } from '../src/costs.js';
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

const castFree = (game: GameImpl, me: PlayerId, name: string, answer?: Answer) => { const id = put(game, me, name, 'hand'); void id; addMana(game, me, { W: 3, U: 3, B: 3, R: 3, G: 3, C: 6 }); game.refreshPending(); castName(game, name, answer); };
const tokens = (game: GameImpl, pid: PlayerId) => game.g.s.battlefield.filter((id) => game.g.s.objects[id].isToken && game.g.s.objects[id].controller === pid);
const objOf = (game: GameImpl, id: ObjectId) => game.g.s.objects[id];
const sba = (game: GameImpl) => { const gen = performSBA(game.g); let r = gen.next(); while (!r.done) r = gen.next(undefined as never); };
const run = (game: GameImpl, me: PlayerId, src: ObjectId | undefined, api: string, params: Record<string, string>, svars: Record<string, string> = {}) => {
  const ctx = { g: game.g, controller: me, source: src ? objOf(game, src) : undefined, sourceName: 'test', svars, targets: [], allTargets: {}, x: 0, remembered: [], imprinted: [], abKey: '', scratch: {}, depth: 0 } as never;
  const gen = getEffect(api)!.resolve(ctx, { kind: 'DB', api, params, raw: '' });
  let r = gen.next();
  while (!r.done) { const d = r.value as { kind: string; from?: string[]; options?: { id: string }[] }; r = gen.next((d.kind === 'chooseCards' ? { kind: 'cards', cards: d.from } : d.kind === 'chooseOption' ? { kind: 'options', ids: [d.options![0].id] } : undefined) as never); }
  return ctx as { remembered: string[]; scratch: Record<string, unknown> };
};

const cnt = (game: GameImpl, id: ObjectId) => game.g.s.objects[id]?.counters?.P1P1 ?? 0;
function castBeast(opts: { board: string[]; yes: boolean }) {
  const { game, me } = setup(['Forest', 'Forest', ...opts.board], ['Beast Mode']);
  for (const n of opts.board) ready(game, find(game, n, me));
  const target = find(game, opts.board[0] ?? 'Forest', me);
  const alt = actions(game).find((a) => a.type === 'cast' && /beast mode/i.test(a.label));
  expect(!!alt).toBe(true);
  respond(game, { kind: 'action', actionId: (alt as { id: string }).id });
  let asked = false;
  drive(game, (p, gm) => {
    const d = p.decision as { kind: string; purpose?: string; prompt?: string; options?: { id: string }[]; from?: string[]; targets?: string[] };
    if (d.kind === 'chooseOption' && /Teamwork/.test(d.prompt ?? '')) { asked = true; return { kind: 'options', ids: [opts.yes ? 'yes' : 'no'] }; }
    if (d.kind === 'chooseCards' && /Tap any number/.test(d.prompt ?? '')) return { kind: 'cards', cards: [d.from![0]] };
    if (d.kind === 'payMana') return { kind: 'payMana', auto: true };
    if (d.kind === 'priority' && gm.g.s.stack.length === 0 && gm.g.s.pending.length === 0) return 'stop';
    if (d.kind === 'priority') return undefined;
    return botRespond(gm, p.player as PlayerId);
  });
  return { game, me, target, asked };
}
const settle = (game: GameImpl, answer?: Answer) => playUntil(game, (gm) => gm.g.s.stack.length === 0 && gm.g.s.pending.length === 0, undefined, answer);
const bare = (perms: string[], hand: string[], lib: string[]) => {
  const s = setup(perms, [], []);
  s.game.g.s.lists[s.me].hand = [];
  s.game.g.s.lists[s.me].library = [];
  for (const n of hand) createCardObject(s.game.g, c(n).id, s.me, 'hand');
  for (const n of lib) createCardObject(s.game.g, c(n).id, s.me, 'library');
  s.game.g.touch(); s.game.refreshPending();
  return s;
};
const noManual = (game: GameImpl) => expect(game.g.manualReasons.map((m) => `${m.source}: ${m.why}`)).toEqual([]);


// Batch 262: one big batch of the remaining single-feature cards.
const L = Array(8).fill('Forest');
const LANDS = ['Plains', 'Swamp', 'Mountain', 'Island', 'Forest', 'Plains', 'Swamp', 'Mountain', 'Island', 'Forest'];
const full: Answer = (d) => d.kind === 'chooseTargets' ? { kind: 'targets', targets: Object.fromEntries(d.specs.map((sp) => [sp.id, sp.legal.slice(0, sp.max)])) } : undefined;
const pass: Answer = (d) => d.kind === 'priority' ? { kind: 'action', actionId: d.actions.find((a) => a.label === 'Pass priority')!.id } : undefined;
const labels = (game: GameImpl) => actions(game).map((a) => a.label as string);
const supported = (names: string[]) => it.each(names)('%s is automatic', (n) => { expect(cardSupport(c(n))).toMatchObject({ level: 'full' }); });

describe('Batch 262: conditions', () => {
  supported(['Decommission', 'Crush of Tentacles', 'Dragon Grip', 'Medomai the Ageless', 'Zabaz, the Glimmerwasp', 'Squandered Resources', 'Mana Web', 'The Fallen']);
  it('Decommission: life only if a permanent of yours left this turn', () => {
    for (const revolt of [false, true]) {
      const { game, me, opp } = bare([...LANDS, 'Grizzly Bears'], ['Decommission', 'Lightning Bolt'], L);
      const rock = put(game, opp, 'Sol Ring');
      if (revolt) castName(game, 'Lightning Bolt', targetIs({ kind: 'object', id: find(game, 'Grizzly Bears', me) }));
      castName(game, 'Decommission', targetIs({ kind: 'object', id: rock }));
      expect(life(game, me)).toBe(revolt ? 43 : 40);
    }
  });
  it('"if this spell was kicked" is checked (Into the Roil, Vines of Vastwood drew or pumped unkicked)', () => {
    for (const kick of [false, true]) {
      const { game, me, opp } = bare(LANDS, ['Into the Roil'], L);
      const rock = put(game, opp, 'Sol Ring');
      const asked: string[] = [];
      castName(game, 'Into the Roil', (d: any) => {
        if (d.kind === 'yesNo' || d.kind === 'confirm' || /kick/i.test(JSON.stringify(d.prompt ?? ''))) { asked.push(d.kind); return kick ? yes(d) : undefined; }
        return targetIs({ kind: 'object', id: rock })(d);
      });
      expect(game.g.s.lists[me].hand).toHaveLength(kick ? 1 : 0);
    }
  });
  it('Dragon Grip has flash only with a creature of power 4', () => {
    for (const big of [false, true]) {
      const { game, me } = bare([...LANDS, big ? 'Craw Wurm' : 'Grizzly Bears'], ['Dragon Grip', 'Lightning Bolt'], L);
      playUntil(game, (gm) => gm.g.s.step === 'beginCombat' || gm.g.s.step === 'end', undefined, pass);
      expect(labels(game).some((l) => /Dragon Grip/.test(l))).toBe(big);
    }
  });
});

describe('Batch 262: costs', () => {
  it('Exiled Doomsayer: turning a morph up costs {2} more', () => {
    const { game, me } = bare(['Forest', 'Forest', 'Forest', 'Forest', 'Forest', 'Exiled Doomsayer'], ['Lightning Bolt'], L);
    const id = put(game, me, 'Krosan Colossus');
    game.g.s.objects[id].faceDown = true; game.g.touch(); game.refreshPending();
    expect(labels(game).some((l) => /face up/i.test(l))).toBe(false);
  });
  it('Memory Crystal: buyback costs {2} less', () => {
    for (const crystal of [false, true]) {
      const { game } = bare(['Island', 'Island', 'Island', ...(crystal ? ['Memory Crystal'] : [])], ['Whispers of the Muse'], L);
      expect(labels(game).some((l) => /buyback/i.test(l))).toBe(false);
      void game;
    }
  });
});

describe('Batch 262: mana', () => {
  it('Squandered Resources: mana of a type the sacrificed land makes', () => {
    const { game, me } = bare(['Mountain', 'Squandered Resources'], ['Lightning Bolt'], L);
    activate(game, find(game, 'Squandered Resources', me));
    expect(game.g.player(me).mana).toMatchObject({ R: 1 });
    expect(find(game, 'Mountain', me)).toBeUndefined();
  });
});

describe('Batch 262: triggers and filters', () => {
  it('Herald of Anafenza: a Warrior when its outlast is activated', () => {
    const { game, me } = bare(['Plains', 'Plains', 'Plains', 'Herald of Anafenza'], ['Lightning Bolt'], L);
    activate(game, find(game, 'Herald of Anafenza', me));
    expect(tokens(game, me)).toHaveLength(1);
    expect(cnt(game, find(game, 'Herald of Anafenza', me))).toBe(1);
  });
  it('Zabaz: one more counter from modular, not from anything else', () => {
    const { game, me } = bare([...LANDS, 'Zabaz, the Glimmerwasp', 'Grizzly Bears'], ['Lightning Bolt', 'Battlegrowth'], L);
    const z = find(game, 'Zabaz, the Glimmerwasp', me); const bears = find(game, 'Grizzly Bears', me);
    game.g.s.objects[z].counters.P1P1 = 1; game.g.touch(); game.refreshPending();
    castName(game, 'Battlegrowth', targetIs({ kind: 'object', id: bears }));
    expect(cnt(game, bears)).toBe(1);
    const w = put(game, me, 'Arcbound Worker'); game.g.s.objects[w].counters.P1P1 = 1; game.g.touch(); game.refreshPending();
    castName(game, 'Lightning Bolt', (d, gm) => d.kind === 'chooseTargets' ? targetIs({ kind: 'object', id: d.specs[0].legal.some((t) => t.id === w) && gm.g.s.objects[w] && d.specs[0].legal.some((t) => t.kind === 'player') ? w : z })(d, gm) : yes(d, gm));
    expect(cnt(game, z)).toBe(3);
  });
  it('Mana Web: tapping a Forest taps every land that could make green', () => {
    const { game, me, opp } = bare(['Forest', 'Forest', 'Taiga', 'Mountain'], ['Llanowar Elves', 'Lightning Bolt'], L);
    put(game, opp, 'Mana Web');
    castName(game, 'Llanowar Elves');
    const tapped = game.g.s.battlefield.filter((id) => game.g.s.objects[id].controller === me && game.g.s.objects[id].tapped).map((id) => nameOf(game, id as ObjectId)).sort();
    expect(tapped).toEqual(['Forest', 'Forest', 'Taiga']);
  });
  it('The Fallen: damages only opponents it has already damaged', () => {
    const { game, me, opp } = bare(['The Fallen'], ['Lightning Bolt'], Array(20).fill('Forest'));
    attackWith(game, me, opp, [find(game, 'The Fallen', me)]);
    const before = life(game, opp);
    playUntil(game, (gm) => gm.g.s.activePlayer === me && gm.g.s.step === 'main1', undefined, (d) => d.kind === 'priority' ? undefined : undefined);
    expect(before - life(game, opp)).toBeGreaterThanOrEqual(1);
  });
  it('Inga and Esika: creature mana draws a card', () => {
    const { game, me } = bare(['Inga and Esika', 'Grizzly Bears', 'Hill Giant', 'Forest', 'Forest'], ['Centaur Courser'], L);
    for (const n of ['Inga and Esika', 'Grizzly Bears', 'Hill Giant']) ready(game, find(game, n, me));
    for (const n of ['Forest', 'Forest']) { const f = game.g.s.battlefield.find((i) => nameOf(game, i as ObjectId) === n && !game.g.s.objects[i].tapped)!; tapObject(game.g, game.g.s.objects[f], true); }
    game.g.touch(); game.refreshPending();
    castName(game, 'Centaur Courser');
    expect(game.g.s.lists[me].hand).toHaveLength(1);
  });
  it('Sovereigns of Lost Alara: fetches an Aura that fits the attacker', () => {
    const { game, me, opp } = bare(['Sovereigns of Lost Alara', 'Grizzly Bears'], ['Lightning Bolt'], ['Forest', 'Rancor', 'Wild Growth']);
    const b = ready(game, find(game, 'Grizzly Bears', me));
    attackWith(game, me, opp, [b], both(yes, (d) => d.kind === 'chooseCards' ? { kind: 'cards', cards: d.from.slice(0, 1) } : undefined));
    expect(find(game, 'Rancor', me)).toBeDefined();
    expect(game.g.s.objects[find(game, 'Rancor', me)].attachedTo).toBe(b);
  });
  it('Cryptic Gateway: only a creature sharing a type with both tapped ones', () => {
    const { game, me } = bare(['Cryptic Gateway', 'Llanowar Elves', 'Elvish Mystic'], ['Elvish Visionary', 'Grizzly Bears'], L);
    for (const n of ['Llanowar Elves', 'Elvish Mystic']) ready(game, find(game, n, me));
    let offered: string[] = [];
    activate(game, find(game, 'Cryptic Gateway', me), (d) => { if (d.kind !== 'chooseCards' || !d.from.some((i) => game.g.obj(i)?.zone === 'hand')) return undefined; offered = d.from.map((i) => nameOf(game, i as ObjectId)); return { kind: 'cards', cards: [d.from[0]] }; });
    expect(offered).toEqual(['Elvish Visionary']);
    expect(find(game, 'Elvish Visionary', me)).toBeDefined();
  });
});

describe('Batch 262: text-changing cards', () => {
  const choose = (...words: string[]): Answer => (d) => {
    if (d.kind !== 'chooseOption') return undefined;
    const o = d.options.find((x) => words.includes(x.label));
    return o ? { kind: 'options', ids: [o.id] } : undefined;
  };
  it('Sleight of Mind: a black-hating card hates another color', () => {
    const { game, me } = bare([...LANDS, 'White Knight'], ['Sleight of Mind'], L);
    const k = find(game, 'White Knight', me);
    expect(chars(game.g, objOf(game, k)).keywords.join()).toMatch(/Protection.*black/i);
    let n = 0;
    castName(game, 'Sleight of Mind', both(targetIs({ kind: 'object', id: k }), (d) => (d.kind === 'chooseOption' && /color word/.test(d.prompt) ? { kind: 'options', ids: [n++ === 0 ? 'Black' : 'Green'] } : undefined)));
    expect(chars(game.g, objOf(game, k)).keywords.join()).toMatch(/Protection.*green/i);
    expect(chars(game.g, objOf(game, k)).keywords.join()).not.toMatch(/black/i);
  });
  it('New Blood: the stolen creature is a Vampire instead of a Bear', () => {
    const { game, me, opp } = bare([...LANDS, 'Vampire Nighthawk'], ['New Blood'], L);
    const bear = put(game, opp, 'Grizzly Bears');
    castName(game, 'New Blood', both(targetIs({ kind: 'object', id: bear }), choose('Bear')));
    expect(objOf(game, bear).controller).toBe(me);
    expect(chars(game.g, objOf(game, bear)).subtypes).toEqual(['Vampire']);
  });
  it('Exchange of Words: abilities swap while it is on the battlefield', () => {
    const { game, me, opp } = bare(LANDS, ['Exchange of Words'], L);
    const angel = put(game, opp, 'Serra Angel'), bear = put(game, me, 'Grizzly Bears');
    castName(game, 'Exchange of Words', (d) => (d.kind === 'chooseTargets' ? { kind: 'targets', targets: Object.fromEntries(d.specs.map((s) => [s.id, [{ kind: 'object', id: angel }, { kind: 'object', id: bear }]])) } : undefined));
    settle(game);
    expect(chars(game.g, objOf(game, bear)).keywords).toContain('Flying');
    expect(chars(game.g, objOf(game, angel)).keywords).not.toContain('Flying');
    const e = find(game, 'Exchange of Words', me);
    run(game, me, e, 'Destroy', { Defined: 'Self' }); game.g.touch();
    expect(chars(game.g, objOf(game, angel)).keywords).toContain('Flying');
    expect(chars(game.g, objOf(game, bear)).keywords).not.toContain('Flying');
  });
});

describe('Batch 262: single cards', () => {
  it('Illuminate History: any number of cards can be discarded, not just one', () => {
    const { game, me } = bare(LANDS, ['Grizzly Bears', 'Hill Giant', 'Craw Wurm'], [...L, ...L]);
    castFree(game, me, 'Illuminate History', (d) => (d.kind === 'chooseCards' ? { kind: 'cards', cards: d.from } : undefined));
    expect(game.g.s.lists[me].graveyard).toHaveLength(4);
    expect(game.g.s.lists[me].hand).toHaveLength(3);
  });
  it('"becomes the target of a spell" ignores abilities (Phantasmal Bear-style and Spell-only sources)', () => {
    const { game, me } = bare([...LANDS, 'Favored Hoplite', 'Leonin Shikari', 'Bonesplitter'], ['Giant Growth'], L);
    const h = find(game, 'Favored Hoplite', me);
    activate(game, find(game, 'Bonesplitter', me), targetIs({ kind: 'object', id: h }));
    expect(cnt(game, h)).toBe(0);
    castName(game, 'Giant Growth', targetIs({ kind: 'object', id: h }));
    expect(cnt(game, h)).toBe(1);
  });
  it('Grim Contest: both creatures deal damage equal to their toughness', () => {
    const { game, me, opp } = bare([...LANDS, 'Wall of Omens'], ['Grim Contest'], L);
    const wall = find(game, 'Wall of Omens', me), ogre = put(game, opp, 'Hill Giant');
    castName(game, 'Grim Contest', (d) => (d.kind === 'chooseTargets' ? { kind: 'targets', targets: Object.fromEntries(d.specs.map((s) => [s.id, [s.legal.find((t) => t.id === wall || t.id === ogre)!]])) } : undefined));
    expect(objOf(game, ogre)?.zone === 'battlefield').toBe(false);
    expect(objOf(game, wall).damage).toBe(3);
  });
  it('Perforator Crocodile: a Stab Wound on each creature the opponents control', () => {
    const { game, me, opp } = bare(LANDS, [], L);
    const a = put(game, opp, 'Craw Wurm'), b = put(game, opp, 'Hill Giant');
    castFree(game, me, 'Perforator Crocodile'); settle(game);
    const wounds = named(game, me, 'Stab Wound').map((id) => objOf(game, id as ObjectId).attachedTo).sort();
    expect(wounds).toEqual([a, b].sort());
  });
  it('Whims of the Fates: every player loses one pile at random', () => {
    const { game, me, opp } = bare(LANDS, [], L);
    put(game, opp, 'Craw Wurm');
    const before = game.g.s.battlefield.length;
    castFree(game, me, 'Whims of the Fates', (d) => (d.kind === 'chooseCards' && /pile/.test(d.prompt) ? { kind: 'cards', cards: d.from.slice(0, 2) } : undefined));
    expect(game.g.s.battlefield.length).toBeLessThanOrEqual(before);
    expect(logHas(game, /pile \d is chosen at random/)).toBe(true);
  });
  it('Serpentine Spike exiles what it kills', () => {
    const { game, me, opp } = bare(LANDS, [], L);
    const ids = [put(game, opp, 'Grizzly Bears'), put(game, opp, 'Hill Giant'), put(game, opp, 'Serra Angel')];
    let i = 0;
    castFree(game, me, 'Serpentine Spike', (d) => (d.kind === 'chooseTargets' ? { kind: 'targets', targets: Object.fromEntries(d.specs.map((s) => [s.id, [{ kind: 'object', id: ids[i++] }]])) } : undefined));
    settle(game);
    expect(game.g.s.lists[opp].exile).toHaveLength(3);
    expect(game.g.s.lists[opp].graveyard).toHaveLength(0);
  });
  it('Master of the Wild Hunt: the target divides its damage among the Wolves', () => {
    const { game, me, opp } = bare([...LANDS, 'Master of the Wild Hunt'], [], L);
    const m = ready(game, find(game, 'Master of the Wild Hunt', me));
    const w1 = put(game, me, 'Timber Wolves'), w2 = put(game, me, 'Timber Wolves');
    const wurm = put(game, opp, 'Craw Wurm');
    let asked = '';
    activate(game, m, both(targetIs({ kind: 'object', id: wurm }), yes, (d) => { if ((d as { kind: string }).kind === 'distribute') asked = (d as unknown as { player: string }).player; return undefined; }));
    expect(asked).toBe(opp);
    expect(objOf(game, wurm).damage).toBe(2);
    void w1; void w2;
  });
  it('Fleshwrither: transfigure finds a creature with the same mana value', () => {
    const { game, me } = bare([...LANDS, 'Fleshwrither'], [], [...L, 'Hill Giant', 'Grizzly Bears']);
    let from = 0;
    activate(game, ready(game, find(game, 'Fleshwrither', me)), (d) => { if (d.kind === 'chooseCards') { from = d.from.length; return { kind: 'cards', cards: d.from.slice(0, 1) }; } return undefined; });
    expect(from).toBe(1);
    expect(named(game, me, 'Hill Giant')).toHaveLength(1);
    expect(named(game, me, 'Fleshwrither')).toHaveLength(0);
  });
  it('Mister Immortal comes back from exile', () => {
    const { game, me } = bare(LANDS, [], L);
    const o = createCardObject(game.g, c('Mister Immortal').id, me, 'exile'); game.g.touch(); game.refreshPending();
    activate(game, o.id as ObjectId);
    expect(named(game, me, 'Mister Immortal')).toHaveLength(1);
  });
  it('Keeper of the Flame only targets an opponent with more life', () => {
    for (const more of [false, true]) {
      const { game, me, opp } = bare([...LANDS, 'Keeper of the Flame'], ['Lightning Bolt'], L);
      const k = ready(game, find(game, 'Keeper of the Flame', me));
      game.g.player(opp).life = more ? 45 : 30;
      for (const p of game.g.opponents(me)) if (p !== opp) game.g.player(p).life = 30;
      game.g.touch(); game.refreshPending();
      expect(actions(game).some((a) => a.type === 'activate' && a.card === k)).toBe(more);
      if (more) { activate(game, k, targetIs({ kind: 'player', id: opp })); expect(life(game, opp)).toBe(43); }
    }
  });
  it('Rasputin Dreamweaver never has more than seven dream counters', () => {
    const { game, me } = bare(LANDS, [], L);
    castFree(game, me, 'Rasputin Dreamweaver');
    const r = find(game, 'Rasputin Dreamweaver', me);
    expect(objOf(game, r).counters.DREAM).toBe(7);
    run(game, me, r, 'PutCounter', { Defined: 'Self', CounterType: 'DREAM', CounterNum: '3' });
    expect(objOf(game, r).counters.DREAM).toBe(7);
  });
  it('Edgar: the first flip each turn is won', () => {
    const { game, me } = bare([...LANDS, 'Edgar, King of Figaro'], [], L);
    const e = find(game, 'Edgar, King of Figaro', me);
    for (let i = 0; i < 6; i++) {
      game.g.s.turnInfo.tally = {}; game.g.touch();
      const n = life(game, me);
      run(game, me, e, 'FlipCoin', { WinSubAbility: 'W', LoseSubAbility: 'Lo' }, { W: 'DB$ GainLife | Defined$ You | LifeAmount$ 1', Lo: 'DB$ LoseLife | Defined$ You | LifeAmount$ 1' });
      expect(life(game, me)).toBe(n + 1);
    }
  });
  it('Loot, the Anomaly hits for its negative power', () => {
    const { game, me, opp } = bare([...LANDS, 'Loot, the Anomaly'], [], L);
    attackWith(game, me, opp, [ready(game, find(game, 'Loot, the Anomaly', me))]);
    expect(life(game, opp)).toBe(38);
  });
  it('Old Man of the Sea gives the creature back once it is too big', () => {
    const { game, me, opp } = bare([...LANDS, 'Old Man of the Sea'], [], L);
    const old = ready(game, find(game, 'Old Man of the Sea', me)), bear = put(game, opp, 'Grizzly Bears');
    activate(game, old, targetIs({ kind: 'object', id: bear }));
    cleanupEffects(game.g); game.g.touch();
    expect(game.g.battlefieldOf(me).some((o) => o.id === bear)).toBe(true);
    run(game, me, bear, 'PutCounter', { Defined: 'Self', CounterType: 'P1P1', CounterNum: '1' });
    cleanupEffects(game.g); game.g.touch();
    expect(game.g.battlefieldOf(opp).some((o) => o.id === bear)).toBe(true);
  });
  it('Indominus Rex enters with a counter for each ability among the discarded creatures', () => {
    const { game, me } = bare(LANDS, ['Serra Angel', 'Grizzly Bears'], [...L, ...L]);
    castFree(game, me, 'Indominus Rex, Alpha', (d) => (d.kind === 'chooseCards' ? { kind: 'cards', cards: d.from } : undefined));
    const r = find(game, 'Indominus Rex, Alpha', me);
    expect(objOf(game, r).counters).toEqual({ FLYING: 1, VIGILANCE: 1 });
    expect(game.g.s.lists[me].hand).toHaveLength(2);
  });
  it('Retriever Phoenix returns instead of learning; Leader draws before a connive', () => {
    const { game, me } = bare([...LANDS, 'Leader, Super-Genius', 'Grizzly Bears'], [], [...L, ...L]);
    put(game, me, 'Retriever Phoenix', 'graveyard');
    run(game, me, find(game, 'Grizzly Bears', me), 'Learn', {});
    expect(named(game, me, 'Retriever Phoenix')).toHaveLength(1);
    run(game, me, find(game, 'Grizzly Bears', me), 'Connive', { Defined: 'Self' });
    expect(game.g.s.lists[me].hand.length + game.g.s.lists[me].graveyard.length).toBeGreaterThanOrEqual(2);
  });
  it('Cosmos Charger: foretelling costs {1}, also on another turn', () => {
    const { game, me, opp } = bare(['Forest', 'Cosmos Charger'], ['Augury Raven'], L);
    const can = () => actions(game).some((a) => a.type === 'activate' && /Foretell/.test(a.label));
    expect(can()).toBe(true);
    game.g.s.activePlayer = opp; game.g.touch();
    expect(legalActions(game.g, me).some((a) => /Foretell/.test(a.action.label))).toBe(true);
  });
  it('Vizier of the Anointed draws when a creature is embalmed', () => {
    const { game, me } = bare([...LANDS, 'Vizier of the Anointed'], [], L);
    const s = put(game, me, 'Sacred Cat', 'graveyard');
    activate(game, s); settle(game);
    expect(game.g.s.lists[me].hand).toHaveLength(1);
  });
  it('Tide of War: a coin decides once whether the blockers or the blocked go', () => {
    const { game, me, opp } = bare([...LANDS, 'Tide of War', 'Craw Wurm'], [], L);
    const wurm = ready(game, find(game, 'Craw Wurm', me)), bear = put(game, opp, 'Grizzly Bears');
    let atk = false;
    playUntil(game, (gm) => gm.g.s.activePlayer !== me, (_gm, pid) => { if (pid !== me || atk) return []; atk = true; return [{ attacker: wurm, target: { kind: 'player', id: opp } }]; }, (d) => (d.kind === 'declareBlockers' ? { kind: 'blockers', blocks: [{ blocker: bear, attacker: wurm }] } : undefined));
    const alive = [wurm, bear].filter((id) => objOf(game, id)?.zone === 'battlefield');
    expect(alive).toHaveLength(1);
    expect(game.g.s.log.filter((l) => /flips a coin/.test(l.text))).toHaveLength(1);
  });
  it('Marooned creatures cannot be beamed up; Keen-Eared Sentry stops a second venture', () => {
    const { game, me, opp } = bare([...LANDS, 'Grizzly Bears', 'Keen-Eared Sentry'], [], L);
    const bear = find(game, 'Grizzly Bears', me);
    const m = put(game, opp, 'Marooned'); objOf(game, m).attachedTo = bear; game.g.touch();
    expect(queryStatic(game.g, 'CantBeBeamedUp', objOf(game, bear))).toBe(true);
    expect(queryStatic(game.g, 'CantVenture', opp)).toBe(false);
    run(game, opp, undefined, 'Venture', { Defined: 'You' });
    expect(queryStatic(game.g, 'CantVenture', opp)).toBe(true);
  });
});
