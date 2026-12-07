import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { FORMATS, type DeckList, type FormatId, type TableSummary } from '@commandery/shared';
import { ChatPanel } from '../game/Panels';
import { askText } from '../components/Dialogs';
import { Modal } from '../components/Modal';
import { toDeckList, type SavedDeck } from '../decks/deckOps';
import { useDecks } from '../decks/deckStore';
import { usePrecons } from '../lib/data';
import { getItem, setItem } from '../lib/storage';
import { PlayNow } from '../lobby/PlayNow';
import { defaultPrecon, findSavedPrecon } from '../lobby/quickPlay';
import { preconToDeck } from '../decks/ImportExport';
import { fillWithBots, LOBBY_DECK_KEY, playVsBots, queueExplain } from '../lobby/playActions';
import { cx } from '../lib/util';
import { conn, type OutMsg } from '../net/socket';
import { useActiveGame, useLobby, useSession, useToasts } from '../net/stores';

async function call(msg: OutMsg): Promise<boolean> {
  try {
    await conn.request(msg);
    return true;
  } catch (e) {
    useToasts.getState().push(String((e as Error).message ?? e), 'error');
    return false;
  }
}

const BRACKETS = [1, 2, 3, 4, 5] as const;
type Bracket = (typeof BRACKETS)[number] | null;
const bracketLabel = (b: Bracket) => (b === null ? 'Any' : `B${b}`);

function useDeckPick() {
  const decks = useDecks((s) => s.decks);
  const [id, setId] = useState<string>(() => getItem(LOBBY_DECK_KEY) ?? '');
  const [tick, setTick] = useState(0);
  // another page (Play this deck, Play now) may have chosen a deck since we mounted
  useEffect(() => {
    const t = getItem(LOBBY_DECK_KEY);
    if (t && t !== id) setId(t);
  }, [decks.length, tick]); // eslint-disable-line react-hooks/exhaustive-deps
  // default: the stored choice, else the deck edited most recently
  const recent = useMemo(() => [...decks].sort((a, b) => b.updatedAt - a.updatedAt)[0], [decks]);
  const deck: SavedDeck | undefined = decks.find((d) => d.id === id) ?? recent;
  const pick = (v: string) => {
    setId(v);
    setTick((x) => x + 1);
    setItem(LOBBY_DECK_KEY, v);
  };
  return { decks, deck, pick, list: deck ? toDeckList(deck) : null };
}

function DeckSelect({ pick }: { pick: ReturnType<typeof useDeckPick> }) {
  return (
    <>
    <select className="input" value={pick.deck?.id ?? ''} onChange={(e) => pick.pick(e.target.value)} aria-label="Deck" style={{ width: '100%' }} disabled={!pick.decks.length}>
      {!pick.decks.length && <option value="">No saved decks yet</option>}
      {pick.decks.map((d) => (
        <option key={d.id} value={d.id}>
          {d.name} ({d.commanders.join(' + ') || 'no commander'})
        </option>
      ))}
    </select>
    {!pick.decks.length && (
      <div className="small muted">
        Use "Play vs 3 bots" above to start from a ready-made deck, or <Link to="/decks">build / import one</Link>.
      </div>
    )}
    </>
  );
}

