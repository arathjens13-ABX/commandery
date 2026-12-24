// Hardening batch 190: the tutor family. What a search offers, and where the card ends up.
import { emit } from '../src/events.js';
import { createCardObject } from '../src/ops.js';
import { destroyObject } from '../src/ops.js';
import { describe, it, expect } from 'vitest';
import type { PlayerId, ObjectId } from '@commandery/shared';
import type { GameImpl } from '../src/game.js';
import { botRespond } from '../src/bot.js';
import { chars } from '../src/characteristics.js';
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
const LIB = ['Forest','Island','Swamp','Mountain','Plains','Snow-Covered Forest','Taiga','Breeding Pool','Command Tower','Bloodstained Mire','Sol Ring','Mind Stone','Manalith','Hedron Archive','Lightning Greaves','Rancor','Pacifism','Propaganda','Ornithopter','Llanowar Elves','Grizzly Bears','Craw Wurm','Shivan Dragon','Goblin Guide','Serra Angel','Solemn Simulacrum','Soul Warden','Lightning Bolt','Counterspell','Divination','Wrath of God','Jace Beleren','Isamaru, Hound of Konda'];
type Where = 'hand' | 'top' | 'battlefield' | 'graveyard';
const card = (n: string) => c(n).faces[0];
const is = (t: string) => (n: string) => card(n).types.cardTypes.includes(t);
const sub = (...t: string[]) => (n: string) => t.some((x) => card(n).types.subtypes.includes(x));
const basic = (n: string) => card(n).types.supertypes.includes('Basic');
const mv = (n: string) => [...(card(n).manaCost ?? '').matchAll(/\{([^}]+)\}/g)].reduce((a, m) => a + (/^\d+$/.test(m[1]) ? Number(m[1]) : m[1] === 'X' ? 0 : 1), 0);
const and = (...f: ((n: string) => boolean)[]) => (n: string) => f.every((x) => x(n));
const or = (...f: ((n: string) => boolean)[]) => (n: string) => f.some((x) => x(n));
const any = () => true;
const stat = (k: 'power' | 'toughness', max: number) => (n: string) => is('Creature')(n) && Number(card(n)[k]) <= max;
const color = (col: string) => (n: string) => (card(n).colors as string[]).includes(col);

