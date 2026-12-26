import { Link } from 'react-router-dom';
import { FORMATS, PROVISIONAL_GAMES, RANKS, rankOf, seasonEnd, type FormatId, type LadderKind, type RankId, type RatingChange, type Standing, type TableSummary, type UserInfo } from '@commandery/shared';

export const LADDER_NAMES: Record<LadderKind, string> = { pod: 'Pods (3 or 4 players)', duel: 'Duels (2 players)' };

const HEX = Array.from({ length: 6 }, (_, i) => {
  const a = (i * Math.PI) / 3 - Math.PI / 2;
  return `${(12 + 10 * Math.cos(a)).toFixed(2)} ${(12 + 10 * Math.sin(a)).toFixed(2)}`;
});

/** A rank as a hexagon with one more part filled per rank, so it reads without its colour too. */
export function RankBadge({ rank, size = 16, label }: { rank: RankId; size?: number; /** show the name beside it */ label?: boolean }) {
  const i = RANKS.findIndex((r) => r.id === rank);
  const name = RANKS[i]!.name;
  return (
    <span className={`rank rank-${rank}`} title={label ? undefined : name}>
      <svg width={size} height={size} viewBox="0 0 24 24" {...(label ? { 'aria-hidden': true } : { role: 'img', 'aria-label': name })}>
        {HEX.map((p, k) => (
          <path key={k} className={k <= i ? 'rank-on' : 'rank-off'} d={`M12 12 L${p} L${HEX[(k + 1) % 6]}Z`} />
        ))}
      </svg>
      {label && <span className="rank-name">{name}</span>}
    </span>
  );
}

export const playerPath = (name: string): string => `/player/${encodeURIComponent(name)}`;

/** A player's name, linked to their page. Only for players with an account. */
export function PlayerLink({ name }: { name: string }) {
  return (
    <Link className="player-link" to={playerPath(name)}>
      {name}
    </Link>
  );
}

/** Last day of a season, e.g. "March 31, 2027". Seasons turn over at midnight UTC. */
export const seasonLastDay = (season: number): string => new Date(seasonEnd(season) - 1).toLocaleDateString(undefined, { dateStyle: 'long', timeZone: 'UTC' });

/** What stands between a player and the next rank, or their first one. */
export function rankNote(s: Standing): string {
  const rank = rankOf(s);
  if (rank) {
    const next = RANKS[RANKS.indexOf(rank) + 1];
    return next ? `${next.from - Math.round(s.rating)} points to ${next.name}` : 'The highest rank';
  }
  if (s.games < PROVISIONAL_GAMES) return `${s.games} of ${PROVISIONAL_GAMES} rated games until the first rank`;
  return 'No rank yet this season: one rated game brings it back';
}

/** What a rated game did to your rank; null when nothing changed. */
export function rankNews(c: RatingChange): string | null {
  const after = rankOf({ rating: c.after, games: c.games, seasonGames: c.seasonGames });
  if (!after) {
    const left = PROVISIONAL_GAMES - c.games;
    return `${left} more rated ${left === 1 ? 'game' : 'games'} until you get a rank.`;
  }
  const before = rankOf({ rating: c.before, games: c.games - 1, seasonGames: c.seasonGames - 1 });
  if (!before) return `You are ${after.name}${c.games > PROVISIONAL_GAMES ? ' this season' : ''}.`;
  if (before === after) return null;
  return RANKS.indexOf(after) > RANKS.indexOf(before) ? `You moved up to ${after.name}.` : `You dropped to ${after.name}.`;
}

/** The rating beside the player's name at the top: Commander pods, else duels, else the first other format with one. All of them are in the tooltip. */
export function RankLabel({ user }: { user: UserInfo }) {
  const { pod, duel } = user.ratings.commander ?? {};
  const others = (Object.keys(FORMATS) as FormatId[]).filter((f) => f !== 'commander').flatMap((f) => {
    const { pod: p, duel: d } = user.ratings[f] ?? {};
    const both = FORMATS[f].maxPlayers > 2; // only then does the name have to say which
    return [{ name: `${FORMATS[f].name}${both ? ' pod' : ''} rating`, r: p }, { name: `${FORMATS[f].name}${both ? ' duel' : ''} rating`, r: d }];
  });
  const shown = pod ?? duel ?? others.find((o) => o.r)?.r;
  if (!shown) return null;
  const line = (name: string, r?: Standing) => (r ? `${name} ${r.rating} (${rankOf(r)?.name ?? (r.games < PROVISIONAL_GAMES ? 'provisional' : 'no rank yet this season')})` : null);
  const rank = rankOf(shown);
  return (
    <span title={[line('Pod rating', pod), line('Duel rating', duel), ...others.map((o) => line(o.name, o.r))].filter(Boolean).join(', ')}>
      {' '}
      {rank && <RankBadge rank={rank.id} size={13} />} {shown.rating}
    </span>
  );
}

/** What guests at a rated table mean for the rating. */
export function guestNote(table: Pick<TableSummary, 'players'>, myId?: string): string {
  const people = table.players.filter((p) => !p.bot);
  const rated = people.filter((p) => !p.guest).length;
  const mine = people.some((p) => p.id === myId && p.guest) ? 'You are a guest. ' : '';
  return rated >= 2 ? `${mine}Guests are not rated: this game counts only for the players with an account.` : `${mine}Guests are not rated: the game is casual unless at least two players with an account sit here.`;
}
