import { PROVISIONAL_GAMES, type LadderKind, type TableSummary, type UserInfo } from '@commandery/shared';

export const LADDER_NAMES: Record<LadderKind, string> = { pod: 'Pods (3 or 4 players)', duel: 'Duels (2 players)' };

/** The rating beside the player's name at the top: pods, or duels for someone who only plays those. Both are in the tooltip. */
export function RankLabel({ user }: { user: UserInfo }) {
  const { pod, duel } = user.ratings.commander ?? {};
  const shown = pod ?? duel;
  if (!shown) return null;
  const line = (name: string, r?: { rating: number; games: number }) => (r ? `${name} ${r.rating}${r.games < PROVISIONAL_GAMES ? ' (provisional)' : ''}` : null);
  return <span title={[line('Pod rating', pod), line('Duel rating', duel)].filter(Boolean).join(', ')}> {shown.rating}</span>;
}

/** What guests at a rated table mean for the rating. */
export function guestNote(table: Pick<TableSummary, 'players'>, myId?: string): string {
  const people = table.players.filter((p) => !p.bot);
  const rated = people.filter((p) => !p.guest).length;
  const mine = people.some((p) => p.id === myId && p.guest) ? 'You are a guest. ' : '';
  return rated >= 2 ? `${mine}Guests are not rated: this game counts only for the players with an account.` : `${mine}Guests are not rated: the game is casual unless at least two players with an account sit here.`;
}