interface Case { name: string; legal: (n: string) => boolean; to: Where; board?: string[]; x?: number; life?: number; activate?: boolean; pick?: number }
const CASES: Case[] = [
  { name: 'Demonic Tutor', legal: any, to: 'hand' },
  { name: 'Diabolic Tutor', legal: any, to: 'hand' },
  { name: 'Grim Tutor', legal: any, to: 'hand', life: -3 },
  { name: 'Vampiric Tutor', legal: any, to: 'top', life: -2 },
  { name: 'Imperial Seal', legal: any, to: 'top', life: -2 },
  { name: 'Mystical Tutor', legal: or(is('Instant'), is('Sorcery')), to: 'top' },
  { name: 'Worldly Tutor', legal: is('Creature'), to: 'top' },
  { name: 'Enlightened Tutor', legal: or(is('Artifact'), is('Enchantment')), to: 'top' },
  { name: 'Sylvan Tutor', legal: is('Creature'), to: 'top' },
  { name: 'Idyllic Tutor', legal: is('Enchantment'), to: 'hand' },
  { name: 'Fabricate', legal: is('Artifact'), to: 'hand' },
  { name: "Eladamri's Call", legal: is('Creature'), to: 'hand' },
  { name: 'Open the Armory', legal: sub('Aura', 'Equipment'), to: 'hand' },
  { name: 'Steelshaper\'s Gift', legal: sub('Equipment'), to: 'hand' },
  { name: 'Entomb', legal: any, to: 'graveyard' },
  { name: 'Buried Alive', legal: is('Creature'), to: 'graveyard', pick: 3 },
  { name: 'Rampant Growth', legal: and(is('Land'), basic), to: 'battlefield' },
  { name: 'Farseek', legal: sub('Plains', 'Island', 'Swamp', 'Mountain'), to: 'battlefield' },
  { name: "Nature's Lore", legal: sub('Forest'), to: 'battlefield' },
  { name: 'Three Visits', legal: sub('Forest'), to: 'battlefield' },
  { name: 'Crop Rotation', legal: is('Land'), to: 'battlefield', board: ['Forest'] },
  { name: 'Sylvan Scrying', legal: is('Land'), to: 'hand' },
  { name: 'Wooded Foothills', legal: sub('Mountain', 'Forest'), to: 'battlefield', activate: true },
  { name: 'Scalding Tarn', legal: sub('Island', 'Mountain'), to: 'battlefield', activate: true },
  { name: 'Prismatic Vista', legal: and(is('Land'), basic), to: 'battlefield', activate: true, life: -1 },
  { name: 'Evolving Wilds', legal: and(is('Land'), basic), to: 'battlefield', activate: true },
  { name: 'Expedition Map', legal: is('Land'), to: 'hand', activate: true },
  { name: "Wayfarer's Bauble", legal: and(is('Land'), basic), to: 'battlefield', activate: true },
  { name: 'Sterling Grove', legal: is('Enchantment'), to: 'top', activate: true },
  { name: 'Trinket Mage', legal: and(is('Artifact'), (n) => mv(n) <= 1), to: 'hand' },
  { name: 'Trophy Mage', legal: and(is('Artifact'), (n) => mv(n) === 3), to: 'hand' },
  { name: 'Tribute Mage', legal: and(is('Artifact'), (n) => mv(n) === 2), to: 'hand' },
  { name: 'Spellseeker', legal: and(or(is('Instant'), is('Sorcery')), (n) => mv(n) <= 2), to: 'hand' },
  { name: 'Imperial Recruiter', legal: stat('power', 2), to: 'hand' },
  { name: 'Recruiter of the Guard', legal: stat('toughness', 2), to: 'hand' },
  { name: 'Ranger of Eos', legal: and(is('Creature'), (n) => mv(n) <= 1), to: 'hand', pick: 2 },
  { name: 'Ranger-Captain of Eos', legal: and(is('Creature'), (n) => mv(n) <= 1), to: 'hand' },
  { name: 'Goblin Matron', legal: sub('Goblin'), to: 'hand' },
  { name: 'Stoneforge Mystic', legal: sub('Equipment'), to: 'hand' },
  { name: "Green Sun's Zenith", legal: and(is('Creature'), color('G'), (n) => mv(n) <= 2), to: 'battlefield', x: 2 },
  { name: 'Chord of Calling', legal: and(is('Creature'), (n) => mv(n) <= 2), to: 'battlefield', x: 2 },
  { name: 'Finale of Devastation', legal: and(is('Creature'), (n) => mv(n) <= 2), to: 'battlefield', x: 2 },
  { name: 'Tooth and Nail', legal: is('Creature'), to: 'hand', pick: 2 },
  { name: 'Primeval Titan', legal: is('Land'), to: 'battlefield', pick: 2 },
];