// ------------------------------------------------------------------ auth ----
function AuthPanel() {
  const user = useSession((s) => s.user);
  const conn_ = useSession((s) => s.conn);
  const [name, setName] = useState('');
  const [pw, setPw] = useState('');
  const [busy, setBusy] = useState(false);
  const act = async (t: 'login' | 'register') => {
    if (!name.trim() || !pw) return;
    setBusy(true);
    const ok = await call({ t, name: name.trim(), password: pw });
    setBusy(false);
    if (ok) setPw('');
  };
  return (
    <div className="panel">
      <div className="panel-title">Account</div>
      {user ? (
        <div className="col gap">
          <div>
            Signed in as <strong>{user.name}</strong> {user.registered ? <span className="badge badge-good">registered</span> : <span className="badge">guest</span>}
          </div>
          {user.ratings.commander != null && <div className="muted small">Commander rating: {Math.round(user.ratings.commander)}</div>}
          {user.registered && (
            <button className="btn btn-sm" onClick={() => conn.logout()}>
              Log out
            </button>
          )}
        </div>
      ) : (
        <div className="muted small">{conn_ === 'open' ? 'Starting session...' : 'Connecting to server...'}</div>
      )}
      {(!user || !user.registered) && (
        <form
          className="col gap"
          style={{ marginTop: 8 }}
          onSubmit={(e) => {
            e.preventDefault();
            void act('login');
          }}
        >
          <input className="input" placeholder="Username" aria-label="Username" value={name} onChange={(e) => setName(e.target.value)} autoComplete="username" maxLength={24} />
          <input className="input" type="password" placeholder="Password" aria-label="Password" value={pw} onChange={(e) => setPw(e.target.value)} autoComplete="current-password" />
          <div className="row gap">
            <button className="btn btn-primary grow" disabled={busy || !name || !pw}>
              Log in
            </button>
            <button type="button" className="btn grow" disabled={busy || !name || !pw} onClick={() => act('register')}>
              Register
            </button>
          </div>
          <div className="muted small">Guests can play right away; register to keep a rating.</div>
        </form>
      )}
    </div>
  );
}

const fmtElapsed = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;

