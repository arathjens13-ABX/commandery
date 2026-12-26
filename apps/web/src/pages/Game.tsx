import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import type { GameInput, ServerMsg } from '@commandery/shared';
import { noResultText } from '../game/noResult';
import { GameTable } from '../game/GameTable';
import { useDeckViewer } from '../components/GameDecks';
import { DownloadReplay } from '../components/ReplayButtons';
import { confirmDialog } from '../components/Dialogs';
import { useSettings } from '../lib/settings';
import { conn, sendGameInput } from '../net/socket';
import { useGames, useLobby, useSession, useToasts } from '../net/stores';
import { pacer } from '../net/socket';
import { useAutoPreset } from '../game/Presets';
import { reportGame } from '../game/ReportCard';

export function GamePage() {
  const { id = '' } = useParams();
  const nav = useNavigate();
  const entry = useGames((s) => s.games[id]);
  const connState = useSession((s) => s.conn);
  const rooms = useLobby((s) => s.rooms);
  const stops = useSettings((s) => s.stops);
  const tables = useLobby((s) => s.tables);
  const lobbyGames = useLobby((s) => s.games);
  const me = useSession((s) => s.user);
  const view = entry?.view ?? null;
  // Rated / casual: the lobby lists it while the game runs; remember it for after the game leaves the list.
  const [rated, setRated] = useState<boolean | null>(null);
  const ratedSeen = useRef<boolean | null>(null);
  useEffect(() => {
    const r = lobbyGames.find((g) => g.id === id)?.rated ?? tables.find((t) => t.gameId === id)?.rated;
    if (r != null && r !== ratedSeen.current) {
      ratedSeen.current = r;
      setRated(r);
    }
  }, [lobbyGames, tables, id]);
  const spectating = !!entry?.spectating || view?.you === null;
  const finished = view?.status === 'finished' || !!entry?.result;

  // No view (reload, direct link): ask to spectate. A game that is over answers `gameEnded` with its stored result.
  const [ended, setEnded] = useState<Extract<ServerMsg, { t: 'gameEnded' }> | null>(null);
  const goneNow = !!entry?.gone && !finished;
  /** The server restarted and is still bringing this game back. */
  const restoring = useGames((s) => s.restoring.includes(id));
  const [asked, setAsked] = useState(0);
  useEffect(() => {
    if ((view && !goneNow) || connState !== 'open') return;
    const t = setTimeout(() => {
      if (useGames.getState().games[id]?.view && !goneNow) return;
      conn
        .request({ t: 'spectate', gameId: id })
        .then((m) => {
          if (m.t === 'gameEnded') setEnded(m);
          else if (m.t === 'gameRestoring') setAsked((n) => n + 1);
        })
        .catch(() => undefined);
    }, asked ? 2000 : goneNow ? 0 : 600);
    return () => clearTimeout(t);
  }, [id, view, connState, goneNow, asked]);

  useEffect(
    () => () => {
      if (useGames.getState().games[id]?.spectating) conn.send({ t: 'unspectate', gameId: id });
    },
    [id],
  );

  // a table preset linked to my commanders applies once when the game first shows
  const myCmdrs = view?.you ? (view.players.find((p) => p.id === view.you)?.commanders.map((c) => c.name) ?? null) : null;
  const autoPreset = useAutoPreset(id, myCmdrs);
  useEffect(() => {
    if (autoPreset) useToasts.getState().push(`Table preset "${autoPreset}" applied for this deck.`, 'info');
  }, [autoPreset]);

  // push stop settings when edited mid-game
  useEffect(() => {
    if (view?.you) sendGameInput(id, { type: 'setStops', stops });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stops, id, !!view?.you]);

  if (ended) return <GameEndedPage ended={ended} onLeave={() => nav('/')} />;
  if (goneNow && !restoring) {
    return (
      <div className="empty">
        <p>This game is no longer running on the server (it was restarted or the game was aborted).</p>
        <button className="btn btn-primary" onClick={() => nav('/')}>
          Back to lobby
        </button>
      </div>
    );
  }
  if (!view || goneNow) {
    return (
      <div className="empty">
        <p>{connState !== 'open' ? 'Connecting...' : restoring ? 'The server restarted. This game is on its way back, one moment.' : 'Loading game...'}</p>
        <button className="btn" onClick={() => nav('/')}>
          Back to lobby
        </button>
      </div>
    );
  }
  /** Eliminated or conceded: leave the table right away (the server frees the seat) and go to the lobby. */
  const leaveOut = async () => {
    const t = tables.find((x) => x.gameId === id && (!me || x.players.some((p) => p.id === me.id)));
    useGames.getState().markLeft(id);
    pacer.forget(id);
    {
      try {
        await conn.request({ t: 'leaveTable', tableId: t?.id ?? '', gameId: id });
      } catch (e) {
        const msg = e instanceof Error ? e.message : '';
        if (msg && !/not connected/i.test(msg)) useToasts.getState().push(msg, 'info');
      }
    }
    if (spectating) conn.send({ t: 'unspectate', gameId: id });
    useLobby.setState({ myTable: null });
    nav('/');
  };
  /** After the game: "Back to lobby" means a clean lobby, so give up the rematch seat the table re-opened with. */
  const leaveAfterGame = async () => {
    useGames.getState().markLeft(id);
    pacer.forget(id);
    const my = useLobby.getState().myTable;
    try {
      if (my && my.status === 'open') await conn.request({ t: 'leaveTable', tableId: my.id });
    } catch {
      /* the table may already be gone */
    }
    useLobby.setState({ myTable: null });
  };
  const room = spectating || finished ? `spectate:${id}` : `game:${id}`;
  const onInput = (input: GameInput) => {
    if (!sendGameInput(id, input)) useToasts.getState().push('Not connected', 'error');
  };
  return (
    <>
    <h1 className="sr-only">{spectating ? 'Spectating a Commander game' : finished ? 'Finished Commander game' : 'Commander game table'}</h1>
    <GameTable
      view={view}
      clock={entry?.clock}
      clockAt={entry?.receivedAt}
      log={entry?.log ?? view.log}
      readOnly={spectating}
      reportable
      onInput={onInput}
      chatLines={rooms[room] ?? []}
      chatLabel={spectating || finished ? 'Spectator chat' : 'Game chat'}
      onChat={(text) => conn.send({ t: 'chat', room, text })}
      result={entry?.result}
      ratingChanges={entry?.ratingChanges}
      rated={rated}
      onLeaveOut={leaveOut}
      onRematch={() => conn.send({ t: 'rematch', gameId: id })}
      undo={spectating ? null : { state: entry?.undo ?? null, send: (action) => conn.request({ t: 'undo', gameId: id, action }).catch((e: Error) => useToasts.getState().push(e.message, 'error')) }}
      onLeave={async () => {
        if (spectating) conn.send({ t: 'unspectate', gameId: id });
        else if (!finished && !(await confirmDialog('Leave the table view?', 'Your game keeps running and your clock keeps ticking. Use "Return to game" in the top bar to come back.'))) return;
        if (finished && !spectating) await leaveAfterGame();
        nav('/');
      }}
    />
    </>
  );
}

