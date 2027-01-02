// The game table
import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import type { CardView, ClockState, DecisionResponse, GameInput, GameResult, GameView, LogEntry, ManualOp, ObjectId, PlayerId, PlayerView, RatingChange } from '@commandery/shared';
import { Explain } from '../components/Explain';
import { useCardCache } from '../cards/store';
import { CardFrame, displayFromView } from '../components/CardFrame';
import { confirmDialog, type MenuItem } from '../components/Dialogs';
import { useTokens } from '../lib/data';
import { cx } from '../lib/util';
import { usePreview } from '../components/Preview';
import type { ChatLine } from '../net/stores';
import { CardTile } from './BFCard';
import { Coach, useCoach } from './Coach';
import { DecisionPanel } from './DecisionPanel';
import { StepCard, useStep } from './StepCard';
import { GameCtx, type GameCtxValue } from './ctx';
import { useInteraction } from './interaction';
import { ManualToolbar, ZoneViewer, objectMenu, playerMenu } from './ManualTools';
import { TableKit, mapTableKey, runTableKey } from './TableKit';
import { GameSummary, StatsPanel, useLifeHistory } from './Trackers';
import { PingOverlay, pingText } from './TableTalk';
import { MANUAL_WHY, opAllowed } from './manualRules';
import { planDrop } from './dropRules';
import { useToasts } from '../net/stores';
import { attackedBy as attackedByOf, buildCombatLines } from './combat';
import { advanceMark, diffViews, initMark, maxSeq, type RecapMark } from './recap';
import { CombatLines, OutBanner } from './Extras';
import { CombatSummary, StepTracker, useNow } from './Panels';
import { OppStrip, PlayerBoard } from './PlayerBoard';
import { TableMenu } from './TableMenu';
import { HandButton, HandWindow } from './HandView';
import { BIG_HAND, handChoice } from './handPick';
import { HandFan, ManaOrbs, PhaseBar, SideRail, commanderThemeVars, type DrawerTab } from './WarTable';
import { useSettings } from '../lib/settings';
import { swipeDir } from './keymap';
import { GameOver } from './GameOver';
import { TurnHerald, useTurnAlerts } from './turnCues';
import { useGameSounds } from './useGameSounds';
import { SoundButton } from '../components/SoundPicker';
import { RevealTray, SeenPanel, useSeenCards } from './Reveals';
import { TargetArrows } from './StackFx';
import { VariantPlaque, planarDieAction } from './Variant';
import { PlayFlights, useMotionOn, usePlayMotion, useReducedMotion, useRush } from './motion';
import { DiceFx } from './DiceFx';
import { ActionFx } from './ActionFx';
import { BoardMotion } from './BoardMotion';
import { HitFx } from './HitFx';
import { EffectsPanel, EffectsStrip } from './InEffect';
import { useJustNow } from './justNow';
import { NowStrip, Seat, SourceGlow, StackBar, StackLane, TableFeed, useLastCast } from './LaneTable';
import { LaneButton, useCanFold, useLaneMode, useLaneRoom, useLaneShown } from './laneFold';
import { passActions } from './helpers';
import { deckColor, usePageTone } from '../lib/deckColor';
import { identityOf, useCommanderCards } from '../lobby/visuals';
import { ReportButton, useReportTable } from './ReportCard';

export interface GameTableProps {
  view: GameView;
  clock?: ClockState | null;
  clockAt?: number;
  log: LogEntry[];
  readOnly?: boolean;
  onInput(input: GameInput): void;
  onStep?(id: number, go: 'next' | 'turn'): void;
  chatLines?: ChatLine[];
  onChat?(text: string): void;
  chatLabel?: string;
  result?: GameResult | null;
  /** Replay viewer */
  replay?: boolean;
  ratingChanges?: Record<string, RatingChange> | null;
  onRematch?(): void;
  onLeave?(): void;
  reportable?: boolean;
  header?: ReactNode;
  rated?: boolean | null;
  onLeaveOut?(): void;
  /** Guided first game */
  onFinishGuided?(): void;
  undo?: { state: { by: string; byName: string; waitingOn: string[]; waitingNames: string[]; expiresAt: number } | null; send(action: 'request' | 'allow' | 'deny' | 'cancel'): void } | null;
}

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

