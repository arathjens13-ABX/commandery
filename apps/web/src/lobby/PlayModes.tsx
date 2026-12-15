// Three ways into a game, side by side: practice against bots, queue for a pod, or host a table.
import { useEffect, useState } from 'react';
import { FORMATS, GAME_VARIANTS, type FormatId, type GameVariant } from '@commandery/shared';
import { Modal } from '../components/Modal';
import { cx } from '../lib/util';
import { conn } from '../net/socket';
import { useActiveGame, useLobby, useSession, useToasts } from '../net/stores';
import { useLobbyDeck } from './deckChoice';
import { getAllowBanned, playVsBots, queueExplain, saveAllowBanned, VARIANT_INFO } from './playActions';

const variantLabel = (v: GameVariant | null) => (v ? VARIANT_INFO[v].name : 'Standard');

export const BRACKETS = [1, 2, 3, 4, 5] as const;
export type Bracket = (typeof BRACKETS)[number] | null;
export const bracketLabel = (b: Bracket) => (b === null ? 'Any' : `B${b}`);
const fmtElapsed = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;

export async function call(msg: Parameters<typeof conn.request>[0]): Promise<boolean> {
  try {
    await conn.request(msg);
    return true;
  } catch (e) {
    useToasts.getState().push(String((e as Error).message ?? e), 'error');
    return false;
  }
}

/** Why a new game cannot be started right now, or null. */
export function useBusy(): string | null {
  const online = useSession((s) => s.conn === 'open');
  const queued = useLobby((s) => s.queue.queued);
  const inTable = useLobby((s) => !!s.myTable && s.myTable.status === 'open');
  const active = useActiveGame();
  return !online ? 'Connecting to the server...' : active ? 'You already have a game in progress.' : inTable ? 'You are seated at a table.' : queued ? 'You are in the queue.' : null;
}

function Chips<T extends string | number | null>({ label, options, value, onChange, fmt, disabled }: { label: string; options: readonly T[]; value: T; onChange: (v: T) => void; fmt?(v: T): string; disabled?: boolean }) {
  return (
    <div className="mode-field" role="group" aria-label={label}>
      <span className="mode-field-label">{label}</span>
      <span className="chip-row">
        {options.map((o) => (
          <button key={String(o)} type="button" className={cx('chip', value === o && 'chip-on')} aria-pressed={value === o} onClick={() => onChange(o)} disabled={disabled}>
            {fmt ? fmt(o) : String(o)}
          </button>
        ))}
      </span>
    </div>
  );
}

function PracticeMode() {
  const { deck, take } = useLobbyDeck();
  const busy = useBusy();
  const [bots, setBots] = useState(3);
  const [variant, setVariant] = useState<GameVariant | null>(null);
  const [allowBanned, setAllowBanned] = useState(getAllowBanned);
  const [starting, setStarting] = useState(false);
  return (
    <article className="mode mode-practice">
      <header>
        <span className="mode-num" aria-hidden>I</span>
        <h2>Practice</h2>
      </header>
      <p className="mode-copy">A casual game against practice bots. Starts at once and never touches your rating.</p>
      <Chips label="Opponents" options={[1, 2, 3]} value={bots} onChange={(v: number) => setBots(v)} disabled={starting} />
      <Chips label="Variant" options={[null, ...GAME_VARIANTS] as const} value={variant} onChange={(v) => setVariant(v as GameVariant | null)} fmt={(v) => variantLabel(v as GameVariant | null)} disabled={starting} />
      {variant && <p className="mode-variant-note small muted">{VARIANT_INFO[variant].blurb.replace('The host is', 'You are')}</p>}
      <AllowBannedToggle value={allowBanned} onChange={(v) => { setAllowBanned(v); saveAllowBanned(v); }} disabled={starting} />
      <button
        className="btn btn-primary mode-go"
        disabled={!deck || !!busy || starting}
        title={busy ?? undefined}
        onClick={async () => {
          const list = take();
          if (!list) return;
          setStarting(true);
          await playVsBots(list, bots, variant ? `${VARIANT_INFO[variant].name} practice` : undefined, variant ?? undefined, allowBanned);
          setStarting(false);
        }}
      >
        {starting ? 'Starting...' : `Play vs ${bots} bot${bots === 1 ? '' : 's'}`}
      </button>
    </article>
  );
}

