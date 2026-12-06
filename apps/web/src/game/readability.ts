// Board readability helpers: how a permanent's power/toughness compares to the printed card, and short keyword tags.
import type { CardView } from '@commandery/shared';

/** 'up' when power or toughness is above the printed value (and neither below), 'down' for the reverse, 'mixed' for both. */
export function ptShift(o: Pick<CardView, 'power' | 'toughness'>, printed: { power?: string | number; toughness?: string | number } | undefined): 'up' | 'down' | 'mixed' | null {
  if (o.power == null || o.toughness == null || !printed) return null;
  const bp = Number(printed.power);
  const bt = Number(printed.toughness);
  if (!Number.isFinite(bp) || !Number.isFinite(bt)) return null; // "*" creatures: no fixed printed value
  const up = o.power > bp || o.toughness > bt;
  const down = o.power < bp || o.toughness < bt;
  return up && down ? 'mixed' : up ? 'up' : down ? 'down' : null;
}

/** Keywords worth seeing at a glance on the battlefield, with short tags. Order = display order. */
export const KEYWORD_TAGS: [string, string][] = [
  ['Flying', 'FLY'],
  ['Reach', 'RCH'],
  ['First strike', '1ST'],
  ['Double strike', '2X'],
  ['Deathtouch', 'DTH'],
  ['Trample', 'TRM'],
  ['Lifelink', 'LL'],
  ['Vigilance', 'VIG'],
  ['Menace', 'MEN'],
  ['Haste', 'HST'],
  ['Hexproof', 'HEX'],
  ['Shroud', 'SHR'],
  ['Ward', 'WRD'],
  ['Indestructible', 'IND'],
  ['Defender', 'DEF'],
  ['Infect', 'INF'],
  ['Flash', 'FSH'],
];

/** Short tags for the keywords a permanent has, e.g. ["FLY", "LL"]; "Ward {2}" counts as Ward. */
export function keywordTags(keywords: readonly string[]): { tag: string; full: string }[] {
  const out: { tag: string; full: string }[] = [];
  for (const [kw, tag] of KEYWORD_TAGS) {
    const hit = keywords.find((k) => k.toLowerCase() === kw.toLowerCase() || k.toLowerCase().startsWith(kw.toLowerCase() + ' '));
    if (hit) out.push({ tag, full: hit });
  }
  return out;
}
