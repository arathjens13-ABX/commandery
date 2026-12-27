// The table layout. Everything has one fixed home: boards on the left, and a lane on the right with the
// stack, the table feed (chat + events) and your controls. Nothing on the boards moves when the stack fills up.
import { Fragment, useLayoutEffect, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import type { GameView, LogEntry, PlayerId, PlayerView, StackItemView } from '@commandery/shared';
import { Explain, explains } from '../components/Explain';
import { CardFrame, displayFromClient, type CardDisplay } from '../components/CardFrame';
import { contextTrigger } from '../components/Dialogs';
import { GameText, RichText } from '../components/ManaCost';
import { hoverProps } from '../components/Preview';
import { fold } from '../cards/search';
import { useCardCache } from '../cards/store';
import { cx, fmtClock } from '../lib/util';
import type { ChatLine } from '../net/stores';
import { Battlefield } from './BFCard';
import { attackedByText } from './combat';
import { useGame } from './ctx';
import { playerName } from './helpers';
import { linkify, plainLog } from './log';
import { symbolWords } from '../lib/mana';
import { CmdSlot, CommanderDamage, worstCommanderDamage } from './PlayerBoard';
import { CommandSpot, OppCommanders } from './CommandSpot';
import { lingeringNow } from './InEffect';
import { newsText, type News } from './justNow';
import { KnownHand, LibraryTop } from './Reveals';
import { condenseLog, effectOf, groupStack, nameList, nowLine, targetNames, timesWhy, who, whose, type FeedEvent, type NowLine, type StackGroup } from './stackGroups';
import { pickedLine, useLastPicks } from './lastPicks';
import { newSpotlightItems, useStackHover } from './StackFx';
import { useSettings } from '../lib/settings';
import { addStopName } from './AutoToggles';
import { filterLog, type LogFilter } from './logview';
import { GraveyardBadges, turnLine } from './Trackers';
import { Modal } from '../components/Modal';
import { ChatText, QuickTalk } from './TableTalk';
import { playerMarks, type PlayerMark } from './playerMarks';
import { LifeOrb, Portrait } from './WarTable';
import { pendingVerb } from './turnCues';
import { nextStep, SIZE_STEPS, steadyWidth } from './steadySize';
import { Piles, ZonedBattlefield } from './Zones';

/** One colour per seat, used everywhere that player is named. Blue / orange / pink stay apart for colour-blind players. */
const SEAT_COLORS = ['var(--nx-you)', 'var(--nx-s1)', 'var(--nx-s2)', 'var(--nx-s3)'];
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

/** The notes on a seat that have an explanation, by their first word. */

const KIND: Record<StackItemView['kind'], string> = { spell: 'Spell', activated: 'Ability', triggered: 'Trigger' };

function Tags({ it }: { it: StackItemView }) {
  const t = [it.isCopy && 'Copy', it.x != null && `X = ${it.x}`, it.kicked && (it.kicked > 1 ? `Kicked x${it.kicked}` : 'Kicked'), it.alt, it.castFrom && it.castFrom !== 'hand' && `From ${it.castFrom}`, it.manual && 'Resolve by hand', ...(it.modes ?? [])].filter(Boolean) as string[];
  return t.length ? <span className="nx-tags">{t.map((x) => <span key={x}><GameText text={x} /></span>)}</span> : null;
}

/** Standing answers for a card on the stack: never stop for this trigger, or always stop for this spell. */
function StackTools({ it }: { it: StackItemView }) {
  const v = useGame().view;
  const stops = useSettings((s) => s.stops);
  const set = useSettings((s) => s.set);
  if (!v.you) return null;
  const kind = it.kind === 'triggered' ? 'autoYield' : it.kind === 'spell' && it.controller !== v.you ? 'watchFor' : null;
  if (!kind) return null;
  const on = !!stops[kind]?.some((n) => n.toLowerCase() === it.name.toLowerCase());
  const label = kind === 'autoYield' ? 'Always yield' : 'Watch this card';
  const why = kind === 'autoYield' ? `Don't stop for ${it.name} triggers again (undo in Settings)` : `Always stop when an opponent casts ${it.name} (undo in Settings)`;
  return (
    <button type="button" className="nx-tool" disabled={on} title={why} onClick={(e) => { e.stopPropagation(); set({ stops: addStopName(stops, kind, it.name) }); }}>
      {on ? (kind === 'autoYield' ? 'Always yielding' : 'Watching') : label}
    </button>
  );
}

const LINGER_MS = 3500;

/** The latest opponent spell or ability, kept for a few seconds so it can be read even if it resolved at once. */
export function useLastCast(v: GameView): StackItemView | null {
  const on = useSettings((s) => s.castSpotlight);
  const seen = useRef<Set<string> | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [last, setLast] = useState<StackItemView | null>(null);
  useEffect(() => {
    // what was already on the stack when the table opened is not news
    if (seen.current === null) { seen.current = new Set(v.stack.map((s) => s.id)); return; }
    const it = newSpotlightItems(seen.current, v).at(-1);
    for (const s of v.stack) seen.current.add(s.id);
    if (!on || !it || v.status !== 'playing') return;
    setLast(it);
    // the timer outlives this effect: the next view must not cancel it
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setLast((l) => (l?.id === it.id ? null : l)), LINGER_MS);
  }, [v, on]);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  return last;
}

