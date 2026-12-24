// Your finished games: the "Last game" line in the lobby and the list on the Replays page.
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import type { FinishedGame, ServerMsg } from '@commandery/shared';
import { DownloadReplay } from '../components/ReplayButtons';
import { conn } from '../net/socket';
import { useSession } from '../net/stores';
import { CommanderPortrait } from './visuals';

export function useMyGames(): { games: FinishedGame[] | null; error: string | null } {
  const user = useSession((s) => s.user?.id);
  const open = useSession((s) => s.conn === 'open');
  const [state, setState] = useState<{ games: FinishedGame[] | null; error: string | null }>({ games: null, error: null });
  useEffect(() => {
    if (!open || !user) return;
    let live = true;
    conn.request<Extract<ServerMsg, { t: 'myGames' }>>({ t: 'myGames' }).then(
      (m) => live && setState({ games: m.games, error: null }),
      (e) => live && setState((s) => ({ ...s, error: String(e.message ?? e) })),
    );
    return () => {
      live = false;
    };
  }, [open, user]);
  return state;
}

export function outcome(g: FinishedGame): string {
  if (g.abandoned) return 'Ended early';
  if (!g.winner) return 'Draw';
  const w = g.players.find((p) => p.id === g.winner);
  return w?.you ? 'You won' : `${w?.name ?? 'Someone'} won`;
}

export function ago(iso: string, now = Date.now()): string {
  const min = Math.max(0, Math.round((now - Date.parse(iso)) / 60_000));
  if (min < 1) return 'just now';
  if (min < 60) return `${min} min ago`;
  if (min < 24 * 60) return `${Math.floor(min / 60)} h ago`;
  return new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
}

export function MyGameRow({ g, last }: { g: FinishedGame; last?: boolean }) {
  const others = g.players.filter((p) => !p.you);
  const mine = g.players.find((p) => p.you);
  const versus = `vs ${others.map((p) => p.name).join(', ')}`;
  return (
    <li className="table-row my-game">
      <span className="tr-name" title={`${mine?.commanders.join(' and ') ?? ''} ${versus}`}>
        <strong>{last ? 'Your last game' : mine?.commanders.join(' and ') || 'Game'}</strong> <span className="muted">{versus}</span>
      </span>
      <span className="tr-seats" role="img" aria-label={g.players.map((p) => `${p.name} with ${p.commanders.join(' and ')}`).join(', ')}>
        {g.players.map((p) => (
          <CommanderPortrait key={p.id} names={p.commanders.slice(0, 1)} size="xs" />
        ))}
      </span>
      <span className="tr-meta muted">
        {outcome(g)}, turn {g.turns}, {ago(g.at)}
      </span>
      <span className="my-game-act">
        <Link className="btn btn-sm" to={`/replay/${g.gameId}`}>
          Watch replay
        </Link>
        <DownloadReplay id={g.gameId} played className="btn btn-sm" label="Download" />
      </span>
    </li>
  );
}

/** The game you just left, for a day: so closing the end screen by accident does not lose its replay. */
export function LastGame() {
  const { games } = useMyGames();
  const g = games?.[0];
  if (!g || Date.now() - Date.parse(g.at) > 86_400_000) return null;
  return (
    <section className="last-game" aria-label="Your last game">
      <ul className="table-rows">
        <MyGameRow g={g} last />
      </ul>
      <Link className="small" to="/replays">
        All your replays
      </Link>
    </section>
  );
}