function QueueMode() {
  const { deck, take } = useLobbyDeck();
  const queue = useLobby((s) => s.queue);
  const busy = useBusy();
  const [pod, setPod] = useState(4);
  const [bracket, setBracket] = useState<Bracket>(null);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!queue.queued) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [queue.queued]);
  const elapsed = queue.since ? Math.max(0, Math.round((now - queue.since) / 1000)) : 0;
  if (queue.queued) {
    return (
      <article className="mode mode-queue searching" aria-live="polite">
        <header>
          <span className="mode-num" aria-hidden>II</span>
          <h2>Finding a pod</h2>
        </header>
        <div className="queue-clock" role="timer" aria-label="Time in queue">
          {fmtElapsed(elapsed)}
        </div>
        <p className="mode-copy">
          {queue.podSize ?? pod}-player pod{queue.waiting != null ? `, ${queue.waiting} waiting` : ''}. {queueExplain(elapsed, bracket, 60)}
        </p>
        <div className="mode-row">
          <button className={cx('btn grow', elapsed >= 30 && 'btn-primary')} disabled={!deck} onClick={async () => {
            const list = take();
            if (!list) return;
            await call({ t: 'unqueue' });
            await playVsBots(list);
          }}>
            Play bots instead
          </button>
          <button className="btn grow" onClick={() => conn.send({ t: 'unqueue' })}>
            Leave queue
          </button>
        </div>
      </article>
    );
  }
  return (
    <article className="mode mode-queue">
      <header>
        <span className="mode-num" aria-hidden>II</span>
        <h2>Find a pod</h2>
      </header>
      <p className="mode-copy">Matchmaking with real players. A game starts as soon as a pod with compatible decks is waiting.</p>
      <Chips label="Pod" options={[2, 3, 4]} value={pod} onChange={(v: number) => setPod(v)} />
      <Chips label="Bracket" options={[null, ...BRACKETS] as const} value={bracket} onChange={(b) => setBracket(b as Bracket)} fmt={(b) => bracketLabel(b as Bracket)} />
      <button
        className="btn mode-go"
        disabled={!deck || !!busy}
        title={busy ?? undefined}
        onClick={() => {
          const list = take();
          if (list) void call({ t: 'queue', format: 'commander', podSize: pod, bracket, deck: list });
        }}
      >
        Join the queue
      </button>
    </article>
  );
}

function HostMode() {
  const { deck } = useLobbyDeck();
  const busy = useBusy();
  const [open, setOpen] = useState(false);
  return (
    <article className="mode mode-host">
      <header>
        <span className="mode-num" aria-hidden>III</span>
        <h2>Host a table</h2>
      </header>
      <p className="mode-copy">Set the seats, bracket and rules, then send friends the invite link. Fill empty seats with bots if you like.</p>
      <ul className="mode-points">
        <li>Public, password or invite-only</li>
        <li>Rated or casual</li>
        <li>Planechase or Archenemy</li>
      </ul>
      <button className="btn mode-go" disabled={!deck || !!busy} title={busy ?? undefined} onClick={() => setOpen(true)}>
        Set up a table
      </button>
      {open && <CreateTableDialog onClose={() => setOpen(false)} />}
    </article>
  );
}

type Access = 'public' | 'password' | 'invite';

/** House rule toggle (temporary feature): lets banned cards through the deck check at private, unrated tables. */
export function AllowBannedToggle({ value, onChange, disabled }: { value: boolean; onChange(v: boolean): void; disabled?: boolean }) {
  return (
    <label className="row gap check small" title="Banned-list errors are ignored. Other deck rules (size, colour identity, singleton) still apply.">
      <input type="checkbox" checked={value} disabled={disabled} onChange={(e) => onChange(e.target.checked)} /> Allow banned cards
    </label>
  );
}