const lastSay = (v: GameView, it: StackItemView) => `${it.kind === 'spell' ? (it.isCopy ? 'copied' : 'cast') : 'activated'} ${it.name}${it.targets.length ? `, aimed at ${nameList(targetNames(v, it.targets))}` : ''}`;

// ------------------------------------------------------------------ stack ----
/** The stack in resolution order: the next item in full, then one line per group of identical items. */
export function StackLane({ letAll, last }: { letAll?: { count: number; go(): void } | null; last?: StackItemView | null }) {
  const g = useGame();
  const v = g.view;
  const card = useStackCard();
  const groups = useMemo(() => groupStack(v.stack), [v.stack]);
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const total = v.stack.length;
  if (!total) {
    return (
      <section className="nx-stack" aria-label="Stack">
        <header><h2><Explain id="stack">Stack</Explain></h2><span>Nothing waiting</span></header>
        {last && (
          <article className="nx-top nx-gone" style={seatVar(v, last.controller)} {...hoverProps(card(last))}>
            <CardFrame d={card(last)} size="sm" className="nx-top-art" />
            <div className="nx-top-text">
              <p className="nx-next">Just left the stack</p>
              <h3>{last.name}</h3>
              <p className="nx-by"><b>{whose(v, last.controller)}</b> {KIND[last.kind].toLowerCase()} <Tags it={last} /></p>
            </div>
            <div className="nx-top-rules"><RichText text={effectOf(last.text, last.name)} size="in" /></div>
          </article>
        )}
      </section>
    );
  }
  const first = groups[0]!;
  const top = first.items[0]!;
  const d = card(top);
  const hover = (id: string) => ({ onPointerEnter: () => useStackHover.getState().set(id), onPointerLeave: () => useStackHover.getState().set(null) });
  const tg = targetNames(v, top.targets);
  const times = timesOf(first);
  return (
    <section className="nx-stack" aria-label={`Stack, ${total} waiting`}>
      <header><h2><Explain id="stack">Stack</Explain></h2><span>{total} waiting{groups.length < total ? `, ${groups.length} kind${groups.length === 1 ? '' : 's'}` : ''}</span></header>
      <div className="nx-stack-body">
        <article key={first.key} className={cx('nx-top', g.hl[top.id] && 'hl-' + g.hl[top.id])} style={seatVar(v, top.controller)} data-stack-id={top.id} data-stack-source={top.sourceId} data-stack-name={top.name} onClick={() => g.onObjectClick(top.id)} {...hoverProps(d)} {...hover(top.id)}>
          <CardFrame d={d} size="sm" className="nx-top-art" />
          <div className="nx-top-text">
            <p className="nx-next">Resolves next{first.count > 1 && first.pattern.length === 1 && <b key={first.count} className="nx-times">×{first.count}</b>}</p>
            <h3>{top.name}</h3>
            <p className="nx-by"><b>{whose(v, top.controller)}</b> {KIND[top.kind].toLowerCase()} <Tags it={top} /></p>
          </div>
          <div className="nx-top-rules"><RichText text={effectOf(top.text, top.name)} size="in" /></div>
          {times && <p className="nx-aim nx-times-why">Triggers <b>{times}</b></p>}
          {tg.length > 0 && <p className="nx-aim">Aimed at <b>{nameList(tg)}</b></p>}
          {letAll && letAll.count > 1 && (
            <button type="button" className="btn nx-all" title="Passes for these only. You are asked again if anyone responds or something new happens." onClick={(e) => { e.stopPropagation(); letAll.go(); }}>
              Let all {letAll.count} resolve
            </button>
          )}
          <StackTools it={top} />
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

/** Why a trigger is on the stack more than once. */
const timesOf = (gr: StackGroup) => (gr.pattern.length === 1 && gr.pattern[0]!.kind === 'triggered' ? timesWhy([...gr.items].reverse()) : undefined);

function GroupRow({ gr, open, toggle, hover, card, skipTop }: { gr: StackGroup; open: boolean; toggle(): void; hover(id: string): object; card(it: StackItemView): CardDisplay; skipTop: boolean }) {
  const g = useGame();
  const v = g.view;
  const it = gr.pattern[0]!;
  const many = gr.items.length > 1;
  const tg = targetNames(v, it.targets);
  const times = timesOf(gr);
  return (
    <li className={cx('nx-row', gr.count === 1 && 'nx-one', g.hl[it.id] && 'hl-' + g.hl[it.id])} style={seatVar(v, it.controller)}>
      <button type="button" data-stack-id={skipTop ? undefined : it.id} data-stack-source={skipTop ? undefined : it.sourceId} data-stack-name={it.name} onClick={() => (g.hl[it.id] ? g.onObjectClick(it.id) : toggle())} aria-expanded={open} {...hoverProps(card(it))} {...hover(it.id)}>
        {gr.count > 1 && <b className="nx-n" key={gr.count}>×{gr.count}</b>}
        <span className="nx-row-name">{gr.pattern.map((p) => p.name).join(', then ')}</span>
        <span className="nx-row-who">{who(v, it.controller)}</span>
        <span className="nx-row-fx"><GameText text={effectOf(it.text, it.name)} />{tg.length ? ` Aimed at ${nameList(tg)}.` : ''}{times ? ` Triggers ${times}.` : ''}</span>
      </button>
      {open && (
        <div className="nx-row-more">
          {gr.pattern.map((p) => <div key={p.id}><p><b>{p.name}</b> <Tags it={p} /> <RichText text={p.text} size="in" /></p><StackTools it={p} /></div>)}
          {many && <p>{gr.items.length} separate items, resolving one after another.</p>}
        </div>
      )}
    </li>
  );
}

/** What is going on; with an empty stack, a spell that just went by is worth more than the name of the step. */
function useNowLine(last?: StackItemView | null): NowLine & { news?: boolean } {
  const v = useGame().view;
  const picked = useLastPicks(v);
  if (picked && v.status === 'playing') return { ...pickedLine(v, picked), news: true };
  if (last && !v.stack.length && !v.combat?.attackers.length && v.status === 'playing') return { player: last.controller, subject: who(v, last.controller), rest: lastSay(v, last), after: undefined };
  return nowLine(v);
}

/** What just happened, in a few words; it stays long enough to read even when the game has moved on. */
function JustNow({ x }: { x: News }) {
  const v = useGame().view;
  const { subject, rest } = newsText(v, x);
  return <><i>Just now</i> {subject && <b style={{ color: seatColor(v, x.player) }}>{subject}</b>} {rest}</>;
}

/** Phones: the stack in one line. While others play, what just happened takes its place. */
export function StackBar({ onOpen, last, news }: { onOpen(): void; last?: StackItemView | null; news?: News | null }) {
  const v = useGame().view;
  const going = lingeringNow(v).length;
  const n = useNowLine(last);
  const say = news && !v.pending?.mine && !n.news ? news : null;
  return (
    <button type="button" className={cx('nx-bar', v.stack.length > 0 && 'nx-bar-on', n.news && 'nx-news')} style={seatVar(v, say ? say.player ?? v.activePlayer : n.player)} onClick={onOpen}>
      <span className={cx(say && 'nx-just')}>{say ? <JustNow x={say} /> : <><b>{n.subject}</b> {n.rest}</>}</span>
      {!say && (n.after || going > 0) && <i>{[n.after, going > 0 && `${going} in effect`].filter(Boolean).join(', ')}</i>}
    </button>
  );
}

/** One sentence in the middle of the table, always in the same place, and next to it what just happened. */
export function NowStrip({ last, news }: { last?: StackItemView | null; news?: News | null }) {
  const v = useGame().view;
  const n = useNowLine(last);
  const p = v.pending;
  return (
    <div className={cx('nx-now', n.news && 'nx-news')} style={seatVar(v, n.player)} role="status" aria-live="polite">
      <span className="nx-now-say"><b>{n.subject}</b> {n.rest}</span>
      {n.after && <span className="nx-now-after">{n.after}</span>}
      {news && <span className="nx-just" key={news.key}><JustNow x={news} /></span>}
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
type FeedRow = { t: 'ev'; e: FeedEvent } | { t: 'since' } | { t: 'chat'; from: string; lines: { text: string; k: number }[]; system?: boolean };

function EventText({ e }: { e: FeedEvent }) {
  return <><EventLine text={e.text} e={e} />{e.count > 1 && !e.counted && <b className="nx-ev-n">×{e.count}</b>}{e.detail && <span className="nx-ev-why" title={plainLog(e.detail, e.entry.refs, (id) => id)}><EventLine text={e.detail} e={e} /></span>}</>;
}

function EventLine({ text, e }: { text: string; e: FeedEvent }) {
  const g = useGame();
  const byId = useCardCache((s) => s.byId);
  return (
    <>
      {linkify(text, e.entry.refs).map((t, i) => {
        if (t.type === 'text') return <GameText key={i} text={t.text} />;
        if (t.type === 'player') return <b key={i} style={{ color: seatColor(g.view, t.id) }}>{playerName(g.view, t.id)}</b>;
        const o = g.view.objects[t.id];
        const c = t.ref?.cardId ? byId[t.ref.cardId] : undefined;
        const d = o ? g.cardOf(o) : c ? displayFromClient(c, t.ref?.faceIndex ?? 0) : null;
        return <span key={i} className="nx-link" {...hoverProps(d)} onClick={() => o && g.onObjectClick(t.id)}>{o?.name ?? t.ref?.name ?? t.id}</span>;
      })}
    </>
  );
}

type FeedTab = 'all' | 'chat' | 'game';
const PAGE = 90;

/** Chat and game events in one place. People talk in bubbles in their seat colour; the game speaks in short plain lines. */
export function TableFeed({ lines, log, since, label, onSend, onPing, onTab, extra, extraBody }: {
  lines: (ChatLine & { seq?: number })[];
  log: LogEntry[];
  /** events after this log number happened since my last decision */
  since?: number;
  label?: string;
  onSend?(t: string): void;
  onPing?(id: string): void;
  onTab?(): void;
  extra?: ReactNode;
  extraBody?: ReactNode;
}) {
  const v = useGame().view;
  const [tab, setTab] = useState<FeedTab>('all');
  const [filter, setFilter] = useState<LogFilter>('all');
  const [shown, setShown] = useState(PAGE);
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
  const all = useMemo(() => condenseLog(tab === 'game' ? filterLog(log.filter((e) => e.kind !== 'chat'), filter, v.you) : log, (id) => playerName(v, id)), [log, v, tab, filter]);
  const evs = useMemo(() => all.slice(-shown), [all, shown]);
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
    // chat from before the oldest event on show waits behind "Show earlier events" too
    if (tab === 'all' && evs.length < all.length) while (c < lines.length && at.current[c]! < evs[0]!.entry.seq) c++;
    let marked = since == null || (evs[0]?.entry.seq ?? 0) > since;
    if (tab !== 'chat') for (const e of evs) {
      chatTo(e.entry.seq);
      if (!marked && e.entry.seq > since!) { marked = true; out.push({ t: 'since' }); }
      out.push({ t: 'ev', e });
    }
    chatTo(Infinity);
    return out;
  }, [evs, all, lines, tab, since]);
  const nLines = lines.length;
  const lastN = useRef(nLines);
  // messages that arrived while something other than the chat was on show
  const chatShown = !extraBody && tab !== 'game';
  const readN = useRef(nLines);
  if (chatShown) readN.current = nLines;
  const missed = nLines - readN.current;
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
          {(['all', 'chat', 'game'] as const).map((t) => <button key={t} type="button" aria-pressed={!extraBody && tab === t} onClick={() => { setTab(t); stick.current = true; onTab?.(); }}>{t === 'all' ? 'All' : t === 'chat' ? 'Chat' : 'Game'}{t === 'chat' && missed > 0 && <span className="nx-missed" aria-label={`${missed} new`}>{missed}</span>}</button>)}
        </div>
        {extra}
      </div>
      {!extraBody && tab === 'game' && (
        <div className="nx-filter" role="group" aria-label="Log filter">
          {(['all', 'mine', 'combat'] as const).map((m) => <button key={m} type="button" className={cx('chip', filter === m && 'chip-on')} aria-pressed={filter === m} disabled={m === 'mine' && !v.you} onClick={() => { setFilter(m); stick.current = true; }}>{m === 'all' ? 'Everything' : m === 'mine' ? 'Mine' : 'Combat'}</button>)}
        </div>
      )}
      {extraBody ? <div className="nx-extra">{extraBody}</div> : (
        <div className="nx-feed-box" ref={box} role="log" tabIndex={0} onWheel={touch} onTouchMove={touch} onPointerDown={touch} onKeyDown={touch} onScroll={(e) => { const el = e.currentTarget;
            // only the reader's own scrolling lets go of the newest line; the box resizing does not
            if (el.scrollHeight - el.scrollTop - el.clientHeight < 40) { stick.current = true; setUnread(0); } else if (Date.now() - touched.current < 800) stick.current = false; }}>
          {tab !== 'chat' && all.length > evs.length && <button type="button" className="nx-older" onClick={() => { stick.current = false; setShown((n) => n + 200); }}>Show earlier events</button>}
          {!rows.length && <p className="nx-ev">{tab === 'chat' ? 'No messages yet.' : 'Nothing to show.'}</p>}
          {rows.map((r) => r.t === 'since' ? <div key="since" className="nx-since">Since your last move</div> : r.t === 'ev' ? (
            r.e.kind === 'turn' ? <div key={'e' + r.e.entry.seq} className="nx-turn"><EventText e={r.e} /></div>
              : <div key={'e' + r.e.entry.seq} className={cx('nx-ev', 'nx-ev-' + r.e.kind)}><EventText e={r.e} /></div>
          ) : r.system ? <div key={'c' + r.lines[0]!.k} className="nx-ev"><GameText text={r.lines[0]!.text} /></div> : (
            <div key={'c' + r.lines[0]!.k} className={cx('nx-msg', pid(r.from) === v.you && 'nx-msg-me')} style={seatVar(v, pid(r.from))}>
              <b>{pid(r.from) === v.you ? 'You' : r.from}</b>
              {r.lines.map((l) => <p key={l.k}>{l.text.startsWith('/me ') ? <em>{r.from} <ChatText text={l.text.slice(4)} onPing={onPing} /></em> : <ChatText text={l.text} onPing={onPing} />}</p>)}
            </div>
          ))}
        </div>
      )}
      {unread > 0 && !extraBody && <button type="button" className="nx-unread" onClick={() => { const el = box.current; if (el) el.scrollTop = el.scrollHeight; }}>{unread} new message{unread === 1 ? '' : 's'}</button>}
      {quick && onSend && <QuickTalk onSend={(t) => { onSend(t); setQuick(false); }} />}
      <form className="nx-say" onSubmit={(e) => { e.preventDefault(); const t = text.trim(); if (t && onSend) { stick.current = true; onSend(t.slice(0, 300)); setText(''); } }}>
        <input value={text} onChange={(e) => setText(e.target.value)} maxLength={300} disabled={!onSend} placeholder={onSend ? (label === 'Spectator chat' ? 'Message the spectators' : 'Message the table') : 'Chat is off here'} aria-label={`${label ?? 'Game'} message`} title="[[Card Name]] links a card" />
        <button type="button" aria-pressed={quick} disabled={!onSend} onClick={() => setQuick(!quick)} title="Quick messages">Quick</button>
      </form>
    </section>
  );
}

// ------------------------------------------------------------------ seats ----
/** Holds a board's cards at one size (see steadySize.ts). */
function FitField({ children, dep, max, zones = false, min = 30 }: { children: ReactNode; dep: unknown; max: number; zones?: boolean; min?: number }) {
  const ref = useRef<HTMLDivElement>(null);
  const held = useRef({ screen: '', room: 0, across: 0, step: 0, chips: 0, before: 0, until: 0 });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    let retry = 0;
    const fit = () => {
      const h = held.current;
      const screen = `${window.innerWidth}x${window.innerHeight}`;
      if (h.screen !== screen) held.current = { screen, room: 0, across: 0, step: 0, chips: 0, before: 0, until: 0 };
      const st = held.current;
      // hand cards you have seen take room for good; a banner or an extra line in the header is brief, so it does not count
      const known = el.parentElement?.querySelector<HTMLElement>(':scope > .known-hand');
      const taken = known ? known.offsetHeight + 6 : 0;
      st.room = Math.max(st.room, el.clientHeight - 6 + taken);
      // boards share the row evenly; the narrowest this one has been, so a wider turn doesn't enlarge it
      st.across = st.across ? Math.min(st.across, el.offsetWidth) : el.offsetWidth;
      const room = st.room - taken;
      const width = steadyWidth(st.room, st.across, zones, Math.round(max * Math.max(1, window.innerHeight / 960)), min);
      const apply = (step: number) => {
        const w = Math.max(min, Math.round(width * SIZE_STEPS[step]!));
        el.style.setProperty('--fw', String(w));
        el.style.setProperty('--sw', `${w}px`);
        el.style.setProperty('--sh', `${Math.round(w * 1.4)}px`);
      };
      // offsets, not scroll sizes: a card that lunges or flies must not count as a fuller board
      const height = () => {
        const box = el.querySelector<HTMLElement>('.bf, .bzones');
        return box ? Math.max(0, ...[...box.children].map((c) => ((c as HTMLElement).offsetHeight ? (c as HTMLElement).offsetTop + (c as HTMLElement).offsetHeight - box.offsetTop : 0))) : 0;
      };
      // a card stands in as text, at another height, until its art loads: give the art a moment before stepping down, and take a
      // step back if the art comes later than that
      const chips = el.querySelectorAll('.tile-chip').length;
      if (chips < st.chips) st.step = Math.min(st.step, st.before);
      if (!chips || !st.chips) st.before = st.step;
      if (chips > st.chips) st.until = Date.now() + 1500;
      st.chips = chips;
      el.classList.remove('nx-tight');
      const step = nextStep(st.step, room + 1, (s) => (apply(s), height()));
      if (chips && step > st.step && Date.now() < st.until) {
        apply(st.step);
        clearTimeout(retry);
        retry = window.setTimeout(fit, st.until - Date.now() + 20);
        return;
      }
      st.step = step;
      apply(st.step);
      // when the smallest cards still don't fit, drop the zone boxes and labels to win back their space
      if (st.step === SIZE_STEPS.length - 1 && height() > room + 1) el.classList.add('nx-tight');
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    // card art arrives later and changes the height
    if (el.firstElementChild) ro.observe(el.firstElementChild);
    return () => { ro.disconnect(); clearTimeout(retry); };
  }, [dep, max, min, zones]);
  return <div className="nx-fit" ref={ref}><div>{children}</div></div>;
}

