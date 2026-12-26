// A player's page: ranks and ratings, past seasons, commanders and recent games.
import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { FORMATS, LADDER_KINDS, PROVISIONAL_GAMES, rankOf, seasonAt, type FormatId, type LadderKind, type PlayerProfile, type ProfileGame, type ProfileGames, type SeasonRecord, type ServerMsg } from '@commandery/shared';
import { Explain, explains } from '../components/Explain';
import { useSignIn } from '../account/sync';
import { cx, plural } from '../lib/util';
import { LADDER_NAMES, PlayerLink, playerPath, RankBadge, rankNote } from '../lib/ratings';
import { FormatPicker } from '../components/FormatPicker';
import { useDeckChoice } from '../lobby/deckChoice';
import { ago } from '../lobby/myGames';
import { VARIANT_INFO } from '../lobby/playActions';
import { CommanderPortrait } from '../lobby/visuals';
import { conn } from '../net/socket';
import { useLobby, useSession } from '../net/stores';

const share = (wins: number, games: number): string => `${Math.round((wins / games) * 100)}%`;
const ordinal = (n: number): string => `${n}${['st', 'nd', 'rd'][n - 1] ?? 'th'}`;

export function FindPlayer() {
  const nav = useNavigate();
  const [name, setName] = useState('');
  return (
    <form
      className="row gap find-player"
      onSubmit={(e: FormEvent) => {
        e.preventDefault();
        if (name.trim()) nav(playerPath(name.trim()));
      }}
    >
      <input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="Player name" aria-label="Find a player" maxLength={24} autoComplete="off" />
      <button className="btn" disabled={!name.trim()}>
        Find player
      </button>
    </form>
  );
}

function RankCard({ p, kind }: { p: PlayerProfile; kind: LadderKind }) {
  const s = p.ratings[p.format]?.[kind];
  const now = p.seasons.find((r) => r.kind === kind && r.season === seasonAt(Date.now()));
  const rank = s && rankOf(s);
  return (
    <section className="rank-card" aria-label={LADDER_NAMES[kind]}>
      <h2>{LADDER_NAMES[kind]}</h2>
      {!s ? (
        <p className="muted">No rated games yet.</p>
      ) : (
        <>
          <p className="rank-line">
            {rank ? <RankBadge rank={rank.id} size={34} label /> : <span className="muted"><Explain id="ranks">Unranked</Explain></span>}
            <strong className="rank-rating" {...explains('rating', { tap: true })}>{s.rating}</strong>
          </p>
          <p className="muted small">{rankNote(s)}</p>
          {now && (
            <p className="small">
              Number {now.rank} on the ladder. {plural(now.games, 'rated game')} this season, {now.wins} won ({share(now.wins, now.games)}).
            </p>
          )}
        </>
      )}
    </section>
  );
}

