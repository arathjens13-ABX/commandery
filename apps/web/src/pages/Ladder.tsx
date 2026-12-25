import { useEffect, useState } from 'react';
import { LADDER_KINDS, PROVISIONAL_GAMES, REPEAT_WINDOW_DAYS, type LadderKind, type LadderRow, type ServerMsg } from '@commandery/shared';
import { Link } from 'react-router-dom';
import { conn } from '../net/socket';
import { useSession } from '../net/stores';
import { cx } from '../lib/util';
import { LADDER_NAMES } from '../lib/ratings';

export function LadderPage() {
  const connState = useSession((s) => s.conn);
  const [kind, setKind] = useState<LadderKind>('pod');
  const [rows, setRows] = useState<LadderRow[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    if (connState !== 'open') return;
    let live = true;
    setErr(null);
    setRows(null);
    conn.request<Extract<ServerMsg, { t: 'ladder' }>>({ t: 'getLadder', format: 'commander', kind }).then(
      (m) => live && setRows(m.rows),
      (e) => live && setErr(String(e.message ?? e)),
    );
    return () => {
      live = false;
    };
  }, [connState, kind]);
  return (
    <div className="page">
      <h1>Commander ladder</h1>
      <p className="muted">Elo ratings from rated games between people with an account. Everyone starts at 1000. Playing the same people again within {REPEAT_WINDOW_DAYS} days counts less and less. <Link to="/formats#rated-games">How rating works</Link></p>
      <div className="tabs" style={{ marginBottom: 8 }}>
        {LADDER_KINDS.map((k) => (
          <button key={k} className={cx('tab', kind === k && 'tab-on')} aria-pressed={kind === k} onClick={() => setKind(k)}>
            {LADDER_NAMES[k]}
          </button>
        ))}
      </div>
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
                <td>
                  {r.name}{' '}
                  {r.games < PROVISIONAL_GAMES && (
                    <span className="tag" title={`Fewer than ${PROVISIONAL_GAMES} rated games, so this rating can still be far off`}>
                      provisional
                    </span>
                  )}
                </td>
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
                    <strong>{kind === 'duel' ? 'No rated duels yet. Be the first on this ladder.' : 'No rated pods yet. Be the first on this ladder.'}</strong>
                    <p className="muted small">
                      Use Find a pod{kind === 'duel' ? ' with 2 players' : ''}, or host a rated table that anyone can join. Private tables and games with bots are casual. Guests are not ranked: use Sign in at the top of the page to make an account first.
                    </p>
                    <div className="row gap wrap">
                      <Link className="btn btn-primary" to="/">
                        Find a game
                      </Link>
                      <Link className="btn" to="/formats#rated-games">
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
