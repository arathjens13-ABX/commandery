import { useEffect, useMemo, useState } from 'react';
import { FORMATS, type FormatId, type MetaGames, type MetaStats, type UsageRow } from '@commandery/shared';
import { ExplainButton } from '../components/Explain';
import type { TermId } from '../lib/glossary';
import { Link } from 'react-router-dom';
import { conn } from '../net/socket';
import { useSession } from '../net/stores';
import { cx } from '../lib/util';
import { FormatPicker } from '../components/FormatPicker';
import { useDeckChoice } from '../lobby/deckChoice';

type SortKey = 'name' | 'games' | 'usagePct' | 'winPct' | 'winDeltaPts' | 'tier';

/** Months with games to look at, newest first: the site opened in December 2026. At most two years. */
export function monthsSoFar(now: number): string[] {
  const d = new Date(now);
  const last = d.getUTCFullYear() * 12 + d.getUTCMonth();
  const first = Math.max(2026 * 12 + 11, last - 23);
  return Array.from({ length: Math.max(1, last - first + 1) }, (_, i) => last - i).map((m) => `${Math.floor(m / 12)}-${String((m % 12) + 1).padStart(2, '0')}`);
}

export function TierBadge({ tier }: { tier?: string }) {
  if (!tier) return <span className="muted">-</span>;
  return <span className={`badge tier tier-${tier}`}>{tier}</span>;
}

