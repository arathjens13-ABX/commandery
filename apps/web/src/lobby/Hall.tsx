// Open tables as round-table tiles, plus the live games anyone can watch.
import { VARIANT_INFO } from './playActions';
import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import type { TableSummary } from '@commandery/shared';
import { askText } from '../components/Dialogs';
import { cx } from '../lib/util';
import { useLobby, useSession, useToasts } from '../net/stores';
import { useLobbyDeck } from './deckChoice';
import { bracketLabel, BRACKETS, call, CreateTableDialog, useBusy, type Bracket } from './PlayModes';
import { TableGlyph, type SeatMark } from './visuals';

export function seatMarks(t: TableSummary, myName?: string): SeatMark[] {
  return Array.from({ length: t.maxPlayers }, (_, i) => {
    const p = t.players[i];
    if (!p) return 'open';
    if (p.name === myName) return 'you';
    if (p.bot) return 'bot';
    return p.ready ? 'ready' : 'player';
  });
}

export async function joinTable(t: TableSummary, take: () => ReturnType<ReturnType<typeof useLobbyDeck>['take']>, invite?: string): Promise<boolean> {
  const list = take();
  if (!list) {
    useToasts.getState().push('Choose a deck first (Change deck, at the top of the lobby).', 'error');
    return false;
  }
  let password: string | undefined;
  if (t.hasPassword && !invite) {
    const p = await askText(`Password for ${t.title || 'this table'}`);
    if (p == null) return false;
    password = p;
  }
  return call({ t: 'joinTable', tableId: t.id, deck: list, password, invite });
}

function TableTile({ t }: { t: TableSummary }) {
  const { deck, take } = useLobbyDeck();
  const busy = useBusy();
  const me = useSession((s) => s.user);
  const full = t.players.length >= t.maxPlayers;
  const open = t.maxPlayers - t.players.length;
  const commanders = t.players.map((p) => p.commanders[0]).filter(Boolean);
  return (
    <li className={cx('table-tile', full && 'full')}>
      <TableGlyph seats={seatMarks(t, me?.name)} label={`${t.players.length} of ${t.maxPlayers} seats taken`} />
      <div className="tt-body">
        <h3 className="tt-title">{t.title || 'Table'}</h3>
        <div className="tt-host small muted">hosted by {t.host}</div>
        <div className="tt-tags">
          <span className="tag">{bracketLabel(t.bracket)}</span>
          <span className={cx('tag', t.rated && 'tag-gold')}>{t.rated ? 'Rated' : 'Casual'}</span>
          {t.hasPassword && <span className="tag tag-lock">Password</span>}
          {t.variant && <span className="tag tag-variant">{VARIANT_INFO[t.variant].name}</span>}
          {t.format !== 'commander' && <span className="tag">{t.format}</span>}
        </div>
        {commanders.length > 0 && <div className="tt-cmdrs small">{commanders.join(' · ')}</div>}
      </div>
      <div className="tt-foot">
        <span className="tt-open">{full ? 'Full' : `${open} open seat${open === 1 ? '' : 's'}`}</span>
        <button className="btn btn-sm btn-primary" disabled={full || !deck || !!busy} title={busy ?? undefined} onClick={() => void joinTable(t, take)}>
          Sit down
        </button>
      </div>
    </li>
  );
}

export function Hall() {
  const tables = useLobby((s) => s.tables);
  const games = useLobby((s) => s.games);
  const nav = useNavigate();
  const [roomOnly, setRoomOnly] = useState(true);
  const [noLock, setNoLock] = useState(false);
  const [br, setBr] = useState<Bracket | 'all'>('all');
  const [hosting, setHosting] = useState(false);
  const busy = useBusy();
  const open = tables.filter((t) => t.status === 'open');
  const shown = useMemo(
    () => open.filter((t) => (!roomOnly || t.players.length < t.maxPlayers) && (!noLock || !t.hasPassword) && (br === 'all' || t.bracket === br)),
    [open, roomOnly, noLock, br],
  );
  return (
    <>
      <section className="hall" aria-labelledby="hall-title">
        <div className="section-head">
          <h2 id="hall-title">
            Open tables <span className="count">{open.length}</span>
          </h2>
          <div className="hall-filters">
            <label className="check small">
              <input type="checkbox" checked={roomOnly} onChange={(e) => setRoomOnly(e.target.checked)} /> Has a free seat
            </label>
            <label className="check small">
              <input type="checkbox" checked={noLock} onChange={(e) => setNoLock(e.target.checked)} /> No password
            </label>
            <select className="input input-sm" aria-label="Bracket" value={String(br)} onChange={(e) => setBr(e.target.value === 'all' ? 'all' : e.target.value === 'null' ? null : (Number(e.target.value) as Bracket))}>
              <option value="all">Any bracket</option>
              <option value="null">Open to all</option>
              {BRACKETS.map((b) => (
                <option key={b} value={b}>
                  Bracket {b}
                </option>
              ))}
            </select>
          </div>
        </div>
        {shown.length ? (
          <ul className="table-tiles">
            {shown.map((t) => (
              <TableTile key={t.id} t={t} />
            ))}
          </ul>
        ) : (
          <div className="hall-empty">
            <TableGlyph seats={['open', 'open', 'open', 'open']} size={72} />
            <div>
              <strong>{open.length ? 'No table matches these filters.' : 'No open tables right now.'}</strong>
              <p className="small muted">Host one and share its invite link, or start a practice game while you wait.</p>
            </div>
            <button className="btn" disabled={!!busy} onClick={() => setHosting(true)}>
              Host a table
            </button>
          </div>
        )}
      </section>
      <section className="live" aria-labelledby="live-title">
        <div className="section-head">
          <h2 id="live-title">
            Live games <span className="count">{games.length}</span>
          </h2>
        </div>
        {games.length ? (
          <ul className="live-list">
            {games.map((g) => (
              <li key={g.id}>
                <span className="live-turn" title="Turn">
                  T{g.turn}
                </span>
                <span className="live-who">
                  <strong>{g.players.map((p) => p.name).join(' · ')}</strong>
                  <span className="muted small">{g.players.map((p) => p.commanders[0]).filter(Boolean).join(' / ')}</span>
                </span>
                <span className="muted small">
                  {g.rated ? 'Rated' : 'Casual'}
                  {g.bracket ? ` · B${g.bracket}` : ''} · {g.spectators} watching
                </span>
                <button
                  className="btn btn-sm"
                  onClick={async () => {
                    if (await call({ t: 'spectate', gameId: g.id })) nav(`/game/${g.id}`);
                  }}
                >
                  Watch
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="small muted">No games in progress.</p>
        )}
      </section>
      {hosting && <CreateTableDialog onClose={() => setHosting(false)} />}
    </>
  );
}
