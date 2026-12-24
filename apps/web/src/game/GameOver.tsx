import type { GameResult, GameView } from '@commandery/shared';
import { Link } from 'react-router-dom';
import { DownloadReplay } from '../components/ReplayButtons';
import { Modal } from '../components/Modal';
import { playerName } from './helpers';

export function GameOver({ view, result, changes, onClose, onRematch, onLeave, spectator, children, replayId }: { view: GameView; result: GameResult | null; changes: Record<string, { before: number; after: number }> | null; onClose(): void; onRematch?(): void; onLeave?(): void; spectator?: boolean; children?: import('react').ReactNode; replayId?: string }) {
  const winner = result?.winner ? playerName(view, result.winner) : null;
  const me = view.players.find((p) => p.id === view.you);
  const youConceded = !spectator && me?.status === 'conceded';
  const change = (pid: string) => {
    const name = playerName(view, pid);
    return changes?.[pid] ?? changes?.[name];
  };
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
      {!abandoned && <table className="tbl">
        <thead>
          <tr>
            <th>Place</th>
            <th>Player</th>
            <th>Rating</th>
          </tr>
        </thead>
        <tbody>
          {(result?.placements ?? []).map((group, gi) =>
            group.map((pid, i) => {
              const c = change(pid);
              const d = c ? c.after - c.before : 0;
              return (
                <tr key={pid}>
                  <td>{gi + 1}{group.length > 1 && i === 0 ? ' (tie)' : ''}</td>
                  <td>{playerName(view, pid)}</td>
                  <td>
                    {c ? (
                      <span>
                        {c.before} to {c.after} <span className={d >= 0 ? 'good' : 'bad'}>({d >= 0 ? '+' : ''}{d})</span>
                      </span>
                    ) : (
                      <span className="muted">unrated</span>
                    )}
                  </td>
                </tr>
              );
            }),
          )}
        </tbody>
      </table>}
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
    </Modal>
  );
}
