// The ways into a game: practice against bots, queue for a pod, host a table, or a random battle.
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { FORMATS, GAME_VARIANTS, type FormatId, type GameVariant } from '@commandery/shared';
import { Explain, ExplainButton, explains } from '../components/Explain';
import { FormatPicker, FormatSelect } from '../components/FormatPicker';
import { Icon } from '../components/Icon';
import { Modal } from '../components/Modal';
import { cx } from '../lib/util';
import { bracketTerm, variantTerm, type TermId } from '../lib/glossary';
import { conn } from '../net/socket';
import { useActiveGame, useLobby, useSession, useToasts } from '../net/stores';
import { BOT_LEVEL_INFO, BotLevelPicker, useBotLevel } from './botLevel';
import { chooseFormat, useLobbyDeck } from './deckChoice';
import { playVsBots, queueExplain, VARIANT_INFO } from './playActions';

const variantLabel = (v: GameVariant | null) => (v ? VARIANT_INFO[v].name : 'Standard');

export const BRACKETS = [1, 2, 3, 4, 5] as const;
export type Bracket = (typeof BRACKETS)[number] | null;
export const bracketLabel = (b: Bracket) => (b === null ? 'Any bracket' : `Bracket ${b}`);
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

function Chips<T extends string | number | null>({ label, options, value, onChange, fmt, disabled, about, each }: { label: string; options: readonly T[]; value: T; onChange: (v: T) => void; fmt?(v: T): string; disabled?: boolean; /** what the label means */ about?: TermId; /** what each option means */ each?(v: T): TermId | undefined }) {
  return (
    <div className="mode-field" role="group" aria-label={label}>
      <span className="mode-field-label">{about ? <Explain id={about}>{label}</Explain> : label}</span>
      <span className="chip-row">
        {options.map((o) => {
          const means = each?.(o);
          return (
            <button key={String(o)} type="button" className={cx('chip', value === o && 'chip-on')} aria-pressed={value === o} onClick={() => onChange(o)} disabled={disabled} {...(means ? explains(means) : {})}>
              {fmt ? fmt(o) : String(o)}
            </button>
          );
        })}
      </span>
    </div>
  );
}

/** A small panel under a button. Closes on Escape, on a click elsewhere, and when focus leaves it. */
function Options({ label, onClose, children }: { label: string; onClose(): void; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  // on a phone it opens below the edge of the screen
  useEffect(() => {
    void ref.current?.scrollIntoView({ block: 'nearest' });
  }, []);
  useEffect(() => {
    const down = (e: PointerEvent) => {
      if (!ref.current?.parentElement?.contains(e.target as Node)) onClose();
    };
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      onClose();
      ref.current?.parentElement?.querySelector<HTMLElement>('[aria-expanded]')?.focus();
    };
    document.addEventListener('pointerdown', down);
    document.addEventListener('keydown', key);
    return () => {
      document.removeEventListener('pointerdown', down);
      document.removeEventListener('keydown', key);
    };
  }, [onClose]);
  return (
    <div ref={ref} className="play-pop" role="group" aria-label={label}>
      {children}
    </div>
  );
}

/** What you play: every format has its own decks, so this also changes the deck above the buttons. */
export function LobbyFormat() {
  const { format } = useLobbyDeck();
  const queued = useLobby((s) => s.queue.queued);
  return <FormatPicker value={format} onChange={chooseFormat} disabled={queued} />;
}

/** How many bots to play: up to the seats the format has. */
function useBotCount(format: FormatId): [bots: number, options: number[], set: (n: number) => void] {
  const [bots, setBots] = useState(3);
  const max = FORMATS[format].maxPlayers - 1;
  return [Math.min(bots, max), Array.from({ length: max }, (_, i) => i + 1), setBots];
}

