// Pure test-hand ("goldfish") logic: London mulligan (first one free) and turn-by-turn draws with land / curve hints.
import { seededShuffle } from './deckOps';

export const HAND_SIZE = 7;
export const MAX_TURNS = 5;

export interface HandState {
  names: string[];
  order: string[];
  mulligans: number;
  /** deciding: keep or mulligan; bottoming: pick cards to put on the bottom; kept: playing turns */
  phase: 'deciding' | 'bottoming' | 'kept';
  /** indexes into `order` (< HAND_SIZE) that went to the bottom */
  bottomed: number[];
  /** number of turns drawn so far (Commander: you draw on turn 1) */
  turn: number;
}

export function newHand(names: readonly string[], seed: number, mulligans = 0): HandState {
  return { names: [...names], order: seededShuffle(names, seed), mulligans, phase: 'deciding', bottomed: [], turn: 0 };
}

export function mulligan(s: HandState, seed: number): HandState {
  return newHand(s.names, seed, s.mulligans + 1);
}

/** Cards to put on the bottom after keeping: the first mulligan is free. */
export function bottomNeeded(s: HandState): number {
  return Math.max(0, s.mulligans - 1);
}

export function keep(s: HandState): HandState {
  if (s.phase !== 'deciding') return s;
  return { ...s, phase: bottomNeeded(s) > 0 ? 'bottoming' : 'kept' };
}

export function bottomCard(s: HandState, index: number): HandState {
  if (s.phase !== 'bottoming' || index < 0 || index >= Math.min(HAND_SIZE, s.order.length) || s.bottomed.includes(index)) return s;
  const bottomed = [...s.bottomed, index];
  return { ...s, bottomed, phase: bottomed.length >= bottomNeeded(s) ? 'kept' : 'bottoming' };
}

export function canDraw(s: HandState): boolean {
  return s.phase === 'kept' && s.turn < MAX_TURNS && HAND_SIZE + s.turn < s.order.length;
}

export function nextTurn(s: HandState): HandState {
  return canDraw(s) ? { ...s, turn: s.turn + 1 } : s;
}

/** Cards currently in hand: the opening seven minus the bottomed ones, then the draws. */
export function handCards(s: HandState): { name: string; index: number; drawnOnTurn: number }[] {
  const out: { name: string; index: number; drawnOnTurn: number }[] = [];
  for (let i = 0; i < Math.min(HAND_SIZE, s.order.length); i++) if (!s.bottomed.includes(i)) out.push({ name: s.order[i]!, index: i, drawnOnTurn: 0 });
  for (let t = 1; t <= s.turn; t++) {
    const i = HAND_SIZE + t - 1;
    if (i < s.order.length) out.push({ name: s.order[i]!, index: i, drawnOnTurn: t });
  }
  return out;
}

export interface CardInfo {
  land: boolean;
  cmc: number;
}

export interface TurnRow {
  turn: number;
  drew: string | null;
  /** lands you could have played by this turn (one land drop per turn) */
  landDrops: number;
  /** nonland cards in hand at that point whose mana value fits in `landDrops` */
  castable: number;
}

/** Land drops and castable spells for turns 1..s.turn (a simple goldfish: one land per turn, no ramp). */
export function turnRows(s: HandState, info: (name: string) => CardInfo): TurnRow[] {
  const rows: TurnRow[] = [];
  for (let t = 1; t <= s.turn; t++) {
    const seen = handCards({ ...s, turn: t });
    const lands = seen.filter((c) => info(c.name).land).length;
    const drops = Math.min(lands, t);
    const castable = seen.filter((c) => !info(c.name).land && info(c.name).cmc <= drops).length;
    rows.push({ turn: t, drew: seen.find((c) => c.drawnOnTurn === t)?.name ?? null, landDrops: drops, castable });
  }
  return rows;
}

export interface HandHint {
  tone: 'good' | 'warn' | 'bad';
  text: string;
}

/** Plain-language advice about the current cards in hand. */
export function handHints(cards: { name: string }[], info: (name: string) => CardInfo, turn = 0): HandHint[] {
  const hints: HandHint[] = [];
  const infos = cards.map((c) => info(c.name));
  const lands = infos.filter((i) => i.land).length;
  const spells = infos.filter((i) => !i.land);
  const cheap = spells.filter((i) => i.cmc <= 2).length;
  const pricey = spells.filter((i) => i.cmc >= 5).length;
  const n = cards.length;
  if (turn === 0) {
    if (lands <= 1) hints.push({ tone: 'bad', text: `Only ${lands} land${lands === 1 ? '' : 's'}: risky to keep unless it is full of cheap plays.` });
    else if (lands >= 5 && n <= 7) hints.push({ tone: 'warn', text: `${lands} lands of ${n}: flood risk, little to do early.` });
    else if (lands >= 2 && lands <= 4) hints.push({ tone: 'good', text: `${lands} lands of ${n}: a normal keep.` });
    if (lands >= 2 && cheap === 0) hints.push({ tone: 'warn', text: 'No plays at mana value 2 or less: slow start.' });
    else if (cheap >= 2) hints.push({ tone: 'good', text: `${cheap} cheap plays (mana value 2 or less).` });
    if (pricey >= 3) hints.push({ tone: 'warn', text: `${pricey} expensive cards (5+): you need lands to cast them.` });
  } else {
    const need = Math.min(turn, 4);
    if (lands < need) hints.push({ tone: 'warn', text: `Behind on lands: ${lands} seen by turn ${turn}.` });
    else hints.push({ tone: 'good', text: `On curve: ${Math.min(lands, turn)} land drop${Math.min(lands, turn) === 1 ? '' : 's'} by turn ${turn}.` });
  }
  return hints;
}
