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
  ['Ring-bearer', 'RING'],
];

/** Short tags for the keywords a permanent has, e.g. ["FLY", "LL"]; "Ward {2}" counts as Ward. */
export function keywordTags(keywords: readonly string[]): { tag: string; full: string }[] {
  const out: { tag: string; full: string }[] = [];
  for (const [kw, tag] of KEYWORD_TAGS) {
    const hit = keywords.find((k) => k.toLowerCase() === kw.toLowerCase() || k.toLowerCase().startsWith(kw.toLowerCase() + ' ') || k.toLowerCase().startsWith(kw.toLowerCase() + ':'));
    if (hit) out.push({ tag, full: hit });
  }
  return out;
}

export type CounterKind = 'plus' | 'minus' | 'loyalty' | 'defense' | 'lore' | 'poison' | 'other';

/** How a counter reads on the table: its kind (for color), a big value, a short label and the full sentence. */
export interface CounterInfo {
  kind: CounterKind;
  /** Big text: "+2/+2", "5", "3". */
  value: string;
  /** Small label under or beside the value: "LOYALTY", "CHARGE". Empty for +1/+1 and -1/-1. */
  label: string;
  /** Plain sentence for tooltips and screen readers: "3 charge counters". */
  full: string;
  /** How many of a P/T counter ("+1/+1 ×4"); absent when there is just one. */
  times?: number;
}

const COUNTER_ALIASES: Record<string, string> = { P1P1: '+1/+1', M1M1: '-1/-1', P1P0: '+1/+0', P0P1: '+0/+1', M1M0: '-1/-0', M0M1: '-0/-1', P2P2: '+2/+2', M2M2: '-2/-2' };

/** Forge-style counter keys ("P1P1", "LOYALTY", "ICE") turned into readable labels. */
export function counterName(key: string): string {
  const k = COUNTER_ALIASES[key.toUpperCase()] ?? key;
  if (/^[+-]\d+\/[+-]\d+$/.test(k)) return k;
  return k
    .replace(/_/g, ' ')
    .toLowerCase()
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

export function counterInfo(key: string, n: number): CounterInfo {
  const name = counterName(key);
  const plural = n === 1 ? '' : 's';
  const pt = /^([+-])(\d+)\/([+-])(\d+)$/.exec(name);
  if (pt) {
    const [, ps, p, ts, t] = pt;
    // name the counter ("+1/+1 ×4"), not just the total, so it reads as counters and not a pump
    const total = `${ps}${Number(p) * n}/${ts}${Number(t) * n}`;
    const kind: CounterKind = ps === '-' || ts === '-' ? 'minus' : 'plus';
    return { kind, value: name, label: '', full: `${n} ${name} counter${plural}${n > 1 ? ` (${total} in all)` : ''}`, ...(n > 1 ? { times: n } : {}) };
  }
  const low = name.toLowerCase();
  const kind: CounterKind = low === 'loyalty' ? 'loyalty' : low === 'defense' ? 'defense' : low === 'lore' ? 'lore' : low === 'poison' ? 'poison' : 'other';
  return { kind, value: String(n), label: name.toUpperCase(), full: `${n} ${low} counter${plural}` };
}

/** Counters in display order: +1/+1 and -1/-1 first, then loyalty/defense/lore, then the rest by name. */
export function sortedCounters(counters: Record<string, number>): [string, number][] {
  const rank = (k: string): number => {
    const kind = counterInfo(k, 1).kind;
    return kind === 'plus' || kind === 'minus' ? 0 : kind === 'other' ? 2 : 1;
  };
  return Object.entries(counters)
    .filter(([, n]) => n)
    .sort(([a], [b]) => rank(a) - rank(b) || a.localeCompare(b));
}
