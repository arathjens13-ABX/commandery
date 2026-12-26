// Your finished games: "Your last games" in the lobby and the list on the Replays page.
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { FORMATS, type FinishedGame, type ServerMsg } from '@commandery/shared';
import { useDeckViewer } from '../components/GameDecks';
import { DownloadReplay } from '../components/ReplayButtons';
import { conn } from '../net/socket';
import { usePrecons } from '../lib/data';
import { useDecks } from '../decks/deckStore';
import { useSession } from '../net/stores';
import { BOT_LEVEL_INFO } from './botLevel';
import { choosePrecon, chooseSaved, currentLobbyDeck, takeDeck } from './deckChoice';
import { playVsBots, VARIANT_INFO } from './playActions';
import { useBusy } from './PlayModes';
import { deckOfGame } from './quickPlay';
import { CommanderPortrait } from './visuals';

/** Asks again when `again` changes, e.g. because a game just ended. */
export function useMyGames(again?: string): { games: FinishedGame[] | null; error: string | null } {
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
  }, [open, user, again]);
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

/** "3 hard bots", "Maple, Juno", or "Maple, 2 bots". */
export function opponents(g: FinishedGame): string {
  const people = g.players.filter((p) => !p.you && !p.bot).map((p) => p.name);
  const bots = g.players.filter((p) => p.bot);
  if (!bots.length) return people.join(', ');
  const level = bots.every((b) => b.level === bots[0]!.level) ? bots[0]!.level : undefined;
  return [...people, `${bots.length} ${level ? `${BOT_LEVEL_INFO[level].name.toLowerCase()} ` : ''}bot${bots.length === 1 ? '' : 's'}`].join(', ');
}

/** Starts a new game against the same bots with the same decks. Only for games that had no other players, and a deck you still have. */
function PlayAgain({ g }: { g: FinishedGame }) {
  const decks = useDecks((s) => s.decks);
  const precons = usePrecons().data;
  const busy = useBusy();
  const [starting, setStarting] = useState(false);
  const me = g.players.find((p) => p.you);
  const bots = g.players.filter((p) => p.bot);
  if (!me || bots.length !== g.players.length - 1 || !bots.length) return null;
  const deck = deckOfGame(decks.filter((d) => d.format === g.format), (precons ?? []).filter((p) => g.format === 'commander' || p.duelSwaps), me.deck, me.commanders);
  if (!deck) return null;
  return (
    <button
      className="btn btn-sm"
      disabled={!!busy || starting}
      title={busy ?? 'A new game against the same bots, with the same decks'}
      onClick={async () => {
        if (deck.kind === 'saved') chooseSaved(deck.id);
        else choosePrecon(deck.id, g.format);
        const list = takeDeck(currentLobbyDeck(precons ?? [], g.format), g.format);
        if (!list) return;
        setStarting(true);
        await playVsBots(list, bots.map(({ preconId, level }) => ({ preconId, level })), g.variant ? `${VARIANT_INFO[g.variant].name} practice` : undefined, g.variant);
        setStarting(false);
      }}
    >
      {starting ? 'Starting...' : 'Play again'}
    </button>
  );
}

export function MyGameRow({ g, download }: { g: FinishedGame; download?: boolean }) {
  const me = g.players.find((p) => p.you);
  const leaders = me?.commanders.join(' and ') ?? '';
  const decks = useDeckViewer(g.gameId);
  const won = !g.abandoned && !!me && g.winner === me.id;
  const versus = `vs ${opponents(g)}${g.format === 'commander' ? '' : `, ${FORMATS[g.format].name}`}${g.variant ? `, ${VARIANT_INFO[g.variant].name}` : ''}`;
  return (
    <li className="table-row my-game">
      <span className="tr-seats" role="img" aria-label={g.players.map((p) => `${p.name} with ${p.commanders.join(' and ')}`).join(', ')}>
        {[...g.players].sort((a, b) => Number(b.you) - Number(a.you)).map((p) => (
          <CommanderPortrait key={p.id} names={p.commanders.slice(0, 1)} size="xs" />
        ))}
      </span>
      <span className="tr-name" title={leaders}>
        <strong>{me?.deck || leaders || 'Game'}</strong>
        <span className="muted">{versus}</span>
      </span>
      <span className="tr-meta muted">
        <span>
          <span className={won ? 'tr-won' : undefined}>{outcome(g)}</span>, turn {g.turns}
        </span>
        <span>{ago(g.at)}</span>
      </span>
      <span className="tr-acts">
        <PlayAgain g={g} />
        <button className="btn btn-sm" onClick={() => decks.open()} aria-label="View decks">
          Decks
        </button>
        <Link className="btn btn-sm" to={`/replay/${g.gameId}`} aria-label="Watch replay">
          Replay
        </Link>
        {download && <DownloadReplay id={g.gameId} played className="btn btn-sm" label="Download" />}
      </span>
      {decks.dialog}
    </li>
  );
}

/** The games you just played, so one can be played again or watched even if its end screen was closed by accident. */
export function LastGames({ games, max }: { games: FinishedGame[] | null; max: number }) {
  if (!games?.length) return null;
  return (
    <section className="last-games" aria-labelledby="last-games-title">
      <div className="section-head">
        <h2 id="last-games-title">Your last games</h2>
        <Link to="/replays">All replays</Link>
      </div>
      <ul className="table-rows">
        {games.slice(0, max).map((g) => (
          <MyGameRow key={g.gameId} g={g} />
        ))}
      </ul>
    </section>
  );
}
