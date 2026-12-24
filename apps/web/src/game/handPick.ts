// The choices behind the hand window (HandView.tsx), kept free of React so they can be tested on their own.
import type { Decision, ObjectId, PickRule } from '@commandery/shared';

/** From this many cards on, the hand gets its "Open hand" button. */
export const BIG_HAND = 8;

export type HandMode = 'keep' | 'discard';

export interface HandChoice {
  id: number;
  prompt: string;
  from: ObjectId[];
  min: number;
  max: number;
  cancellable: boolean;
  discard: boolean;
  /** "With different names" and the like: what the picks must satisfy together. */
  rule?: PickRule;
  /** An exact number of discards that leaves something to keep: picking the cards to keep says the same thing. */
  canKeep: boolean;
}

/** The pending choice, when it is one made entirely among the cards of this hand. */
export function handChoice(d: Decision | null, hand: ObjectId[]): HandChoice | null {
  if (d?.kind !== 'chooseCards' || !d.from.length || !d.from.every((id) => hand.includes(id))) return null;
  const discard = /\bdiscard/i.test(d.prompt);
  return { id: d.id, prompt: d.prompt, from: d.from, min: d.min, max: d.max, cancellable: !!d.cancellable, discard, rule: d.rule, canKeep: discard && !d.rule && d.min === d.max && d.max > 1 && d.max < d.from.length };
}

/** 20 cards down to 7: seven clicks to say what stays, thirteen to say what goes. */
export const fewerClicksToKeep = (n: number, discards: number): boolean => n - discards <= discards;

/**
 * What the "keep" row shows. The answer itself lives in the table's selection (`sel`, the discards), which is only filled
 * once enough cards are kept. `foreign`: that selection was changed on the table since, so it must be shown as discards.
 */
export function keepView(from: ObjectId[], discards: number, keep: ObjectId[], sel: ObjectId[]): { need: number; keep: ObjectId[]; foreign: boolean } {
  const need = from.length - discards;
  const matches = sel.length === discards && keep.length === need && sel.every((id) => !keep.includes(id));
  if (sel.length) return { need, keep, foreign: !matches };
  return { need, keep: keep.length >= need ? [] : keep, foreign: false };
}
