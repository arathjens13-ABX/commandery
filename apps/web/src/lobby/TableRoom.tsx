// Your table before the game: seats around the table, ready states, the invite link, host controls and table chat.
import { useMemo, useState } from 'react';
import { BOT_LEVELS, FORMATS, type BotLevel, type TableSummary } from '@commandery/shared';
import { Explain } from '../components/Explain';
import { bracketTerm } from '../lib/glossary';
import { ChatPanel } from '../game/Panels';
import { guestNote, PlayerLink, RankBadge } from '../lib/ratings';
import { copyText, cx } from '../lib/util';
import { conn } from '../net/socket';
import { useLobby, useSession, useToasts } from '../net/stores';
import { BOT_LEVEL_INFO, BotLevelPicker, useBotLevel } from './botLevel';
import { useLobbyDeck } from './deckChoice';
import { fillWithBots, VARIANT_INFO } from './playActions';
import { bracketLabel, call } from './PlayModes';
import { CommanderPortrait, seatPositions } from './visuals';

export function inviteUrl(t: Pick<TableSummary, 'id' | 'invite'>, origin = typeof location !== 'undefined' ? location.origin : ''): string | null {
  return t.invite ? `${origin}/join/${t.id}/${t.invite}` : null;
}

function InviteBox({ table, isHost }: { table: TableSummary; isHost: boolean }) {
  const url = inviteUrl(table);
  const [copied, setCopied] = useState(false);
  if (!url) return null;
  return (
    <div className="invite">
      <div className="invite-head">
        <strong>Invite link</strong>
        <span className="small muted">{table.unlisted ? 'This table is invite-only.' : table.hasPassword ? 'The link skips the password.' : 'Anyone with the link can sit down.'}</span>
      </div>
      <div className="invite-row">
        <code className="invite-url" aria-label="Invite link">
          {url}
        </code>
        <button
          className="btn btn-primary"
          onClick={async () => {
            const ok = await copyText(url);
            if (ok) {
              setCopied(true);
              setTimeout(() => setCopied(false), 1800);
            } else useToasts.getState().push('Could not copy. Select the link and copy it yourself.', 'error');
          }}
        >
          {copied ? 'Copied' : 'Copy link'}
        </button>
        {isHost && (
          <button className="btn btn-ghost" title="Make a new link. The old one stops working." onClick={() => void call({ t: 'newInvite', tableId: table.id })}>
            New link
          </button>
        )}
      </div>
      {location.hostname === 'localhost' || location.hostname === '127.0.0.1' ? (
        <p className="small muted invite-warn">This link points at localhost, so it only works on this computer. Friends need your LAN or public address.</p>
      ) : null}
    </div>
  );
}