const POOL = ['W', 'U', 'B', 'R', 'G', 'C'] as const;
const ICON: Record<string, ReactNode> = {
  hand: <path d="M4 8l5-2 4 12-5 2zM11 5h6v13h-3" />, library: <path d="M6 7h11v13H6zM8 4h11v13" />,
  command: <path d="M12 4l2.400 5.200 5.600.600-4.200 3.800 1.200 5.600-5-2.900-5 2.900 1.200-5.600L4 9.800l5.600-.600z" />, zoom: <path d="M10.500 4.500a6 6 0 1 0 .01 0zM15 15l5 5M8 10.500h5M10.500 8v5" />,
  graveyard: <path d="M6 20V10a6 6 0 0 1 12 0v10zM12 9v6M9.500 11.500h5" />, exile: <path d="M12 4a8 8 0 1 0 .01 0zM8 8l8 8M16 8l-8 8" />,
};
const Ico = ({ k }: { k: string }) => <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" aria-hidden>{ICON[k]}</svg>;

/** A player's place at the table. Opponents get a two-line header and give the rest to their cards. */
export function Seat({ p, me = false }: { p: PlayerView; me?: boolean }) {
  const g = useGame();
  const v = g.view;
  const [dmg, setDmg] = useState(false);
  const [zoom, setZoom] = useState(false);
  const zoned = useSettings((s) => s.boardLayout) === 'zones';
  const z = v.zones[p.id];
  const clk = g.clockFor(p.id);
  const hl = g.playerHl[p.id];
  const active = v.activePlayer === p.id;
  const acting = v.status !== 'finished' && v.pending?.player === p.id;
  const worst = worstCommanderDamage(v, p);
  // emblems, planes and the like
  const otherCommand = (z?.command ?? []).filter((id) => v.objects[id] && !p.commanders.some((c) => c.objectId === id));
  const pool = POOL.filter((k) => p.manaPool[k] > 0);
  const isYou = g.you === p.id;
  const lifeBtn = (delta: 1 | -1) => {
    const can = g.can('life');
    const name = delta > 0 ? 'Life +1' : 'Life -1';
    return <button type="button" className="btn btn-xs" disabled={!can.ok} title={can.ok ? name : can.why} aria-label={name} onClick={(e) => { e.stopPropagation(); g.manual({ op: 'life', player: p.id, delta }); }}>{delta > 0 ? '+' : '-'}</button>;
  };
  const atk = g.attackedBy[p.id];
  const trig = contextTrigger(() => g.playerMenu(p.id), () => p.name);
  const state = p.status !== 'playing' ? (p.status === 'conceded' ? 'Conceded' : `Out${p.lossReason ? `: ${p.lossReason}` : ''}`) : acting ? (v.pending!.mine ? 'Your move' : v.pending!.kind === 'priority' ? 'Has priority' : pendingVerb(v.pending!.kind)) : null;
  const notes: PlayerMark[] = [
    ...playerMarks(p),
    ...(v.variant?.archenemy === p.id ? [{ say: 'Archenemy', id: 'archenemy' as const }] : []),
    ...(v.variant?.kind === 'planechase' && active ? [{ say: 'Planar controller', id: 'planechase' as const }] : []),
    ...(clk.connected === false ? [{ say: 'Offline' }] : []),
  ];
  const stat = (k: 'hand' | 'library' | 'graveyard' | 'exile', n: number) => {
    const label = `${k === 'hand' ? 'Cards in hand' : k.charAt(0).toUpperCase() + k.slice(1)}: ${n}`;
    return k === 'graveyard' || k === 'exile'
      ? <button key={k} type="button" className="nx-stat nx-pile" title={`${label}. Click to look through it.`} aria-label={label} onClick={(e) => { e.stopPropagation(); g.openZone(p.id, k); }}><Ico k={k} /><span className="nx-pile-name">{k === 'graveyard' ? 'Graveyard' : 'Exile'}</span> {n}</button>
      : <span key={k} className="nx-stat" title={label} aria-label={label}><Ico k={k} />{n}</span>;
  };
  const dep = `${v.version}:${g.changed.size}`;
  return (
    <section className={cx('seat nx-seat', me ? 'nx-seat-me pos-me' : cx('pos-opp', p.commanders.length > 0 && 'nx-has-oc'), active && 'nx-active', acting && 'nx-acting', p.status !== 'playing' && 'seat-out', hl && 'hl-' + hl, atk && 'nx-attacked')} data-player={p.id} style={seatVar(v, p.id)} {...trig}>
      {!me && <OppCommanders p={p} />}
      <header className="nx-id" onClick={() => g.onPlayerClick(p.id)}>
        {(me || !p.commanders.length) && <Portrait p={p} size={me ? 36 : 40} />}
        <div className="nx-id-text">
          <strong>{me && !g.readOnly ? `${p.name} (you)` : p.name}</strong>
          <span title={me ? undefined : p.commanders.map((c) => c.name).join(' & ')}>{p.commanders.map((c) => (!me && p.commanders.length > 1 ? c.name.split(',')[0] : c.name)).join(' & ')}</span>
        </div>
        <div className="nx-life">
          <LifeOrb p={p} />
          {isYou && !g.readOnly && <span className="nx-life-btns">{lifeBtn(1)}{lifeBtn(-1)}</span>}
        </div>
        <div className="nx-line">
          {stat('hand', p.handCount)}{!me && stat('library', p.libraryCount)}{!me && stat('graveyard', z?.graveyard.length ?? 0)}{!me && stat('exile', z?.exile.length ?? 0)}
          {worst !== null && <button type="button" className={cx('nx-stat', worst >= 15 && 'nx-warn', !worst && 'nx-quiet')} {...explains('commanderDamage', { note: 'This is the most taken from one commander. Click for details.' })} aria-label={`Commander damage ${worst} of 21`} onClick={(e) => { e.stopPropagation(); setDmg(true); }}><span className="nx-cmdr">Cmdr</span> {worst}/21</button>}
          {!me && otherCommand.map((id) => <button key={id} type="button" className="nx-stat nx-pile nx-hover" onClick={(e) => { e.stopPropagation(); g.openZone(p.id, 'command'); }} {...hoverProps(g.cardOf(v.objects[id]!))}>{v.objects[id]!.name}</button>)}
          {!me && <LibraryTop pid={p.id} />}
          {!me && pool.length > 0 && <span className="pool" title="Mana pool">{pool.map((k) => <span key={k} className={`pip pip-md pip-${k.toLowerCase()}`} title={`${p.manaPool[k]} ${k}`}>{p.manaPool[k]}</span>)}</span>}
          {notes.map((n) => <span key={n.say} className="nx-stat nx-note" data-mark={n.id}>{n.id ? <Explain id={n.id} note={n.note}>{n.say}</Explain> : n.say}</span>)}
          <GraveyardBadges v={v} pid={p.id} />
          {turnLine(p) && <span className="nx-stat nx-quiet nx-turnline" title="This turn so far">{turnLine(p)}</span>}
          {atk && <span className="nx-stat nx-warn">{attackedByText(atk, (id) => playerName(v, id))}</span>}
          {clk.bankMs != null && <span className={cx('nx-stat', clk.running && 'nx-run', clk.running && (clk.remainingMs ?? Infinity) < 15_000 && 'clock-low')} title="Time bank / current decision">{fmtClock(clk.running && clk.remainingMs != null ? clk.remainingMs : clk.bankMs)}</span>}
          {!isYou && <button type="button" className="nx-stat nx-quiet nx-zoom" title="Open this board at full size" aria-label={`Zoom in on ${p.name}'s board`} onClick={(e) => { e.stopPropagation(); setZoom(true); }}><Ico k="zoom" /></button>}
          {state && <span className="nx-state" title={v.pending && !v.pending.mine && acting ? symbolWords(v.pending.prompt) : undefined}>{state}</span>}
        </div>
        {me && <Piles p={p} />}
        {me && otherCommand.length > 0 && <div className="nx-cmd">{otherCommand.map((id) => <CmdSlot key={id} id={id} tax={0} />)}</div>}
      </header>
      {me && <CommandSpot p={p} />}
      {!me && <KnownHand pid={p.id} />}
      <FitField dep={dep} zones={me && zoned} max={me ? 118 : v.players.length === 2 ? 112 : 96}>{me && zoned ? <ZonedBattlefield pid={p.id} /> : <Battlefield pid={p.id} />}</FitField>
      {dmg && <CommanderDamage p={p} onClose={() => setDmg(false)} />}
      {zoom && (
        <Modal title={`${p.name}: battlefield`} onClose={() => setZoom(false)} wide>
          <div className="seat seat-zoom" style={{ ['--sw' as string]: '104px', ['--sh' as string]: '146px' }}>{zoned ? <ZonedBattlefield pid={p.id} /> : <Battlefield pid={p.id} />}</div>
        </Modal>
      )}
    </section>
  );
}