export function TiersPage() {
  const connState = useSession((s) => s.conn);
  const [period, setPeriod] = useState('all');
  const [format, setFormat] = useState<FormatId>(() => useDeckChoice.getState().format);
  const [bracketPick, setBracket] = useState<number | null>(null);
  const bracket = FORMATS[format].brackets ? bracketPick : null;
  const leader = FORMATS[format].leader.replace(/^c/, 'C');
  const [games, setGames] = useState<MetaGames>('people');
  const [stats, setStats] = useState<MetaStats | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [tab, setTab] = useState<'commanders' | 'cards' | 'colors'>('commanders');
  const [q, setQ] = useState('');
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({ key: 'tier', dir: 1 });

  useEffect(() => {
    if (connState !== 'open') return;
    let live = true;
    setErr(null);
    conn.request<{ t: 'meta'; stats: MetaStats }>({ t: 'getMeta', format, period, bracket, games }).then(
      (m) => live && setStats(m.stats),
      (e) => live && setErr(String(e.message ?? e)),
    );
    return () => {
      live = false;
    };
  }, [connState, format, period, bracket, games]);

  const rows = useMemo<UsageRow[]>(() => {
    const src = tab === 'cards' ? (stats?.cards ?? []) : (stats?.commanders ?? []);
    const k = q.trim().toLowerCase();
    const f = k ? src.filter((r) => r.name.toLowerCase().includes(k)) : src;
    const val = (r: UsageRow) => (sort.key === 'tier' ? (r.tier ? 'SABCD'.indexOf(r.tier) : 9) : (r[sort.key] as number | string));
    return [...f].sort((a, b) => (val(a) < val(b) ? -1 : val(a) > val(b) ? 1 : 0) * sort.dir);
  }, [stats, tab, q, sort]);

  const th = (key: SortKey, label: string, num = true, about?: TermId) => (
    <th aria-sort={sort.key === key ? (sort.dir === 1 ? 'ascending' : 'descending') : undefined} className={cx(num && 'num', 'sortable')} onClick={() => setSort((s) => ({ key, dir: s.key === key ? (-s.dir as 1 | -1) : key === 'name' || key === 'tier' ? 1 : -1 }))}>
      {label}
      {sort.key === key ? (sort.dir === 1 ? ' ↑' : ' ↓') : ''}
      {about && <ExplainButton id={about} />}
    </th>
  );

  return (
    <div className="page">
      <h1>Meta and tiers</h1>
      <FormatPicker className="page-format" value={format} onChange={setFormat} />
      {stats?.simulated && <div className="banner banner-warn">Simulated data: these numbers come from bot-vs-bot games used to seed the site, not from real players.</div>}
      {stats?.games === 'bots' && !stats.simulated && <div className="banner">Games with at least one bot. Bots play some decks better than others, and a bot game that every person leaves early is not counted, so these win rates say little about play between people.</div>}
      {connState !== 'open' && <div className="banner banner-warn">Connect to the server to load stats.</div>}
      {err && <div className="error-box">{err}</div>}
      <div className="row gap wrap" style={{ marginBottom: 8 }}>
        <div className="tabs">
          {(['commanders', 'cards', 'colors'] as const).map((t) => (
            <button key={t} className={cx('tab', tab === t && 'tab-on')} onClick={() => setTab(t)}>
              {t === 'colors' ? 'Color identities' : t === 'commanders' ? `${leader}s` : 'Cards'}
            </button>
          ))}
        </div>
        <label className="row gap small">
          Games
          <select className="input" aria-label="Games" value={games} onChange={(e) => setGames(e.target.value as MetaGames)}>
            <option value="people">Between people</option>
            <option value="bots">With bots</option>
          </select>
        </label>
        <label className="row gap small">
          Period
          <select className="input" aria-label="Period" value={period} onChange={(e) => setPeriod(e.target.value)}>
            <option value="all">All time</option>
            {monthsSoFar(Date.now()).map((m) => (
              <option key={m} value={m}>
                {new Date(`${m}-15T12:00:00Z`).toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}
              </option>
            ))}
          </select>
        </label>
        {FORMATS[format].brackets && <label className="row gap small">
          Bracket
          <select className="input" aria-label="Bracket" value={bracket ?? ''} onChange={(e) => setBracket(e.target.value === '' ? null : Number(e.target.value))}>
            <option value="">All</option>
            {[1, 2, 3, 4, 5].map((b) => (
              <option key={b} value={b}>
                {b}
              </option>
            ))}
          </select>
          <ExplainButton id="brackets" />
        </label>}
        {tab !== 'colors' && <input className="input" aria-label="Filter by name" placeholder="Filter by name..." value={q} onChange={(e) => setQ(e.target.value)} />}
        {stats && (
          <span className="muted small">
            {stats.totalGames} games, {stats.totalDecks} decks
          </span>
        )}
      </div>
      {tab === 'colors' ? (
        <table className="tbl tbl-hover">
          <thead>
            <tr>
              <th>Identity</th>
              <th className="num">Usage %</th>
              <th className="num">Win %</th>
            </tr>
          </thead>
          <tbody>
            {(stats?.colorIdentities ?? []).map((c) => (
              <tr key={c.identity}>
                <td>{c.identity || 'Colorless'}</td>
                <td className="num">{c.usagePct.toFixed(1)}</td>
                <td className="num">{c.winPct.toFixed(1)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <table className="tbl tbl-hover">
          <thead>
            <tr>
              {tab === 'commanders' && th('tier', 'Tier', false, 'tiers')}
              {th('name', tab === 'cards' ? 'Card' : leader, false)}
              {th('games', 'Games')}
              {th('usagePct', 'Usage %', true, 'usage')}
              {th('winPct', 'Win %')}
              {th('winDeltaPts', 'vs expected', true, 'expected')}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.name}>
                {tab === 'commanders' && (
                  <td>
                    <TierBadge tier={r.tier} />
                  </td>
                )}
                <td>{r.name}</td>
                <td className="num">{r.games}</td>
                <td className="num">{r.usagePct.toFixed(1)}</td>
                <td className="num">{r.winPct.toFixed(1)}</td>
                <td className={cx('num', r.winDeltaPts >= 0 ? 'good' : 'bad')}>
                  {r.winDeltaPts >= 0 ? '+' : ''}
                  {r.winDeltaPts.toFixed(1)}
                </td>
              </tr>
            ))}
            {stats && !rows.length && (
              <tr>
                <td colSpan={6}>
                  <div className="empty-cta">
                    <strong>No data for these filters yet.</strong>
                    <p className="muted small">
                      Tiers are built from finished games {games === 'people' ? 'between people' : 'with bots'} on this server. {FORMATS[format].leader === 'commander' ? 'A commander' : 'An Oathbreaker'} is ranked once it has at least 10 games
                      {stats && stats.commanders.length ? `; the most played so far has ${Math.max(...stats.commanders.map((c) => c.games))} of 10` : ''}. Try clearing the {FORMATS[format].brackets ? 'bracket or period' : 'period'} filter, or play a game to add to the data.
                    </p>
                    <div className="row gap wrap">
                      <Link className="btn btn-primary" to="/">
                        Play a game
                      </Link>
                      {games === 'people' && (
                        <button className="btn" onClick={() => setGames('bots')}>
                          Show games with bots
                        </button>
                      )}
                      <a className="btn" href="#tier-help" onClick={(e) => { e.preventDefault(); document.getElementById('tier-help')?.scrollIntoView(); }}>
                        How tiers work
                      </a>
                    </div>
                  </div>
                </td>
              </tr>
            )}
          </tbody>
        </table>
      )}
      <p id="tier-help" className="muted small">Tiers use a Bayesian win rate weighted by games played; only {FORMATS[format].leader}s with at least 10 games are ranked. Games between people and games with bots are never mixed, and Planechase and Archenemy games are left out. "vs expected" is win rate minus 1/pod size.</p>
    </div>
  );
}