// ----------------------------------------------------------------- queue ----
function QueuePanel({ pick }: { pick: ReturnType<typeof useDeckPick> }) {
  const queue = useLobby((s) => s.queue);
  const [pod, setPod] = useState(4);
  const [bracket, setBracket] = useState<Bracket>(null);
  const [fmt] = useState<FormatId>('commander');
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  const elapsed = queue.since ? Math.max(0, Math.round((now - queue.since) / 1000)) : 0;
  return (
    <div className="panel">
      <div className="panel-title">Find a game</div>
      {!pick.decks.length && !queue.queued ? (
        <div className="col gap" data-testid="queue-no-decks">
          <div className="small">
            You have no saved decks yet, so there is nothing to queue with. The quickest start is <strong>Find players</strong> or <strong>Play vs 3 bots</strong> in the box above: they pick a ready-made deck and save it to your decks.
          </div>
          <div className="small muted">
            Or <Link to="/decks">build / import your own deck</Link>; then pod size and bracket choices appear here.
          </div>
        </div>
      ) : (
      <div className="col gap">
        <DeckSelect pick={pick} />
        <div className="row gap">
          <span className="muted small">Pod size</span>
          {[2, 3, 4].map((n) => (
            <button key={n} className={cx('chip', pod === n && 'chip-on')} onClick={() => setPod(n)} disabled={queue.queued}>
              {n}
            </button>
          ))}
        </div>
        <div className="row gap wrap">
          <span className="muted small">Bracket</span>
          {[null, ...BRACKETS].map((b) => (
            <button key={String(b)} className={cx('chip', bracket === b && 'chip-on')} onClick={() => setBracket(b as Bracket)} disabled={queue.queued}>
              {bracketLabel(b as Bracket)}
            </button>
          ))}
        </div>
        {queue.queued ? (
          <>
            <div role="status">
              Searching for a {queue.podSize ?? pod}-player pod{queue.waiting != null ? ` (${queue.waiting} waiting)` : ''}
              {queue.since ? <strong> - {fmtElapsed(elapsed)}</strong> : ''}
            </div>
            <div className="muted small">{queueExplain(elapsed, bracket, 60)}</div>
            <div className="muted small">A game starts as soon as {queue.podSize ?? pod} players with compatible decks are waiting. You can leave any time.</div>
            {elapsed >= 30 && <div className="banner banner-info small">Nobody yet? You do not have to wait.</div>}
            <button
              className={cx('btn', elapsed >= 30 && 'btn-primary')}
              disabled={!pick.list}
              onClick={async () => {
                const list = pick.list;
                if (!list) return;
                await call({ t: 'unqueue' });
                await playVsBots(list);
              }}
            >
              Play vs bots instead
            </button>
            <button className="btn" onClick={() => conn.send({ t: 'unqueue' })}>
              Leave queue
            </button>
          </>
        ) : (
          <>
            <button className="btn btn-primary" disabled={!pick.list} onClick={() => pick.list && call({ t: 'queue', format: fmt, podSize: pod, bracket, deck: pick.list })}>
              Queue up
            </button>
            <button className="btn" disabled={!pick.list} onClick={() => pick.list && playVsBots(pick.list)} title="A casual 4-player game against practice bots">
              Play vs 3 bots
            </button>
          </>
        )}
      </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- tables ----
function CreateTableDialog({ pick, onClose }: { pick: ReturnType<typeof useDeckPick>; onClose(): void }) {
  const [title, setTitle] = useState('');
  const [fmt, setFmt] = useState<FormatId>('commander');
  const [seats, setSeats] = useState(4);
  const [bracket, setBracket] = useState<Bracket>(null);
  const [rated, setRated] = useState(false);
  const [pw, setPw] = useState('');
  const fmts = Object.values(FORMATS).filter((f) => f.enabled);
  const f = FORMATS[fmt];
  return (
    <Modal title="Create table" onClose={onClose}>
      <div className="form">
        <label>
          Title
          <input className="input" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Casual pod" maxLength={60} />
        </label>
        <label>
          Format
          <select className="input" value={fmt} onChange={(e) => setFmt(e.target.value as FormatId)}>
            {fmts.map((x) => (
              <option key={x.id} value={x.id}>
                {x.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          Seats
          <select className="input" value={seats} onChange={(e) => setSeats(Number(e.target.value))}>
            {Array.from({ length: f.maxPlayers - f.minPlayers + 1 }, (_, i) => f.minPlayers + i).map((n) => (
              <option key={n}>{n}</option>
            ))}
          </select>
        </label>
        <label>
          Power bracket
          <select className="input" value={bracket ?? ''} onChange={(e) => setBracket(e.target.value === '' ? null : (Number(e.target.value) as Bracket))}>
            <option value="">Any</option>
            {BRACKETS.map((b) => (
              <option key={b} value={b}>
                Bracket {b}
              </option>
            ))}
          </select>
        </label>
        <label className="row gap">
          <input type="checkbox" checked={rated} onChange={(e) => setRated(e.target.checked)} /> Rated (affects ladder; bots make a table unrated)
        </label>
        <label>
          Password (optional)
          <input className="input" type="password" value={pw} onChange={(e) => setPw(e.target.value)} autoComplete="off" />
        </label>
        <label>
          Deck
          <DeckSelect pick={pick} />
        </label>
        <div className="row gap end">
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
          <button
            className="btn btn-primary"
            disabled={!pick.list}
            onClick={async () => {
              if (!pick.list) return;
              const ok = await call({ t: 'createTable', format: fmt, title: title.trim() || undefined, maxPlayers: seats, bracket, rated, password: pw || undefined, deck: pick.list });
              if (ok) onClose();
            }}
          >
            Create
          </button>
        </div>
      </div>
    </Modal>
  );
}

function TablesList({ pick }: { pick: ReturnType<typeof useDeckPick> }) {
  const tables = useLobby((s) => s.tables);
  const games = useLobby((s) => s.games);
  const nav = useNavigate();
  const [creating, setCreating] = useState(false);
  const join = async (t: TableSummary) => {
    if (!pick.list) return useToasts.getState().push('Choose a deck first (build one on the Decks page)', 'error');
    let password: string | undefined;
    if (t.hasPassword) {
      const p = await askText('Table password');
      if (p == null) return;
      password = p;
    }
    await call({ t: 'joinTable', tableId: t.id, deck: pick.list, password });
  };
  const open = tables.filter((t) => t.status === 'open');
  return (
    <>
      <div className="panel">
        <div className="panel-title row gap">
          <span className="grow">Open tables ({open.length})</span>
          <button className="btn btn-sm btn-primary" onClick={() => setCreating(true)}>
            Create table
          </button>
        </div>
        <div className="row gap small" style={{ marginBottom: 6 }}>
          <span className="muted">Deck:</span>
          <div className="grow">
            <DeckSelect pick={pick} />
          </div>
        </div>
        <table className="tbl tbl-hover">
          <thead>
            <tr>
              <th>Table</th>
              <th>Host</th>
              <th>Players</th>
              <th>Bracket</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {open.map((t) => (
              <tr key={t.id}>
                <td>
                  {t.title || 'Table'} {t.hasPassword && <span className="badge" title="Password protected">locked</span>} {t.rated ? <span className="badge badge-good">rated</span> : <span className="badge">casual</span>}
                </td>
                <td>{t.host}</td>
                <td>
                  {t.players.length}/{t.maxPlayers}
                  <div className="muted small">{t.players.map((p) => p.commanders[0] ?? p.name).join(', ')}</div>
                </td>
                <td>{bracketLabel(t.bracket)}</td>
                <td>
                  <button className="btn btn-sm" onClick={() => join(t)} disabled={t.players.length >= t.maxPlayers}>
                    Join
                  </button>
                </td>
              </tr>
            ))}
            {!open.length && (
              <tr>
                <td colSpan={5} className="muted">
                  No open tables right now. Use "Play vs 3 bots" above for an instant game, or create a table.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      <div className="panel">
        <div className="panel-title">Live games ({games.length})</div>
        <table className="tbl tbl-hover">
          <tbody>
            {games.map((g) => (
              <tr key={g.id}>
                <td>
                  {g.players.map((p) => p.name).join(' vs ')}
                  <div className="muted small">{g.players.map((p) => p.commanders[0]).filter(Boolean).join(' / ')}</div>
                </td>
                <td className="muted small">
                  T{g.turn} {g.rated ? 'rated' : 'casual'} {g.bracket ? `B${g.bracket}` : ''}
                </td>
                <td className="muted small">{g.spectators} watching</td>
                <td>
                  <button
                    className="btn btn-sm"
                    onClick={async () => {
                      if (await call({ t: 'spectate', gameId: g.id })) nav(`/game/${g.id}`);
                    }}
                  >
                    Spectate
                  </button>
                </td>
              </tr>
            ))}
            {!games.length && (
              <tr>
                <td className="muted">No games in progress.</td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      {creating && <CreateTableDialog pick={pick} onClose={() => setCreating(false)} />}
    </>
  );
}

function TableRoom({ table, pick }: { table: TableSummary; pick: ReturnType<typeof useDeckPick> }) {
  const me = useSession((s) => s.user);
  const rooms = useLobby((s) => s.rooms);
  const precons = usePrecons();
  const [bot, setBot] = useState('');
  const [botQ, setBotQ] = useState('');
  const isHost = me?.name === table.host;
  const mine = table.players.find((p) => p.id === me?.id || p.name === me?.name);
  const allReady = table.players.length >= 2 && table.players.every((p) => p.ready);
  const startBlock = table.players.length < 2 ? 'Add at least one more player or a bot (use "Fill with bots").' : !table.players.every((p) => p.ready) ? `Waiting for ${table.players.filter((p) => !p.ready).map((p) => p.name).join(', ')} to be ready.` : null;
  const [busy, setBusy] = useState(false);
  const filtered = useMemo(() => {
    const k = botQ.trim().toLowerCase();
    return (precons.data ?? []).filter((p) => !k || `${p.name} ${p.set} ${p.commanders.join(' ')}`.toLowerCase().includes(k)).slice(0, 80);
  }, [precons.data, botQ]);
  const room = `table:${table.id}`;
  return (
    <div className="panel">
      <div className="panel-title row gap">
        <span className="grow">
          {table.title || 'Table'} - {table.format} {table.rated ? '(rated)' : '(casual)'} {table.bracket ? `- Bracket ${table.bracket}` : ''}
        </span>
        <button className="btn btn-sm" onClick={() => call({ t: 'leaveTable', tableId: table.id })}>
          Leave
        </button>
      </div>
      <div className="seats-list">
        {Array.from({ length: table.maxPlayers }, (_, i) => {
          const p = table.players[i];
          return (
            <div key={i} className={cx('seat-slot', p && 'filled')}>
              {p ? (
                <>
                  <div className="row gap">
                    <strong className="grow">{p.name}</strong>
                    {p.ready ? <span className="badge badge-good">ready</span> : <span className="badge">not ready</span>}
                    {isHost && p.name !== me?.name && (
                      <button className="btn btn-xs btn-danger" onClick={() => call({ t: 'kick', tableId: table.id, userId: p.id })}>
                        Kick
                      </button>
                    )}
                  </div>
                  <div className="muted small">{p.commanders.join(' + ') || 'No deck'}</div>
                </>
              ) : (
                <span className="muted">Open seat</span>
              )}
            </div>
          );
        })}
      </div>
      <InviteRow table={table} />
      <div className="col gap" style={{ marginTop: 8 }}>
        <div className="row gap">
          <div className="grow">
            <DeckSelect pick={pick} />
          </div>
          <button
            className="btn btn-sm"
            disabled={!pick.list}
            onClick={async () => {
              if (!pick.list) return;
              if (await call({ t: 'setDeck', tableId: table.id, deck: pick.list as DeckList })) await call({ t: 'ready', tableId: table.id, ready: true });
            }}
            title="Switch to the selected deck (you are marked ready again afterwards)"
          >
            Use deck
          </button>
          <button className={cx('btn btn-sm', mine?.ready ? '' : 'btn-primary')} onClick={() => call({ t: 'ready', tableId: table.id, ready: !mine?.ready })}>
            {mine?.ready ? 'Not ready' : 'Ready'}
          </button>
        </div>
        {isHost && (
          <div className="row gap wrap">
            <input className="input" placeholder="Find precon for bot..." aria-label="Find a precon for the bot" value={botQ} onChange={(e) => setBotQ(e.target.value)} style={{ width: 200 }} />
            <select className="input grow" value={bot} onChange={(e) => setBot(e.target.value)} aria-label="Bot precon">
              <option value="">Random precon</option>
              {filtered.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} ({p.set}) - {p.commanders.join(' + ')}
                </option>
              ))}
            </select>
            <button className="btn btn-sm" disabled={table.players.length >= table.maxPlayers} onClick={() => call({ t: 'addBot', tableId: table.id, preconId: bot || undefined })}>
              Add bot
            </button>
            <button
              className="btn btn-sm"
              disabled={table.players.length >= table.maxPlayers || busy}
              onClick={async () => {
                setBusy(true);
                await fillWithBots(table);
                setBusy(false);
              }}
              title="Fill every open seat with a random practice bot and mark you ready"
            >
              Fill with bots
            </button>
            <button className="btn btn-sm btn-primary" disabled={!allReady} aria-describedby="start-reason" onClick={() => call({ t: 'startTable', tableId: table.id })}>
              Start game
            </button>
          </div>
        )}
        {isHost && startBlock && (
          <div id="start-reason" className="muted small" role="status">
            Start is disabled: {startBlock}
          </div>
        )}
        {!isHost && <div className="muted small">Waiting for {table.host} to start the game.</div>}
      </div>
      <div style={{ height: 180, marginTop: 8 }}>
        <ChatPanel lines={rooms[room] ?? []} onSend={(text) => conn.send({ t: 'chat', room, text })} />
      </div>
    </div>
  );
}

// -------------------------------------------------------------- users/chat ----
function UsersPanel({ pick, onPm }: { pick: ReturnType<typeof useDeckPick>; onPm(name: string): void }) {
  const users = useLobby((s) => s.users);
  const online = useLobby((s) => s.online);
  const me = useSession((s) => s.user);
  const [sel, setSel] = useState<string | null>(null);
  return (
    <div className="panel">
      <div className="panel-title">Online ({online || users.length})</div>
      <ul className="plain-list users">
        {users.map((u) => (
          <li key={u.id} className={cx('user', sel === u.name && 'on')} onClick={() => setSel(sel === u.name ? null : u.name)}>
            <span className={`dot status-${u.status}`} title={u.status} />
            {u.name}
            {u.name === me?.name && <span className="muted small"> (you)</span>}
            {sel === u.name && u.name !== me?.name && (
              <span className="row gap" onClick={(e) => e.stopPropagation()}>
                <button className="btn btn-xs" onClick={() => onPm(u.name)}>
                  PM
                </button>
                <button className="btn btn-xs" disabled={!pick.list} onClick={() => pick.list && call({ t: 'challenge', to: u.name, format: 'commander', deck: pick.list })}>
                  Challenge
                </button>
              </span>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

function Challenges({ pick }: { pick: ReturnType<typeof useDeckPick> }) {
  const inc = useLobby((s) => s.challengesIn);
  const out = useLobby((s) => s.challengesOut);
  if (!inc.length && !out.length) return null;
  return (
    <div className="panel">
      <div className="panel-title">Challenges</div>
      {inc.map((c) => (
        <div key={c.challengeId} className="row gap" style={{ marginBottom: 4 }}>
          <span className="grow">
            <strong>{c.from}</strong> challenges you ({c.format})
          </span>
          <button className="btn btn-xs btn-primary" disabled={!pick.list} onClick={() => call({ t: 'challengeReply', challengeId: c.challengeId, accept: true, deck: pick.list ?? undefined })}>
            Accept
          </button>
          <button className="btn btn-xs" onClick={() => call({ t: 'challengeReply', challengeId: c.challengeId, accept: false })}>
            Decline
          </button>
        </div>
      ))}
      {out.map((c) => (
        <div key={c.challengeId} className="row gap small">
          <span className="grow muted">Waiting for {c.to}...</span>
          <button className="btn btn-xs" onClick={() => conn.send({ t: 'cancelChallenge', challengeId: c.challengeId })}>
            Cancel
          </button>
        </div>
      ))}
    </div>
  );
}

function ChatTabs({ pmTarget, setPmTarget }: { pmTarget: string | null; setPmTarget(n: string | null): void }) {
  const rooms = useLobby((s) => s.rooms);
  const pms = useLobby((s) => s.pms);
  const unread = useLobby((s) => s.unreadPm);
  const me = useSession((s) => s.user);
  const peers = Object.keys(pms);
  const tabs = ['lobby', ...new Set([...(pmTarget ? [pmTarget] : []), ...peers])];
  const cur = pmTarget ?? 'lobby';
  return (
    <div className="panel chat-panel">
      <div className="tabs">
        {tabs.map((t) => (
          <button
            key={t}
            className={cx('tab', cur === t && 'tab-on')}
            onClick={() => {
              setPmTarget(t === 'lobby' ? null : t);
              if (t !== 'lobby') useLobby.setState({ unreadPm: { ...useLobby.getState().unreadPm, [t]: 0 } });
            }}
          >
            {t === 'lobby' ? 'Lobby' : `PM: ${t}`}
            {unread[t] ? <span className="badge badge-bad">{unread[t]}</span> : null}
          </button>
        ))}
      </div>
      {cur === 'lobby' ? (
        <ChatPanel lines={rooms['lobby'] ?? []} onSend={(text) => conn.send({ t: 'chat', room: 'lobby', text })} placeholder="Chat with the lobby..." />
      ) : (
        <ChatPanel
          lines={(pms[cur] ?? []).map((m) => ({ from: m.from === me?.name ? 'you' : m.from, text: m.text, ts: m.ts }))}
          onSend={(text) => conn.send({ t: 'pm', to: cur, text })}
          placeholder={`Message ${cur}...`}
        />
      )}
    </div>
  );
}

/** Build the shareable link for a table. */
export function inviteUrl(origin: string, tableId: string, invite: string): string {
  return `${origin}/join/${encodeURIComponent(tableId)}?k=${encodeURIComponent(invite)}`;
}

function InviteRow({ table }: { table: TableSummary }) {
  if (!table.invite) return null;
  const url = inviteUrl(location.origin, table.id, table.invite);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      useToasts.getState().push('Invite link copied. Anyone with it can join this table, even with a password.', 'good');
    } catch {
      useToasts.getState().push('Could not copy; select the link and copy it yourself.', 'error');
    }
  };
  return (
    <div className="invite-row">
      <span className="muted small">Invite friends</span>
      <input className="input input-sm grow" readOnly value={url} onFocus={(e) => e.target.select()} aria-label="Invite link" />
      <button className="btn btn-sm btn-primary" onClick={copy}>
        Copy link
      </button>
    </div>
  );
}

/** /join/:tableId?k=code: show the invited table and join it with the chosen deck. */
function InvitePanel({ tableId, code, pick }: { tableId: string; code: string | null; pick: ReturnType<typeof useDeckPick> }) {
  const connState = useSession((s) => s.conn);
  const myTable = useLobby((s) => s.myTable);
  const nav = useNavigate();
  const [info, setInfo] = useState<TableSummary | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const precons = usePrecons();
  /** No saved decks: save the default ready-made deck and select it. */
  const pickReadyMade = () => {
    const all = precons.data ?? [];
    const pc = defaultPrecon(all, null);
    if (!pc) return;
    const store = useDecks.getState();
    const id = findSavedPrecon(store.decks, pc)?.id ?? store.createFrom({ ...preconToDeck(pc), check: { ok: true, errors: 0, at: Date.now() } });
    pick.pick(id);
  };
  useEffect(() => {
    if (connState !== 'open') return;
    conn
      .request({ t: 'getTable', tableId })
      .then((m) => m.t === 'tableInfo' && setInfo(m.table))
      .catch((e: Error) => setErr(e.message));
  }, [tableId, connState]);
  if (myTable?.id === tableId) return null; // joined: the table room shows below
  const done = () => nav('/', { replace: true });
  return (
    <div className="panel invite-panel" role="region" aria-label="Table invite">
      <div className="panel-title row gap">
        <span className="grow">You're invited to a table</span>
        <button className="btn btn-sm" onClick={done}>
          Dismiss
        </button>
      </div>
      {err && <div className="error-box">{err}</div>}
      {!err && !info && <p className="muted">Looking up the table...</p>}
      {info && (
        <>
          <p>
            <strong>{info.title}</strong> hosted by {info.host}: {FORMATS[info.format]?.name ?? info.format}, {info.players.length}/{info.maxPlayers} players
            {info.bracket ? `, bracket ${info.bracket}` : ''}
            {info.rated ? ', rated' : ', casual'}
          </p>
          <p className="muted small">At the table: {info.players.map((p) => p.name + (p.commanders.length ? ` (${p.commanders.join(' + ')})` : '')).join(', ')}</p>
          {info.status !== 'open' ? (
            <p className="muted">
              This table is already playing.{' '}
              {info.gameId && (
                <Link to={`/game/${info.gameId}`} className="btn btn-sm">
                  Watch
                </Link>
              )}
            </p>
          ) : info.players.length >= info.maxPlayers ? (
            <p className="muted">This table is full.</p>
          ) : (
            <div className="row gap">
              <div className="grow">
                {pick.decks.length ? (
                  <DeckSelect pick={pick} />
                ) : (
                  <button className="btn" onClick={pickReadyMade} disabled={!precons.data?.length}>
                    No deck yet? Use a ready-made deck
                  </button>
                )}
              </div>
              <button
                className="btn btn-primary"
                disabled={!pick.list}
                onClick={async () => {
                  if (!pick.list) return;
                  let password: string | undefined;
                  if (info.hasPassword && !code) {
                    const p = await askText('Table password');
                    if (p == null) return;
                    password = p;
                  }
                  if (await call({ t: 'joinTable', tableId, deck: pick.list, password, invite: code ?? undefined })) nav('/', { replace: true });
                }}
              >
                Join table
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
}

export function LobbyPage() {
  const { tableId: inviteTable } = useParams();
  const [search] = useSearchParams();
  const pick = useDeckPick();
  const table = useLobby((s) => s.myTable);
  const [pmTarget, setPmTarget] = useState<string | null>(null);
  const active = useActiveGame();
  const nav = useNavigate();
  // a table whose game already started is not a pre-game table any more
  const showTable = table && table.status === 'open' && !(active && table.gameId === active.gameId);
  return (
    <div className="lobby">
      {showTable ? <h1 className="sr-only">Lobby: your table</h1> : <PlayNow />}
      {active && (
        <div className="banner banner-warn game-banner" role="status">
          <span>
            <strong>You have a game in progress</strong>
            {active.turn ? ` (turn ${active.turn})` : ''}
            {active.myDecision ? ' - it is waiting for your move. Your clock is running.' : '. Your clock keeps ticking while you are away.'}
          </span>
          <button className="btn btn-primary" onClick={() => nav(`/game/${active.gameId}`)}>
            Return to game
          </button>
        </div>
      )}
      <div className="lobby-grid">
        <div className="col gap">
          <AuthPanel />
          <QueuePanel pick={pick} />
          <Challenges pick={pick} />
        </div>
        <div className="col gap">
          {inviteTable && <InvitePanel tableId={inviteTable} code={search.get('k')} pick={pick} />}
          {showTable && table ? <TableRoom table={table} pick={pick} /> : <TablesList pick={pick} />}
        </div>
        <div className="col gap">
          <UsersPanel pick={pick} onPm={setPmTarget} />
          <ChatTabs pmTarget={pmTarget} setPmTarget={setPmTarget} />
        </div>
      </div>
    </div>
  );
}
