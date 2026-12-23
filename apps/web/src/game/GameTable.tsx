// The game table: seats, stack, step tracker, hand, decision panel, log/chat, manual tools. Used live, for spectating, replay and the dev harness.
import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import type { CardView, ClockState, DecisionResponse, GameInput, GameResult, GameView, LogEntry, ManualOp, ObjectId, PlayerId } from '@commandery/shared';
import { useCardCache } from '../cards/store';
import { CardFrame, displayFromView } from '../components/CardFrame';
import { confirmDialog, type MenuItem } from '../components/Dialogs';
import { useTokens } from '../lib/data';
import { cx } from '../lib/util';
import { usePreview } from '../components/Preview';
import type { ChatLine } from '../net/stores';
import { CardTile } from './BFCard';
import { DecisionPanel } from './DecisionPanel';
import { GameCtx, type GameCtxValue } from './ctx';
import { useInteraction } from './interaction';
import { ManualToolbar, ZoneViewer, objectMenu, playerMenu } from './ManualTools';
import { TableKit, mapTableKey, runTableKey } from './TableKit';
import { GameSummary, StatsPanel, useLifeHistory } from './Trackers';
import { TalkOverlay, pingText } from './TableTalk';
import { MANUAL_WHY, opAllowed } from './manualRules';
import { planDrop } from './dropRules';
import { useToasts } from '../net/stores';
import { attackedBy as attackedByOf, buildCombatLines, seatFlows } from './combat';
import { advanceMark, buildRecap, diffViews, initMark, maxSeq, type RecapMark } from './recap';
import { CombatArrows, EventTicker, OutBanner } from './Extras';
import { ChatPanel, CombatSummary, LogPanel, StackPanel, StepTracker, useNow } from './Panels';
import { OppStrip, PlayerBoard } from './PlayerBoard';
import { TableMenu } from './TableMenu';
import { HandFan, ManaOrbs, Mat, PhaseBar, SideRail, commanderThemeVars, type DrawerTab } from './WarTable';
import { useSettings } from '../lib/settings';
import { swipeDir } from './keymap';
import { GameOver } from './GameOver';
import { TurnHerald, useTurnAlerts } from './turnCues';
import { RevealTray, SeenPanel, useSeenCards } from './Reveals';
import { CastSpotlight, TargetArrows } from './StackFx';
import { VariantPlaque, planarDieAction } from './Variant';
import { LeaveGhosts, PlayFlights, useMotionOn, usePlayMotion } from './motion';
import { HitFx } from './HitFx';
import { NowStrip, Seat, SourceGlow, StackBar, StackLane, TableFeed } from './NextTable';

export interface GameTableProps {
  view: GameView;
  /** 'next' = the proposed layout with a fixed stack / feed / controls lane; 'next-center' keeps its stack mid-table. */
  layout?: 'classic' | 'next' | 'next-center';
  clock?: ClockState | null;
  clockAt?: number;
  log: LogEntry[];
  readOnly?: boolean;
  onInput(input: GameInput): void;
  chatLines?: ChatLine[];
  onChat?(text: string): void;
  chatLabel?: string;
  result?: GameResult | null;
  /** Replay viewer: `result` belongs to the last frame only, so it does not mark every frame as finished. */
  replay?: boolean;
  ratingChanges?: Record<string, { before: number; after: number }> | null;
  onRematch?(): void;
  onLeave?(): void;
  header?: ReactNode;
  /** true = rated table, false = casual, null / undefined = unknown. */
  rated?: boolean | null;
  /** After I conceded or was eliminated: leave the table and go back to the lobby. */
  onLeaveOut?(): void;
  /** Undo requests (unrated games): the request waiting for answers, and how to ask / answer. */
  undo?: { state: { by: string; byName: string; waitingOn: string[]; waitingNames: string[]; expiresAt: number } | null; send(action: 'request' | 'allow' | 'deny' | 'cancel'): void } | null;
}

