// Deck building for the nightly test games: random Commander decks that favour the cards tested least so far, precons,
// and "focus" decks that hold many copies of one card (to check whether a problem comes back).
import type { BotLevel, CardDef, Color } from '@commandery/shared';
import type { CardDatabase } from '../../api.js';
import type { Precon } from '../shared.js';
import { nextU32, seedFromString } from '../../rng.js';

export interface DeckSpec { commanders: string[]; cards: [name: string, count: number][] }
/** Everything needed to play the same game again (the engine and the bots are deterministic). */
export interface GameSpec { seed: string; wild: boolean; decks: DeckSpec[]; focus?: string; /** bot level per seat (normal when missing: games saved before levels existed) */ levels?: BotLevel[] }

export type Pick = (n: number) => number;
export function picker(seed: string): Pick {
  const st = seedFromString(seed);
  return (n) => nextU32(st) % n;
}

const BASIC: Record<Color, string> = { W: 'Plains', U: 'Island', B: 'Swamp', R: 'Mountain', G: 'Forest' } as Record<Color, string>;
const ROCKS = ['Sol Ring', 'Arcane Signet', 'Mind Stone', 'Thought Vessel'];
const isLand = (c: CardDef) => c.faces[0].types.cardTypes.some((t) => t.toLowerCase() === 'land');
const isBasic = (c: CardDef) => c.faces[0].types.supertypes.some((t) => t.toLowerCase() === 'basic');

export interface Pool { commanders: CardDef[]; spells: CardDef[]; lands: CardDef[]; byName: CardDatabase['byName']; precons: Precon[] }
export function makePool(db: CardDatabase, precons: Precon[]): Pool {
  const legal = [...db.byId.values()].filter((c) => c.legal.commander === 'legal' && !isBasic(c));
  return {
    commanders: legal.filter((c) => c.canBeCommander && c.faces[0].types.cardTypes.some((t) => t.toLowerCase() === 'creature')),
    spells: legal.filter((c) => !isLand(c)), lands: legal.filter(isLand), byName: db.byName, precons,
  };
}

const within = (c: CardDef, id: Color[]) => c.colorIdentity.every((x) => id.includes(x));

/** The least-tested of a few random candidates. */
function leastSeen(from: CardDef[], seen: Record<string, number>, pick: Pick, taken: Set<string>, ok: (c: CardDef) => boolean, tries = 24): CardDef | null {
  let best: CardDef | null = null, bs = Infinity;
  for (let i = 0, found = 0; i < 400 && found < tries; i++) {
    const c = from[pick(from.length)];
    if (taken.has(c.name) || !ok(c)) continue;
    found++;
    const n = seen[c.name] ?? 0;
    if (n < bs) { best = c; bs = n; if (n === 0) break; }
  }
  return best;
}

/** Basic lands split by the coloured mana symbols of the deck. */
function basics(cards: CardDef[], identity: Color[], n: number): [string, number][] {
  if (!identity.length) return [['Wastes', n]];
  const pips = identity.map((c) => 1 + cards.reduce((a, x) => a + (x.faces[0].manaCost ?? '').split(c).length - 1, 0));
  const total = pips.reduce((a, b) => a + b, 0);
  const counts = pips.map((p) => Math.max(1, Math.floor((n * p) / total)));
  let rest = n - counts.reduce((a, b) => a + b, 0);
  for (let i = 0; rest !== 0; i = (i + 1) % counts.length) { if (rest > 0) { counts[i]++; rest--; } else if (counts[i] > 1) { counts[i]--; rest++; } }
  return identity.map((c, i) => [BASIC[c], counts[i]]);
}

