import type { GameResult } from '@commandery/shared';

/** Why a game has no winner, from the reason the server stored with it. */
export function noResultText(r: GameResult | null): string {
  if (/stopped the server/i.test(r?.reason ?? '')) return 'Something in this game made the server stop twice, so it was ended to keep other games safe. Nothing was rated. Press "Report a problem" to send it to us.';
  if (/restarted/i.test(r?.reason ?? '')) return 'The server restarted while this game was being played, and the game could not be brought back. That was not your doing, and nothing was rated.';
  const turn = r?.turns ? ` (turn ${r.turns})` : '';
  if (/internal error/i.test(r?.reason ?? '')) return `The game ran into a problem and had to stop${turn}. Nothing was rated. Press "Report a problem" to send it to us.`;
  return `It ended without a result${turn}: nobody was left at the table. Nothing was rated.`;
}
