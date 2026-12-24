// Open tables, one per row, plus the live games anyone can watch.
import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import type { TableSummary } from '@commandery/shared';
import { askText } from '../components/Dialogs';
import { cx } from '../lib/util';
import { useLobby, useToasts } from '../net/stores';
import { useLobbyDeck } from './deckChoice';
import { VARIANT_INFO } from './playActions';
import { bracketLabel, BRACKETS, call, CreateTableDialog, useBusy, type Bracket } from './PlayModes';
import { CommanderPortrait, type SeatMark } from './visuals';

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
  const list = t.randomDecks ? undefined : take();
  if (!list && !t.randomDecks) {
    useToasts.getState().push('Choose a deck first, at the top of the lobby.', 'error');
    return false;
  }
  let password: string | undefined;
  if (t.hasPassword && !invite) {
    const p = await askText(`Password for ${t.title || 'this table'}`);
    if (p == null) return false;
    password = p;
  }
  return call({ t: 'joinTable', tableId: t.id, ...(list ? { deck: list } : {}), password, invite });
}

/** One small picture per seat: the commander sitting there, or a dashed gap for a free seat. */
function Seats({ commanders, total, label }: { commanders: string[][]; total: number; label: string }) {
  return (
    <span className="tr-seats" role="img" aria-label={label}>
      {Array.from({ length: total }, (_, i) => (commanders[i] ? <CommanderPortrait key={i} names={commanders[i]!.slice(0, 1)} size="xs" /> : <i key={i} />))}
    </span>
  );
}

function TableRow({ t }: { t: TableSummary }) {
  const { deck, take } = useLobbyDeck();
  const busy = useBusy();
  const full = t.players.length >= t.maxPlayers;
  const tags = [t.rated ? 'Rated' : 'Casual', t.hasPassword && 'password', t.variant && VARIANT_INFO[t.variant].name, t.format !== 'commander' && t.format].filter(Boolean);
  return (
    <li className={cx('table-row', full && 'full')}>
      <Seats commanders={t.players.map((p) => p.commanders)} total={t.maxPlayers} label={`${t.players.length} of ${t.maxPlayers} seats taken: ${t.players.map((p) => (t.randomDecks ? p.name : `${p.name} with ${p.commanders.join(' and ')}`)).join(', ')}`} />
      <span className="tr-name">
        <strong>{t.title || 'Table'}</strong>
        <span className="muted">Hosted by {t.host}</span>
      </span>
      <span className="tr-meta muted">
        <span>{t.randomDecks ? 'Random decks' : bracketLabel(t.bracket)}</span>
        <span>{tags.join(', ')}</span>
      </span>
      <span className="tr-acts">
        <button className="btn btn-sm" disabled={full || (!deck && !t.randomDecks) || !!busy} title={busy ?? undefined} onClick={() => void joinTable(t, take)}>
          {full ? 'Full' : 'Join'}
        </button>
      </span>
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
          <h2 id="hall-title">Open tables</h2>
          <div className="hall-filters" hidden={!open.length}>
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
          <ul className="table-rows">
            {shown.map((t) => (
              <TableRow key={t.id} t={t} />
            ))}
          </ul>
        ) : (
          <div className="hall-empty">
            <p>
              <strong>{open.length ? 'No table matches these filters.' : 'No open tables right now.'}</strong> <span className="muted">Host one and send the link to your friends.</span>
            </p>
            <button className="btn" disabled={!!busy} onClick={() => setHosting(true)}>
              Host a table
            </button>
          </div>
        )}
      </section>
      {games.length > 0 && (
        <section className="live" aria-labelledby="live-title">
          <div className="section-head">
            <h2 id="live-title">Live games</h2>
          </div>
          <ul className="table-rows">
            {games.map((g) => (
              <li key={g.id} className="table-row">
                <Seats commanders={g.players.map((p) => p.commanders)} total={g.players.length} label={g.players.map((p) => `${p.name} with ${p.commanders.join(' and ')}`).join(', ')} />
                <span className="tr-name">
                  <strong>{g.players.map((p) => p.name).join(', ')}</strong>
                  {g.spectators > 0 && <span className="muted">{g.spectators} watching</span>}
                </span>
                <span className="tr-meta muted">
                  <span>Turn {g.turn}</span>
                  <span>
                    {g.bracket ? `Bracket ${g.bracket}, ` : ''}
                    {g.rated ? 'rated' : 'casual'}
                  </span>
                </span>
                <span className="tr-acts">
                  <button
                    className="btn btn-sm"
                    onClick={async () => {
                      if (await call({ t: 'spectate', gameId: g.id })) nav(`/game/${g.id}`);
                    }}
                  >
                    Watch
                  </button>
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
      {hosting && <CreateTableDialog onClose={() => setHosting(false)} />}
    </>
  );
}