describe('tutors offer the right cards and put them in the right place', () => {
  for (const t of CASES) {
    it(t.name, () => {
      const { game, me } = setup(t.board ?? [], [], [], LIB);
      const land = card(t.name).types.cardTypes.includes('Land');
      const id = put(game, me, t.name, land ? 'battlefield' : 'hand');
      addMana(game, me, { W: 6, U: 6, B: 6, R: 6, G: 6, C: 10 }); game.refreshPending();
      let offered: string[] | undefined;
      let got: string[] = [];
      const want = t.pick ?? 1;
      const answer: Answer = (d, gm) => {
        if (d.kind === 'chooseNumber') return { kind: 'number', value: t.x ?? 0 } as never;
        if (d.kind === 'chooseCards' && !offered && d.from.some((i) => gm.g.s.lists[me].library.includes(i))) {
          offered = d.from.map((i) => nameOf(gm, i));
          const take = d.from.slice(0, Math.min(d.max, want));
          got = take.map((i) => nameOf(gm, i));
          return { kind: 'cards', cards: take } as never;
        }
        return undefined;
      };
      const life0 = life(game, me);
      if (!land) { act(game, (a) => a.type === 'cast' && a.card === id, answer); settle(game, answer); }
      if (t.activate) {
        const here = game.g.s.battlefield.find((i) => game.g.s.objects[i].cardId === c(t.name).id)!;
        ready(game, here);
        addMana(game, me, { W: 3, U: 3, B: 3, R: 3, G: 3, C: 6 }); game.refreshPending();
        act(game, (a) => a.type === 'activate' && a.card === here && !(a as { isManaAbility?: boolean }).isManaAbility, answer); settle(game, answer);
      }
      expect(game.g.manualReasons).toEqual([]);
      expect(offered, 'a search happened').toBeDefined();
      // exactly the legal cards of the library, by name
      expect([...new Set(offered)].sort()).toEqual([...new Set(LIB.filter(t.legal))].sort());
      expect(got.length).toBe(want);
      const zone = (z: 'hand' | 'graveyard') => game.g.s.lists[me][z].map((i) => nameOf(game, i as ObjectId));
      const bf = game.g.s.battlefield.map((i) => nameOf(game, i as ObjectId));
      for (const n of got) {
        if (t.to === 'hand') expect(zone('hand')).toContain(n);
        else if (t.to === 'graveyard') expect(zone('graveyard')).toContain(n);
        else if (t.to === 'battlefield') expect(bf).toContain(n);
        else expect(nameOf(game, game.g.s.lists[me].library.at(-1) as ObjectId)).toBe(n);
      }
      if (t.life) expect(life(game, me)).toBe(life0 + t.life);
    });
  }
});

/** `setup` with a hand and library of exactly these cards. */
const bare = (perms: string[], hand: string[], lib: string[]) => {
  const s = setup(perms, [], []);
  s.game.g.s.lists[s.me].hand = [];
  s.game.g.s.lists[s.me].library = [];
  for (const n of hand) createCardObject(s.game.g, c(n).id, s.me, 'hand');
  for (const n of lib) createCardObject(s.game.g, c(n).id, s.me, 'library');
  s.game.g.touch(); s.game.refreshPending();
  return s;
};
/** Resolve a cast (or an activation from where the card is), taking `take` cards from each offer out of the library. */
function search(game: GameImpl, me: PlayerId, pick: (a: { type: string; card?: string; label: string }) => boolean, take: (names: string[], min: number, max: number) => number[] = (_n, _min, max) => [...Array(Math.min(max, 1)).keys()]) {
  const offers: { names: string[]; min: number; max: number }[] = [];
  const answer: Answer = (d, gm) => {
    if (d.kind !== 'chooseCards' || !d.from.some((i) => gm.g.s.lists[me].library.includes(i))) return undefined;
    const names = d.from.map((i) => nameOf(gm, i));
    offers.push({ names, min: d.min, max: d.max });
    return { kind: 'cards', cards: take(names, d.min, d.max).map((i) => d.from[i]) } as never;
  };
  act(game, pick, answer); settle(game, answer);
  expect(game.g.manualReasons).toEqual([]);
  return offers;
}
const zoneNames = (game: GameImpl, me: PlayerId, z: 'hand' | 'graveyard' | 'library') => game.g.s.lists[me][z].map((i) => nameOf(game, i as ObjectId));
const bfNames = (game: GameImpl, me: PlayerId) => game.g.s.battlefield.filter((i) => game.g.s.objects[i].controller === me).map((i) => nameOf(game, i as ObjectId));
const tappedOnBf = (game: GameImpl, name: string) => game.g.s.objects[find(game, name)].tapped;
function ramp(name: string, lib: string[]) {
  const { game, me } = bare([], [], lib);
  const id = put(game, me, name, 'hand');
  addMana(game, me, { G: 4, C: 6 }); game.refreshPending();
  return { game, me, cast: (a: { type: string; card?: string }) => a.type === 'cast' && a.card === id };
}

