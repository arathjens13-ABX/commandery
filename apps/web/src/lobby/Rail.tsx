// Right-hand rail: who you are, challenges, who is online, and chat.
import { useState } from 'react';
import { AppThemeSelect } from '../components/AppThemePicker';
import { ChatPanel } from '../game/Panels';
import { cx } from '../lib/util';
import { conn } from '../net/socket';
import { useLobby, useSession } from '../net/stores';
import { useLobbyDeck } from './deckChoice';
import { call } from './PlayModes';

function Account() {
  const user = useSession((s) => s.user);
  const status = useSession((s) => s.conn);
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [pw, setPw] = useState('');
  const [busy, setBusy] = useState(false);
  const act = async (t: 'login' | 'register') => {
    if (!name.trim() || !pw) return;
    setBusy(true);
    const ok = await call({ t, name: name.trim(), password: pw });
    setBusy(false);
    if (ok) {
      setPw('');
      setOpen(false);
    }
  };
  const rating = user?.ratings.commander;
  return (
    <div className="account">
      <div className="account-row">
        <span className="account-mark" aria-hidden>
          {user ? user.name.charAt(0).toUpperCase() : '·'}
        </span>
        <span className="account-who">
          <strong>{user ? user.name : status === 'open' ? 'Starting session...' : 'Connecting...'}</strong>
          <span className="small muted">{user ? (user.registered ? (rating != null ? `Rating ${Math.round(rating)}` : 'Registered') : 'Guest, no rating kept') : ''}</span>
        </span>
        {user?.registered ? (
          <button className="btn btn-sm btn-ghost" onClick={() => conn.logout()}>
            Log out
          </button>
        ) : (
          <button className="btn btn-sm" aria-expanded={open} onClick={() => setOpen(!open)}>
            Sign in
          </button>
        )}
      </div>
      {open && !user?.registered && (
        <form
          className="account-form"
          onSubmit={(e) => {
            e.preventDefault();
            void act('login');
          }}
        >
          <input className="input" placeholder="Username" aria-label="Username" value={name} onChange={(e) => setName(e.target.value)} autoComplete="username" maxLength={24} autoFocus />
          <input className="input" type="password" placeholder="Password" aria-label="Password" value={pw} onChange={(e) => setPw(e.target.value)} autoComplete="current-password" />
          <div className="row gap">
            <button className="btn btn-primary grow" disabled={busy || !name || !pw}>
              Log in
            </button>
            <button type="button" className="btn grow" disabled={busy || !name || !pw} onClick={() => act('register')}>
              Register
            </button>
          </div>
          <span className="small muted">Register to keep a rating and your name.</span>
        </form>
      )}
    </div>
  );
}

function Challenges() {
  const inc = useLobby((s) => s.challengesIn);
  const out = useLobby((s) => s.challengesOut);
  const { deck, take } = useLobbyDeck();
  if (!inc.length && !out.length) return null;
  return (
    <div className="rail-block challenges">
      <div className="rail-title">Challenges</div>
      {inc.map((c) => (
        <div key={c.challengeId} className="challenge challenge-in">
          <span className="grow">
            <strong>{c.from}</strong> challenges you to a {c.format} duel
          </span>
          <span className="row gap">
            <button className="btn btn-sm btn-primary" disabled={!deck} onClick={() => void call({ t: 'challengeReply', challengeId: c.challengeId, accept: true, deck: take() ?? undefined })}>
              Accept
            </button>
            <button className="btn btn-sm" onClick={() => void call({ t: 'challengeReply', challengeId: c.challengeId, accept: false })}>
              Decline
            </button>
          </span>
        </div>
      ))}
      {out.map((c) => (
        <div key={c.challengeId} className="challenge">
          <span className="grow small muted">Waiting for {c.to} to answer...</span>
          <button className="btn btn-xs" onClick={() => conn.send({ t: 'cancelChallenge', challengeId: c.challengeId })}>
            Cancel
          </button>
        </div>
      ))}
    </div>
  );
}

const STATUS_TEXT = { idle: 'In the lobby', playing: 'Playing', queued: 'In the queue' } as const;