function Practice({ open, setOpen }: { open: boolean; setOpen(v: boolean): void }) {
  const { deck, take, format } = useLobbyDeck();
  const busy = useBusy();
  const [bots, botOptions, setBots] = useBotCount(format);
  const level = useBotLevel();
  const [variantPick, setVariant] = useState<GameVariant | null>(null);
  const variant = FORMATS[format].variants ? variantPick : null;
  const [starting, setStarting] = useState(false);
  const close = useCallback(() => setOpen(false), [setOpen]);
  return (
    <div className="play-item play-practice">
      <button
        className="btn btn-primary"
        disabled={!deck || !!busy || starting}
        title={busy ?? 'A casual game against practice bots. It starts at once and never touches your rating.'}
        onClick={async () => {
          const list = take();
          if (!list) return;
          setStarting(true);
          await playVsBots(list, bots, variant ? `${VARIANT_INFO[variant].name} practice` : undefined, variant ?? undefined);
          setStarting(false);
        }}
      >
        {starting ? 'Starting...' : `Play vs ${bots} ${level === 'normal' ? '' : `${level} `}bot${bots === 1 ? '' : 's'}${variant ? `, ${VARIANT_INFO[variant].name}` : ''}`}
      </button>
      <button className="btn btn-primary play-more" aria-label="Practice options" title="Practice options" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Icon name="settings" size={18} />
      </button>
      {open && (
        <Options label="Practice options" onClose={close}>
          {botOptions.length > 1 && <Chips label="Opponents" options={botOptions} value={bots} onChange={(v: number) => setBots(v)} disabled={starting} />}
          <BotLevelPicker disabled={starting} />
          {FORMATS[format].variants && <Chips label="Variant" about="variants" each={(v) => variantTerm(v as GameVariant | null)} options={[null, ...GAME_VARIANTS] as const} value={variant} onChange={(v) => setVariant(v as GameVariant | null)} fmt={(v) => variantLabel(v as GameVariant | null)} disabled={starting} />}
          <p className="small muted">{variant ? VARIANT_INFO[variant].blurb.replace('The host is', 'You are') : `${BOT_LEVEL_INFO[level].blurb} Practice games never touch your rating.`}</p>
        </Options>
      )}
    </div>
  );
}

/** Everyone gets a random ready-made deck when the game starts: against bots right away, or at a table for people. */
function RandomBattle({ open, setOpen, onHost, onPod }: { open: boolean; setOpen(v: boolean): void; onHost(): void; onPod(): void }) {
  const busy = useBusy();
  const { format } = useLobbyDeck();
  const [bots, botOptions, setBots] = useBotCount(format);
  const [starting, setStarting] = useState(false);
  const close = useCallback(() => setOpen(false), [setOpen]);
  return (
    <div className="play-item">
      <button className="btn" disabled={!!busy || starting} title={busy ?? 'Everyone plays a random ready-made deck'} aria-expanded={open} onClick={() => setOpen(!open)}>
        Random battle
      </button>
      {open && (
        <Options label="Random battle" onClose={close}>
          <p className="small muted">Everyone gets a random ready-made deck, and nobody knows which until the game starts. Never touches your rating.</p>
          {botOptions.length > 1 && <Chips label="Opponents" options={botOptions} value={bots} onChange={(v: number) => setBots(v)} disabled={starting} />}
          <BotLevelPicker disabled={starting} />
          <button
            className="btn btn-primary"
            disabled={!!busy || starting}
            onClick={async () => {
              setStarting(true);
              await playVsBots(null, bots, 'Random battle', undefined, format);
              setStarting(false);
            }}
          >
            {starting ? 'Dealing decks...' : `Battle ${bots} bot${bots === 1 ? '' : 's'}`}
          </button>
          <button
            className="btn"
            disabled={!!busy || starting}
            onClick={() => {
              setOpen(false);
              onHost();
            }}
          >
            Host a table for other people
          </button>
          <button className="btn" disabled={!!busy || starting} onClick={onPod}>
            {botOptions.length > 1 ? 'Find a pod of other players' : 'Find another player'}
          </button>
        </Options>
      )}
    </div>
  );
}

/** "Decks" choice shared by the host form and Find a pod. */
function DecksChoice({ random, setRandom }: { random: boolean; setRandom(v: boolean): void }) {
  return <Chips label="Decks" about="random" options={['own', 'random'] as const} value={random ? 'random' : 'own'} onChange={(v) => setRandom(v === 'random')} fmt={(v) => (v === 'random' ? 'Random for everyone' : 'Bring your own')} />;
}