export function randomDeck(pool: Pool, seen: Record<string, number>, pick: Pick): DeckSpec {
  const cmd = leastSeen(pool.commanders, seen, pick, new Set(), () => true, 12)!;
  const id = cmd.colorIdentity;
  const taken = new Set([cmd.name, ...ROCKS]);
  const spells: CardDef[] = [];
  // mostly cheap spells, so that a lot of cards get played before the game ends
  while (spells.length < 57) {
    const cap = pick(10) < 7 ? 4 : 99;
    const c = leastSeen(pool.spells, seen, pick, taken, (x) => within(x, id) && x.cmc <= cap);
    if (!c) break;
    taken.add(c.name); spells.push(c);
  }
  const lands: CardDef[] = [];
  for (let i = 0; i < 6; i++) { const c = leastSeen(pool.lands, seen, pick, taken, (x) => within(x, id), 6); if (c) { taken.add(c.name); lands.push(c); } }
  const left = 99 - ROCKS.length - spells.length - lands.length;
  return { commanders: [cmd.name], cards: [...[...ROCKS, ...spells.map((c) => c.name), ...lands.map((c) => c.name)].map((n): [string, number] => [n, 1]), ...basics([cmd, ...spells], id, left)] };
}

export function preconDeck(pool: Pool, pick: Pick): DeckSpec | null {
  const p = pool.precons[pick(pool.precons.length)];
  if (![...p.commanders, ...p.cards.map((c) => c.name)].every((n) => pool.byName.has(n.toLowerCase()))) return null;
  return { commanders: p.commanders, cards: p.cards.map((c) => [c.name, c.count]) };
}

/** Mostly hard bots: they use X spells, kicker, board wipes, sacrifice abilities and double blocks that the others rarely do. */
function levelsFor(seats: number, seed: string): BotLevel[] {
  const pick = picker(seed + ':levels');
  return Array.from({ length: seats }, () => (['hard', 'hard', 'hard', 'normal', 'easy'] as const)[pick(5)]);
}

/** Next discovery game: 2-4 seats, one in four a precon, half of the games with bots that try unusual plays. */
export function discoverySpec(pool: Pool, seen: Record<string, number>, seed: string): GameSpec {
  const pick = picker(seed + ':decks');
  const decks: DeckSpec[] = [];
  const n = 2 + pick(3);
  while (decks.length < n) decks.push((pick(4) === 0 ? preconDeck(pool, pick) : null) ?? randomDeck(pool, seen, pick));
  return { seed, wild: pick(2) === 0, decks, levels: levelsFor(decks.length, seed) };
}

/** A game in which `card` is drawn and played over and over: 22 copies in the first seat's deck, against a random deck. */
export function focusSpec(pool: Pool, card: string, seed: string): GameSpec | null {
  const c = pool.byName.get(card.toLowerCase());
  if (!c) return null;
  const pick = picker(seed + ':focus');
  const cmds = pool.commanders.filter((x) => c.colorIdentity.every((k) => x.colorIdentity.includes(k)));
  if (!cmds.length) return null;
  const least = Math.min(...cmds.map((x) => x.colorIdentity.length));
  const small = cmds.filter((x) => x.colorIdentity.length === least && x.name !== c.name);
  const cmd = (small.length ? small : cmds)[pick((small.length ? small : cmds).length)];
  const base = randomDeck({ ...pool, commanders: [cmd] }, {}, pick);
  const extra = base.cards.filter(([n]) => n !== c.name && !ROCKS.includes(n) && !['Plains', 'Island', 'Swamp', 'Mountain', 'Forest', 'Wastes'].includes(n)).slice(0, 33);
  const defs = extra.map(([n]) => pool.byName.get(n.toLowerCase())!);
  return {
    seed, wild: pick(2) === 0, focus: c.name, levels: levelsFor(2, seed),
    decks: [{ commanders: [cmd.name], cards: [[c.name, 22], ...ROCKS.map((n): [string, number] => [n, 1]), ...extra, ...basics([c, c, c, ...defs], cmd.colorIdentity, 99 - 22 - ROCKS.length - extra.length)] }, randomDeck(pool, {}, pick)],
  };
}