describe('two lands, split between battlefield and hand', () => {
  for (const name of ['Cultivate', "Kodama's Reach"]) {
    it(`${name}: two found, one found, none found`, () => {
      const two = ramp(name, ['Island', 'Swamp', 'Sol Ring']);
      search(two.game, two.me, two.cast, (_n, _min, max) => [...Array(max).keys()]);
      const bf = bfNames(two.game, two.me).filter((n) => n === 'Island' || n === 'Swamp');
      const hand = zoneNames(two.game, two.me, 'hand');
      expect([bf.length, hand.length]).toEqual([1, 1]);
      expect(tappedOnBf(two.game, bf[0])).toBe(true);
      expect([...bf, ...hand].sort()).toEqual(['Island', 'Swamp']);
      const one = ramp(name, ['Island', 'Sol Ring']);
      search(one.game, one.me, one.cast, (_n, _min, max) => [...Array(Math.min(1, max)).keys()]);
      expect(bfNames(one.game, one.me)).toEqual(['Island']);
      const none = ramp(name, ['Sol Ring', 'Grizzly Bears']);
      search(none.game, none.me, none.cast);
      expect(bfNames(none.game, none.me)).toEqual([]);
      expect(zoneNames(none.game, none.me, 'library').sort()).toEqual(['Grizzly Bears', 'Sol Ring']);
    });
  }
});

describe('failing to find', () => {
  it('a restricted search may find nothing and still shuffles; "search for a card" must take one', () => {
    const q = ramp('Rampant Growth', ['Island', 'Swamp']);
    const offers = search(q.game, q.me, q.cast, () => []);
    expect(offers[0].min).toBe(0);
    expect(zoneNames(q.game, q.me, 'library').length).toBe(2);
    const { game, me } = bare([], [], ['Island', 'Swamp']);
    const id = put(game, me, 'Demonic Tutor', 'hand'); addMana(game, me, { B: 2, C: 2 }); game.refreshPending();
    const o = search(game, me, (a) => a.type === 'cast' && a.card === id);
    expect(o[0].min).toBe(1);
  });
});

describe('searches that are keywords', () => {
  const cases: { name: string; lib: string[]; legal: string[]; mana: Partial<Record<'W' | 'U' | 'B' | 'R' | 'G' | 'C', number>> }[] = [
    { name: 'Ash Barrens', lib: ['Forest', 'Island', 'Taiga', 'Sol Ring'], legal: ['Forest', 'Island'], mana: { C: 1 } },
    { name: 'Eternal Dragon', lib: ['Plains', 'Forest', 'Savannah', 'Sol Ring'], legal: ['Plains', 'Savannah'], mana: { C: 2 } },
    { name: 'Twisted Abomination', lib: ['Swamp', 'Badlands', 'Forest'], legal: ['Swamp', 'Badlands'], mana: { C: 2 } },
    { name: 'Homing Sliver', lib: ['Muscle Sliver', 'Sinew Sliver', 'Forest'], legal: ['Muscle Sliver', 'Sinew Sliver'], mana: { C: 3 } },
    { name: 'Muddle the Mixture', lib: ['Sol Ring', 'Mind Stone', 'Counterspell', 'Forest', 'Grizzly Bears', 'Manalith'], legal: ['Mind Stone', 'Counterspell', 'Grizzly Bears'], mana: { U: 2, C: 1 } },
  ];
  for (const t of cases) {
    it(t.name, () => {
      const { game, me } = bare([], [], t.lib);
      const id = put(game, me, t.name, 'hand');
      addMana(game, me, t.mana); game.refreshPending();
      const offers = search(game, me, (a) => a.type === 'activate' && a.card === id);
      expect(offers[0]?.names.slice().sort()).toEqual(t.legal.slice().sort());
      expect(zoneNames(game, me, 'graveyard')).toContain(t.name);
      expect(zoneNames(game, me, 'hand')).toEqual([offers[0].names[0]]);
    });
  }
});