function useChangeFlash(view: GameView): { changed: ReadonlySet<ObjectId>; life: Record<PlayerId, number> } {
  const prev = useRef<GameView | null>(null);
  const [st, setSt] = useState<{ changed: ReadonlySet<ObjectId>; life: Record<PlayerId, number> }>({ changed: new Set(), life: {} });
  useEffect(() => {
    const d = diffViews(prev.current, view);
    prev.current = view;
    if (!d.changed.length && !Object.keys(d.life).length) return;
    const changed = d.changed.length > 25 ? new Set<ObjectId>() : new Set(d.changed);
    setSt({ changed, life: d.life });
    const t = setTimeout(() => setSt({ changed: new Set(), life: {} }), 1600);
    return () => clearTimeout(t);
  }, [view]);
  return st;
}

type PhoneTab = 'you' | 'opps' | 'log';

export function GameTable(props: GameTableProps) {
  const [handOpen, setHandOpen] = useState(false);
  const { view, clock, onInput } = props;
  const you = view.you;
  const readOnly = !!props.readOnly || you === null;
  const finished = view.status === 'finished' || !!view.result || (!!props.result && !props.replay);
  const byId = useCardCache((s) => s.byId);
  const ensureIds = useCardCache((s) => s.ensureIds);
  const tokens = useTokens().data;
  const tokenMap = useMemo(() => new Map((tokens ?? []).map((t) => [t.id, t])), [tokens]);
  const [zoneView, setZoneView] = useState<{ pid: PlayerId; zone: 'graveyard' | 'exile' | 'library' | 'command' } | null>(null);
  const [attach, setAttach] = useState<ObjectId | null>(null);
  const [panel, setPanel] = useState<DrawerTab | 'effects' | null>(null);
  const tableTheme = useSettings((st) => st.tableTheme);
  const myCommanders = useCommanderCards(view.players.find((p) => p.id === view.you)?.commanders.map((c) => c.name) ?? []);
  usePageTone(myCommanders.length ? deckColor(identityOf(myCommanders)) : null);
  const expandActive = useSettings((st) => st.expandActive);
  const [overOpen, setOverOpen] = useState(true);
  const [watching, setWatching] = useState(false);
  const now = useNow(1000);
  const seatsRef = useRef<HTMLDivElement>(null);

  const draw = (o: CardView) => displayFromView(o, o.cardId ? byId[o.cardId] : undefined, o.tokenScript ? tokenMap.get(o.tokenScript) : undefined, o.artCardId ? byId[o.artCardId] : undefined);

  const idsKey = useMemo(() => {
    const s = new Set<string>();
    for (const o of Object.values(view.objects)) for (const id of [o.cardId, o.artCardId]) if (id) s.add(id);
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
    if (!decision) return;
    coach.answered(decision, response);
    send({ type: 'respond', decisionId: decision.id, response });
  };
  const ix = useInteraction(view, decision, attachPick, respond);
  const coach = useCoach(view, ix.st, !readOnly && !finished && !props.replay);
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
  const report = useReportTable(view, props.log, !!props.reportable, !!props.replay);
  const motionAllowed = useMotionOn();
  const rush = useRush(view);
  const motionOn = motionAllowed && !rush;
  const animationsOn = useSettings((st) => st.animations);
  const reducedMotion = useReducedMotion();
  const step = useStep(view, clock?.step, !readOnly && !finished && !props.replay, props.onStep);
  const play = usePlayMotion(view, motionOn && !finished);
  const drawPending = !!decision && decision.kind === 'chooseOption' && decision.purpose === 'turnDraw';
  const lines = useMemo(() => buildCombatLines(view), [view]);
  const attackedBy = useMemo(() => attackedByOf(lines), [lines]);
  const mark = useRef<RecapMark | null>(null);
  const logMax = maxSeq(props.log);
  const mineId = !readOnly && view.pending?.mine ? view.pending.decision.id : null;
  useTurnAlerts(view, finished ? null : mineId, readOnly);
  const myClock = you && clock?.running === you && clock.deadlineTs && !props.replay ? Math.ceil((clock.deadlineTs - (props.clockAt ? Math.max(now, props.clockAt) : now)) / 1000) : null;
  useGameSounds(view, { moving: motionOn, dice: animationsOn, rush, finished, secondsLeft: myClock });
  const seen = useSeenCards(view);
  const lastCast = useLastCast(view);
  const justNow = useJustNow(view);
  const laneMode = useLaneMode();
  const canFold = useCanFold();
  const setSetting = useSettings((s) => s.set);
  const [peek, setPeek] = useState(false);
  useEffect(() => { setPeek(false); setPanel(null); }, [laneMode]);
  const laneShown = useLaneShown(!!decision || !!step.shown || !!view.stack.length || !!view.resolving || !!lastCast || peek || !!panel || (coach.on && !coach.hidden));
  useLaneRoom(seatsRef, !phone && laneMode === 'column');
  const folded = !phone && laneMode !== 'open' && !peek && !panel;
  const foldFeed = () => { if (laneMode === 'open') setSetting({ lane: 'chat' }); setPeek(false); setPanel(null); };
  const unfoldFeed = () => (laneMode === 'chat' ? setSetting({ lane: 'open' }) : setPeek(true));
  const lifeHistory = useLifeHistory(view);
  const [localPing, setLocalPing] = useState<{ id: ObjectId; n: number } | null>(null);
  mark.current = mark.current ? advanceMark(mark.current, mineId, logMax) : initMark(logMax);
  const shownBase = mark.current.shownBase;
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
    report,
    you,
    readOnly,
    finished,
    hl: ix.hl,
    playerHl: ix.playerHl,
    tags: ix.tags,
    paying: ix.paying,
    cardOf: (o: CardView) => draw(o),
    onObjectClick: ix.onObjectClick,
    onPlayerClick: ix.onPlayerClick,
    objectMenu: (o): MenuItem[] => {
      const base: MenuItem[] = readOnly ? [{ header: true, label: o.name ?? 'Card' }] : objectMenu(mctx, o);
      const point: MenuItem[] = props.onChat && o.name && !readOnly ? [{ label: 'Point at this card (everyone sees it)', onClick: () => props.onChat?.(pingText(o.name!, o.id)) }] : [];
      const inspect: MenuItem = { label: 'Inspect card', onClick: () => usePreview.getState().pin(draw(o)) };
      const wrong: MenuItem[] = report ? [{ label: 'Report this card', onClick: () => report({ name: o.name ?? 'Face-down card', cardId: o.cardId, objectId: o.id }) }] : [];
      return [base[0]!, inspect, ...wrong, ...point, ...base.slice(1)];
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
    lifeDelta: motionOn && !finished ? {} : flash.life,
    attackedBy,
    drawPending,
    drawNow: () => drawPending && respond({ kind: 'options', ids: ['draw'] }),
    dropCard: (id, to) => {
      const plan = planDrop({ view, obj: view.objects[id], to, decision, readOnly, menuOpen: ix.hl[id] === 'selected' });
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
  const oppShare = (p: PlayerView) => (p.status !== 'playing' ? 0.6 : expandActive && p.id === view.activePlayer ? 1.4 : 1);
  const oppColumns = opps.map((p) => `minmax(0, ${oppShare(p)}fr)`).join(' ') || undefined;
  const hand = you ? (view.zones[you]?.hand ?? []).filter((id) => view.objects[id]) : [];
  const stillPlaying = !readOnly && !finished && me.status === 'playing';
  const pend = view.pending;
  const controlling = you && pend && pend.mine && pend.decision.player !== you ? players.find((p) => p.id === pend.decision.player) : undefined;
  const controlledHand = controlling ? (view.zones[controlling.id]?.hand ?? []).filter((id) => view.objects[id]) : [];

  const out = !readOnly && !finished && me.status !== 'playing';
  const outBanner = out && (
    <OutBanner me={me} watching={watching} onWatch={() => setWatching(true)} onLeave={() => (props.onLeaveOut ?? props.onLeave)?.()} />
  );
  const concede = async () => {
    if (await confirmDialog('Concede the game?', 'You will leave the game and lose.')) send({ type: 'concede' });
  };

  const shownHand = controlling ? controlledHand : hand;
  const handAsk = handChoice(decision, shownHand);
  const canOpenHand = !!you && shownHand.length >= BIG_HAND;
  const openHand = () => setHandOpen(true);
  const handBtn = canOpenHand && <HandButton n={shownHand.length} open={handOpen} theirs={controlling?.name} asks={(handAsk?.max ?? 0) > 1} onClick={openHand} />;
  const handWindow = you && <HandWindow open={handOpen && shownHand.length > 0} ids={shownHand} owner={controlling?.name} ix={ix} respond={respond} onClose={() => setHandOpen(false)} />;
  const handBar = you && (
    <div className="hand-bar" aria-label="Your hand">
      {hand.length === 0 && <span className="muted small">Your hand is empty</span>}
      {hand.map((id) => (
        <CardTile key={id} id={id} size="md" extraClass="hand-card" />
      ))}
    </div>
  );
  const attachBanner = attach && (
    <div className="banner banner-info">
      Click the permanent to attach {view.objects[attach]?.name ?? 'the card'} to (Esc to cancel).
    </div>
  );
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
  const coachBox = <Coach c={coach} view={view} tab={phone ? ptab : undefined} onFinish={props.onFinishGuided} />;
  const menu = <TableMenu pace={clock?.pace} coach={coach.on ? coach : undefined} canPlay={!readOnly} onConcede={stillPlaying ? concede : null} onLeave={props.onLeave ?? null} />;
  const replayBar = props.replay && props.header;
  const topButtons = (
    <div className="row gap">
      {!props.replay && props.header}
      {rated != null && (rated || !phone) && (
        <span className={cx('badge', rated ? 'badge-rated' : 'badge-casual')}>
          <Explain id={rated ? 'rated' : 'casual'} note={rated ? 'Table tools are limited in this game.' : 'All table tools are available in this game.'}>{rated ? 'Rated' : 'Casual'}</Explain>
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
      {!phone && <ReportButton />}
      <SoundButton />
      {!phone && <LaneButton />}
      {menu}
    </div>
  );
  const passes = decision?.kind === 'priority' ? passActions(decision.actions) : null;
  const letAll = passes?.group;
  const stack = <StackLane last={lastCast} letAll={letAll?.type === 'pass' ? { count: letAll.count ?? 0, go: () => respond({ kind: 'action', actionId: letAll.id }) } : null} />;
  const inEffect = <EffectsStrip open={panel === 'effects'} onOpen={() => setPanel(panel === 'effects' ? null : 'effects')} />;
  const dieAct = decision?.kind === 'priority' ? planarDieAction(decision.actions) : undefined;
  const plaque = view.variant && <VariantPlaque view={view} cardOf={ctx.cardOf} die={dieAct} onRoll={dieAct && decision ? () => respond({ kind: 'action', actionId: dieAct.id }) : undefined} />;
  const feed = (
    <TableFeed
      lines={props.chatLines ?? []}
      log={props.log}
      since={readOnly ? undefined : shownBase}
      label={props.chatLabel}
      onSend={props.onChat}
      onPing={(id) => setLocalPing({ id, n: Date.now() })}
      onTab={() => { if (panel && laneMode !== 'open') unfoldFeed(); setPanel(null); }}
      folded={folded}
      onFold={!phone && canFold ? foldFeed : undefined}
      onUnfold={unfoldFeed}
      extra={<SideRail open={panel === 'effects' ? null : panel} onOpen={setPanel} seenCount={seen.length} player={!readOnly && !!you} />}
      extraBody={panel === 'effects' ? <EffectsPanel /> : panel === 'seen' ? <SeenPanel seen={seen} /> : panel === 'stats' ? <StatsPanel v={view} history={lifeHistory} /> : panel === 'tools' ? phone ? <ManualToolbar /> : <TableKit /> : undefined}
    />
  );
  const ask = <DecisionPanel view={view} ix={ix} respond={respond} openHand={canOpenHand ? openHand : undefined} />;
  const choices = step.shown ? <StepCard step={step.shown.step} going={step.shown.going} log={props.log} go={step.go} /> : ask;
  const overlays = (
    <>
      {zoneView && <ZoneViewer pid={zoneView.pid} zone={zoneView.zone} onClose={() => setZoneView(null)} />}
      {!finished && <TurnHerald view={view} readOnly={readOnly} />}
      {!finished && <RevealTray />}
      {!finished && <TargetArrows />}
      <ActionFx view={view} on={motionOn && !finished} cardOf={ctx.cardOf} render={(o) => <CardFrame d={ctx.cardOf(o)} size="md" />} />
      <BoardMotion view={view} on={motionOn && !finished} render={(o) => <CardFrame d={ctx.cardOf(o)} size="sm" />} />
      <HitFx view={view} on={motionOn && !finished} />
      <DiceFx view={view} on={animationsOn && !finished} calm={reducedMotion} />
      {!phone && <PingOverlay lines={props.chatLines ?? []} localPing={localPing} />}
      <PlayFlights
        moves={play.moves}
        render={(id, name) => {
          const o = id ? view.objects[id] : undefined;
          return o ? <CardFrame d={ctx.cardOf(o)} size="sm" /> : <span className="play-flight-name">{name}</span>;
        }}
      />
      {finished && overOpen && (
        <GameOver view={view} result={props.result ?? view.result ?? null} changes={props.ratingChanges ?? null} onClose={() => setOverOpen(false)} onRematch={props.onRematch} onLeave={props.onLeave} spectator={readOnly} replayId={props.replay ? undefined : view.gameId}>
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
      ['log', 'Stack/Log', view.stack.length + (view.resolving ? 1 : 0) ? String(view.stack.length + (view.resolving ? 1 : 0)) : null],
    ];
    return (
      <GameCtx.Provider value={ctx}>
        <div className={cx('table-root', 'table-phone', landscape && 'table-landscape', attach && 'picking-attach', motionOn && 'wt-motion', decision && 'my-move', step.settling && 'step-settling', 'nx-phone')}>
          <div className="ph-head">
            <div className="ph-bar">
              <StepTracker view={view} small />
              {topButtons}
            </div>
            {replayBar}
            <nav className="ph-tabs" role="tablist">
              {tabs.map(([k, label, badge]) => (
                <button key={k} role="tab" aria-selected={ptab === k} data-coach={k === 'log' ? undefined : k} className={cx('ph-tab', ptab === k && 'ph-tab-on')} onClick={() => setPtab(k)}>
                  {label}
                  {badge && <span className="ph-badge">{badge}</span>}
                </button>
              ))}
            </nav>
            {ptab !== 'log' && <StackBar last={lastCast} news={justNow} onOpen={() => setPtab('log')} />}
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
            {ptab === 'you' && (
              <>
                {opps.length > 0 && <OppStrip opps={opps} />}
                <PlayerBoard key={me.id} p={me} pos="me" />
              </>
            )}
            {ptab === 'opps' && opps.map((p) => <PlayerBoard key={p.id} p={p} pos="opp" summary={!view.guided} />)}
            {ptab === 'log' && <div className="ph-side">{stack}{inEffect}<CombatSummary view={view} />{plaque}{feed}</div>}
          </div>
          <div className="ph-dock">
            {coachBox}
            {choices}
            {handBtn}
            {handBar}
            {handWindow}
          </div>
          {overlays}
        </div>
      </GameCtx.Provider>
    );
  }

  return (
    <GameCtx.Provider value={ctx}>
      <div className={cx('table-root', 'wt', 'nx', motionOn && 'wt-motion', attach && 'picking-attach', decision && 'my-move', step.settling && 'step-settling', laneMode !== 'open' && `nx-fold-${laneMode}`, laneShown && 'nx-lane-in', folded && 'nx-feed-folded')} data-wt-theme={tableTheme} data-opps={opps.length} style={tableTheme === 'commander' ? (commanderThemeVars(view) as CSSProperties) : undefined}>
        <div className="nx-topbar wt-top">
          <PhaseBar view={view} />
          {topButtons}
          {replayBar}
        </div>
        <div className="nx-boards wt-board seats" ref={seatsRef}>
          <CombatLines lines={lines} container={seatsRef} version={view.version} />
          {(attachBanner || undoBanner || outBanner || endedBanner) && (
            <div className="nx-banners">
              {attachBanner}
              {undoBanner}
              {outBanner}
              {endedBanner}
            </div>
          )}
          <div className="nx-opps" style={{ ['--n' as string]: Math.max(1, opps.length), gridTemplateColumns: oppColumns }}>
            {opps.map((p) => (
              <Seat key={p.id} p={p} />
            ))}
          </div>
          <NowStrip last={lastCast} news={justNow} />
          <Seat key={me.id} p={me} me />
        </div>
        <div className="nx-hand">
          <ManaOrbs p={controlling ?? (you ? me : undefined)} />
          {controlling ? (
            <div className="nx-controlled" aria-label={`${controlling.name}'s hand`}>
              <span className="wt-label">You control {controlling.name}: their hand</span>
              <HandFan ids={controlledHand} />
            </div>
          ) : you ? <HandFan ids={hand} /> : <div className="wt-hand" />}
          {handBtn}
        </div>
        {handWindow}
        <aside className="nx-lane" aria-label="Stack, chat and your choices">
          {stack}
          {inEffect}
          <CombatSummary view={view} />
          {plaque}
          {feed}
          {coachBox}
          <div className="wt-dock dock">
            {choices}
          </div>
        </aside>
        <SourceGlow />
        {overlays}
      </div>
    </GameCtx.Provider>
  );
}
