// The proposed ("next") table layout. Everything has one fixed home: boards on the left, and a lane on the right with the
// stack, the table feed (chat + events) and your controls. Nothing on the boards moves when the stack fills up.
import { Fragment, useLayoutEffect, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import type { GameView, LogEntry, PlayerId, PlayerView, StackItemView } from '@commandery/shared';
import { CardFrame, displayFromClient, type CardDisplay } from '../components/CardFrame';
import { contextTrigger } from '../components/Dialogs';
import { RichText } from '../components/ManaCost';
import { hoverProps } from '../components/Preview';
import { fold } from '../cards/search';
import { useCardCache } from '../cards/store';
import { cx, fmtClock } from '../lib/util';
import type { ChatLine } from '../net/stores';
import { Battlefield } from './BFCard';
import { attackedByText } from './combat';
import { useGame } from './ctx';
import { playerName } from './helpers';
import { linkify } from './log';
import { CmdSlot, CommanderDamage } from './PlayerBoard';
import { KnownHand } from './Reveals';
import { condenseLog, effectOf, groupStack, nameList, nowLine, targetNames, who, whose, type FeedEvent, type StackGroup } from './stackGroups';
import { useStackHover } from './StackFx';
import { ChatText, QuickTalk } from './TableTalk';
import { counterName } from './readability';
import { LifeOrb, Portrait } from './WarTable';
import { pendingVerb } from './turnCues';
import { Piles, ZonedBattlefield } from './Zones';

/** One colour per seat, used everywhere that player is named. Blue / orange / pink stay apart for colour-blind players. */
const SEAT_COLORS = ['var(--nx-you)', '#7cc0ff', '#ffb067', '#ff9ccf'];
export function seatColor(v: GameView, id: PlayerId | undefined): string {
  if (!id) return 'var(--wt-dim)';
  const n = v.players.length;
  const me = Math.max(0, v.players.findIndex((p) => p.id === v.you));
  const i = v.players.findIndex((p) => p.id === id);
  return i < 0 ? 'var(--wt-dim)' : SEAT_COLORS[(i - me + n) % n]!;
}
const seatVar = (v: GameView, id: PlayerId | undefined) => ({ ['--seat' as string]: seatColor(v, id) }) as CSSProperties;

function useStackCard() {
  const g = useGame();
  const byId = useCardCache((s) => s.byId);
  const byName = useCardCache((s) => s.byName);
  return (it: StackItemView): CardDisplay => {
    const o = (it.sourceId && g.view.objects[it.sourceId]) || g.view.objects[it.id];
    if (o) return g.cardOf(o);
    // the source may have left the table already (a creature that died): fall back to the card of that name
    const c = byId[it.cardId ?? byName[fold(it.name)] ?? ''];
    return c ? displayFromClient(c) : { key: 'st' + it.id, name: it.name, oracle: it.text, colors: [], faceIndex: 0 };
  };
}

const KIND: Record<StackItemView['kind'], string> = { spell: 'Spell', activated: 'Ability', triggered: 'Trigger' };

function Tags({ it }: { it: StackItemView }) {
  const t = [it.isCopy && 'Copy', it.x != null && `X = ${it.x}`, it.kicked && 'Kicked', it.alt, it.castFrom && it.castFrom !== 'hand' && `From ${it.castFrom}`, it.manual && 'Resolve by hand', ...(it.modes ?? [])].filter(Boolean) as string[];
  return t.length ? <span className="nx-tags">{t.map((x) => <span key={x}>{x}</span>)}</span> : null;
}

// ------------------------------------------------------------------ stack ----
/** The stack in resolution order: the next item in full, then one line per group of identical items. */
export function StackLane({ strip = false }: { strip?: boolean }) {
  const g = useGame();
  const v = g.view;
  const card = useStackCard();
  const groups = useMemo(() => groupStack(v.stack), [v.stack]);
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const total = v.stack.length;
  if (!total) return <section className="nx-stack nx-stack-empty" aria-label="Stack"><h2>Stack</h2><span>Nothing waiting</span></section>;
  const first = groups[0]!;
  const top = first.items[0]!;
  const d = card(top);
  const mine = v.pending?.mine && v.pending.decision.kind === 'priority';
  const hover = (id: string) => ({ onPointerEnter: () => useStackHover.getState().set(id), onPointerLeave: () => useStackHover.getState().set(null) });
  const tg = targetNames(v, top.targets);
  return (
    <section className={cx('nx-stack', strip && 'nx-stack-strip')} aria-label={`Stack, ${total} waiting`}>
      <header><h2>Stack</h2><span>{total} waiting{groups.length < total ? `, ${groups.length} kind${groups.length === 1 ? '' : 's'}` : ''}</span></header>
      <div className="nx-stack-body">
        <article key={first.key} className={cx('nx-top', g.hl[top.id] && 'hl-' + g.hl[top.id])} style={seatVar(v, top.controller)} data-stack-id={top.id} data-stack-source={top.sourceId} onClick={() => g.onObjectClick(top.id)} {...hoverProps(d)} {...hover(top.id)}>
          <CardFrame d={d} size="sm" className="nx-top-art" />
          <div className="nx-top-text">
            <p className="nx-next">Resolves next{first.count > 1 && first.pattern.length === 1 && <b key={first.count} className="nx-times">×{first.count}</b>}</p>
            <h3>{top.name}</h3>
            <p className="nx-by"><b>{whose(v, top.controller)}</b> {KIND[top.kind].toLowerCase()} <Tags it={top} /></p>
          </div>
          <div className="nx-top-rules"><RichText text={effectOf(top.text, top.name)} /></div>
          {tg.length > 0 && <p className="nx-aim">Aimed at <b>{nameList(tg)}</b></p>}
          {mine && first.items.length > 1 && (
            <button type="button" className="btn nx-all" onClick={(e) => { e.stopPropagation(); window.dispatchEvent(new CustomEvent('nx-resolve', { detail: first.items.length })); }}>
              Let all {first.items.length} resolve
            </button>
          )}
        </article>
        {(groups.length > 1 || first.pattern.length > 1) && (
          <ol className="nx-then" aria-label="After that">
            {(first.pattern.length > 1 ? groups : groups.slice(1)).map((gr) => (
              <GroupRow key={gr.key} gr={gr} open={!!open[gr.key]} toggle={() => setOpen((o) => ({ ...o, [gr.key]: !o[gr.key] }))} hover={hover} card={card} skipTop={gr === first} />
            ))}
          </ol>
        )}
      </div>
    </section>
  );
}

function GroupRow({ gr, open, toggle, hover, card, skipTop }: { gr: StackGroup; open: boolean; toggle(): void; hover(id: string): object; card(it: StackItemView): CardDisplay; skipTop: boolean }) {
  const g = useGame();
  const v = g.view;
  const it = gr.pattern[0]!;
  const many = gr.items.length > 1;
  const tg = targetNames(v, it.targets);
  return (
    <li className={cx('nx-row', g.hl[it.id] && 'hl-' + g.hl[it.id])} style={seatVar(v, it.controller)}>
      <button type="button" data-stack-id={skipTop ? undefined : it.id} onClick={() => (g.hl[it.id] ? g.onObjectClick(it.id) : toggle())} aria-expanded={open} {...hoverProps(card(it))} {...hover(it.id)}>
        <b className="nx-n" key={gr.count}>{gr.count > 1 ? `×${gr.count}` : '1'}</b>
        <span className="nx-row-name">{gr.pattern.map((p) => p.name).join(', then ')}</span>
        <span className="nx-row-who">{who(v, it.controller)}</span>
        <span className="nx-row-fx">{effectOf(it.text, it.name)}{tg.length ? ` Aimed at ${nameList(tg)}.` : ''}</span>
      </button>
      {open && (
        <div className="nx-row-more">
          {gr.pattern.map((p) => <p key={p.id}><b>{p.name}</b> <RichText text={p.text} /></p>)}
          {many && <p>{gr.items.length} separate items, resolving one after another.</p>}
        </div>
      )}
    </li>
  );
}

/** Phones and other tight spots: the stack in one line. */
export function StackBar({ onOpen }: { onOpen(): void }) {
  const v = useGame().view;
  const n = nowLine(v);
  return (
    <button type="button" className={cx('nx-bar', v.stack.length > 0 && 'nx-bar-on')} style={seatVar(v, n.player)} onClick={onOpen}>
      <span><b>{n.subject}</b> {n.rest}</span>
      {n.after && <i>{n.after}</i>}
    </button>
  );
}

/** One sentence in the middle of the table, always in the same place. */
export function NowStrip() {
  const v = useGame().view;
  const n = nowLine(v);
  const p = v.pending;
  return (
    <div className="nx-now" style={seatVar(v, n.player)} role="status" aria-live="polite">
      <span className="nx-now-say"><b>{n.subject}</b> {n.rest}</span>
      {n.after && <span className="nx-now-after">{n.after}</span>}
      {v.status !== 'finished' && p && <span className={cx('nx-now-wait', p.mine && 'nx-now-mine')} style={seatVar(v, p.player)}>{p.mine ? 'Your move' : <>Waiting for <b>{playerName(v, p.player)}</b></>}</span>}
    </div>
  );
}

/** Lights up the permanent whose ability is next on the stack. */
export function SourceGlow() {
  const v = useGame().view;
  const top = v.stack.at(-1);
  const id = top?.sourceId;
  if (!top || !id || !/^[\w:.-]+$/.test(id)) return null;
  return <style>{`.nx .tile[data-id="${id}"],.nx .tile[data-members~="${id}"]{outline:3px solid ${seatColor(v, top.controller)};outline-offset:2px;box-shadow:0 0 22px ${seatColor(v, top.controller)} !important;z-index:5}`}</style>;
}

// ------------------------------------------------------------------ feed ----
type FeedRow = { t: 'ev'; e: FeedEvent } | { t: 'chat'; from: string; lines: { text: string; k: number }[]; system?: boolean };

function EventText({ e }: { e: FeedEvent }) {
  const g = useGame();
  const byId = useCardCache((s) => s.byId);
  return (
    <>
      {linkify(e.text, e.entry.refs).map((t, i) => {
        if (t.type === 'text') return <Fragment key={i}>{t.text}</Fragment>;
        if (t.type === 'player') return <b key={i} style={{ color: seatColor(g.view, t.id) }}>{playerName(g.view, t.id)}</b>;
        const o = g.view.objects[t.id];
        const c = t.ref?.cardId ? byId[t.ref.cardId] : undefined;
        const d = o ? g.cardOf(o) : c ? displayFromClient(c, t.ref?.faceIndex ?? 0) : null;
        return <span key={i} className="nx-link" {...hoverProps(d)} onClick={() => o && g.onObjectClick(t.id)}>{o?.name ?? t.ref?.name ?? t.id}</span>;
      })}
      {e.count > 1 && <b className="nx-ev-n">×{e.count}</b>}
    </>
  );
}

export type FeedTab = 'all' | 'chat' | 'game';

/** Chat and game events in one place. People talk in bubbles in their seat colour; the game speaks in short plain lines. */
export function TableFeed({ lines, log, onSend, onPing, extra, extraBody }: { lines: (ChatLine & { seq?: number })[]; log: LogEntry[]; onSend?(t: string): void; onPing?(id: string): void; extra?: ReactNode; extraBody?: ReactNode }) {
  const v = useGame().view;
  const [tab, setTab] = useState<FeedTab>('all');
  const [quick, setQuick] = useState(false);
  const [text, setText] = useState('');
  const box = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const touched = useRef(0);
  const touch = () => { touched.current = Date.now(); };
  const [unread, setUnread] = useState(0);
  // chat has no place in the game log, so remember how far the log was when each line arrived
  const at = useRef<number[]>([]);
  const maxSeq = log.at(-1)?.seq ?? 0;
  lines.forEach((l, i) => { at.current[i] = l.seq ?? at.current[i] ?? maxSeq; });
  const evs = useMemo(() => condenseLog(log, (id) => playerName(v, id)).slice(-90), [log, v]);
  const rows = useMemo(() => {
    const out: FeedRow[] = [];
    let c = tab === 'game' ? lines.length : 0;
    const chatTo = (seq: number) => {
      for (; c < lines.length && at.current[c]! < seq; c++) {
        const l = lines[c]!;
        const last = out.at(-1);
        if (last?.t === 'chat' && last.from === l.from && !l.system && !last.system) last.lines.push({ text: l.text, k: c });
        else out.push({ t: 'chat', from: l.from, lines: [{ text: l.text, k: c }], system: l.system });
      }
    };
    if (tab !== 'chat') for (const e of evs) { chatTo(e.entry.seq); out.push({ t: 'ev', e }); }
    chatTo(Infinity);
    return out;
  }, [evs, lines, tab]);
  const nLines = lines.length;
  const lastN = useRef(nLines);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    if (stick.current) { el.scrollTop = el.scrollHeight; setUnread(0); } else if (nLines > lastN.current) setUnread((n) => n + nLines - lastN.current);
    lastN.current = nLines;
  }, [rows, nLines]);
  useEffect(() => {
    // the stack above grows and shrinks: keep the newest line in sight
    const el = box.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => { if (stick.current) el.scrollTop = el.scrollHeight; });
    ro.observe(el);
    return () => ro.disconnect();
  }, [extraBody]);
  const pid = (name: string) => v.players.find((p) => p.name === name)?.id;
  return (
    <section className="nx-feed" aria-label="Chat and game events">
      <div className="nx-tabs">
        <div role="group" aria-label="Show">
          {(['all', 'chat', 'game'] as const).map((t) => <button key={t} type="button" aria-pressed={!extraBody && tab === t} onClick={() => { setTab(t); window.dispatchEvent(new Event('nx-feed')); }}>{t === 'all' ? 'All' : t === 'chat' ? 'Chat' : 'Game'}</button>)}
        </div>
        {extra}
      </div>
      {extraBody ? <div className="nx-extra">{extraBody}</div> : (
        <div className="nx-feed-box" ref={box} role="log" tabIndex={0} onWheel={touch} onTouchMove={touch} onPointerDown={touch} onKeyDown={touch} onScroll={(e) => { const el = e.currentTarget;
            // only the reader's own scrolling lets go of the newest line; the box resizing does not
            if (el.scrollHeight - el.scrollTop - el.clientHeight < 40) { stick.current = true; setUnread(0); } else if (Date.now() - touched.current < 800) stick.current = false; }}>
          {rows.map((r) => r.t === 'ev' ? (
            r.e.kind === 'turn' ? <div key={'e' + r.e.entry.seq} className="nx-turn"><EventText e={r.e} /></div>
              : <div key={'e' + r.e.entry.seq} className={cx('nx-ev', 'nx-ev-' + r.e.kind)}><EventText e={r.e} /></div>
          ) : r.system ? <div key={'c' + r.lines[0]!.k} className="nx-ev">{r.lines[0]!.text}</div> : (
            <div key={'c' + r.lines[0]!.k} className={cx('nx-msg', pid(r.from) === v.you && 'nx-msg-me')} style={seatVar(v, pid(r.from))}>
              <b>{pid(r.from) === v.you ? 'You' : r.from}</b>
              {r.lines.map((l) => <p key={l.k}><ChatText text={l.text.replace(/^\/me /, '')} onPing={onPing} /></p>)}
            </div>
          ))}
        </div>
      )}
      {unread > 0 && !extraBody && <button type="button" className="nx-unread" onClick={() => { const el = box.current; if (el) el.scrollTop = el.scrollHeight; }}>{unread} new message{unread === 1 ? '' : 's'}</button>}
      {quick && onSend && <QuickTalk onSend={(t) => { onSend(t); setQuick(false); }} />}
      <form className="nx-say" onSubmit={(e) => { e.preventDefault(); const t = text.trim(); if (t && onSend) { stick.current = true; onSend(t.slice(0, 300)); setText(''); } }}>
        <input value={text} onChange={(e) => setText(e.target.value)} maxLength={300} disabled={!onSend} placeholder="Message the table" aria-label="Message the table" />
        <button type="button" aria-pressed={quick} onClick={() => setQuick(!quick)} title="Quick messages">Quick</button>
      </form>
    </section>
  );
}

