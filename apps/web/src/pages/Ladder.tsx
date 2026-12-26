import { useEffect, useState } from 'react';
import { FORMATS, LADDER_KINDS, PROVISIONAL_GAMES, rankOf, REPEAT_WINDOW_DAYS, type FormatId, type LadderKind, type LadderRow, type ServerMsg } from '@commandery/shared';
import { Explain, explains } from '../components/Explain';
import { Link } from 'react-router-dom';
import { conn } from '../net/socket';
import { useSession } from '../net/stores';
import { cx } from '../lib/util';
import { LADDER_NAMES, PlayerLink, RankBadge, seasonLastDay } from '../lib/ratings';
import { FormatPicker } from '../components/FormatPicker';
import { useDeckChoice } from '../lobby/deckChoice';
import { FindPlayer } from './Player';

export function LadderPage() {
  const connState = useSession((s) => s.conn);
  const [format, setFormat] = useState<FormatId>(() => useDeckChoice.getState().format);
  const [kindPick, setKind] = useState<LadderKind>('pod');
  const duelOnly = FORMATS[format].maxPlayers === 2;
  const kind = duelOnly ? 'duel' : kindPick;
  const me = useSession((s) => s.user?.id);
  /** null = the running one */
  const [season, setSeason] = useState<number | null>(null);
  const [current, setCurrent] = useState<number | null>(null);
  const [rows, setRows] = useState<LadderRow[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    if (connState !== 'open') return;
    let live = true;
    setErr(null);
    setRows(null);
    conn.request<Extract<ServerMsg, { t: 'ladder' }>>({ t: 'getLadder', format, kind, ...(season ? { season } : {}) }).then(
      (m) => live && (setRows(m.rows), setCurrent(m.current)),
      (e) => live && setErr(String(e.message ?? e)),
    );
    return () => {
      live = false;
    };
  }, [connState, format, kind, season]);
  return (
    <div className="page">
      <h1>{FORMATS[format].name} ladder</h1>
      <FormatPicker className="page-format" value={format} onChange={setFormat} />
      <p className="muted">Elo ratings from rated games between people with an account. Everyone starts at 1000. Playing the same people again within {REPEAT_WINDOW_DAYS} days counts less and less. <Link to="/formats#rated-games">How rating works</Link></p>
      <div className="row gap wrap ladder-bar">
        {current !== null && current > 1 && (
          <select className="input" aria-label="Season" value={season ?? current} onChange={(e) => setSeason(Number(e.target.value) === current ? null : Number(e.target.value))}>
            {Array.from({ length: current }, (_, i) => current - i).map((n) => (
              <option key={n} value={n}>
                Season {n}
              </option>
            ))}
          </select>
        )}
        {current !== null && <span><Explain id="seasons">Season {season ?? current}</Explain>{season ? ` ended on ${seasonLastDay(season)}` : `, until ${seasonLastDay(current)}`}. <Link to="/formats#ranks">Ranks and seasons</Link></span>}
        <span className="grow" />
        <FindPlayer />
      </div>
      {!duelOnly && <div className="tabs" style={{ marginBottom: 8 }}>
        {LADDER_KINDS.map((k) => (
          <button key={k} className={cx('tab', kind === k && 'tab-on')} aria-pressed={kind === k} onClick={() => setKind(k)}>
            {LADDER_NAMES[k]}
          </button>
        ))}
      </div>}
      {err && <div className="error-box">{err}</div>}
      {connState !== 'open' && <div className="banner banner-warn">Connect to the server to load the ladder.</div>}
      {rows && (
        <table className="tbl tbl-hover ladder-tbl">
          <thead>
            <tr>
              <th>#</th>
              <th>Player</th>
              <th><Explain id="ranks">Rank</Explain></th>
              <th className="num"><Explain id="rating">Rating</Explain></th>
              <th className="num">Games</th>
              <th className="num">Wins</th>
              <th className="num">Win %</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.userId} className={r.userId === me ? 'row-me' : undefined}>
                <td>{r.rank}</td>
                <td>
                  <PlayerLink name={r.name} />
                </td>
                <td>
                  {r.allGames < PROVISIONAL_GAMES ? (
                    <span className="tag" {...explains('provisional', { tap: true })}>
                      provisional
                    </span>
                  ) : (
                    <RankBadge rank={rankOf({ rating: r.rating, games: r.allGames, seasonGames: r.games })!.id} label />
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
                <td colSpan={7}>
                  <div className="empty-cta">
                    <strong>{season ? 'Nobody played a rated game here that season.' : `No rated ${kind === 'duel' ? 'duels' : 'pods'} this season yet. Be the first on this ladder.`}</strong>
                    <p className="muted small">
                      {duelOnly ? `Pick ${FORMATS[format].name} in the lobby and use Find a match` : `Use Find a pod${kind === 'duel' ? ' with 2 players' : ''}`}, or host a rated table that anyone can join. Private tables and games with bots are casual. Guests are not ranked: use Sign in at the top of the page to make an account first.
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