describe('searches that pay with a creature or a card', () => {
  const cases: { name: string; from: 'battlefield' | 'hand'; board: string[]; hand?: string[]; legal: string[]; to: 'battlefield' | 'hand' }[] = [
    { name: 'Birthing Pod', from: 'battlefield', board: ['Grizzly Bears'], legal: ['Manic Vandal'], to: 'battlefield' },
    { name: 'Survival of the Fittest', from: 'battlefield', board: [], hand: ['Grizzly Bears'], legal: ['Manic Vandal', 'Llanowar Elves', 'Craw Wurm'], to: 'hand' },
    { name: 'Neoform', from: 'hand', board: ['Grizzly Bears'], legal: ['Manic Vandal'], to: 'battlefield' },
    { name: 'Eldritch Evolution', from: 'hand', board: ['Grizzly Bears'], legal: ['Manic Vandal', 'Llanowar Elves'], to: 'battlefield' },
  ];
  for (const t of cases) {
    it(t.name, () => {
      const { game, me } = bare(t.board, t.hand ?? [], ['Manic Vandal', 'Llanowar Elves', 'Craw Wurm', 'Sol Ring']);
      const id = put(game, me, t.name, t.from);
      addMana(game, me, { U: 3, G: 3, C: 4 }); game.refreshPending();
      const offers = search(game, me, (a) => a.card === id && a.type === (t.from === 'hand' ? 'cast' : 'activate'));
      expect(offers[0]?.names.slice().sort()).toEqual(t.legal.slice().sort());
      expect(t.to === 'hand' ? zoneNames(game, me, 'hand') : bfNames(game, me)).toContain(offers[0].names[0]);
    });
  }
});

describe('"when you cycle / discard this card"', () => {
  it('Krosan Tusker: cycling it offers the basic land search as well as the draw', () => {
    const { game, me } = bare([], [], ['Forest', 'Island', 'Taiga', 'Sol Ring']);
    const id = put(game, me, 'Krosan Tusker', 'hand'); addMana(game, me, { G: 1, C: 2 }); game.refreshPending();
    let offered: string[] = [];
    const yesSearch: Answer = (d, gm) => {
      if (d.kind === 'chooseOption' && d.options.some((o) => o.id === 'yes')) return { kind: 'options', ids: ['yes'] };
      if (d.kind === 'chooseCards' && d.from.some((i) => gm.g.s.lists[me].library.includes(i))) { offered = d.from.map((i) => nameOf(gm, i)); return { kind: 'cards', cards: [d.from[0]] } as never; }
      return undefined;
    };
    act(game, (a) => a.type === 'activate' && a.card === id, yesSearch); settle(game, yesSearch);
    expect(game.g.manualReasons).toEqual([]);
    expect(offered.sort()).toEqual(['Forest', 'Island']);
    expect(zoneNames(game, me, 'hand').length).toBe(2);
  });
});

describe('the second half of a split card', () => {
  for (const [face, lib, legal] of [['Invent', ['Lightning Bolt', 'Divination', 'Sol Ring'], ['Divination', 'Lightning Bolt']], ['Demand', ['Lightning Helix', 'Divination', 'Sol Ring'], ['Lightning Helix']]] as const) {
    it(face, () => {
      const name = face === 'Invent' ? 'Invert // Invent' : 'Supply // Demand';
      const { game, me } = bare([], [], [...lib]);
      const id = put(game, me, name, 'hand'); addMana(game, me, { W: 3, U: 3, R: 3, C: 4 }); game.refreshPending();
      const offers = search(game, me, (a) => a.type === 'cast' && a.card === id && a.label.includes(face), (_n, _min, max) => [...Array(max).keys()]);
      expect(offers.flatMap((o) => o.names).sort()).toEqual([...legal].sort());
      for (const n of legal) expect(zoneNames(game, me, 'hand')).toContain(n);
    });
  }
});
