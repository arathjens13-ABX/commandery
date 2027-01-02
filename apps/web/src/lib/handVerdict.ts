import type { CardView, ClientCard, Color } from '@commandery/shared';
import { COLORS, cardTags, isManaSource, producedColors, rules } from '../decks/analysis';
import { costValue, parseManaCost } from './mana';

export type HandCard = Pick<ClientCard, 'name' | 'types' | 'subtypes'> & Partial<Pick<ClientCard, 'colorIdentity'>> & { faces: { name: string; manaCost: string | null; typeLine: string; oracle: string }[] };

export interface OpeningHand {
  cards: HandCard[];
  commanders: HandCard[];
  identity: Color[];
  /** Lands in the whole deck, when known */
  deckLands?: number;
  libraryCount: number;
  drawsTurnOne: boolean;
  /** Cards to put on the bottom if you keep */
  toBottom: number;
  nextIsFree: boolean;
}

export type Call = 'keep' | 'close' | 'mulligan';

export interface HandVerdict {
  call: Call;
  reason: string;
  lands: number;
  ramp: number;
  early: number;
  /** Mana colors this hand makes, and those its cards need but it can't make */
  colors: Color[];
  missing: Color[];
  /** Cards to put on the bottom */
  bottom: string[];
  bottomText: string;
  details: string[];
}

export const CALL_WORD: Record<Call, string> = { keep: 'Keep', close: 'Close call', mulligan: 'Mulligan' };

