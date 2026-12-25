import type { GameResult } from '@commandery/shared';

/** Why a game has no winner, from the reason the server stored with it. */
export function noResultText(r: GameResult | null): string {
  if (/restarted/i.test(r?.reason ?? '')) return 'The server restarted while this game was being played, so it could not be finished. That was not your doing, and nothing was rated.';
  const turn = r?.turns ? ` (turn ${r.turns})` : '';
  if (/internal error/i.test(r?.reason ?? '')) return `The game ran into a problem and had to stop${turn}. Nothing was rated. Press "Report a problem" to send it to us.`;
  return `It ended without a result${turn}: nobody was left at the table. Nothing was rated.`;
}
