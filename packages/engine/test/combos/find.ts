// Plays known combos by following their steps
import { readFileSync, writeFileSync } from 'node:fs';
import { validManaPick, fitPicks } from '@commandery/shared';
import type { Decision, DecisionResponse, LegalAction, ManaSymbol, ObjectId, PlayerId, TargetRef } from '@commandery/shared';
import { createGame } from '../../src/game.js';
import type { GameImpl } from '../../src/game.js';
import { botRespond } from '../../src/bot.js';
import { chars } from '../../src/characteristics.js';
import { createCardObject, newObject } from '../../src/ops.js';
import { loadDbSync } from '../../src/tools/shared.js';
import { keepAll, must } from '../helpers.js';

export interface Combo {
  id: string; kind: string; gives: string[]; pre: string; steps: string; pop: number;
  cards: { n: string; z: string[]; q: number; c: boolean; s: string }[];
  req: [string, number, string[]][];
}
export interface Found { wraps?: number; how: 'repeat' | 'even' | 'win' | 'draw' | 'turns' | 'combats' | 'runs' | 'none' | 'error' | 'skipped'; score?: number; tape?: number[]; tries: number; each?: string; note?: string; log?: string[] }

const db = loadDbSync();
const def = (n: string) => { const d = db.byName.get(n.toLowerCase()) ?? db.byName.get(n.split(' // ')[0]!.toLowerCase()); if (!d) throw new Error('missing ' + n); return d; };

const STAND_IN: Record<string, string> = {
  'Persist Creature': 'Putrid Goblin', 'Green Persist Creature': 'Lesser Masticore', 'Creature with Persist or Undying': 'Putrid Goblin', 'Creature with Undying': 'Young Wolf',
  'Card with "The Ring tempts you"': 'Birthday Escape', 'Card that Earthbends': 'Badgermole', 'Mana Dork or Mana Dork Creator': 'Llanowar Elves', 'Haste Enabler': 'Fervor',
  'Man-Land that Enters Untapped': 'Mutavault', 'Instant or Sorcery that Creates One or More Copies of a Creature You Control': 'Heat Shimmer', 'Noncreature permanent castable for {0}': 'Mox Amber',
  'Creature with "When this creature ETBs, create 2+ creature tokens"': 'Deranged Hermit', 'Artifact / Creature with "{T}: Add Mana" that can tap upon ETB (Mana Rock)': 'Sol Ring', 'Mana Ritual': 'Seething Song',
  'Permanent Castable for {C}': 'Sol Ring', 'Permanent Castable for {C}{C}': 'Mind Stone', 'Artifact Castable for {0} that survives': 'Mox Amber', 'Extra Turn Spell': 'Time Warp',
  'Creature with MV=0 and toughness=0': 'Walking Ballista', 'Creature Castable for One Colored Mana': 'Birds of Paradise', 'Mana Dork That Adds at Least {G}': 'Llanowar Elves', 'Creature with "Sacrifice a Goblin:"': 'Skirk Prospector',
  'Cards Allowing a Creature to Tap for Free': 'Cryptolith Rite', 'Spacecraft': 'Atmospheric Greenhouse', 'Spacecraft or Planet': 'Atmospheric Greenhouse', 'Eldrazi Creature Card with MV=4, 5 or 6': 'Thought-Knot Seer', 'Merfolk Creature With Free Tap Ability': 'Merfolk Looter', 'Creature with Saddle 4 or less': 'Giant Beaver',
  'Vehicle with Crew 4 or less': "Smuggler's Copter", 'Card That Gives Indestructible': 'Darksteel Plate', 'Card That Copies a Creature': 'Clone', 'Creature with Affinity': 'Frogmite',
};
/** "You have a way to ..." */
const EXTRA: [RegExp, 'hand' | 'battlefield' | 'graveyard', string[]][] = [
  [/colorless Eldrazi/i, 'hand', ['Matter Reshaper', 'Matter Reshaper']],
  [/defender/i, 'battlefield', Array(5).fill('Wall of Omens')],
  [/toughness equal to (1|one)|toughness 1/i, 'battlefield', ['Raging Goblin', 'Raging Goblin', 'Raging Goblin']],
  [/(can|could) be cast using|castable|nontoken permanent/i, 'battlefield', ['Expedition Map', 'Memnite']],
  [/instants? (and|or) sorcer|spells? in (your )?hand/i, 'hand', ['Opt', 'Shock']],
  [/gain life|life would be gained/i, 'hand', ['Revitalize']],
  [/lose life|deal damage|dealt damage/i, 'hand', ['Shock', 'Lightning Bolt']],
  [/draw a card/i, 'hand', ['Opt']],
  [/instant or sorcery card in hand/i, 'hand', ['Opt', 'Shock']],
  [/-1\/-1 counter on/i, 'hand', ['Fatal Grudge', "Scar"]],
  [/\+1\/\+1 counter/i, 'hand', ['Travel Preparations']],
  [/another Zombie|additional Zombie|a Zombie/i, 'battlefield', ['Walking Corpse']],
  [/Goblin/i, 'battlefield', Array(7).fill('Raging Goblin')],
  [/Bird, Rat/i, 'battlefield', ['Birds of Paradise']],
  [/legendary creature/i, 'battlefield', ['Isamaru, Hound of Konda']],
  [/\bMyr\b/i, 'battlefield', ['Iron Myr', 'Gold Myr']],
  [/\bElves\b|\bElf\b/i, 'battlefield', Array(5).fill('Elvish Mystic')],
  [/at least (two|three|four|five) (other |additional )?creatures|four or more creatures/i, 'battlefield', Array(4).fill('Grizzly Bears')],
  [/\bnonland permanents?\b.*produce|artifacts? .*produce|mana value|with power|power \d or greater/i, 'battlefield', ['Gilded Lotus', 'Gilded Lotus']],
  [/artifact/i, 'battlefield', ['Mind Stone', 'Memnite']],
  [/artifact cards? in hand|enough cards|cards in hand/i, 'hand', ['Ornithopter', 'Memnite', 'Mind Stone']],
  [/graveyard/i, 'graveyard', ['Grizzly Bears', 'Opt', 'Mind Stone', 'Forest', 'Shock', 'Pacifism', 'Divination', 'Swamp', 'Island', 'Bonesplitter']],
];