const BASIC: Record<string, Color> = { plains: 'W', island: 'U', swamp: 'B', mountain: 'R', forest: 'G' };
const NUMBER = ['No', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven'];
const COLOR_NAME: Record<Color, string> = { W: 'white', U: 'blue', B: 'black', R: 'red', G: 'green' };

const isLand = (c: HandCard) => c.types.includes('land');
const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;
const list = (xs: string[], word = 'and') => (xs.length < 2 ? (xs[0] ?? '') : `${xs.slice(0, -1).join(', ')} ${word} ${xs.at(-1)}`);

export function fromView(o: CardView): HandCard {
  return { name: o.name ?? '', types: o.types ?? [], subtypes: o.subtypes ?? [], faces: [{ name: o.name ?? '', manaCost: o.manaCost ?? null, typeLine: o.typeLine ?? '', oracle: o.text ?? '' }] };
}

/** CR 903.4 */
export function identityOf(cards: HandCard[]): Color[] {
  const found = new Set(cards.flatMap((c) => c.colorIdentity ?? COLORS.filter((x) => c.faces.some((f) => parseManaCost(`${f.manaCost ?? ''}${f.oracle.replace(/\([^)]*\)/g, '')}`).some((s) => s.colors.includes(x))))));
  return COLORS.filter((c) => found.has(c));
}

const counted = (cs: string[]) => list([...new Set(cs)].map((n) => { const k = cs.filter((x) => x === n).length; return k > 1 ? `${k} × ${n}` : n; }));

/** Evolving Wilds, Flooded Strand */
function fetched(text: string, identity: Color[]): Color[] | null {
  const what = /search your library for ([^.]*)/.exec(text)?.[1];
  if (!what) return null;
  const named = Object.keys(BASIC).filter((b) => what.includes(b)).map((b) => BASIC[b]!);
  return named.length ? named : /\bland\b/.test(what) ? identity : null;
}

interface Source { colors: Color[]; needsLand: boolean }

/** Mana a land makes in the first turns; null if none */
function landSource(c: HandCard, identity: Color[]): Source | null {
  const text = rules(c);
  // Temple of the False God
  if (/activate only if you control (five|six|seven) or more/.test(text)) return null;
  const fetch = fetched(text, identity);
  const colors = [...new Set([...producedColors(c), ...(fetch ?? [])])].filter((x) => identity.includes(x));
  if (!colors.length && !fetch && !isManaSource(c) && !/^basic\b/i.test(c.faces[0]?.typeLine ?? '')) return null;
  // Dimir Aqueduct, Lotus Vale
  const needsLand = /return an? [^.]*\byou control to its owner's hand/.test(text) || /sacrifice (it unless you return|two untapped lands)/.test(text);
  return { colors, needsLand };
}

/** Kazandu Mammoth, Ash Barrens */
function standIn(c: HandCard, identity: Color[]): Source | null {
  const back = c.faces[1];
  if (back && /\bland\b/i.test(back.typeLine)) return landSource({ name: back.name, types: ['land'], subtypes: [], faces: [back] }, identity);
  const cyc = /\b(basic land|plains|island|swamp|mountain|forest)cycling \{[12]\}/.exec(rules(c));
  return cyc ? { colors: cyc[1] === 'basic land' ? identity : [BASIC[cyc[1]!]!].filter((x) => identity.includes(x)), needsLand: false } : null;
}

interface Spell { card: HandCard; cost: number; x: boolean; pips: Color[][] }

const spellSides = (c: HandCard): Spell[] =>
  c.faces.filter((f) => f.manaCost != null && f.manaCost !== '' && !/\bland\b/i.test(f.typeLine)).map((f) => {
    const syms = parseManaCost(f.manaCost);
    return { card: c, cost: costValue(f.manaCost), x: syms.some((s) => s.kind === 'x'), pips: syms.filter((s) => s.kind === 'color' || (s.kind === 'hybrid' && !s.inner.includes('C'))).map((s) => s.colors as Color[]) };
  });

export function isEarlyRamp(c: HandCard): boolean {
  if (isLand(c) || !spellSides(c).some((s) => s.cost <= 3 && !s.x)) return false;
  const text = rules(c);
  const spell = c.types.includes('instant') || c.types.includes('sorcery');
  if (!spell && isManaSource(c)) return true;
  // Wild Growth
  if (/enchanted land is tapped for mana/.test(text)) return true;
  if (!cardTags(c).has('ramp')) return false;
  return /search your library for/.test(text) || spell || /when [^.]*\benters\b[^.]*create/.test(text);
}

interface Read {
  lands: number;
  idle: number;
  landCards: number;
  ramp: HandCard[];
  early: HandCard[];
  castable: number;
  spells: number;
  colors: Color[];
  missing: Color[];
  commander: HandCard | null;
}

function read(cards: HandCard[], h: OpeningHand): Read {
  const landCards = cards.filter(isLand);
  const all = landCards.map((c) => landSource(c, h.identity));
  const made = all.filter((s): s is Source => !!s);
  const alone = made.some((s) => !s.needsLand);
  const sources = alone ? made : [];
  const extra = cards.filter((c) => !isLand(c)).map((c) => standIn(c, h.identity)).filter((s): s is Source => !!s);
  const filled = extra.slice(0, Math.max(0, 3 - sources.length));
  const lands = sources.length + filled.length;
  const have = new Set([...sources, ...filled].flatMap((s) => s.colors));
  const castableNow = (s: Spell) => s.pips.every((p) => p.some((c) => have.has(c)));
  const spells = cards.filter((c) => !isLand(c));
  const ramp = lands ? spells.filter((c) => isEarlyRamp(c) && spellSides(c).some((s) => s.cost <= 3 && castableNow(s))) : [];
  for (const c of ramp) {
    for (const x of [...producedColors(c), ...(fetched(rules(c), h.identity) ?? []), ...(/enchanted land is tapped/.test(rules(c)) && /any color/.test(rules(c)) ? COLORS : [])]) if (h.identity.includes(x)) have.add(x);
  }
  const ok = (c: HandCard, max = 99) => lands > 0 && spellSides(c).some((s) => s.cost <= max && (max === 99 || !s.x) && castableNow(s));
  const need = new Set(spells.flatMap((c) => spellSides(c).slice(0, 1).flatMap((s) => s.pips.filter((p) => !p.some((x) => have.has(x))).flat())));
  return {
    lands, idle: landCards.length - sources.length, landCards: landCards.length, ramp,
    early: spells.filter((c) => ok(c, 3)), castable: spells.filter((c) => ok(c)).length, spells: spells.length,
    colors: COLORS.filter((c) => have.has(c)), missing: COLORS.filter((c) => need.has(c)),
    commander: h.commanders.find((c) => ok(c, 3)) ?? null,
  };
}

/** Rough worth of a hand, for choosing what to put on the bottom */
function worth(r: Read, cards: HandCard[]): number {
  const base = [0.3, 0.6, 0.85, 1, 1.03, 0.95, 0.8, 0.6][Math.min(7, r.lands)]!;
  const costs = cards.filter((c) => !isLand(c)).reduce((n, c) => n + Math.min(...spellSides(c).map((s) => s.cost), 9), 0);
  return base + 0.12 * Math.min(2, r.ramp.length) + 0.04 * Math.min(3, r.early.length) + 0.05 * Math.min(3, r.castable) - 0.04 * r.idle - 0.004 * costs;
}

function picks(from: number, size: number, n: number): number[][] {
  if (n <= 0) return [[]];
  return Array.from({ length: Math.max(0, size - from) }, (_, k) => from + k).flatMap((i) => picks(i + 1, size, n - 1).map((rest) => [i, ...rest]));
}

/** Chance to draw at least `need` of `good` cards in `draws` from `size` */
export function chance(size: number, good: number, draws: number, need: number): number {
  if (need <= 0) return 1;
  let below = 0;
  for (let k = 0; k < need; k++) {
    let p = 1;
    for (let i = 0; i < k; i++) p *= (good - i) / (size - i);
    for (let i = 0; i < draws - k; i++) p *= Math.max(0, size - good - i) / (size - k - i);
    for (let i = 0; i < k; i++) p *= (draws - i) / (i + 1);
    below += Math.max(0, p);
  }
  return Math.min(1, Math.max(0, 1 - below));
}

export function handVerdict(h: OpeningHand): HandVerdict | null {
  const size = h.cards.length;
  if (!size || h.cards.some((c) => !c.name || !c.types.length)) return null;
  const n = Math.min(h.toBottom, size - 1);
  let out: number[] = [];
  let r = read(h.cards, h);
  if (n > 0) {
    let best = -Infinity;
    for (const o of picks(0, size, n)) {
      const c = h.cards.filter((_, i) => !o.includes(i));
      const x = read(c, h);
      const w = worth(x, c);
      if (w > best) [best, out, r] = [w, o, x];
    }
  }
  const bottom = out.map((i) => h.cards[i]!.name);
  const nextSize = h.nextIsFree ? size : size - h.toBottom - 1;

  const L = r.lands;
  const landsWord = `${NUMBER[Math.min(7, L)]} land${L === 1 ? '' : 's'}`;
  const cheapRamp = r.ramp.filter((c) => spellSides(c).some((s) => s.cost <= 2));
  const oneDrop = cheapRamp.filter((c) => spellSides(c).some((s) => s.cost <= 1));
  const names = (cs: HandCard[]) => list(cs.slice(0, 2).map((c) => c.name));
  const landsLeft = h.deckLands === undefined ? undefined : h.deckLands - h.cards.filter(isLand).length;
  const target = L + 1;
  const odds = landsLeft === undefined || L < 1 || L > 3 ? undefined : Math.round(100 * chance(h.libraryCount, landsLeft, target - (h.drawsTurnOne ? 0 : 1), 1));
  const colorWords = list(r.missing.map((c) => COLOR_NAME[c]), 'or');
  const plays = r.early.filter((c) => !r.ramp.includes(c));

  let call: Call;
  let reason: string;
  if (L === 0) {
    call = nextSize >= 4 ? 'mulligan' : 'close';
    reason = r.landCards ? 'No land here makes mana early on its own.' : 'No lands, so there is nothing you can cast.';
  } else if (L === 1) {
    call = oneDrop.length && (cheapRamp.length >= 2 || !h.nextIsFree) ? 'close' : nextSize <= 4 && r.early.length >= 2 ? 'close' : 'mulligan';
    reason = call === 'mulligan' ? 'Only one land. You would probably get stuck.' : oneDrop.length ? `One land. ${names(cheapRamp)} help${cheapRamp.length === 1 ? 's' : ''}, but only if you draw more lands.` : 'Only one land, but a smaller hand is no better.';
  } else if (r.spells === 0) {
    call = 'mulligan';
    reason = 'Nothing but lands.';
  } else if (L >= 6 || (L >= 4 && r.spells === 1)) {
    call = h.nextIsFree ? 'mulligan' : 'close';
    reason = `${landsWord} and only ${r.spells === 1 ? 'one spell' : `${r.spells} spells`}. Too many lands.`;
  } else if (r.castable === 0) {
    call = L <= 3 && h.nextIsFree ? 'mulligan' : 'close';
    reason = `${landsWord}, but no ${colorWords || 'usable'} mana for the cards in your hand.`;
  } else if (L === 2) {
    if (cheapRamp.length) {
      call = 'keep';
      reason = `Two lands plus ${names(cheapRamp)}: a quick start.`;
    } else if (r.early.length + (r.commander ? 1 : 0) >= 2) {
      call = 'close';
      reason = `Two lands and cheap cards, but no cheap ramp${odds === undefined ? '' : `. ${odds}% to have a third land by turn 3`}.`;
    } else {
      call = h.nextIsFree ? 'mulligan' : 'close';
      reason = 'Two lands and little you can cast with them.';
    }
  } else if (L === 5) {
    const soon = r.castable >= 2 || r.early.length > 0 || !!r.commander;
    call = soon ? 'keep' : 'close';
    reason = soon ? 'Five lands. Plenty of mana, but you will need to draw spells.' : 'Five lands and little to cast with them.';
  } else if (r.castable === 1 && r.spells >= 3) {
    call = 'close';
    reason = `${landsWord}, but most of your hand needs ${colorWords} mana.`;
  } else if (r.ramp.length) {
    call = 'keep';
    reason = `${landsWord} plus ${names(r.ramp)}: a strong start.`;
  } else if (plays.length) {
    call = 'keep';
    reason = `${landsWord} and ${plays.length === 1 ? names(plays) : `${plays.length} cards you can cast`} by turn 3.`;
  } else if (r.commander) {
    call = 'keep';
    reason = `${landsWord}, and you can cast ${r.commander.name} by turn 3.`;
  } else {
    call = L === 3 ? 'close' : 'keep';
    reason = `${landsWord}, but nothing to cast before turn 4. A slow start.`;
  }

  const details: string[] = [];
  if (odds !== undefined) details.push(`${odds}% chance of a ${['', '', 'second', 'third', 'fourth'][target]} land by turn ${target}: your library has ${plural(landsLeft!, 'land')} in ${h.libraryCount} cards.`);
  if (r.idle > 0 && L > 0) details.push(`${plural(r.idle, 'land')} here won’t make mana in the first turns, so ${r.idle === 1 ? 'it isn’t' : 'they aren’t'} counted.`);
  if (r.ramp.length) details.push(`Ramp: ${counted(r.ramp.map((c) => c.name))}.`);
  if (plays.length) details.push(`You can cast by turn 3: ${counted(plays.map((c) => c.name))}.`);
  if (r.commander) details.push(`${r.commander.name} is cheap enough to cast by turn 3.`);
  if (r.missing.length && L > 0 && !reason.includes(colorWords)) details.push(`No ${colorWords} mana yet, and some of your cards need it.`);
  details.push(h.nextIsFree ? 'Your next mulligan is free: you would still keep seven cards.' : nextSize > 0 ? `If you mulligan, you keep ${plural(nextSize, 'card')}.` : 'If you mulligan again, you keep no cards.');
  return { call, reason, lands: L, ramp: r.ramp.length, early: plays.length, colors: r.colors, missing: r.missing, bottom, bottomText: bottom.length ? `Counted without ${counted(bottom)}, the best ${bottom.length === 1 ? 'card' : 'cards'} to put on the bottom.` : '', details };
}