function FindPod({ open, setOpen, pod, setPod, bracket, setBracket, random, setRandom }: { open: boolean; setOpen(v: boolean): void; pod: number; setPod(v: number): void; bracket: Bracket; setBracket(b: Bracket): void; random: boolean; setRandom(v: boolean): void }) {
  const { deck, take, format } = useLobbyDeck();
  const busy = useBusy();
  const close = useCallback(() => setOpen(false), [setOpen]);
  const f = FORMATS[format];
  const duel = f.maxPlayers === 2;
  const label = duel ? 'Find a match' : 'Find a pod';
  return (
    <div className="play-item">
      <button className="btn" disabled={!!busy} title={busy ?? undefined} aria-expanded={open} onClick={() => setOpen(!open)} {...(busy || duel ? {} : explains('pod'))}>
        {label}
      </button>
      {open && (
        <Options label={label} onClose={close}>
          {!duel && <Chips label="Players" options={[2, 3, 4]} value={pod} onChange={(v: number) => setPod(v)} />}
          <DecksChoice random={random} setRandom={setRandom} />
          {!random && f.brackets && <Chips label="Bracket" about="brackets" each={(b) => bracketTerm(b as Bracket)} options={[null, ...BRACKETS] as const} value={bracket} onChange={(b) => setBracket(b as Bracket)} fmt={(b) => (b === null ? 'Any' : String(b))} />}
          <p className="small muted">
            {random
              ? `Matches you with ${duel ? 'another player who' : 'real players who'} also picked random decks. Everyone is dealt a ready-made deck when the game starts. Never touches your rating.`
              : duel
              ? `Matches you with the first real player who is looking for a ${f.name} game. Rated if you are both signed in to an account.`
              : 'Matches you with real players. The game starts as soon as a pod with compatible decks is waiting. Rated for everyone who is signed in to an account.'}
          </p>
          <button
            className="btn btn-primary"
            disabled={(!deck && !random) || !!busy}
            onClick={() => {
              const list = random ? null : take();
              if (!list && !random) return;
              setOpen(false);
              void call({ t: 'queue', format, podSize: Math.min(pod, f.maxPlayers), bracket: random || !f.brackets ? null : bracket, ...(list ? { deck: list } : { randomDecks: true }) });
            }}
          >
            Join the queue
          </button>
        </Options>
      )}
    </div>
  );
}

function Searching({ pod, bracket }: { pod: number; bracket: Bracket }) {
  const { deck, take, format } = useLobbyDeck();
  const queue = useLobby((s) => s.queue);
  const duel = FORMATS[format].maxPlayers === 2;
  const random = !!queue.randomDecks;
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  const elapsed = queue.since ? Math.max(0, Math.round((now - queue.since) / 1000)) : 0;
  return (
    <div className="play-searching" aria-live="polite">
      <div className="queue-line">
        <span className="queue-clock" role="timer" aria-label="Time in queue">
          {fmtElapsed(elapsed)}
        </span>
        <p>
          {duel ? `Finding an opponent for ${random ? 'a random battle' : `a ${FORMATS[format].name} game`}` : `Finding a ${queue.podSize ?? pod}-player ${random ? 'random battle' : 'pod'}`}{queue.waiting != null ? `, ${queue.waiting} waiting` : ''}. {random ? `You will be matched with the first player${duel ? '' : 's'} who also want${duel ? 's' : ''} random decks.` : duel ? 'You will be matched with the first player who looks for one too.' : queueExplain(elapsed, bracket, 60)}
        </p>
      </div>
      <div className="play-row">
        <button
          className={cx('btn', elapsed >= 30 && 'btn-primary')}
          disabled={!deck && !random}
          onClick={async () => {
            const list = random ? null : take();
            if (!list && !random) return;
            await call({ t: 'unqueue' });
            await (list ? playVsBots(list) : playVsBots(null, 3, 'Random battle', undefined, format));
          }}
        >
          {duel ? 'Play a bot instead' : 'Play bots instead'}
        </button>
        <button className="btn" onClick={() => conn.send({ t: 'unqueue' })}>
          Leave queue
        </button>
        <BotLevelPicker label="Bots" />
      </div>
    </div>
  );
}

type Access = 'public' | 'password' | 'invite';