const TOKENS: Record<string, string> = { food: 'c_a_food_sac', clue: 'c_a_clue_draw', treasure: 'c_a_treasure_sac', blood: 'c_a_blood_draw', squirrel: 'g_1_1_squirrel', saproling: 'g_1_1_saproling', zombie: 'b_2_2_zombie', goblin: 'r_1_1_goblin', elf: 'g_1_1_elf_warrior', insect: 'g_1_1_insect', soldier: 'w_1_1_soldier' };
const NUMS: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, eight: 8, ten: 10, twelve: 12 };

function rng(seed: number) { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const short = (n: string) => n.split(' // ')[0]!.split(',')[0]!;

export function table(co: Combo, seat = 3) {
  const names: string[] = [];
  const lead = co.cards.filter((x) => x.c).map((x) => def(x.n));
  const fill = ['Island', 'Grizzly Bears', 'Swamp', 'Opt', 'Forest', 'Mind Stone', 'Plains', 'Divination', 'Mountain', 'Shock'];
  const seatOf = (i: number) => ({ id: `p${i + 1}`, name: `P${i + 1}`, commanders: i === 0 && lead.length ? lead : [def('Kenrith, the Returned King')], library: Array.from({ length: 60 }, (_, k) => def(fill[k % 10]!)) });
  const game = createGame({ gameId: 'combo', format: 'commander', seed: '12'.repeat(16), rated: false, seats: Array.from({ length: seat }, (_, i) => seatOf(i)), cards: db }) as GameImpl;
  keepAll(game);
  const g = game.g, me = 'p1' as PlayerId;
  for (let i = 0; i < 400 && !(g.s.activePlayer === me && g.s.step === 'main1' && game.pending()?.player === me && game.pending()!.decision.kind === 'priority'); i++) { const q = game.pending()!; must(game.respond(q.player, q.decision.id, q.decision.kind === 'declareAttackers' ? { kind: 'attackers', attacks: [] } : q.decision.kind === 'priority' ? { kind: 'action', actionId: q.decision.actions.find((a) => a.type === 'pass' && !a.until)!.id } : botRespond(game, q.player))); }
  const add = (n: string, who: string, z: 'hand' | 'battlefield' | 'graveyard' | 'library') => {
    const o = createCardObject(g, def(n).id, who as PlayerId, z);
    o.ctrlTs = 0;
    if (z === 'battlefield') { const c = chars(g, o); if (c.types.includes('planeswalker')) o.counters.LOYALTY = Number(c.loyalty ?? 5) || 5; if (c.toughness === 0 && c.types.includes('creature')) o.counters.P1P1 = 2; }
    return o;
  };
  const life = Math.max(0, ...[...co.pre.matchAll(/at least (\d+)(?= life)|life total is (?:at least )?(\d+)/gi)].map((m) => Number(m[1] ?? m[2])));
  if (life > 30) g.player(me).life = life + 20;
  if (!lead.length && /control your commander/i.test(co.pre)) add('Kenrith, the Returned King', me, 'battlefield').commanderKey = g.mustObj(g.s.lists[me].command[0]!).commanderKey;
  if (!lead.length) g.s.lists[me].command = [];
  if (/share a name/i.test(co.pre)) g.s.lists[me].library = g.s.lists[me].library.slice(0, 0);
  for (const p of g.alivePlayers()) {
    g.s.lists[p.id].hand = [];
    if (p.id !== me) { for (const n of ['Forest', 'Island', 'Grizzly Bears', 'Mind Stone']) add(n, p.id, 'battlefield').tapped = n !== 'Grizzly Bears'; for (let i = 0; i < 7; i++) add('Forest', p.id, 'hand'); }
  }
  for (const n of ['Plains', 'Island', 'Swamp', 'Mountain', 'Forest']) for (let i = 0; i < 4; i++) add(n, me, 'battlefield');
  add('Wastes', me, 'battlefield'); add('Wastes', me, 'battlefield'); add('Wastes', me, 'battlefield');
  add('Grizzly Bears', me, 'battlefield'); add('Forest', me, 'hand'); add('Forest', me, 'hand');
  if (/cast at least|storm count/i.test(co.pre)) g.s.turnInfo.cast[me] = Array.from({ length: 4 }, () => ({ id: 'o0' as ObjectId, cardId: null, types: ['instant'], cmc: 1, colors: [] }));
  for (const [re, z, list] of EXTRA) if (re.test(co.pre)) for (const n of list) add(n, me, z);
  if (/share a name/i.test(co.pre)) for (const n of fill) add(n, me, 'library');
  if (/maximum hand size/i.test(co.pre)) for (const n of [...fill, 'Shock', 'Opt']) add(n, me, 'hand');
  for (const m of co.pre.matchAll(/(?:control|have) (?:at least )?(an?|one|two|three|another|(?:an )?additional) (?:other |additional )?(Food|Clue|Treasure|Blood|Squirrel|Saproling|Goblin|Zombie|Elf|Insect|Soldier)s?\b/gi)) {
    const what = TOKENS[m[2]!.toLowerCase()], many = m[1] === 'three' ? 3 : m[1] === 'two' ? 2 : 1;
    if (what) for (let i = 0; i < many; i++) { const o = newObject(g, { owner: me, controller: me, zoneOwner: me, zone: 'battlefield', isToken: true, token: { script: what, face: structuredClone(db.tokens.get(what)!.face) } } as never); o.ctrlTs = 0; g.s.battlefield.push(o.id); g.touch(); }
  }
  const linked = co.cards.some((x) => x.z.length === 1 && x.z[0] === 'E');
  const all = [...co.cards, ...co.req.map(([n, q, z]) => ({ n: STAND_IN[n] ?? '', q, z: z.includes('H') ? ['H'] : z, c: false, s: '' }))];
  for (const x of all) {
    if (!x.n) throw new Error('no stand-in');
    names.push(...x.n.split(' // '), short(x.n));
    let key: string | undefined;
    if (x.c) { const id = g.s.lists[me].command.find((id) => g.nameOf(g.mustObj(id)) === x.n.split(' // ')[0]); if (id && !x.z.includes('B')) continue; if (id) { key = g.mustObj(id).commanderKey as string | undefined; g.s.lists[me].command = g.s.lists[me].command.filter((y) => y !== id); } }
    const d = def(x.n), types = d.faces[0]!.types;
    const aura = types.subtypes.includes('Aura') && !/player|opponent/.test(x.s);
    const holds = linked && /exile|imprint/i.test(d.faces[0]!.oracle);
    for (let i = 0; i < x.q; i++) {
      const z = x.z.includes('B') && !aura && !holds && !(/paired/i.test(co.pre) && /Soulbond/i.test(d.faces[0]!.oracle)) ? 'battlefield' : x.z.includes('H') || x.z.includes('E') || aura || holds ? 'hand' : x.z.includes('G') ? 'graveyard' : x.z.includes('L') ? 'library' : 'hand';
      const o = add(d.name, me, z);
      if (key) o.commanderKey = key as never;
      for (const m of co.pre.matchAll(/(\w+) or more (\w+) counters? on ([^.]+)|([^.]+?) has (?:at least )?(\w+)(?: or more)? ([+\-\/\w]+) counters?/gi)) {
        const host = m[3] ?? m[4]!, kind = m[2] ?? m[6]!;
        if (host.includes(short(d.name))) o.counters[kind === '+1/+1' ? 'P1P1' : kind.toUpperCase()] = NUMS[(m[1] ?? m[5]!).toLowerCase()] ?? 3;
      }
      if (z === 'library') { g.s.lists[me].library.pop(); g.s.lists[me].library.unshift(o.id); }
      if (/counters? on it/.test(x.s)) { const k = /([+-]1\/[+-]1|\w+) counters?/.exec(x.s)?.[1] ?? 'charge'; o.counters[k === '+1/+1' ? 'P1P1' : k === '-1/-1' ? 'M1M1' : k.toUpperCase()] = /two/.test(x.s) ? 2 : 3; }
    }
  }
  g.touch();
  // "Freed from the Real attached to Bloom Tender"
  const mine = () => [...g.battlefieldOf(me), ...g.s.lists[me].hand.map((id) => g.mustObj(id))];
  const words = `${co.pre} ${co.cards.map((x) => (/^attached to /.test(x.s) ? `${short(x.n)} ${x.s}.` : '')).join(' ')}`;
  for (const m of words.matchAll(/([A-Z][^.]*?) (?:is )?attached to ([^.]+)/g)) {
    const what = mine().find((o) => names.includes(g.nameOf(o)) && m[1]!.includes(short(g.nameOf(o)))), host = mine().find((o) => o !== what && names.includes(g.nameOf(o)) && m[2]!.includes(short(g.nameOf(o)))) ?? (/creature|dork/.test(m[2]!) ? mine().find((o) => o !== what && o.zone === 'battlefield' && chars(g, o).types.includes('creature')) : undefined);
    if (!what || !host || host.zone !== 'battlefield') continue;
    if (what.zone === 'hand') { g.s.lists[me].hand = g.s.lists[me].hand.filter((id) => id !== what.id); g.s.battlefield.push(what.id); what.zone = 'battlefield'; }
    what.attachedTo = host.id;
    g.touch();
  }
  game.refreshPending();
  return { game, me, names: [...new Set(names)] };
}

/** `tape`: the rolls of an earlier try, followed as far as they go */
function attempt(co: Combo, seed: number, keepLog = false, tape: number[] = []): Found {
  const fresh = rng(seed), rolled: number[] = [];
  const roll = () => { const x = tape[rolled.length] ?? fresh(); rolled.push(x); return x; };
  const { game, me, names } = table(co, 3), g = game.g;
  let words = co.steps;
  for (const [n] of co.req) if (STAND_IN[n]) words = words.replace(new RegExp(`(the |a |any )?(${n.toLowerCase().replace(/[^a-z ]/g, '.')}|${/persist|undying/i.exec(n)?.[0] ?? '~'} creature)`, 'gi'), STAND_IN[n]!);
  words = words.replace(/the mana dork/gi, 'Llanowar Elves').replace(/(any )?colorless Eldrazi (spell|card)/gi, 'Matter Reshaper');
  const steps = words.split('\n').filter((x) => x.trim());
  const repeat = steps.findIndex((x) => /\brepeat\b/i.test(x));
  const back = Math.max(0, Number(/step (\d+)/i.exec(steps[repeat] ?? '')?.[1] ?? 1) - 1);
  const nm = (id: string) => { const o = g.obj(id as ObjectId); return o ? chars(g, o).name : id; };
  let at = 0, mine = 0, wraps = 0;
  const strict = roll() < 0.67;
  const fights = /attack|combat|end step|upkeep|next turn|draw step/i.test(co.steps + co.pre);
  const near = (src?: string) => {
    const n = src ? nm(src) : '', base = steps.slice(Math.max(0, at - 1), at + 2).join(' ');
    if (!src || !names.includes(n)) return base;
    for (let k = -1; k < steps.length; k++) { const s = steps[at + k]; if (s && said(n, s) && /target|put|return|sacrific|choos|copy|copies|untap|blink|exil|creat|naming/i.test(s)) return strict ? s : `${s} ${base}`; }
    return base;
  };
  const pick = <T,>(xs: T[], w: (x: T) => number): T | undefined => { const ws = xs.map((x) => Math.max(0, w(x))), sum = ws.reduce((a, b) => a + b, 0); if (!sum) return xs[0]; let r = roll() * sum; for (let i = 0; i < xs.length; i++) if ((r -= ws[i]!) < 0) return xs[i]; return xs[xs.length - 1]; };
  const said = (n: string, text: string) => text.includes(short(n));
  const foes = g.alivePlayers().filter((p) => p.id !== me).map((p) => ({ p, life: p.life, cards: g.s.lists[p.id].library.length }));
  const once = co.kind === 'one-shot' || !/repeat/i.test(co.steps) || /mill|damage/i.test(co.gives.join()) && !/infinite/i.test(co.gives.join());
  const seen = new Map<string, number>();
  const end = (how: Found['how'], each?: string): Found => ({ how, tries: 0, each, wraps, log: keepLog ? g.s.log.slice(-60).map((l) => l.text.replace(/\[\[(\w+)\]\]/g, (_m, i: string) => l.refs?.[i]?.name ?? nm(i))) : undefined });
  const turn = g.s.turn;
  // the steps of one round that are actions
  const acts = steps.map((x, k) => (k >= back && (repeat < 0 || k < repeat) && /^(holding priority, |in response, )?(re)?(activate|cast|play|equip|sacrifice|tap)\b/i.test(x) && names.some((n) => said(n, x)) ? k : -1)).filter((k) => k >= 0);
  let p = 0, cycles = 0, strays = 0, cycleTurn = turn, logAt = g.s.log.length, best = 0, turnsMine = 0, lastTurn = turn;
  const runs = new Map<string, number>();
  const long = co.kind === 'extra turns';
  const score = () => { best = Math.max(best, cycles * 100 + p * (100 / Math.max(1, acts.length)) + turnsMine * 50 - strays); return best; };
  const next = (n: string, type: string) => { const now = steps[acts[p] ?? -1]; return !!now && said(n, now) && (type === 'activate' ? !/^(holding priority, |in response, )?(cast|play)/i.test(now) : /cast|play/i.test(now)); };
  const done = (how: Found['how'], each?: string): Found => ({ ...end(how, each), score: score(), tape: rolled });
  for (let i = 0; i < (long ? 2500 : 1200); i++) {
    if (g.s.turn !== lastTurn) { runs.clear(); if (g.s.activePlayer === me && g.s.turn === lastTurn + 1) turnsMine++; else turnsMine = 0; lastTurn = g.s.turn; }
    if (turnsMine >= 4 && long) return done('turns');
    if ((g.s.turnInfo.tally?.combats ?? 0) >= 4 && co.kind === 'extra combats') return done('combats');
    for (; logAt < g.s.log.length; logAt++) { const t = g.s.log[logAt]!.text.replace(/\[\[(\w+)\]\]/g, (_m, x: string) => g.s.log[logAt]!.refs?.[x]?.name ?? nm(x)), m = /^(.*?) triggers/.exec(t); if (m && names.includes(m[1]!)) runs.set(m[1]!, (runs.get(m[1]!) ?? 0) + 1); }
    if (co.kind === 'self-running' && [...runs.values()].some((n) => n >= 25)) return done('runs');
    if (game.isOver()) return done(g.s.log.some((l) => /draw/i.test(l.text) && /game/i.test(l.text)) && g.alivePlayers().length !== 1 ? 'draw' : 'win');
    if (g.loop.warned) return done('draw');
    if (g.alivePlayers().length < 3) return done('win');
    if ((once || co.kind === 'self-running') && !g.s.stack.length && foes.some((f) => f.life - f.p.life >= 13 || f.cards - g.s.lists[f.p.id].library.length >= 28)) return done('win');
    const q = game.pending()!, d = q.decision;
    const say = (r: DecisionResponse) => game.respond(q.player, d.id, r);
    const fall = () => { if (!say(botRespond(game, q.player)).ok) throw new Error('stuck on ' + d.kind); };
    if (q.player !== me) { if (d.kind === 'priority') say({ kind: 'action', actionId: d.actions.find((a) => a.type === 'pass' && !a.until)!.id }); else if (d.kind === 'declareBlockers') say({ kind: 'blockers', blocks: [] }); else fall(); continue; }
    if (++mine > (long ? 400 : co.kind === 'self-running' ? 200 : 110) || g.s.turn > turn + (long ? 9 : fights ? 1 : 0)) return done('none');
    switch (d.kind) {
      case 'priority': {
        const rep = d.actions.find((a) => a.type === 'special' && a.special === 'repeat');
        // the loop itself, not just spending what is there
        if (rep && 'costText' in rep && !/(^|, )-(?!\S+ (life|library))/.test(rep.costText)) {
          const each = rep.costText, seenLog = g.s.log.length;
          say({ kind: 'action', actionId: rep.id });
          const n = game.pending()!.decision;
          if (n.kind === 'chooseNumber') {
            const want = Math.min(8, n.max);
            must(game.respond(me, n.id, { kind: 'number', value: want }));
            const text = g.s.log.slice(seenLog).map((l) => l.text).join(' ');
            const asks = game.pending()?.decision;
            const end2 = done('repeat', each);
            const went = Number(/The combo stopped after (\d+) times/.exec(text)?.[1] ?? want);
            if (want > 2 && went < 2) return { ...done('none'), note: `only ${went}: ${g.combo.ended}` };
            if (/The combo stopped after/.test(text)) end2.note = /The combo stopped after \d+ times/.exec(text)![0] + ` of ${want}: ${g.combo.ended}`;
            else if (asks && asks.kind !== 'priority' && !game.isOver()) end2.note = `asks: ${asks.kind} ${asks.prompt}`.slice(0, 150);
            return end2;
          }
        }
        const w = (a: LegalAction): number => {
          if (a.type === 'pass') return a.until ? 0 : g.s.stack.length ? (/holding priority|in response/i.test(near()) ? 2 : 8) : /attack|combat|end step|upkeep/i.test(steps[at] ?? '') ? 6 : fights ? 0.4 : 0;
          if (!('card' in a) || !a.card) return 0;
          const n = nm(a.card), verb = a.type === 'activate' ? /activat|tap|using|sacrific|pay/i : a.type === 'playLand' ? /play|land/i : /cast|play/i;
          if (a.type === 'activate' && a.isManaAbility && g.obj(a.card)?.cardId && chars(g, g.mustObj(a.card)).types.includes('land') && !names.includes(n)) return /lands?\b.*tapping|tapping.*lands?|taps? .*lands? for mana/i.test(steps[at] ?? '') && g.s.lists[me].library.length ? 2 : 0;
          if (a.type === 'activate' && g.s.stack.some((it) => it.sourceId === a.card && it.kind === 'activated') && !/holding priority|in response/i.test(near()) && roll() < 0.9) return 0;
          let v = names.includes(n) ? 1 : g.obj(a.card)?.token ? 0.5 : 0.12;
          for (let k = 0; k < 4; k++) { const s = steps[at + k]; if (s && said(n, s) && verb.test(s)) { v += strict ? (k ? 1 / k : 90) : k ? 6 / k : 30; if ('costText' in a && a.costText && s.includes(a.costText.split(',')[0]!.trim())) v *= 2; break; } }
          if (strict && names.includes(n) && next(n, a.type)) v = Math.max(v, 1) * ('costText' in a && a.costText && steps[acts[p]!]!.includes(a.costText.split(',')[0]!.trim()) ? 60 : 30);
          return a.type === 'activate' && (seen.get(n + a.ability) ?? 0) > 12 ? v / 8 : v;
        };
        if (!d.actions.some((a) => w(a) > 0)) return done('none');
        const a = pick(d.actions, w)!;
        if (a.type !== 'pass' && 'card' in a) {
          const n = nm(a.card);
          seen.set(n + ('ability' in a ? a.ability : ''), (seen.get(n + ('ability' in a ? a.ability : '')) ?? 0) + 1);
          // in the order the steps give
          if (cycleTurn !== g.s.turn && !long) { cycles = 0; cycleTurn = g.s.turn; p = 0; }
          if (next(n, a.type)) { score(); if (++p === acts.length) { cycles++; p = 0; } score(); } else if (names.includes(n)) strays += 3;
          for (let k = 0; k < steps.length; k++) { const j = at + k; if (steps[j] && said(n, steps[j]!)) { at = j + 1; break; } if (j === repeat) { const b = steps.findIndex((s, x) => x >= back && said(n, s)); if (b >= 0) { at = b + 1; wraps++; } break; } }
        } else if (/attack|combat|end step|upkeep/i.test(steps[at] ?? '') && !g.s.stack.length) at++;
        if (!say({ kind: 'action', actionId: a.id }).ok) return done('none');
        break;
      }
      case 'chooseTargets': {
        const got: Record<string, TargetRef[]> = {}, text = near(d.sourceId);
        for (const s of d.specs) {
          const left = [...s.legal], out: TargetRef[] = [];
          const want = s.max > s.min && roll() < 0.85 ? Math.min(s.max, 9, left.length) : Math.max(s.min, Math.min(1, s.max));
          while (out.length < Math.min(want, s.max) && left.length) {
            const t = pick(left, (t) => t.kind === 'player' ? (t.id === me ? (/yourself|targeting you\b/i.test(text) ? 30 : 0.4) : /damage|opponent|any target/i.test(text) ? 9 : 3) : (t.id === d.sourceId ? 0.4 : 1) * (names.includes(nm(t.id)) ? (said(nm(t.id), text) ? 8 : 3) : 0.12) * (g.obj(t.id)?.controller === me ? 1 : 0.4))!;
            left.splice(left.indexOf(t), 1); out.push(t);
          }
          got[s.id] = out;
        }
        if (!say({ kind: 'targets', targets: got }).ok) fall();
        break;
      }
      case 'chooseOption': {
        const text = near(d.sourceId), ok = d.options.filter((o) => !o.disabled);
        const o = pick(ok, (o) => /^(yes|pay)$/.test(o.id) ? 8 : /^(no|deny)$/.test(o.id) ? 0.8 : text.toLowerCase().includes(o.label.toLowerCase()) ? 5 : 1);
        if (!o || !say({ kind: 'options', ids: d.min > 1 ? ok.slice(0, d.min).map((x) => x.id) : [o.id] }).ok) fall();
        break;
      }
      case 'chooseCards': {
        const text = near(d.sourceId), pool = [...d.from], out: string[] = [], n = d.max > d.min && roll() < 0.85 ? Math.min(d.max, 5) : d.min;
        while (out.length < n && pool.length) { const c = pick(pool, (id) => { const x = nm(id); return (names.includes(x) ? (said(x, text) ? 8 : 1.5) : 1); })!; pool.splice(pool.indexOf(c), 1); out.push(c); }
        if (!say({ kind: 'cards', cards: out }).ok && !say({ kind: 'cards', cards: fitPicks(d.rule, d.from, Math.max(1, d.min)) }).ok) fall();
        break;
      }
      case 'chooseNumber': if (!say({ kind: 'number', value: Math.min(d.max, Math.max(d.min, pick([d.min, 1, 2, 3, d.max], () => 1)!)) }).ok) fall(); break;
      case 'chooseMana': {
        const text = near(), one = d.colors.map((c) => c as ManaSymbol);
        const c = pick(one, (x) => (text.includes(`{${x}}`) ? 6 : 1))!;
        const mana = Array(d.amount).fill(c) as ManaSymbol[];
        void validManaPick;
        if (!say({ kind: 'mana', mana }).ok) fall();
        break;
      }
      case 'payMana': if (!say({ kind: 'payMana', auto: true }).ok && !say({ kind: 'cancel' }).ok) fall(); break;
      case 'declareAttackers': {
        const go = d.attackers.filter((a) => names.includes(nm(a.id)) || a.mustAttack);
        const foe = go[0]?.canAttack[0];
        if (!say({ kind: 'attackers', attacks: go.map((a) => ({ attacker: a.id, target: a.canAttack[0] ?? foe! })) }).ok) say({ kind: 'attackers', attacks: [] });
        break;
      }
      default: fall();
    }
  }
  return done('none');
}

export function find(co: Combo, tries = 30, ms = 6000): Found {
  const t = performance.now();
  let last: Found = { how: 'none', tries: 0 }, wraps = 0, best: string[] | undefined;
  const errs = new Map<string, number>();
  let n = 0;
  // the best tries so far; a new one follows one of them part of the way
  const elite: { score: number; tape: number[] }[] = [], dice = rng(7);
  for (; n < tries && performance.now() - t < ms; n++) {
    const from = n >= 6 && dice() < 0.75 ? elite[Math.floor(dice() * elite.length)] : undefined;
    try { last = attempt(co, n + 1, true, from ? from.tape.slice(0, Math.floor(from.tape.length * (1 - dice() ** 2))) : []); } catch (e) { const m = (e as Error).message.split('\n')[0]!; if (/no stand-in|missing/.test(m)) return { how: 'skipped', tries: 0, note: m }; errs.set(m, (errs.get(m) ?? 0) + 1); continue; }
    if (last.tape && last.score) { elite.push({ score: last.score, tape: last.tape }); elite.sort((a, b) => b.score - a.score); elite.length = Math.min(elite.length, 4); }
    const { score: points, ...rest } = last; delete rest.tape; last = { ...rest, score: points };
    if ((last.wraps ?? 0) >= wraps) { wraps = last.wraps ?? 0; best = last.log; }
    if (last.how !== 'none') return { ...last, tries: n + 1, log: process.env.L ? last.log : undefined };
  }
  return { ...last, score: elite[0]?.score, wraps, log: process.env.L ? best : undefined, tries: n, note: [...errs].map(([m, c]) => `${m} x${c}`).join('; ') || undefined };
}

if (process.argv[1]?.endsWith('find.ts')) {
  const [, , file, out, from = '0', to = '100', part = '0', parts = '1', tries = '30'] = process.argv as string[];
  const only = process.env.ONLY?.split(',').map(Number);
  const list = (JSON.parse(readFileSync(file!, 'utf8')) as Combo[]).map((co, rank) => ({ co, rank })).filter((x) => (only ? only.includes(x.rank) : x.rank >= Number(from) && x.rank < Number(to)));
  const res: unknown[] = [];
  list.forEach(({ co, rank }, i) => {
    if (i % Number(parts) !== Number(part)) return;
    const t = performance.now(), r = find(co, Number(tries), Number(process.env.MS ?? 6000));
    res.push({ rank, id: co.id, cards: co.cards.map((c) => c.n), kind: co.kind, ms: Math.round(performance.now() - t), ...r });
    writeFileSync(`${out}.${part}.json`, JSON.stringify(res));
  });
}
