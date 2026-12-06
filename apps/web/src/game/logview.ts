// Pure helpers for the game log: classification, turn grouping, filtering, jargon clean-up.
import type { LogEntry } from '@commandery/shared';
import { plainLog } from './log';

export type LogClass = 'damage' | 'death' | 'life' | 'combat' | 'other';
export type LogFilter = 'all' | 'mine' | 'combat';

const RE_DAMAGE = /\b(?:deals?|dealt)\s+\d+\s+(?:combat\s+)?damage|\btakes?\s+\d+\s+damage|\bloses?\s+\d+\s+life|\bcombat damage\b|\bcommander damage:|\bLife: .+ -> /i;
const RE_DEATH = /\bdies\b|\bis destroyed\b|\bwas destroyed\b|\bis sacrificed\b|\bis put into (?:a|its owner's|their) graveyard\b|\bdestroyed\b/i;
const RE_LIFE = /\bgains?\s+\d+\s+life/i;
const RE_COMBAT = /\battacks?\b|\bis blocked\b|\bblocks?\b|\bunblocked\b|\bdeclares? (?:attackers|blockers)\b|\bcombat\b/i;

export function classifyLog(text: string): LogClass {
  if (RE_DAMAGE.test(text)) return 'damage';
  if (RE_DEATH.test(text)) return 'death';
  if (RE_LIFE.test(text)) return 'life';
  if (RE_COMBAT.test(text)) return 'combat';
  return 'other';
}

export interface LogGroup {
  turn: number;
  /** Active player name parsed from the engine's "Turn N: Name" line, if any. */
  who?: string;
  entries: LogEntry[];
}

const RE_TURN = /^Turn \d+:\s*(.+)$/;

export function groupLogByTurn(entries: LogEntry[], nameOf: (id: string) => string): LogGroup[] {
  const out: LogGroup[] = [];
  for (const e of entries) {
    let g = out[out.length - 1];
    if (!g || g.turn !== e.turn) {
      g = { turn: e.turn, entries: [] };
      out.push(g);
    }
    const plain = plainLog(e.text, e.refs, nameOf);
    const m = RE_TURN.exec(plain);
    if (m && e.kind === 'game' && !g.who) g.who = m[1]!.trim();
    else g.entries.push(e);
  }
  return out;
}

export function filterLog(entries: LogEntry[], mode: LogFilter, meId: string | null): LogEntry[] {
  if (mode === 'all') return entries;
  if (mode === 'mine') {
    if (!meId) return entries;
    return entries.filter((e) => e.player === meId || e.text.includes(`[[p:${meId}]]`));
  }
  return entries.filter((e) => {
    const c = classifyLog(e.text);
    return c !== 'other';
  });
}

const JARGON: [RegExp, string][] = [
  [/\(?\s*Unsupported effect [^)\n]*\)?/gi, '(this effect needs manual resolution)'],
  [/\(?\s*unsupported value expression[^)\n]*\)?/gi, '(this effect needs manual resolution)'],
  [/\bEffect with replacement effects \/ abilities\b/gi, 'This effect needs manual resolution'],
  [/\bExiledMoveToGrave<[^>]*>/g, 'a card'],
  [/\bP1P1\b/g, '+1/+1'],
  [/\bM1M1\b/g, '-1/-1'],
  [/\bABILITY\b/g, 'ability'],
];

/** Replace engine jargon in a log line (text parts only; refs are untouched). */
export function friendlyLog(text: string): string {
  let t = text;
  for (const [re, to] of JARGON) t = t.replace(re, to);
  return t;
}