function SeatPlate({ table, i, isHost }: { table: TableSummary; i: number; isHost: boolean }) {
  const me = useSession((s) => s.user);
  const level = useBotLevel();
  const p = table.players[i];
  const mine = p && (p.id === me?.id || p.name === me?.name);
  if (!p)
    return (
      <div className="plate plate-open">
        <span className="plate-name">Open seat</span>
        {isHost && (
          <button className="btn btn-xs" onClick={() => void call({ t: 'addBot', tableId: table.id, level })}>
            Seat a bot
          </button>
        )}
      </div>
    );
  return (
    <div className={cx('plate', mine && 'plate-me', p.ready && 'plate-ready', p.bot && 'plate-bot')}>
      {(mine || p.name === table.host) && (
        <span className="plate-tags">
          {p.name === table.host && <span className="plate-host">Host</span>}
          {mine && <span className="plate-you">You</span>}
        </span>
      )}
      <CommanderPortrait names={p.commanders} size="sm" />
      <div className="plate-text">
        <span className="plate-name">{p.bot || p.guest ? p.name : <PlayerLink name={p.name} />}</span>
        <span className="plate-cmdr">
          {p.rank && <RankBadge rank={p.rank} size={13} />}{p.rank && ' '}
          {p.commanders.join(' + ') || (table.randomDecks ? 'Random deck' : 'No deck')}
        </span>
      </div>
      {p.bot && isHost ? (
        <select className="input plate-level" aria-label={`${p.name} difficulty`} title={BOT_LEVEL_INFO[p.level ?? 'normal'].blurb} value={p.level ?? 'normal'} onChange={(e) => void call({ t: 'setBotLevel', tableId: table.id, botId: p.id, level: e.target.value as BotLevel })}>
          {BOT_LEVELS.map((l) => (
            <option key={l} value={l}>
              {BOT_LEVEL_INFO[l].name}
            </option>
          ))}
        </select>
      ) : (
        <span className={cx('plate-state', p.ready ? 'ready' : 'wait')}>{p.bot ? `${BOT_LEVEL_INFO[p.level ?? 'normal'].name} bot` : p.ready ? 'Ready' : 'Not ready'}</span>
      )}
      {isHost && !mine && (
        <button className="plate-kick" aria-label={`Remove ${p.name}`} title={`Remove ${p.name}`} onClick={() => void call({ t: 'kick', tableId: table.id, userId: p.id })}>
          ×
        </button>
      )}
    </div>
  );
}