/** True on phones (narrow or very short landscape screens): the table switches to tabs + a bottom sheet. */
export function useIsPhone(): boolean {
  const q = '(max-width: 760px), (max-height: 520px)';
  const [v, setV] = useState(() => typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia(q).matches);
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const m = window.matchMedia(q);
    const h = () => setV(m.matches);
    h();
    m.addEventListener('change', h);
    return () => m.removeEventListener('change', h);
  }, []);
  return v;
}

/** Landscape orientation (only meaningful together with useIsPhone). */
export function useIsLandscape(): boolean {
  const q = '(orientation: landscape)';
  const [v, setV] = useState(() => typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia(q).matches);
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const m = window.matchMedia(q);
    const h = () => setV(m.matches);
    h();
    m.addEventListener('change', h);
    return () => m.removeEventListener('change', h);
  }, []);
  return v;
}

/** Changed permanents / life deltas of the latest view, held for a moment so the eye can find them. */
function useChangeFlash(view: GameView): { changed: ReadonlySet<ObjectId>; life: Record<PlayerId, number> } {
  const prev = useRef<GameView | null>(null);
  const [st, setSt] = useState<{ changed: ReadonlySet<ObjectId>; life: Record<PlayerId, number> }>({ changed: new Set(), life: {} });
  useEffect(() => {
    const d = diffViews(prev.current, view);
    prev.current = view;
    if (!d.changed.length && !Object.keys(d.life).length) return;
    // a big rebuild (many objects at once, e.g. the opening hands) is not worth highlighting
    const changed = d.changed.length > 25 ? new Set<ObjectId>() : new Set(d.changed);
    setSt({ changed, life: d.life });
    const t = setTimeout(() => setSt({ changed: new Set(), life: {} }), 1600);
    return () => clearTimeout(t);
  }, [view]);
  return st;
}

type PhoneTab = 'you' | 'opps' | 'log';

