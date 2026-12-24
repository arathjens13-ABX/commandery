import { OpenReplayFile } from '../components/ReplayButtons';
import { MyGameRow, useMyGames } from '../lobby/myGames';
import { useSession } from '../net/stores';

export function ReplaysPage() {
  const { games, error } = useMyGames();
  const online = useSession((s) => s.conn === 'open');
  return (
    <div className="page">
      <div className="replays-head">
        <h1>Replays</h1>
        <OpenReplayFile className="btn" />
      </div>
      <p className="muted">Your last 20 games from the past 30 days. Download one to keep it for good or send it to a friend, who can open the file here. Hands stay hidden in replays.</p>
      {error && <div className="error-box">{error}</div>}
      {!online && !games && <div className="banner banner-warn">Connect to the server to see your games. You can still open a replay file.</div>}
      {games && games.length > 0 && (
        <ul className="table-rows">
          {games.map((g) => (
            <MyGameRow key={g.gameId} g={g} />
          ))}
        </ul>
      )}
      {games && !games.length && (
        <div className="empty-cta">
          <strong>No finished games yet.</strong>
          <p className="muted small">Finish a game, practice games included, and its replay shows up here.</p>
        </div>
      )}
    </div>
  );
}