export function TableRoom({ table }: { table: TableSummary }) {
  const me = useSession((s) => s.user);
  const rooms = useLobby((s) => s.rooms);
  const { deck, precons, take } = useLobbyDeck(table.format);
  const [botQ, setBotQ] = useState('');
  const [bot, setBot] = useState('');
  const [busy, setBusy] = useState(false);
  const level = useBotLevel();
  const isHost = me?.name === table.host;
  const mine = table.players.find((p) => p.id === me?.id || p.name === me?.name);
  const notReady = table.players.filter((p) => !p.ready);
  const canStart = table.players.length >= 2 && !notReady.length;
  const startBlock = table.players.length < 2 ? 'Needs at least one more player or a bot.' : notReady.length ? `Waiting for ${notReady.map((p) => p.name).join(', ')}.` : null;
  const deckDiffers = !table.randomDecks && !!deck && !!mine && deck.commanders.join('|') !== mine.commanders.join('|');
  const pos = seatPositions(table.maxPlayers, 50, 50);
  // rotate so that my seat is at the bottom
  const myIdx = Math.max(0, table.players.findIndex((p) => p === mine));
  const filtered = useMemo(() => {
    const k = botQ.trim().toLowerCase();
    return precons.filter((p) => !k || `${p.name} ${p.set} ${p.commanders.join(' ')}`.toLowerCase().includes(k)).slice(0, 80);
  }, [precons, botQ]);
  const room = `table:${table.id}`;
  return (
    <section className="room" aria-labelledby="room-title">
      <header className="room-head">
        <div>
          <span className="db-label">Your table</span>
          <h2 id="room-title">{table.title || 'Table'}</h2>
          <div className="tt-tags">
            <span className="tag"><Explain id={table.format}>{FORMATS[table.format].name}</Explain></span>
            {table.randomDecks ? <span className="tag"><Explain id="random">Random decks</Explain></span> : FORMATS[table.format].brackets && <span className="tag"><Explain id={bracketTerm(table.bracket)}>{bracketLabel(table.bracket)}</Explain></span>}
            <span className={cx('tag', table.rated && 'tag-gold')}><Explain id={table.rated ? 'rated' : 'casual'}>{table.rated ? 'Rated' : 'Casual'}</Explain></span>
            {table.unlisted && <span className="tag tag-lock"><Explain id="inviteOnly">Invite only</Explain></span>}
            {table.variant && <span className="tag tag-variant"><Explain id={table.variant}>{VARIANT_INFO[table.variant].name}</Explain></span>}
            {table.hasPassword && <span className="tag tag-lock">Password</span>}
          </div>
        </div>
        <button className="btn" onClick={() => void call({ t: 'leaveTable', tableId: table.id })}>
          Leave table
        </button>
      </header>
      <div className="room-body">
        <div className="room-main">
          <div className="room-table">
            <div className="room-felt" aria-hidden>
              <span>{table.players.length}/{table.maxPlayers}</span>
            </div>
            <div className="room-seats">
            {Array.from({ length: table.maxPlayers }, (_, k) => {
              const i = (k + myIdx) % table.maxPlayers;
              return (
                <div key={i} className="room-seat" style={{ left: `${pos[k]!.x}%`, top: `${pos[k]!.y}%` }}>
                  <SeatPlate table={table} i={i} isHost={isHost} />
                </div>
              );
            })}
            </div>
          </div>
          <div className="room-controls">
            {table.rated && table.players.some((p) => p.guest) && <p className="rc-random rc-guests">{guestNote(table, me?.id)}</p>}
            {table.randomDecks && <p className="rc-random">Everyone gets a random ready-made deck when the game starts. You see yours before you decide on your opening hand.</p>}
            <div className="rc-me">
              <button className={cx('btn btn-lg', mine?.ready ? '' : 'btn-primary')} onClick={() => void call({ t: 'ready', tableId: table.id, ready: !mine?.ready })}>
                {mine?.ready ? 'Not ready yet' : 'I am ready'}
              </button>
              {deckDiffers && (
                <button
                  className="btn"
                  onClick={async () => {
                    const list = take();
                    if (list && (await call({ t: 'setDeck', tableId: table.id, deck: list }))) await call({ t: 'ready', tableId: table.id, ready: true });
                  }}
                  title="Your seat uses a different deck from the one in the deck bar"
                >
                  Switch to {deck!.name}
                </button>
              )}
            </div>
            {isHost ? (
              <div className="rc-host">
                <BotLevelPicker label="New bots" />
                <div className="rc-bots">
                  {!table.randomDecks && (
                    <>
                      <input className="input" placeholder="Bot deck: search precons..." aria-label="Find a precon for the bot" value={botQ} onChange={(e) => setBotQ(e.target.value)} />
                      <select className="input" value={bot} onChange={(e) => setBot(e.target.value)} aria-label="Bot precon">
                        <option value="">Random precon</option>
                        {filtered.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name} ({p.set}) - {p.commanders.join(' + ')}
                          </option>
                        ))}
                      </select>
                    </>
                  )}
                  <button className="btn" disabled={table.players.length >= table.maxPlayers} onClick={() => void call({ t: 'addBot', tableId: table.id, preconId: (!table.randomDecks && bot) || undefined, level })}>
                    Add bot
                  </button>
                  <button
                    className="btn"
                    disabled={table.players.length >= table.maxPlayers || busy}
                    onClick={async () => {
                      setBusy(true);
                      await fillWithBots(table);
                      setBusy(false);
                    }}
                    title="Fill every open seat with a practice bot and mark you ready"
                  >
                    Fill with bots
                  </button>
                </div>
                <div className="rc-start">
                  <button className="btn btn-primary btn-lg" disabled={!canStart} aria-describedby="start-reason" onClick={() => void call({ t: 'startTable', tableId: table.id })}>
                    Start the game
                  </button>
                  <span id="start-reason" className="small muted" role="status">
                    {startBlock ?? 'Everyone is ready.'}
                  </span>
                </div>
              </div>
            ) : (
              <p className="small muted">{table.host} starts the game once everyone is ready.</p>
            )}
          </div>
        </div>
        <aside className="room-side">
          <InviteBox table={table} isHost={isHost} />
          <div className="room-chat">
            <div className="rail-title">Table chat</div>
            <ChatPanel lines={rooms[room] ?? []} onSend={(text) => conn.send({ t: 'chat', room, text })} placeholder="Talk to your table..." />
          </div>
        </aside>
      </div>
    </section>
  );
}
