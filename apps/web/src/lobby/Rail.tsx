// Right-hand rail: challenges, who is online, and chat.
import { FORMATS } from '@commandery/shared';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ChatPanel } from '../game/Panels';
import { playerPath } from '../lib/ratings';
import { copyText, cx } from '../lib/util';
import { conn } from '../net/socket';
import { useLobby, useSession, useToasts } from '../net/stores';
import { useLobbyDeck } from './deckChoice';
import { call } from './PlayModes';

type Incoming = ReturnType<typeof useLobby.getState>['challengesIn'][number];
function ChallengeIn({ c }: { c: Incoming }) {
  const { deck, take } = useLobbyDeck(c.format);
  return (
    <div className="challenge challenge-in">
      <span className="grow">
        <strong>{c.from}</strong> challenges you to a {FORMATS[c.format].maxPlayers > 2 ? `1-on-1 ${FORMATS[c.format].name}` : FORMATS[c.format].name} game.
        {deck && <span className="small muted"> You would play {deck.name}.</span>}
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
  );
}

function Challenges() {
  const inc = useLobby((s) => s.challengesIn);
  const out = useLobby((s) => s.challengesOut);
  if (!inc.length && !out.length) return null;
  return (
    <div className="rail-block challenges">
      <h2 className="rail-title">Challenges</h2>
      {inc.map((c) => (
        <ChallengeIn key={c.challengeId} c={c} />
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

async function copySite(): Promise<void> {
  const ok = await copyText(location.origin);
  useToasts.getState().push(ok ? 'Link copied. Paste it to a friend.' : `Your browser did not allow copying. The link is ${location.origin}`, 'info');
}

function Players({ onPm }: { onPm(name: string): void }) {
  const users = useLobby((s) => s.users);
  const online = useLobby((s) => s.online);
  const tables = useLobby((s) => s.tables);
  const seated = new Set(tables.filter((t) => t.status === 'open').flatMap((t) => t.players.filter((p) => !p.bot).map((p) => p.id)));
  const me = useSession((s) => s.user);
  const { deck, take, format } = useLobbyDeck();
  const [sel, setSel] = useState<string | null>(null);
  const sorted = [...users].sort((a, b) => (a.name === me?.name ? -1 : b.name === me?.name ? 1 : a.status === b.status ? a.name.localeCompare(b.name) : a.status === 'idle' ? -1 : 1));
  const alone = !!me && users.length === 1 && users[0]!.name === me.name && online <= 1;
  return (
    <div className="rail-block players">
      <h2 className="rail-title">
        Players online <span className="count">{online || users.length}</span>
      </h2>
      {alone && (
        <>
          <p className="rail-note">Just you right now. Send a friend the link and play together.</p>
          <button className="btn" onClick={() => void copySite()}>
            Copy link to the site
          </button>
        </>
      )}
      <ul className="player-list" hidden={alone}>
        {sorted.map((u) => {
          const self = u.name === me?.name;
          return (
            <li key={u.id} className={cx('player', sel === u.name && 'open')}>
              <button className="player-btn" disabled={self && u.guest} aria-expanded={self && u.guest ? undefined : sel === u.name} onClick={() => setSel(sel === u.name ? null : u.name)}>
                <span className={`dot status-${u.status}`} aria-hidden />
                <span className="grow">
                  {u.name}
                  {self && <span className="muted small"> (you)</span>}
                </span>
                <span className="small muted">{presenceText(u.status, seated.has(u.id))}</span>
              </button>
              {sel === u.name && !(self && u.guest) && (
                <span className="player-acts">
                  {!u.guest && (
                    <Link className="btn btn-xs" to={playerPath(u.name)}>
                      Profile
                    </Link>
                  )}
                  {!self && (
                    <>
                      <button className="btn btn-xs" onClick={() => onPm(u.name)}>
                        Message
                      </button>
                      <button
                        className="btn btn-xs btn-primary"
                        disabled={!deck || u.status !== 'idle'}
                        title={u.status !== 'idle' ? `${u.name} is busy` : `A 1-on-1 ${FORMATS[format].name} game`}
                        onClick={() => {
                          const list = take();
                          if (list) void call({ t: 'challenge', to: u.name, format, deck: list });
                        }}
                      >
                        Challenge
                      </button>
                    </>
                  )}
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
      {tabs.length === 1 && <h2 className="rail-title">Lobby chat</h2>}
      <div className="tabs" role="tablist" aria-label="Chat" hidden={tabs.length === 1}>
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
      <Challenges />
      <Players onPm={setPmTarget} />
      <Chat pmTarget={pmTarget} setPmTarget={setPmTarget} />
    </aside>
  );
}
