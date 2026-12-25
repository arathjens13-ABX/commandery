import { rankOf, REPEAT_WINDOW_DAYS, type GameResult, type GameView, type RatingChange } from '@commandery/shared';
import { Link } from 'react-router-dom';
import { DownloadReplay } from '../components/ReplayButtons';
import { useDeckViewer } from '../components/GameDecks';
import { Modal } from '../components/Modal';
import { PlayerLink, RankBadge, rankNews } from '../lib/ratings';
import { useSession } from '../net/stores';
import { playerName } from './helpers';

export function GameOver({ view, result, changes, onClose, onRematch, onLeave, spectator, children, replayId }: { view: GameView; result: GameResult | null; changes: Record<string, RatingChange> | null; onClose(): void; onRematch?(): void; onLeave?(): void; spectator?: boolean; children?: import('react').ReactNode; replayId?: string }) {
  const winner = result?.winner ? playerName(view, result.winner) : null;
  const me = view.players.find((p) => p.id === view.you);
  // everyone who played may see the decks now, also when watching the end or the replay
  const user = useSession((s) => s.user?.id);
  const played = view.players.some((p) => p.id === user);
  const decks = useDeckViewer(view.gameId);
  const deckButton = (pid: string) => (
    <button className="btn btn-sm" onClick={() => decks.open(pid)} aria-label={`View ${playerName(view, pid)}'s deck`}>
      View deck
    </button>
  );
  const youConceded = !spectator && me?.status === 'conceded';
  const change = (pid: string) => {
    const name = playerName(view, pid);
    return changes?.[pid] ?? changes?.[name];
  };
  const mine = me && !spectator ? change(me.id) : undefined;
  const abandoned = !!result?.abandoned;
  /** Stopped by an internal error: the server cannot rebuild it. */
  const broken = abandoned && /aborted/i.test(result?.reason ?? '');
  return (
    <Modal title="Game over" onClose={onClose}>
      <p className="big">{abandoned ? 'Game ended' : winner ? `${winner} wins!` : 'The game is a draw.'}</p>
      {abandoned && <p className="muted">{broken ? 'The game hit an internal error and was stopped. Nothing was rated.' : 'No player was left at the table, so there is no winner and nothing was rated.'}</p>}
      {youConceded && <p className="muted">You conceded this game.</p>}
      {result && (
        <p className="muted small">
          {abandoned ? `Turn ${result.turns}` : `${result.reason} - ${result.turns} turns`}
        </p>
      )}
      {!abandoned && <table className="tbl over-tbl">
        <thead>
          <tr>
            <th>Place</th>
            <th>Player</th>
            <th>Rating</th>
            {played && <th>Deck</th>}
          </tr>
        </thead>
        <tbody>
          {(result?.placements ?? []).map((group, gi) =>
            group.map((pid, i) => {
              const c = change(pid);
              const d = c ? c.after - c.before : 0;
              const rank = c && rankOf({ ...c, rating: c.after });
              return (
                <tr key={pid}>
                  <td>{gi + 1}{group.length > 1 && i === 0 ? ' (tie)' : ''}</td>
                  <td>{c ? <PlayerLink name={playerName(view, pid)} /> : playerName(view, pid)}</td>
                  <td>
                    {c ? (
                      <span>
                        {rank && <RankBadge rank={rank.id} size={14} />}                         {c.before} to {c.after} <span className={d >= 0 ? 'good' : 'bad'}>({d >= 0 ? '+' : ''}{d})</span>
                      </span>
                    ) : (
                      <span className="muted">unrated</span>
                    )}
                  </td>
                  {played && <td>{deckButton(pid)}</td>}
                </tr>
              );
            }),
          )}
        </tbody>
      </table>}
      {mine && rankNews(mine) && <p className="over-rank">{rankNews(mine)}</p>}
      {mine?.counted != null && (
        <p className="muted small over-repeat">
          For your rating this counted as {mine.counted < 0.01 ? 'less than 1' : Math.round(mine.counted * 100)}% of a game, because you already played rated games with {view.players.length > 2 ? 'some of these players' : 'this player'} in the last {REPEAT_WINDOW_DAYS} days.
        </p>
      )}
      {abandoned && played && (
        <table className="tbl over-tbl">
          <thead>
            <tr>
              <th>Player</th>
              <th>Deck</th>
            </tr>
          </thead>
          <tbody>
            {view.players.map((p) => (
              <tr key={p.id}>
                <td>{p.name}</td>
                <td>{deckButton(p.id)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {children}
      <div className="row gap end" style={{ marginTop: 12, flexWrap: 'wrap' }}>
        {onRematch && !spectator && (
          <button className="btn btn-primary" onClick={onRematch}>
            {view.dealt ? 'Rematch with new decks' : 'Rematch'}
          </button>
        )}
        {replayId && !broken && (
          <>
            <Link className="btn" to={`/replay/${replayId}`}>
              Watch the replay
            </Link>
            <DownloadReplay id={replayId} played={!!me} />
          </>
        )}
        {onLeave && (
          <button className="btn" onClick={onLeave}>
            Back to lobby
          </button>
        )}
        <button className="btn" onClick={onClose}>
          View table
        </button>
      </div>
      {decks.dialog}
    </Modal>
  );
}
