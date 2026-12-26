// Landing for a table invite link (/join/<table>/<code>): shows the table, the deck you would sit with, and one Join button.
import { VARIANT_INFO } from './playActions';
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { FORMATS, type TableSummary } from '@commandery/shared';
import { Explain } from '../components/Explain';
import { bracketTerm } from '../lib/glossary';
import { Modal } from '../components/Modal';
import { RankBadge } from '../lib/ratings';
import { conn } from '../net/socket';
import { useActiveGame, useLobby, useSession } from '../net/stores';
import { DeckBar } from './DeckBar';
import { chooseFormat, useLobbyDeck } from './deckChoice';
import { seatMarks } from './Hall';
import { bracketLabel } from './PlayModes';
import { TableGlyph } from './visuals';

export function InviteJoin({ tableId, code }: { tableId: string; code: string }) {
  const nav = useNavigate();
  const online = useSession((s) => s.conn === 'open' && !!s.user);
  const me = useSession((s) => s.user);
  const myTable = useLobby((s) => s.myTable);
  const queued = useLobby((s) => s.queue.queued);
  const active = useActiveGame();
  const [table, setTable] = useState<TableSummary | null>(null);
  const { deck, take } = useLobbyDeck(table?.format);
  const [error, setError] = useState<string | null>(null);
  const [joining, setJoining] = useState(false);
  const done = () => nav('/', { replace: true });
  useEffect(() => {
    if (!online) return;
    let live = true;
    conn
      .request<{ t: 'tablePeek'; table: TableSummary; inviteOk: boolean }>({ t: 'peekTable', tableId, invite: code })
      .then((r) => live && (setTable(r.table), setError(r.inviteOk ? null : 'This invite link is out of date, but the table is still open.')))
      .catch((e) => live && setError(String((e as Error).message ?? e)));
    return () => {
      live = false;
    };
  }, [online, tableId, code]);
  // already seated here (e.g. the host opened their own link): nothing to do
  useEffect(() => {
    if (myTable?.id === tableId) done();
  }, [myTable?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const blocked = active ? 'Finish or leave your current game first.' : myTable && myTable.id !== tableId ? 'Leave your current table first.' : queued ? 'Leave the queue first.' : null;
  const full = table ? table.players.length >= table.maxPlayers : false;
  const join = async () => {
    if (!table) return;
    const list = table.randomDecks ? undefined : take();
    if (!list && !table.randomDecks) return;
    setJoining(true);
    try {
      await conn.request({ t: 'joinTable', tableId, ...(list ? { deck: list } : {}), invite: code });
      chooseFormat(table.format);
      done();
    } catch (e) {
      setError(String((e as Error).message ?? e));
    } finally {
      setJoining(false);
    }
  };
  return (
    <Modal title="You're invited to a table" onClose={done} wide>
      <div className="invite-join">
        {!table && !error && <p className="muted">{online ? 'Looking up the table...' : 'Connecting to the server...'}</p>}
        {table && (
          <div className="ij-table">
            <TableGlyph seats={seatMarks(table, me?.name)} size={110} label={`${table.players.length} of ${table.maxPlayers} seats taken`} />
            <div>
              <h3>{table.title || 'Table'}</h3>
              <div className="small muted">hosted by {table.host}</div>
              <div className="tt-tags">
                <span className="tag"><Explain id={table.format}>{FORMATS[table.format].name}</Explain></span>
                {!table.randomDecks && FORMATS[table.format].brackets && <span className="tag"><Explain id={bracketTerm(table.bracket)}>{bracketLabel(table.bracket)}</Explain></span>}
                <span className={table.rated ? 'tag tag-gold' : 'tag'}><Explain id={table.rated ? 'rated' : 'casual'}>{table.rated ? 'Rated' : 'Casual'}</Explain></span>
                {table.unlisted && <span className="tag tag-lock"><Explain id="inviteOnly">Invite only</Explain></span>}
                {table.randomDecks && <span className="tag"><Explain id="random">Random decks</Explain></span>}
                {table.variant && <span className="tag tag-variant"><Explain id={table.variant}>{VARIANT_INFO[table.variant].name}</Explain></span>}
              </div>
              <ul className="ij-players small">
                {table.players.map((p) => (
                  <li key={p.id}>
                    <strong>{p.name}</strong> {p.rank && <RankBadge rank={p.rank} size={13} />} <span className="muted">{p.commanders.join(' + ')}</span>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        )}
        {error && (
          <p className="banner banner-warn small" role="alert">
            {error}
          </p>
        )}
        {table && (
          <>
            {table.randomDecks ? <p>No deck needed. Everyone gets a random ready-made deck when the game starts.</p> : <DeckBar format={table.format} />}
            <div className="row gap end">
              <button className="btn" onClick={done}>
                Not now
              </button>
              <button className="btn btn-primary btn-lg" disabled={(!deck && !table.randomDecks) || !!blocked || full || joining || table.status !== 'open'} onClick={() => void join()} title={blocked ?? undefined}>
                {joining ? 'Sitting down...' : full ? 'Table is full' : 'Take a seat'}
              </button>
            </div>
            {table.rated && me && !me.registered && <p className="small muted">You are a guest, so this game will not count for a rating. Sign in to an account before you sit down if you want it to.</p>}
            {blocked && <p className="small muted">{blocked}</p>}
          </>
        )}
        {!table && error && (
          <div className="row end">
            <button className="btn" onClick={done}>
              Back to the lobby
            </button>
          </div>
        )}
      </div>
    </Modal>
  );
}