export function CreateTableDialog({ onClose, random: startRandom = false }: { onClose(): void; /** open with random decks already picked */ random?: boolean }) {
  const [fmt, setFmt] = useState<FormatId>(useLobbyDeck().format);
  const { deck, take } = useLobbyDeck(fmt);
  const me = useSession((s) => s.user);
  const [title, setTitle] = useState('');
  const [seats, setSeats] = useState(FORMATS[fmt].maxPlayers);
  const [bracketPick, setBracket] = useState<Bracket>(null);
  const [rated, setRated] = useState(false);
  const [random, setRandom] = useState(startRandom);
  const [variantPick, setVariant] = useState<GameVariant | null>(null);
  const [access, setAccess] = useState<Access>('public');
  const [pw, setPw] = useState('');
  const f = FORMATS[fmt];
  const variant = f.variants ? variantPick : null;
  const bracket = f.brackets && !random ? bracketPick : null;
  const ratedBlock = random ? 'random battles are casual' : variant ? 'variant games are casual' : access !== 'public' ? 'only tables that anyone can join are rated' : !me?.registered ? 'sign in to an account first' : null;
  const seatOpts = Array.from({ length: f.maxPlayers - f.minPlayers + 1 }, (_, i) => f.minPlayers + i);
  useEffect(() => {
    setSeats(f.maxPlayers);
  }, [fmt]); // eslint-disable-line react-hooks/exhaustive-deps
  const submit = async () => {
    const list = random ? null : take();
    if (!list && !random) return;
    if (access === 'password' && !pw) return useToasts.getState().push('Enter a password, or pick another access option.', 'error');
    const ok = await call({ t: 'createTable', format: fmt, title: title.trim() || undefined, maxPlayers: seats, bracket, rated: rated && !ratedBlock, password: access === 'password' ? pw : undefined, unlisted: access === 'invite', ...(list ? { deck: list } : { randomDecks: true }), ...(variant ? { variant } : {}) });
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
          <input className="input" value={title} onChange={(e) => setTitle(e.target.value)} placeholder={me ? `${me.name}'s table` : 'Casual table'} maxLength={40} />
        </label>
        <div className="row gap">
          <label className="grow">
            Format
            <FormatSelect value={fmt} onChange={setFmt} />
          </label>
        </div>
        {seatOpts.length > 1 && <Chips label="Seats" options={seatOpts} value={seats} onChange={(v: number) => setSeats(v)} />}
        <DecksChoice random={random} setRandom={setRandom} />
        {f.brackets && !random && <Chips label="Bracket" about="brackets" each={(b) => bracketTerm(b as Bracket)} options={[null, ...BRACKETS] as const} value={bracket} onChange={(b) => setBracket(b as Bracket)} fmt={(b) => (b === null ? 'Any' : String(b))} />}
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
        {f.variants && <Chips label="Variant" about="variants" each={(v) => variantTerm(v as GameVariant | null)} options={[null, ...GAME_VARIANTS] as const} value={variant} onChange={(v) => setVariant(v as GameVariant | null)} fmt={(v) => variantLabel(v as GameVariant | null)} />}
        {variant && <p className="small muted host-variant-note">{VARIANT_INFO[variant].blurb} Variant games are casual.</p>}
        <label className="row gap check">
          <input type="checkbox" checked={rated && !ratedBlock} disabled={!!ratedBlock} onChange={(e) => setRated(e.target.checked)} /> Rated game <ExplainButton id="rated" /> ({ratedBlock ?? 'counts for the ladder; adding a bot makes it casual'})
        </label>
        <div className="host-deck small muted">
          {random ? (
            'Everyone, bots included, gets a random ready-made deck when the game starts. A rematch deals new ones. Random battles are casual.'
          ) : (
            <>
              You sit down with <strong>{deck?.name ?? 'no deck'}</strong>. You can still change it at the table.
            </>
          )}
        </div>
        <div className="row gap end">
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button className="btn btn-primary" disabled={!deck && !random}>
            Open the table
          </button>
        </div>
      </form>
    </Modal>
  );
}

/** Practice against bots, queue for a pod, or host a table: these play the deck of the lobby's deck block they sit in. A random battle deals one. */
export function PlayControls() {
  const busy = useBusy();
  const queued = useLobby((s) => s.queue.queued);
  const { deck } = useLobbyDeck();
  const [open, setOpen] = useState<null | 'practice' | 'pod' | 'random' | 'host' | 'hostRandom'>(null);
  const [pod, setPod] = useState(4);
  const [bracket, setBracket] = useState<Bracket>(null);
  const [randomPod, setRandomPod] = useState(false);
  if (queued) return <Searching pod={pod} bracket={bracket} />;
  const note = busy && !busy.startsWith('Connecting') ? busy : null;
  const toggle = (which: 'practice' | 'pod' | 'random') => (v: boolean) => setOpen((cur) => (v ? which : cur === which ? null : cur));
  return (
    <div className="play-row">
      <Practice open={open === 'practice'} setOpen={toggle('practice')} />
      <FindPod open={open === 'pod'} setOpen={toggle('pod')} pod={pod} setPod={setPod} bracket={bracket} setBracket={setBracket} random={randomPod} setRandom={setRandomPod} />
      <button className="btn" disabled={!deck || !!busy} title={busy ?? 'Pick the format and rules, then send friends the invite link'} onClick={() => setOpen('host')}>
        Host a table
      </button>
      <RandomBattle open={open === 'random'} setOpen={toggle('random')} onHost={() => setOpen('hostRandom')} onPod={() => { setRandomPod(true); setOpen('pod'); }} />
      {note && (
        <p className="play-note" role="status">
          {note}
        </p>
      )}
      {(open === 'host' || open === 'hostRandom') && <CreateTableDialog random={open === 'hostRandom'} onClose={() => setOpen(null)} />}
    </div>
  );
}
