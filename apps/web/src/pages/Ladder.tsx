import { useEffect, useState } from 'react';
import type { LadderRow, ServerMsg } from '@commandery/shared';
import { Link } from 'react-router-dom';
import { conn } from '../net/socket';
import { useSession } from '../net/stores';

export function LadderPage() {
  const connState = useSession((s) => s.conn);
  const [rows, setRows] = useState<LadderRow[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    if (connState !== 'open') return;
    let live = true;
    conn.request<Extract<ServerMsg, { t: 'ladder' }>>({ t: 'getLadder', format: 'commander' }).then(
      (m) => live && setRows(m.rows),
      (e) => live && setErr(String(e.message ?? e)),
    );
    return () => {
      live = false;
    };
  }, [connState]);
  return (
    <div className="page">
      <h1>Commander ladder</h1>
      <p className="muted">Multiplayer Elo from rated games between human players. Start rating 1000. Games that end before every player has had 4 turns are not rated. Guests are not ranked: register to keep a rating.</p>
      {err && <div className="error-box">{err}</div>}
      {connState !== 'open' && <div className="banner banner-warn">Connect to the server to load the ladder.</div>}
      {rows && (
        <table className="tbl tbl-hover">
          <thead>
            <tr>
              <th>#</th>
              <th>Player</th>
              <th className="num">Rating</th>
              <th className="num">Games</th>
              <th className="num">Wins</th>
              <th className="num">Win %</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.userId}>
                <td>{r.rank}</td>
                <td>{r.name}</td>
                <td className="num">
                  <strong>{Math.round(r.rating)}</strong>
                </td>
                <td className="num">{r.games}</td>
                <td className="num">{r.wins}</td>
                <td className="num">{r.games ? Math.round((r.wins / r.games) * 100) : 0}%</td>
              </tr>
            ))}
            {!rows.length && (
              <tr>
                <td colSpan={6}>
                  <div className="empty-cta">
                    <strong>No rated games yet - be the first on the ladder.</strong>
                    <p className="muted small">
                      Only games between human players are rated: tables with bots and practice games are not. Create a rated table or queue up with a deck to appear here. Guests are not ranked; use Sign in at the top of the page to register and keep a rating. Everyone starts at 1000.
                    </p>
                    <div className="row gap wrap">
                      <Link className="btn btn-primary" to="/">
                        Find a game
                      </Link>
                      <Link className="btn" to="/formats">
                        How rating works
                      </Link>
                    </div>
                  </div>
                </td>
              </tr>
            )}
          </tbody>
        </table>
      )}
    </div>
  );
}
