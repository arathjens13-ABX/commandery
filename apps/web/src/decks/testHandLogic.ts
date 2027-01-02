import { seededShuffle } from './deckOps';

export const HAND_SIZE = 7;
export const MAX_TURNS = 5;

export interface HandState {
  names: string[];
  order: string[];
  mulligans: number;
  phase: 'deciding' | 'bottoming' | 'kept';
  bottomed: number[];
  turn: number;
}

export function newHand(names: readonly string[], seed: number, mulligans = 0): HandState {
  return { names: [...names], order: seededShuffle(names, seed), mulligans, phase: 'deciding', bottomed: [], turn: 0 };
}

export function mulligan(s: HandState, seed: number): HandState {
  return newHand(s.names, seed, s.mulligans + 1);
}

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

/** Cards currently in hand */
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
  landDrops: number;
  castable: number;
}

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
  tone: 'good' | 'warn';
  text: string;
}

export function handHints(cards: { name: string }[], info: (name: string) => CardInfo, turn: number): HandHint[] {
  if (turn < 1) return [];
  const lands = cards.filter((c) => info(c.name).land).length;
  if (lands < Math.min(turn, 4)) return [{ tone: 'warn', text: `Behind on lands: ${lands} seen by turn ${turn}.` }];
  const drops = Math.min(lands, turn);
  return [{ tone: 'good', text: `On curve: ${drops} land drop${drops === 1 ? '' : 's'} by turn ${turn}.` }];
}
