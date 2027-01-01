import { fateTitle, type Decision, type ObjectId, type PickRule } from '@commandery/shared';
import { readablePrompt } from './forgeText';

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
  does?: string;
  rest?: string;
  rule?: PickRule;
  canKeep: boolean;
}

export function handChoice(d: Decision | null, hand: ObjectId[]): HandChoice | null {
  if (d?.kind !== 'chooseCards' || !d.from.length || !d.from.every((id) => hand.includes(id))) return null;
  const discard = /\bdiscard/i.test(d.prompt);
  return { id: d.id, prompt: fateTitle(readablePrompt(d.prompt), d.pick?.does), ...d.pick, from: d.from, min: d.min, max: d.max, cancellable: !!d.cancellable, discard, rule: d.rule, canKeep: discard && !d.rule && d.min === d.max && d.max > 1 && d.max < d.from.length };
}

export const fewerClicksToKeep = (n: number, discards: number): boolean => n - discards <= discards;

export function keepView(from: ObjectId[], discards: number, keep: ObjectId[], sel: ObjectId[]): { need: number; keep: ObjectId[]; foreign: boolean } {
  const need = from.length - discards;
  const matches = sel.length === discards && keep.length === need && sel.every((id) => !keep.includes(id));
  if (sel.length) return { need, keep, foreign: !matches };
  return { need, keep: keep.length >= need ? [] : keep, foreign: false };
}