// ------------------------------------------------------------------ seats ----
/** Picks the largest card size at which everything in the box fits without scrolling. */
function FitField({ children, dep, max, min = 30 }: { children: ReactNode; dep: unknown; max: number; min?: number }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const fit = () => {
      let lo = min, hi = Math.max(min, Math.round(max * Math.max(1, window.innerHeight / 960)));
      const ok = (w: number) => {
        el.style.setProperty('--fw', String(w));
        el.style.setProperty('--sw', `${w}px`);
        el.style.setProperty('--sh', `${Math.round(w * 1.4)}px`);
        return el.scrollHeight <= el.clientHeight + 1 && el.scrollWidth <= el.clientWidth + 1;
      };
      if (ok(hi)) return;
      while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (ok(mid)) lo = mid; else hi = mid; }
      ok(lo);
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    // card art arrives later and changes the height
    if (el.firstElementChild) ro.observe(el.firstElementChild);
    return () => ro.disconnect();
  }, [dep, max, min]);
  return <div className="nx-fit" ref={ref}><div>{children}</div></div>;
}

const ICON: Record<string, ReactNode> = {
  hand: <path d="M4 8l5-2 4 12-5 2zM11 5h6v13h-3" />, library: <path d="M6 7h11v13H6zM8 4h11v13" />,
  graveyard: <path d="M6 20V10a6 6 0 0 1 12 0v10zM12 9v6M9.500 11.500h5" />, exile: <path d="M12 4a8 8 0 1 0 .01 0zM8 8l8 8M16 8l-8 8" />,
};
const Ico = ({ k }: { k: string }) => <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" aria-hidden>{ICON[k]}</svg>;