export function GameTable(props: GameTableProps) {
  const { view, clock, onInput } = props;
  const you = view.you;
  const readOnly = !!props.readOnly || you === null;
  // The server's gameOver (props.result) is authoritative even when the last view still says 'running' (e.g. everyone left).
  const finished = view.status === 'finished' || !!view.result || (!!props.result && !props.replay);
  const byId = useCardCache((s) => s.byId);
  const ensureIds = useCardCache((s) => s.ensureIds);
  const tokens = useTokens().data;
  const tokenMap = useMemo(() => new Map((tokens ?? []).map((t) => [t.id, t])), [tokens]);
  const [zoneView, setZoneView] = useState<{ pid: PlayerId; zone: 'graveyard' | 'exile' | 'library' | 'command' } | null>(null);
  const [attach, setAttach] = useState<ObjectId | null>(null);
  const [tab, setTab] = useState<'log' | 'chat' | 'seen'>('log');
  const [drawer, setDrawerState] = useState<DrawerTab | null>(() => {
    if (typeof window === 'undefined') return null;
    const saved = window.localStorage?.getItem('wt-drawer');
    if (saved === 'none') return null;
    if (saved === 'log' || saved === 'chat' || saved === 'seen' || saved === 'stats' || saved === 'tools') return saved;
    return window.innerWidth >= 1700 ? 'log' : null;
  });
  const tableTheme = useSettings((st) => st.tableTheme);
  const expandActive = useSettings((st) => st.expandActive);
  const setDrawer = (t: DrawerTab | null) => {
    setDrawerState(t);
    try {
      window.localStorage?.setItem('wt-drawer', t ?? 'none');
    } catch {
      /* private mode */
    }
  };
  const [overOpen, setOverOpen] = useState(true);
  const [watching, setWatching] = useState(false);
  const now = useNow(1000);
  const seatsRef = useRef<HTMLDivElement>(null);

  // make sure card data is loaded for everything on the table
  const idsKey = useMemo(() => {
    const s = new Set<string>();
    for (const o of Object.values(view.objects)) if (o.cardId) s.add(o.cardId);
    for (const e of props.log.slice(-60)) for (const r of Object.values(e.refs ?? {})) if (r.cardId) s.add(r.cardId);
    for (const it of view.stack) if (it.cardId) s.add(it.cardId);
    return [...s].sort().join('|');
  }, [view.objects, view.stack, props.log]);
  useEffect(() => {
    if (idsKey) void ensureIds(idsKey.split('|'));
  }, [idsKey, ensureIds]);

  const send = (input: GameInput) => onInput(input);
  const pending = view.pending;
  const decision = !readOnly && !finished && pending && pending.mine ? pending.decision : null;
  const manualAllowed = !readOnly && !!decision && ((decision.kind === 'priority' && decision.manualAllowed) || decision.kind === 'manualResolve');
  const resolving = !!decision && decision.kind === 'manualResolve';
  const rated = props.rated ?? null;
  const can = (op: ManualOp['op']) => opAllowed({ manualAllowed, rated: rated === true, resolving }, op);
  const manual = (op: ManualOp) => can(op.op).ok && send({ type: 'manual', op });

  const attachPick = attach
    ? {
        card: attach,
        done: (to: ObjectId) => {
          manual({ op: 'attach', card: attach, to });
          setAttach(null);
        },
      }
    : null;
  const respond = (response: DecisionResponse) => {
    if (decision) send({ type: 'respond', decisionId: decision.id, response });
  };
  const ix = useInteraction(view, decision, attachPick, respond);
  const phone = useIsPhone();
  const landscape = useIsLandscape();
  useEffect(() => {
    document.body.classList.add('in-game');
    return () => document.body.classList.remove('in-game');
  }, []);
  useEffect(() => {
    if (!phone) return;
    document.body.classList.add('phone-table');
    return () => document.body.classList.remove('phone-table');
  }, [phone]);
  const flash = useChangeFlash(view);
  const motionOn = useMotionOn();
  const play = usePlayMotion(view, motionOn && !finished);
  const drawPending = !!decision && decision.kind === 'chooseOption' && decision.purpose === 'turnDraw';
  const lines = useMemo(() => buildCombatLines(view), [view]);
  const flows = useMemo(() => seatFlows(lines), [lines]);
  const attackedBy = useMemo(() => attackedByOf(lines), [lines]);
  // what happened since my last decision (ticker)
  const mark = useRef<RecapMark | null>(null);
  const logMax = maxSeq(props.log);
  const mineId = !readOnly && view.pending?.mine ? view.pending.decision.id : null;
  useTurnAlerts(view, finished ? null : mineId, readOnly);
  const seen = useSeenCards(view);
  const lifeHistory = useLifeHistory(view);
  const [localPing, setLocalPing] = useState<{ id: ObjectId; n: number } | null>(null);
  mark.current = mark.current ? advanceMark(mark.current, mineId, logMax) : initMark(logMax);
  const shownBase = mark.current.shownBase;
  const recap = useMemo(() => (readOnly ? [] : buildRecap(props.log, shownBase, (id) => view.players.find((p) => p.id === id)?.name ?? id, you)), [props.log, shownBase, readOnly, view.players, you]);
  const [ptab, setPtab] = useState<PhoneTab>('you');
  const swipe = useRef<{ x: number; y: number } | null>(null);

  useEffect(() => {
    if (!attach) return;
    const h = (e: KeyboardEvent) => e.key === 'Escape' && setAttach(null);
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [attach]);

  const mctx = { view, you, allowed: manualAllowed, why: MANUAL_WHY, can, op: manual, startAttach: (c: ObjectId) => setAttach(c) };

  const ctx: GameCtxValue = {
    view,
    you,
    readOnly,
    finished,
    hl: ix.hl,
    playerHl: ix.playerHl,
    tags: ix.tags,
    cardOf: (o: CardView) => displayFromView(o, o.cardId ? byId[o.cardId] : undefined, o.tokenScript ? tokenMap.get(o.tokenScript) : undefined),
    onObjectClick: ix.onObjectClick,
    onPlayerClick: ix.onPlayerClick,
    objectMenu: (o): MenuItem[] => {
      const base: MenuItem[] = readOnly ? [{ header: true, label: o.name ?? 'Card' }] : objectMenu(mctx, o);
      const point: MenuItem[] = props.onChat && o.name && !readOnly ? [{ label: 'Point at this card (everyone sees it)', onClick: () => props.onChat?.(pingText(o.name!, o.id)) }] : [];
      const inspect: MenuItem = { label: 'Inspect card', onClick: () => usePreview.getState().pin(displayFromView(o, o.cardId ? byId[o.cardId] : undefined, o.tokenScript ? tokenMap.get(o.tokenScript) : undefined)) };
      return [base[0]!, inspect, ...point, ...base.slice(1)];
    },
    playerMenu: (pid): MenuItem[] => (readOnly ? [] : playerMenu(mctx, pid)),
    openZone: (pid, zone) => setZoneView({ pid, zone }),
    manualAllowed,
    manualWhy: MANUAL_WHY,
    manual,
    can,
    rated,
    resolving,
    changed: flash.changed,
    // with animations on, hits (HitFx) show life and damage changes as beats; the small pops are for animations off
    lifeDelta: motionOn && !finished ? {} : flash.life,
    attackedBy,
    drawPending,
    drawNow: () => drawPending && respond({ kind: 'options', ids: ['draw'] }),
    dropCard: (id, to) => {
      // see dropRules.ts: hand -> battlefield is "play it" (never a free move); other drags are confirmed manual moves
      const plan = planDrop({ obj: view.objects[id], to, decision, readOnly, menuOpen: ix.hl[id] === 'selected' });
      switch (plan.kind) {
        case 'action':
          return respond({ kind: 'action', actionId: plan.actionId });
        case 'click':
          return ix.onObjectClick(id);
        case 'refuse':
          return void useToasts.getState().push(plan.why);
        case 'manual': {
          if (!can(plan.op.op).ok) return void useToasts.getState().push(can(plan.op.op).why ?? MANUAL_WHY);
          if (!plan.confirm) return void manual(plan.op);
          const op = plan.op;
          void confirmDialog(plan.confirm.title, plan.confirm.body).then((ok) => ok && manual(op));
          return;
        }
        default:
          return;
      }
    },
    entered: play.entered,
    landscape,
    clockFor: (pid) => {
      const running = clock?.running === pid;
      const base = props.clockAt ?? now;
      return {
        bankMs: clock?.bankMs[pid],
        running,
        remainingMs: running && clock?.deadlineTs ? Math.max(0, clock.deadlineTs - (props.clockAt ? Math.max(now, base) : now)) : null,
        connected: clock?.connected[pid],
      };
    },
    pickMode: attach ? { kind: 'attach', card: attach } : null,
    phone,
  };

  const ctxRef = useRef(ctx);
  ctxRef.current = ctx;
  useEffect(() => {
    if (phone) return;
    const h = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      const typing = !!t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable);
      const k = mapTableKey(e, typing);
      if (k && runTableKey(k, ctxRef.current)) e.preventDefault();
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [phone]);

  const players = view.players;
  const youIdx = Math.max(0, players.findIndex((p) => p.id === you));
  const ordered = [...players.slice(youIdx), ...players.slice(0, youIdx)];
  const me = ordered[0]!;
  const opps = ordered.slice(1);
  // the opponent whose turn it is gets a wider column (and bigger cards via .wt-mat-active in .wt-opps-grow)
  const activeOpp = opps.findIndex((p) => p.id === view.activePlayer && p.status === 'playing');
  const growActive = expandActive && activeOpp >= 0;
  const oppColumns = growActive && opps.length > 1 ? opps.map((_, i) => (i === activeOpp ? 'minmax(0, 2fr)' : 'minmax(0, 1fr)')).join(' ') : undefined;
  const hand = you ? (view.zones[you]?.hand ?? []).filter((id) => view.objects[id]) : [];
  const stillPlaying = !readOnly && !finished && me.status === 'playing';

  const out = !readOnly && !finished && me.status !== 'playing';
  const outBanner = out && (
    <OutBanner me={me} watching={watching} onWatch={() => setWatching(true)} onLeave={() => (props.onLeaveOut ?? props.onLeave)?.()} />
  );
  const concede = async () => {
    if (await confirmDialog('Concede the game?', 'You will leave the game and lose.')) send({ type: 'concede' });
  };

  const handBar = you && (
    <div className="hand-bar" aria-label="Your hand">
      {hand.length === 0 && <span className="muted small">Your hand is empty</span>}
      {hand.map((id) => (
        <CardTile key={id} id={id} size="md" extraClass="hand-card" />
      ))}
    </div>
  );
  const waitingOnOthers = !!view.pending && !view.pending.mine;
  const ticker = !readOnly && !finished && recap.length > 0 ? <EventTicker items={recap} waiting={waitingOnOthers} compact={phone} /> : null;
  const attachBanner = attach && (
    <div className="banner banner-info">
      Click the permanent to attach {view.objects[attach]?.name ?? 'the card'} to (Esc to cancel).
    </div>
  );
  useEffect(() => {
    // the feed's own tabs close whatever side panel was open
    const h = () => setDrawer(null);
    window.addEventListener('nx-feed', h);
    return () => window.removeEventListener('nx-feed', h);
  });
  const u = props.undo?.state;
  const undoBanner = u && !finished && (
    <div className="banner banner-warn undo-banner" role="status">
      {u.by === you ? (
        <>
          <span>
            <strong>Undo requested.</strong> Waiting for {u.waitingNames.join(', ')} to allow it.
          </span>
          <button className="btn btn-sm" onClick={() => props.undo!.send('cancel')}>
            Withdraw
          </button>
        </>
      ) : (
        <>
          <span>
            <strong>{u.byName}</strong> asks to take back their last action. The game rewinds to just before it.
          </span>
          {you && u.waitingOn.includes(you) ? (
            <span className="row gap">
              <button className="btn btn-sm btn-primary" onClick={() => props.undo!.send('allow')}>
                Allow
              </button>
              <button className="btn btn-sm" onClick={() => props.undo!.send('deny')}>
                Deny
              </button>
            </span>
          ) : (
            <span className="muted small">Waiting for {u.waitingNames.join(', ')}</span>
          )}
        </>
      )}
    </div>
  );
  const endedBanner = finished && !overOpen && (
    <div className="banner banner-info" role="status">
      <span><strong>Game over.</strong> {props.result?.abandoned ? 'The game ended without a result.' : 'This table is read-only now.'}</span>
      <span className="row gap">
        <button className="btn btn-sm" onClick={() => setOverOpen(true)}>Show result</button>
        {props.onLeave && <button className="btn btn-sm btn-primary" onClick={props.onLeave}>Back to lobby</button>}
      </span>
    </div>
  );
  const menu = <TableMenu canPlay={!readOnly} onConcede={stillPlaying ? concede : null} onLeave={props.onLeave ?? null} />;
  const topButtons = (
    <div className="row gap">
      {props.header}
      {rated != null && (
        <span className={cx('badge', rated ? 'badge-rated' : 'badge-casual')} title={rated ? 'Rated game: counts for the ladder. Table tools are limited.' : 'Casual game: not rated. All table tools are available.'}>
          {rated ? 'Rated' : 'Casual'}
        </span>
      )}
      {stillPlaying && props.undo && rated === false && !props.undo.state && (
        <button className="btn btn-sm" onClick={() => props.undo!.send('request')} title="Ask the table to take back your last action (a choice, a pass or a table tool). Everyone else has to allow it.">
          Undo
        </button>
      )}
      {stillPlaying && !phone && (
        <button className="btn btn-sm btn-danger" onClick={concede}>
          Concede
        </button>
      )}
      {readOnly && !props.header && <span className="badge">Spectating</span>}
      {props.onLeave && !phone && (
        <button className="btn btn-sm" onClick={props.onLeave}>
          Leave
        </button>
      )}
      {menu}
    </div>
  );
  const sidebar = (
    <>
      <div className="side-mid">
        <StackPanel view={view} />
        <CombatSummary view={view} />
      </div>
      <ManualToolbar />
      <div className="tabs">
        <button className={cx('tab', tab === 'log' && 'tab-on')} onClick={() => setTab('log')}>
          Log
        </button>
        <button className={cx('tab', tab === 'chat' && 'tab-on')} onClick={() => setTab('chat')}>
          {props.chatLabel ?? 'Chat'}
          {props.chatLines?.length ? ` (${props.chatLines.length})` : ''}
        </button>
        {!readOnly && (
          <button className={cx('tab', tab === 'seen' && 'tab-on')} onClick={() => setTab('seen')}>
            Seen{seen.length ? ` (${seen.length})` : ''}
          </button>
        )}
      </div>
      {tab === 'seen' ? <SeenPanel seen={seen} /> : tab === 'log' ? <LogPanel view={view} log={props.log} /> : <ChatPanel lines={props.chatLines ?? []} onSend={(t) => props.onChat?.(t)} disabled={!props.onChat} label={`${props.chatLabel ?? 'Game'} message`} quick={!!props.onChat} onPing={(id) => setLocalPing({ id, n: Date.now() })} />}
    </>
  );
  const next = props.layout === 'next' || props.layout === 'next-center';
  const overlays = (
    <>
      {zoneView && <ZoneViewer pid={zoneView.pid} zone={zoneView.zone} onClose={() => setZoneView(null)} />}
      {!finished && <TurnHerald view={view} readOnly={readOnly} />}
      {!finished && <RevealTray />}
      {!finished && <TargetArrows />}
      {!finished && !next && <CastSpotlight />}
      <LeaveGhosts view={view} on={motionOn && !finished} />
      <HitFx view={view} on={motionOn && !finished} />
      {!phone && <TalkOverlay lines={props.chatLines ?? []} view={view} localPing={localPing} />}
      <PlayFlights
        moves={play.moves}
        render={(id, name) => {
          const o = id ? view.objects[id] : undefined;
          return o ? <CardFrame d={ctx.cardOf(o)} size="sm" /> : <span className="play-flight-name">{name}</span>;
        }}
      />
      {finished && overOpen && (
        <GameOver view={view} result={props.result ?? view.result ?? null} changes={props.ratingChanges ?? null} onClose={() => setOverOpen(false)} onRematch={props.onRematch} onLeave={props.onLeave} spectator={readOnly} replayHref={props.replay ? undefined : `/replay/${view.gameId}`}>
          <GameSummary v={view} log={props.log} history={lifeHistory} />
        </GameOver>
      )}
    </>
  );

  if (phone) {
    const attacking = opps.some((o) => (view.zones[o.id]?.battlefield ?? []).some((id) => view.objects[id]?.attacking));
    const tabs: [PhoneTab, string, string | null][] = [
      ['you', 'You', null],
      ['opps', `Opps (${opps.length})`, attacking ? '!' : null],
      ['log', 'Stack/Log', view.stack.length ? String(view.stack.length) : null],
    ];
    return (
      <GameCtx.Provider value={ctx}>
        <div className={cx('table-root', 'table-phone', landscape && 'table-landscape', attach && 'picking-attach', motionOn && 'wt-motion', decision && 'my-move', next && 'nx-phone')}>
          <div className="ph-head">
            <div className="ph-bar">
              <StepTracker view={view} />
              {topButtons}
            </div>
            <nav className="ph-tabs" role="tablist">
              {tabs.map(([k, label, badge]) => (
                <button key={k} role="tab" aria-selected={ptab === k} className={cx('ph-tab', ptab === k && 'ph-tab-on')} onClick={() => setPtab(k)}>
                  {label}
                  {badge && <span className="ph-badge">{badge}</span>}
                </button>
              ))}
            </nav>
            {next && ptab !== 'log' && <StackBar onOpen={() => setPtab('log')} />}
          </div>
          <div
            className="ph-content"
            onTouchStart={(e) => {
              const t = e.touches[0];
              swipe.current = t ? { x: t.clientX, y: t.clientY } : null;
            }}
            onTouchEnd={(e) => {
              const t = e.changedTouches[0];
              const s0 = swipe.current;
              swipe.current = null;
              if (!t || !s0) return;
              const dir = swipeDir(t.clientX - s0.x, t.clientY - s0.y);
              if (!dir) return;
              const order: PhoneTab[] = ['you', 'opps', 'log'];
              const i = order.indexOf(ptab) - dir;
              if (i >= 0 && i < order.length) setPtab(order[i]!);
            }}
          >
            {attachBanner}
          {undoBanner}
            {outBanner}
            {endedBanner}
            {ptab === 'you' && !next && ticker}
            {ptab === 'you' && (
              <>
                {opps.length > 0 && <OppStrip opps={opps} />}
                <PlayerBoard key={me.id} p={me} pos="me" />
              </>
            )}
            {ptab === 'opps' && opps.map((p) => <PlayerBoard key={p.id} p={p} pos="opp" summary />)}
            {ptab === 'log' && <div className="ph-side">{next ? <><StackLane /><TableFeed lines={props.chatLines ?? []} log={props.log} onSend={props.onChat} /></> : sidebar}</div>}
          </div>
          <div className="ph-dock">
            <DecisionPanel view={view} ix={ix} respond={respond} />
            {handBar}
          </div>
          {overlays}
        </div>
      </GameCtx.Provider>
    );
  }

  if (next) {
    const center = props.layout === 'next-center';
    const extraTab = drawer === 'seen' || drawer === 'stats' || drawer === 'tools' ? drawer : null;
    return (
      <GameCtx.Provider value={ctx}>
        <div className={cx('table-root', 'wt', 'nx', center && 'nx-center', motionOn && 'wt-motion', attach && 'picking-attach', decision && 'my-move')} data-wt-theme={tableTheme} data-opps={opps.length} style={tableTheme === 'commander' ? (commanderThemeVars(view) as CSSProperties) : undefined}>
          <div className="nx-topbar wt-top">
            <PhaseBar view={view} />
            {topButtons}
          </div>
          <div className={cx('nx-boards', 'wt-board', 'seats')} ref={seatsRef}>
            <CombatArrows flows={flows} container={seatsRef} nameOf={(id) => view.players.find((p) => p.id === id)?.name ?? id} version={view.version} />
            {(attachBanner || undoBanner || outBanner || endedBanner) && <div className="nx-banners">{attachBanner}{undoBanner}{outBanner}{endedBanner}</div>}
            <div className="nx-opps" style={{ ['--n' as string]: Math.max(1, opps.length) }}>{opps.map((p) => <Seat key={p.id} p={p} />)}</div>
            <NowStrip />
            {center && <StackLane strip />}
            <Seat key={me.id} p={me} me />
          </div>
          <div className="nx-hand">
            <ManaOrbs p={you ? me : undefined} />
            {you ? <HandFan ids={hand} /> : <div className="wt-hand" />}
          </div>
          <aside className="nx-lane">
            {!center && <StackLane />}
            {view.variant && <VariantPlaque view={view} cardOf={ctx.cardOf} />}
            <TableFeed
              lines={props.chatLines ?? []}
              log={props.log}
              onSend={props.onChat}
              onPing={(id) => setLocalPing({ id, n: Date.now() })}
              extra={!readOnly && you ? <SideRail only={['seen', 'stats', 'tools']} open={extraTab} onOpen={setDrawer} chatCount={0} seenCount={seen.length} showTools /> : undefined}
              extraBody={extraTab === 'seen' ? <SeenPanel seen={seen} /> : extraTab === 'stats' ? <StatsPanel v={view} history={lifeHistory} /> : extraTab === 'tools' ? <TableKit /> : undefined}
            />
            <div className="wt-dock dock"><DecisionPanel view={view} ix={ix} respond={respond} /></div>
          </aside>
          <SourceGlow />
          {overlays}
        </div>
      </GameCtx.Provider>
    );
  }

  const drawerBody =
    drawer === 'log' ? (
      <LogPanel view={view} log={props.log} />
    ) : drawer === 'chat' ? (
      <ChatPanel lines={props.chatLines ?? []} onSend={(t) => props.onChat?.(t)} disabled={!props.onChat} label={`${props.chatLabel ?? 'Game'} message`} quick={!!props.onChat} onPing={(id) => setLocalPing({ id, n: Date.now() })} />
    ) : drawer === 'seen' ? (
      <SeenPanel seen={seen} />
    ) : drawer === 'stats' ? (
      <StatsPanel v={view} history={lifeHistory} />
    ) : drawer === 'tools' ? (
      <TableKit />
    ) : null;
  const showTools = !readOnly && !!you;
  const hasCenter = view.stack.length > 0 || !!view.combat?.attackers.length || !!ticker || !!view.variant;
  const dieAct = decision?.kind === 'priority' ? planarDieAction(decision.actions) : undefined;
  return (
    <GameCtx.Provider value={ctx}>
      <div className={cx('table-root', 'wt', attach && 'picking-attach', drawer && 'wt-drawer-open', motionOn && 'wt-motion', decision && 'my-move', !decision && !finished && view.pending && 'their-move')} data-wt-theme={tableTheme} style={tableTheme === 'commander' ? (commanderThemeVars(view) as CSSProperties) : undefined}>
        <div className="wt-main">
          <div className="wt-top">
            <PhaseBar view={view} />
            {topButtons}
          </div>
          {attachBanner}
          {undoBanner}
          {outBanner}
          {endedBanner}
          <div className={cx('wt-board', 'seats', 'seats-' + players.length)} ref={seatsRef}>
            <CombatArrows flows={flows} container={seatsRef} nameOf={(id) => view.players.find((p) => p.id === id)?.name ?? id} version={view.version} />
            {opps.length > 0 && (
              <div className={cx('wt-opps', growActive && 'wt-opps-grow')} style={{ ['--n' as string]: opps.length, gridTemplateColumns: oppColumns }}>
                {opps.map((p) => (
                  <Mat key={p.id} p={p} />
                ))}
              </div>
            )}
            {hasCenter && (
              <div className="wt-center">
                <div className="wt-feed">{ticker}</div>
                <div className="wt-stack">{view.stack.length > 0 && <StackPanel view={view} />}</div>
                <div className="wt-combat">
                  {view.variant && <VariantPlaque view={view} cardOf={ctx.cardOf} die={dieAct} onRoll={dieAct && decision ? () => respond({ kind: 'action', actionId: dieAct.id }) : undefined} />}
                  <CombatSummary view={view} />
                </div>
              </div>
            )}
            <Mat key={me.id} p={me} me />
          </div>
          <div className="wt-bottom">
            <ManaOrbs p={you ? me : undefined} />
            {you ? <HandFan ids={hand} /> : <div className="wt-hand" />}
            <div className="wt-dock dock">
              <DecisionPanel view={view} ix={ix} respond={respond} />
            </div>
          </div>
        </div>
        <SideRail open={drawer} onOpen={setDrawer} chatCount={props.chatLines?.length ?? 0} seenCount={seen.length} showTools={showTools} />
        {drawer && (
          <aside className="wt-drawer" aria-label={drawer === 'log' ? 'Game log' : drawer === 'chat' ? 'Chat' : drawer === 'seen' ? 'Cards you have seen' : drawer === 'stats' ? 'Game stats' : 'Table tools'}>
            <div className="wt-drawer-head">
              <strong>{drawer === 'log' ? 'Game log' : drawer === 'chat' ? (props.chatLabel ?? 'Chat') : drawer === 'seen' ? 'Seen this game' : drawer === 'stats' ? 'Game stats' : 'Table tools'}</strong>
              <button className="btn btn-sm" onClick={() => setDrawer(null)} aria-label="Close panel">
                Close
              </button>
            </div>
            {drawerBody}
          </aside>
        )}
        {overlays}
      </div>
    </GameCtx.Provider>
  );
}