/** Reload / old link after the game is over: say so, and offer the result, the replay and the way out. */
function GameEndedPage({ ended, onLeave }: { ended: Extract<ServerMsg, { t: 'gameEnded' }>; onLeave(): void }) {
  const me = useSession((s) => s.user?.id);
  const name = (pid: string) => ended.players?.find((p) => p.id === pid)?.name ?? pid;
  const played = !!me && !!ended.players?.some((p) => p.id === me);
  const decks = useDeckViewer(ended.gameId);
  const r = ended.result;
  const abandoned = ended.aborted || !!r?.abandoned;
  return (
    <div className="empty ended-page">
      <h1>This game has ended</h1>
      {abandoned ? (
        <p>{noResultText(r)}</p>
      ) : r ? (
        <>
          <p className="big">{r.winner ? `${name(r.winner)} won` : 'The game was a draw'}</p>
          <p className="muted">{r.reason} - {r.turns} turns{ended.rated ? ' - rated' : ' - casual'}</p>
          <ol className="ended-places">
            {r.placements.map((g, i) => (
              <li key={i}>{g.map(name).join(', ')}</li>
            ))}
          </ol>
        </>
      ) : null}
      <div className="row gap center">
        {ended.replay && (
          <>
            <Link className="btn" to={`/replay/${ended.gameId}`}>
              Watch the replay
            </Link>
            <DownloadReplay id={ended.gameId} played={played} />
          </>
        )}
        {played && (
          <button className="btn" onClick={() => decks.open()}>
            View decks
          </button>
        )}
        <button className="btn" onClick={() => reportGame(ended.gameId)}>
          Report a problem
        </button>
        <button className="btn btn-primary" onClick={onLeave}>
          Back to lobby
        </button>
      </div>
      {decks.dialog}
    </div>
  );
}
