// "Bot 2 chose Goblin for Kindred Dominance": a creature, land or card type someone just picked, said to the whole table
// for a few seconds. A spell is gone right after the pick, so there is no card left to read it from.
import { useEffect, useRef, useState } from 'react';
import type { GameView, LogEntry, PlayerId } from '@commandery/shared';
import { nameList, who } from './stackGroups';

export type Pick = NonNullable<LogEntry['choice']>;
const SHOW_MS = 6000;

/** The picks made since log line `after`: this turn's, and only those for the card picked for last. */
export function newPicks(view: GameView, after: number): Pick[] {
  const picks = view.log.filter((e) => e.seq > after && e.turn === view.turn && e.choice).map((e) => e.choice!);
  return picks.filter((p) => p.source === picks.at(-1)!.source);
}

/** Picks to show now. What was picked before the table opened is not news. */
export function useLastPicks(view: GameView): Pick[] | null {
  const seen = useRef<number | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [picks, setPicks] = useState<Pick[] | null>(null);
  useEffect(() => {
    const last = view.log.at(-1)?.seq ?? 0;
    const fresh = seen.current === null ? [] : newPicks(view, seen.current);
    seen.current = last;
    if (!fresh.length) return;
    // each player picks in turn (Patriarch's Bidding): one line that grows
    setPicks((was) => (was && was[0]!.source === fresh[0]!.source ? [...was, ...fresh] : fresh));
    // the timer outlives this effect: the next view must not cancel it
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => { timer.current = null; setPicks(null); }, SHOW_MS);
  }, [view]);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  return picks;
}

/** "You chose Elf and Bot 2 chose Goblin for Patriarch's Bidding", with the first player split off for their colour. */
export function pickedLine(view: GameView, picks: Pick[]): { player: PlayerId; subject: string; rest: string } {
  const by = new Map<PlayerId, string[]>();
  for (const p of picks) by.set(p.player, [...new Set([...(by.get(p.player) ?? []), p.type])]);
  const [[first, types], ...others] = [...by] as [[PlayerId, string[]], ...[PlayerId, string[]][]];
  const parts = [`chose ${nameList(types)}`, ...others.map(([id, t]) => `${who(view, id)} chose ${nameList(t)}`)];
  const source = picks[0]!.source;
  return { player: first, subject: who(view, first), rest: `${nameList(parts)}${source ? ` for ${source}` : ''}` };
}
