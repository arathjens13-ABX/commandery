// Kindred Dominance
import { useEffect, useRef, useState } from 'react';
import type { GameView, LogEntry, PlayerId } from '@commandery/shared';
import { nameList, who } from './stackGroups';

export type Pick = NonNullable<LogEntry['choice']>;
const SHOW_MS = 6000;

export function newPicks(view: GameView, after: number): Pick[] {
  const picks = view.log.filter((e) => e.seq > after && e.turn === view.turn && e.choice).map((e) => e.choice!);
  return picks.filter((p) => p.source === picks.at(-1)!.source);
}

export function useLastPicks(view: GameView): Pick[] | null {
  const seen = useRef<number | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [picks, setPicks] = useState<Pick[] | null>(null);
  useEffect(() => {
    const last = view.log.at(-1)?.seq ?? 0;
    const fresh = seen.current === null ? [] : newPicks(view, seen.current);
    seen.current = last;
    if (!fresh.length) return;
    // Patriarch's Bidding
    setPicks((was) => (was && was[0]!.source === fresh[0]!.source ? [...was, ...fresh] : fresh));
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => { timer.current = null; setPicks(null); }, SHOW_MS);
  }, [view]);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  return picks;
}

/** Patriarch's Bidding */
export function pickedLine(view: GameView, picks: Pick[]): { player: PlayerId; subject: string; rest: string } {
  const by = new Map<PlayerId, string[]>();
  for (const p of picks) by.set(p.player, [...new Set([...(by.get(p.player) ?? []), p.type])]);
  const [[first, types], ...others] = [...by] as [[PlayerId, string[]], ...[PlayerId, string[]][]];
  const parts = [`chose ${nameList(types)}`, ...others.map(([id, t]) => `${who(view, id)} chose ${nameList(t)}`)];
  const source = picks[0]!.source;
  return { player: first, subject: who(view, first), rest: `${nameList(parts)}${source ? ` for ${source}` : ''}` };
}
