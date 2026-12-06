// Log merging and linkification (pure helpers, unit-tested).
import type { LogEntry, LogRef } from '@commandery/shared';

/** Merge incoming entries into an existing log by `seq`, dedupe, keep ascending order, cap length. */
export function mergeLog(existing: LogEntry[], incoming: LogEntry[], cap = 2000): LogEntry[] {
  if (!incoming.length) return existing;
  const map = new Map<number, LogEntry>();
  for (const e of existing) map.set(e.seq, e);
  let changed = false;
  for (const e of incoming) {
    const prev = map.get(e.seq);
    if (!prev || prev !== e) {
      if (!prev) changed = true;
      map.set(e.seq, e);
    }
  }
  if (!changed && existing.length) return existing;
  const out = [...map.values()].sort((a, b) => a.seq - b.seq);
  return out.length > cap ? out.slice(out.length - cap) : out;
}

export type LogToken =
  | { type: 'text'; text: string }
  | { type: 'obj'; id: string; ref?: LogRef }
  | { type: 'player'; id: string };

const REF_RE = /\[\[([^\[\]]+?)\]\]/g;

/** Split "[[p:alice]] cast [[o12]]" into tokens. Escaped "[​[" never matches. */
export function linkify(text: string, refs?: Record<string, LogRef>): LogToken[] {
  const out: LogToken[] = [];
  let last = 0;
  let m: RegExpExecArray | null;
  REF_RE.lastIndex = 0;
  while ((m = REF_RE.exec(text))) {
    if (m.index > last) out.push({ type: 'text', text: text.slice(last, m.index) });
    const body = m[1]!;
    if (body.startsWith('p:')) out.push({ type: 'player', id: body.slice(2) });
    else out.push({ type: 'obj', id: body, ref: refs?.[body] });
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push({ type: 'text', text: text.slice(last) });
  return out;
}

/** Plain-text rendering (for tests / aria labels / copy). */
export function plainLog(text: string, refs: Record<string, LogRef> | undefined, playerName: (id: string) => string): string {
  return linkify(text, refs)
    .map((t) => (t.type === 'text' ? t.text : t.type === 'player' ? playerName(t.id) : (t.ref?.name ?? t.id)))
    .join('');
}