function PastSeasons({ rows }: { rows: SeasonRecord[] }) {
  if (!rows.length) return null;
  return (
    <section>
      <h2>Past seasons</h2>
      <table className="tbl">
        <thead>
          <tr>
            <th>Season</th>
            <th>Ladder</th>
            <th>Rank</th>
            <th className="num">Rating</th>
            <th className="num">Place</th>
            <th className="num">Games</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const rank = rankOf({ rating: r.rating, games: r.allGames, seasonGames: r.games });
            return (
              <tr key={`${r.season}${r.kind}`}>
                <td>{r.season}</td>
                <td>{r.kind === 'pod' ? 'Pods' : 'Duels'}</td>
                <td>{rank ? <RankBadge rank={rank.id} label /> : <span className="muted"><Explain id="ranks">Unranked</Explain></span>}</td>
                <td className="num">{r.rating}</td>
                <td className="num">{r.rank}</td>
                <td className="num">{r.games}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </section>
  );
}

function GameRow({ g }: { g: ProfileGame }) {
  const d = g.rating ? g.rating.after - g.rating.before : 0;
  const seats = g.others.length + 1;
  return (
    <li className="pg-row">
      <CommanderPortrait names={g.commanders.slice(0, 1)} size="xs" />
      <span className="pg-main">
        <strong>{g.commanders.join(' and ')}</strong>
        <span className="muted small">
          vs{' '}
          {g.others.map((o, i) => (
            <span key={i} title={o.commanders.join(' and ')}>
              {i > 0 && ', '}
              {o.account ? <PlayerLink name={o.name} /> : o.name}
            </span>
          ))}
          {g.variant && `, ${VARIANT_INFO[g.variant].name}`}
        </span>
      </span>
      <span className="pg-result">
        <span className={g.outcome === 'won' ? 'good' : undefined}>{g.outcome === 'won' ? 'Won' : g.outcome === 'draw' ? 'Draw' : seats > 2 ? `${ordinal(g.placement)} of ${seats}` : 'Lost'}</span>
        <span className="muted small">
          turn {g.turns}, {ago(g.at)}
        </span>
      </span>
      <span className="pg-rating num">
        {g.rating && (
          <span title={`Rating ${g.rating.before} to ${g.rating.after}`}>
            {g.rating.after} <span className={d >= 0 ? 'good' : 'bad'}>({d >= 0 ? '+' : ''}{d})</span>
          </span>
        )}
      </span>
      {g.replay ? (
        <Link className="btn btn-sm" to={`/replay/${g.gameId}`} aria-label={`Watch the replay of the game with ${g.commanders.join(' and ')}`}>
          Replay
        </Link>
      ) : (
        <span />
      )}
    </li>
  );
}

function Games({ p }: { p: PlayerProfile }) {
  const [picked, setPicked] = useState<'people' | 'bots' | null>(null);
  const tab = picked ?? (!p.people.games && p.bots.games ? 'bots' : 'people');
  const g: ProfileGames = p[tab];
  return (
    <section>
      <div className="tabs">
        {(['people', 'bots'] as const).map((t) => (
          <button key={t} className={cx('tab', tab === t && 'tab-on')} aria-pressed={tab === t} onClick={() => setPicked(t)}>
            {t === 'people' ? 'Games with people' : 'Games with bots'} <span className="count">{p[t].games}</span>
          </button>
        ))}
      </div>
      {!g.games ? (
        <p className="muted">{tab === 'people' ? 'No finished games with other people yet.' : 'No finished games with bots yet.'}</p>
      ) : (
        <>
          <p>
            {plural(g.games, 'finished game')}, {g.wins} won ({share(g.wins, g.games)}).
            {tab === 'bots' && <span className="muted"> A game against bots that is left early does not count.</span>}
          </p>
          <h2>Most played {FORMATS[p.format].leader}s</h2>
          <ul className="pc-list">
            {g.commanders.map((c) => (
              <li key={c.names.join('|')}>
                <CommanderPortrait names={c.names} size="sm" />
                <span className="pg-main">
                  <strong>{c.names.join(' and ')}</strong>
                  <span className="muted small">
                    {plural(c.games, 'game')}, {c.wins} won ({share(c.wins, c.games)})
                  </span>
                </span>
              </li>
            ))}
          </ul>
          <h2>Recent games</h2>
          {g.recent.length ? (
            <ul className="pg-list">
              {g.recent.map((x) => (
                <GameRow key={x.gameId} g={x} />
              ))}
            </ul>
          ) : (
            <p className="muted">These games were at private tables, so only the people who played them can see them.</p>
          )}
        </>
      )}
    </section>
  );
}

export function PlayerPage() {
  const { name = '' } = useParams();
  const open = useSession((s) => s.conn === 'open');
  const me = useSession((s) => s.user);
  const online = useLobby((s) => s.users.find((u) => !u.guest && u.name.toLowerCase() === name.toLowerCase()));
  const [format, setFormat] = useState<FormatId>(() => useDeckChoice.getState().format);
  const [p, setP] = useState<PlayerProfile | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const meId = me?.id;
  useEffect(() => {
    if (!open) return;
    let live = true;
    setErr(null);
    conn.request<Extract<ServerMsg, { t: 'userInfo' }>>({ t: 'getUser', name, format }).then(
      (m) => live && setP(m.user),
      (e) => live && (setP(null), setErr(String(e.message ?? e))),
    );
    return () => {
      live = false;
    };
  }, [open, name, meId, format]);
  const shown = p && p.name.toLowerCase() === name.toLowerCase() ? p : null;
  const guestMe = !!me && !me.registered && me.name === name;
  if (!shown)
    return (
      <div className="page player-page">
        <h1>{name}</h1>
        {!open ? (
          <div className="banner banner-warn">Connect to the server to see this player.</div>
        ) : !err ? (
          <p className="muted">Loading...</p>
        ) : (
          <div className="empty-cta">
            {guestMe ? (
              <>
                <strong>You are playing as a guest, and guests have no page.</strong>
                <p className="muted small">Make an account and this page shows your ranks, commanders and games, with the ones you played as this guest.</p>
                <button className="btn btn-primary" onClick={() => useSignIn.setState({ open: true })}>
                  Sign in or register
                </button>
              </>
            ) : (
              <>
                <strong>{err}</strong>
                <p className="muted small">Guests have no page. Check the spelling, or look for someone else.</p>
                <FindPlayer />
              </>
            )}
          </div>
        )}
      </div>
    );
  const mine = me?.id === shown.id;
  const season = seasonAt(Date.now());
  return (
    <div className="page player-page">
      <header className="player-head">
        <div>
          <h1>{shown.name}</h1>
          <p className="muted">
            Here since {new Date(shown.since).toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}
            {online && `. ${online.status === 'playing' ? 'Playing right now' : 'Online now'}`}
          </p>
        </div>
        {mine && (
          <Link className="btn" to="/settings">
            Account settings
          </Link>
        )}
      </header>
      <FormatPicker className="page-format" value={format} onChange={setFormat} />
      <div className="rank-cards">
        {LADDER_KINDS.filter((k) => k === 'duel' || FORMATS[shown.format].maxPlayers > 2).map((k) => (
          <RankCard key={k} p={shown} kind={k} />
        ))}
      </div>
      <p className="muted small">
        <Explain id="seasons">Season {season}</Explain>. A <Explain id="ranks">rank</Explain> needs {PROVISIONAL_GAMES} rated games. <Link to="/ladder">Ladder</Link>, <Link to="/formats#ranks">how ranks work</Link>
      </p>
      <PastSeasons rows={shown.seasons.filter((r) => r.season < season)} />
      <Games key={`${shown.id} ${shown.format}`} p={shown} />
    </div>
  );
}