/** What the online list says about a player: someone idle but seated at an open table is "At a table". */
export function presenceText(status: keyof typeof STATUS_TEXT, seated: boolean): string {
  return status === 'idle' && seated ? 'At a table' : STATUS_TEXT[status];
}

function Players({ onPm }: { onPm(name: string): void }) {
  const users = useLobby((s) => s.users);
  const online = useLobby((s) => s.online);
  const tables = useLobby((s) => s.tables);
  const seated = new Set(tables.filter((t) => t.status === 'open').flatMap((t) => t.players.filter((p) => !p.bot).map((p) => p.id)));
  const me = useSession((s) => s.user);
  const { deck, take } = useLobbyDeck();
  const [sel, setSel] = useState<string | null>(null);
  const sorted = [...users].sort((a, b) => (a.name === me?.name ? -1 : b.name === me?.name ? 1 : a.status === b.status ? a.name.localeCompare(b.name) : a.status === 'idle' ? -1 : 1));
  return (
    <div className="rail-block players">
      <div className="rail-title">
        Players online <span className="count">{online || users.length}</span>
      </div>
      <ul className="player-list">
        {sorted.map((u) => {
          const self = u.name === me?.name;
          return (
            <li key={u.id} className={cx('player', sel === u.name && 'open')}>
              <button className="player-btn" disabled={self} aria-expanded={self ? undefined : sel === u.name} onClick={() => setSel(sel === u.name ? null : u.name)}>
                <span className={`dot status-${u.status}`} aria-hidden />
                <span className="grow">
                  {u.name}
                  {self && <span className="muted small"> (you)</span>}
                </span>
                <span className="small muted">{presenceText(u.status, seated.has(u.id))}</span>
              </button>
              {sel === u.name && !self && (
                <span className="player-acts">
                  <button className="btn btn-xs" onClick={() => onPm(u.name)}>
                    Message
                  </button>
                  <button
                    className="btn btn-xs btn-primary"
                    disabled={!deck || u.status !== 'idle'}
                    title={u.status !== 'idle' ? `${u.name} is busy` : 'A 1-on-1 Commander game'}
                    onClick={() => {
                      const list = take();
                      if (list) void call({ t: 'challenge', to: u.name, format: 'commander', deck: list });
                    }}
                  >
                    Challenge
                  </button>
                </span>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function Chat({ pmTarget, setPmTarget }: { pmTarget: string | null; setPmTarget(n: string | null): void }) {
  const rooms = useLobby((s) => s.rooms);
  const pms = useLobby((s) => s.pms);
  const unread = useLobby((s) => s.unreadPm);
  const me = useSession((s) => s.user);
  const tabs = ['lobby', ...new Set([...(pmTarget ? [pmTarget] : []), ...Object.keys(pms)])];
  const cur = pmTarget ?? 'lobby';
  return (
    <div className="rail-block rail-chat">
      <div className="tabs" role="tablist" aria-label="Chat">
        {tabs.map((t) => (
          <button
            key={t}
            role="tab"
            aria-selected={cur === t}
            className={cx('tab', cur === t && 'tab-on')}
            onClick={() => {
              setPmTarget(t === 'lobby' ? null : t);
              if (t !== 'lobby') useLobby.setState({ unreadPm: { ...useLobby.getState().unreadPm, [t]: 0 } });
            }}
          >
            {t === 'lobby' ? 'Lobby chat' : t}
            {unread[t] ? <span className="badge badge-bad">{unread[t]}</span> : null}
          </button>
        ))}
      </div>
      {cur === 'lobby' ? (
        <ChatPanel lines={rooms['lobby'] ?? []} onSend={(text) => conn.send({ t: 'chat', room: 'lobby', text })} placeholder="Say hello to the lobby..." />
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

export function Rail() {
  const [pmTarget, setPmTarget] = useState<string | null>(null);
  return (
    <aside className="rail" aria-label="Players and chat">
      <Account />
      <Challenges />
      <Players onPm={setPmTarget} />
      <Chat pmTarget={pmTarget} setPmTarget={setPmTarget} />
      <div className="rail-foot">
        <AppThemeSelect />
      </div>
    </aside>
  );
}
