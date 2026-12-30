import { useEffect, useLayoutEffect, useRef } from 'react';
import type { GameView } from '@commandery/shared';
import { sfx, warmSounds } from '../sound/player';
import { cuesBetween, playCue, type How } from './soundCues';

const LAST_SECONDS = 10;

export function useGameSounds(view: GameView, how: How & { finished: boolean; secondsLeft: number | null }): void {
  const prev = useRef<GameView | null>(null);
  const over = useRef(how.finished);
  const { moving, dice, rush, finished, secondsLeft } = how;

  useEffect(warmSounds, []);
  useLayoutEffect(() => {
    const before = prev.current;
    prev.current = view;
    if (!before || before === view || finished) return;
    for (const c of cuesBetween(before, view, { moving, dice, rush })) playCue(c);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view]);

  useEffect(() => {
    if (!finished || over.current) return;
    over.current = true;
    const won = view.result?.winner;
    if (won !== undefined || view.status === 'finished') sfx(!view.you || won === view.you ? 'win' : won ? 'defeat' : 'out', { wait: 300 });
  }, [finished, view]);

  const last = secondsLeft !== null && secondsLeft > 0 && secondsLeft <= LAST_SECONDS ? secondsLeft : null;
  useEffect(() => { if (last !== null && !finished) sfx('clock'); }, [last, finished]);
}