/** A player's place at the table. Opponents get a two-line header and give the rest to their cards. */
export function Seat({ p, me = false }: { p: PlayerView; me?: boolean }) {
  const g = useGame();
  const v = g.view;
  const [dmg, setDmg] = useState(false);
  const z = v.zones[p.id];
  const clk = g.clockFor(p.id);
  const hl = g.playerHl[p.id];
  const active = v.activePlayer === p.id;
  const acting = v.status !== 'finished' && v.pending?.player === p.id;
  const worst = Math.max(0, ...Object.values(p.commanderDamageTaken));
  const inCommand = p.commanders.filter((c) => c.objectId && v.objects[c.objectId]?.zone === 'command');
  const atk = g.attackedBy[p.id];
  const trig = contextTrigger(() => g.playerMenu(p.id), () => p.name);
  const state = p.status !== 'playing' ? (p.lossReason ?? p.status) : acting ? (v.pending!.mine ? 'Your move' : v.pending!.kind === 'priority' ? 'Has priority' : pendingVerb(v.pending!.kind)) : null;
  const notes = [
    p.poison > 0 && `Poison ${p.poison}`, p.isMonarch && 'Monarch', p.hasInitiative && 'Initiative',
    ...Object.entries(p.counters).filter(([, n]) => n).map(([k, n]) => `${counterName(k)} ${n}`), clk.connected === false && 'Offline',
  ].filter(Boolean) as string[];
  const stat = (k: 'hand' | 'library' | 'graveyard' | 'exile', n: number) => {
    const label = `${k === 'hand' ? 'Cards in hand' : k.charAt(0).toUpperCase() + k.slice(1)}: ${n}`;
    return k === 'graveyard' || k === 'exile'
      ? <button key={k} type="button" className="nx-stat" title={`${label}. Click to look through it.`} aria-label={label} onClick={(e) => { e.stopPropagation(); g.openZone(p.id, k); }}><Ico k={k} />{n}</button>
      : <span key={k} className="nx-stat" title={label} aria-label={label}><Ico k={k} />{n}</span>;
  };
  const dep = `${v.version}:${g.changed.size}`;
  return (
    <section className={cx('seat nx-seat', me ? 'nx-seat-me pos-me' : 'pos-opp', active && 'nx-active', acting && 'nx-acting', p.status !== 'playing' && 'seat-out', hl && 'hl-' + hl, atk && 'nx-attacked')} data-player={p.id} style={seatVar(v, p.id)} {...trig}>
      <header className="nx-id" onClick={() => g.onPlayerClick(p.id)}>
        <Portrait p={p} size={me ? 48 : 40} />
        <div className="nx-id-text">
          <strong>{me && !g.readOnly ? `${p.name} (you)` : p.name}</strong>
          <span>{p.commanders.map((c) => c.name).join(' & ')}</span>
        </div>
        <LifeOrb p={p} />
        <div className="nx-line">
          {stat('hand', p.handCount)}{!me && stat('library', p.libraryCount)}{!me && stat('graveyard', z?.graveyard.length ?? 0)}{!me && stat('exile', z?.exile.length ?? 0)}
          {worst > 0 && <button type="button" className={cx('nx-stat', worst >= 15 && 'nx-warn')} title="Most damage taken from one commander. 21 loses the game." onClick={(e) => { e.stopPropagation(); setDmg(true); }}>Cmdr {worst}/21</button>}
          {!me && inCommand.map((c) => <span key={c.key} className="nx-stat" title={`${c.name} is in the command zone`}>In command zone{c.tax ? `, +${c.tax}` : ''}</span>)}
          {notes.map((n) => <span key={n} className="nx-stat nx-note">{n}</span>)}
          {atk && <span className="nx-stat nx-warn">{attackedByText(atk, (id) => playerName(v, id))}</span>}
          {clk.bankMs != null && <span className={cx('nx-stat', clk.running && 'nx-run')}>{fmtClock(clk.running && clk.remainingMs != null ? clk.remainingMs : clk.bankMs)}</span>}
          {state && <span className="nx-state">{state}</span>}
        </div>
        {me && <Piles p={p} />}
        {me && inCommand.length > 0 && <div className="nx-cmd">{inCommand.map((c) => <CmdSlot key={c.key} id={c.objectId!} tax={c.tax} />)}</div>}
      </header>
      {!me && <KnownHand pid={p.id} />}
      <FitField dep={dep} max={me ? 118 : v.players.length === 2 ? 112 : 96}>{me ? <ZonedBattlefield pid={p.id} /> : <Battlefield pid={p.id} />}</FitField>
      {dmg && <CommanderDamage p={p} onClose={() => setDmg(false)} />}
    </section>
  );
}