export function CreateTableDialog({ onClose }: { onClose(): void }) {
  const { deck, take } = useLobbyDeck();
  const me = useSession((s) => s.user);
  const [title, setTitle] = useState('');
  const [fmt, setFmt] = useState<FormatId>('commander');
  const [seats, setSeats] = useState(4);
  const [bracket, setBracket] = useState<Bracket>(null);
  const [rated, setRated] = useState(false);
  const [variant, setVariant] = useState<GameVariant | null>(null);
  const [access, setAccess] = useState<Access>('public');
  const [pw, setPw] = useState('');
  const [allowBanned, setAllowBanned] = useState(getAllowBanned);
  const canAllowBanned = !rated && access !== 'public';
  const fmts = Object.values(FORMATS).filter((f) => f.enabled);
  const f = FORMATS[fmt];
  const seatOpts = Array.from({ length: f.maxPlayers - f.minPlayers + 1 }, (_, i) => f.minPlayers + i);
  useEffect(() => {
    if (seats > f.maxPlayers || seats < f.minPlayers) setSeats(Math.min(f.maxPlayers, Math.max(f.minPlayers, 4)));
  }, [fmt]); // eslint-disable-line react-hooks/exhaustive-deps
  const submit = async () => {
    const list = take();
    if (!list) return;
    if (access === 'password' && !pw) return useToasts.getState().push('Enter a password, or pick another access option.', 'error');
    const ok = await call({ t: 'createTable', format: fmt, title: title.trim() || undefined, maxPlayers: seats, bracket, rated, password: access === 'password' ? pw : undefined, unlisted: access === 'invite', deck: list, ...(variant ? { variant } : {}), ...(allowBanned && canAllowBanned ? { allowBanned: true } : {}) });
    if (ok) onClose();
  };
  return (
    <Modal title="Set up a table" onClose={onClose}>
      <form
        className="form host-form"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <label>
          Name
          <input className="input" value={title} onChange={(e) => setTitle(e.target.value)} placeholder={me ? `${me.name}'s table` : 'Casual pod'} maxLength={40} />
        </label>
        <div className="row gap">
          <label className="grow">
            Format
            <select className="input" value={fmt} onChange={(e) => setFmt(e.target.value as FormatId)}>
              {fmts.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.name}
                </option>
              ))}
            </select>
          </label>
        </div>
        <Chips label="Seats" options={seatOpts} value={seats} onChange={(v: number) => setSeats(v)} />
        <Chips label="Bracket" options={[null, ...BRACKETS] as const} value={bracket} onChange={(b) => setBracket(b as Bracket)} fmt={(b) => (b === null ? 'Any' : String(b))} />
        <fieldset className="access">
          <legend>Who can join</legend>
          {(
            [
              ['public', 'Anyone', 'Listed in Open tables.'],
              ['password', 'Password', 'Listed, but joining needs the password or your invite link.'],
              ['invite', 'Invite link only', 'Hidden from the list. Share the link with your group.'],
            ] as [Access, string, string][]
          ).map(([v, name, note]) => (
            <label key={v} className={cx('access-opt', access === v && 'on')}>
              <input type="radio" name="access" value={v} checked={access === v} onChange={() => setAccess(v)} />
              <span>
                <strong>{name}</strong>
                <span className="muted small">{note}</span>
              </span>
            </label>
          ))}
          {access === 'password' && <input className="input" type="password" placeholder="Table password" aria-label="Table password" value={pw} onChange={(e) => setPw(e.target.value)} autoComplete="off" maxLength={64} />}
        </fieldset>
        <Chips label="Variant" options={[null, ...GAME_VARIANTS] as const} value={variant} onChange={(v) => { setVariant(v as GameVariant | null); if (v) setRated(false); }} fmt={(v) => variantLabel(v as GameVariant | null)} />
        {variant && <p className="small muted host-variant-note">{VARIANT_INFO[variant].blurb} Variant games are casual.</p>}
        <label className="row gap check">
          <input type="checkbox" checked={rated} disabled={!!variant} onChange={(e) => setRated(e.target.checked)} /> Rated game (counts for the ladder; adding a bot makes it casual)
        </label>
        <AllowBannedToggle value={allowBanned && canAllowBanned} onChange={setAllowBanned} disabled={!canAllowBanned} />
        {!canAllowBanned && <p className="small muted">Banned cards can only be allowed at casual password or invite-only tables.</p>}
        <div className="host-deck small muted">You sit down with <strong>{deck?.name ?? 'no deck'}</strong>. Change it in the deck bar.</div>
        <div className="row gap end">
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button className="btn btn-primary" disabled={!deck}>
            Open the table
          </button>
        </div>
      </form>
    </Modal>
  );
}

export function PlayModes() {
  const busy = useBusy();
  const inGameOrTable = busy && !busy.startsWith('You are in the queue') && !busy.startsWith('Connecting');
  return (
    <section className="modes" aria-label="Ways to play">
      <PracticeMode />
      <QueueMode />
      <HostMode />
      {inGameOrTable && <p className="modes-note small muted" role="status">{busy}</p>}
    </section>
  );
}
