// Step by step: what just happened, and Next
import { useEffect, useMemo, useRef, useState } from 'react';
import { turnOwners, type BotStep, type GameView, type LogEntry } from '@commandery/shared';
import { useCardCache } from '../cards/store';
import { CardFrame, displayFromClient, type CardDisplay } from '../components/CardFrame';
import { RichText } from '../components/ManaCost';
import { hoverProps, usePreview } from '../components/Preview';
import { useSettings } from '../lib/settings';
import { cx } from '../lib/util';
import { useToasts } from '../net/stores';
import { useGame } from './ctx';
import { Keys, stepGuard } from './DecisionPanel';
import { playerName } from './helpers';
import { newsBetween, newsText } from './justNow';
import { EventText } from './LaneTable';
import { condenseLog, type FeedEvent } from './stackGroups';

const GOING_MS = 1500;
const SETTLE_MS = 600;
const DOUBLE_MS = 350;
const LINES = 5;

/** The step to show. After Next it stays, greyed, until something new comes */
export function useStep(view: GameView, step: BotStep | undefined, on: boolean, send?: (id: number, go: 'next' | 'turn') => void) {
  const [sent, setSent] = useState<BotStep | null>(null);
  const sentAt = useRef(0);
  const playing = on && view.status === 'playing';
  const waiting = playing && !view.pending?.mine;
  const live = (waiting || (playing && step && step.turn !== view.turn)) && step && step.player === view.you && step.id !== sent?.id ? step : null;
  const shown = live ?? (waiting ? sent : null);
  useEffect(() => {
    if (!sent) return;
    const t = setTimeout(() => setSent(null), GOING_MS);
    return () => clearTimeout(t);
  }, [sent]);
  useEffect(() => { if (sent && (live || !waiting)) setSent(null); }, [sent, live, waiting]);
  const [settling, setSettling] = useState(false);
  const was = useRef(false);
  const showing = !!shown;
  useEffect(() => {
    if (showing) { was.current = true; stepGuard.until = Infinity; return () => { stepGuard.until = Date.now() + SETTLE_MS; }; }
    if (!was.current) return;
    was.current = false;
    setSettling(true);
    const t = setTimeout(() => setSettling(false), SETTLE_MS);
    return () => { clearTimeout(t); setSettling(false); };
  }, [showing]);
  return {
    shown: shown ? { step: shown, going: !live } : null,
    settling,
    go: (how: 'next' | 'turn') => {
      if (!live || (how === 'next' && Date.now() - sentAt.current < DOUBLE_MS)) return;
      sentAt.current = Date.now();
      setSent(live);
      send?.(live.id, how);
    },
  };
}

export function stepEvents(v: GameView, log: LogEntry[], since: number): FeedEvent[] {
  const whose = turnOwners(log);
  const start = log.find((e) => /^Turn 1:/.test(e.text))?.seq ?? 0;
  const mine = (e: LogEntry) => (e.kind === 'action' && e.player ? e.player === v.you : e.turn !== v.turn && whose.get(e.turn) === v.you);
  return condenseLog(log.filter((e) => e.seq > Math.max(since, start) && e.kind !== 'private' && !mine(e)), (id) => playerName(v, id)).filter((e) => e.kind !== 'turn');
}

/** Combat in short: who took how much */
function say(v: GameView, e: FeedEvent): string | null {
  const hits = newsBetween({ ...v, log: [e.entry] }, e.entry.seq - 1).find((x) => x.key === 'combat');
  return hits && Object.values(hits.n).some(Boolean) ? newsText(v, hits).rest : null;
}

/** The card a step is about */
function useMainCard(events: FeedEvent[]): { d: CardDisplay; rules: boolean } | null {
  const g = useGame();
  const byId = useCardCache((s) => s.byId);
  const e = events.filter((x) => x.kind === 'cast').at(-1) ?? events.find((x) => /\[\[o\d+\]\]/.test(x.text));
  const id = e && /\[\[(o\d+)\]\]/.exec(e.text)?.[1];
  if (!e || !id) return null;
  const ref = e.entry.refs?.[id];
  const o = g.view.objects[id];
  const c = ref?.cardId ? byId[ref.cardId] : undefined;
  const d = o ? g.cardOf(o) : c ? displayFromClient(c, ref?.faceIndex ?? 0) : null;
  return d && { d, rules: / (?:plays|casts) /.test(e.text) && (g.phone || !g.view.stack.length) };
}

export function StepCard({ step, going, log, go }: { step: BotStep; going: boolean; log: LogEntry[]; go(how: 'next' | 'turn'): void }) {
  const g = useGame();
  const v = g.view;
  const held = useRef<{ id: number; events: FeedEvent[] } | null>(null);
  const fresh = useMemo(() => stepEvents(v, log, step.since), [v, log, step.since]);
  if (!going || held.current?.id !== step.id) held.current = { id: step.id, events: fresh };
  const events = held.current.events;
  const main = useMainCard(events);
  const shown = events.slice(-LINES);
  const next = () => go('next');
  const off = () => {
    useSettings.getState().set({ botPace: 'normal' });
    useToasts.getState().push('Step by step is off. You can change the bot speed in the table menu.', 'info');
  };
  const owner = turnOwners(log).get(step.turn) ?? v.activePlayer;
  const turn = owner === v.you ? 'Your turn' : `${playerName(v, owner)}'s turn`;
  return (
    <div className={cx('decision decision-step', going && 'step-going')} role="region" aria-label="Step by step">
      <Keys step onPrimary={next} />
      <div className="step-head"><strong className="decision-title">{turn}</strong><button type="button" className="btn-link small" onClick={off}>Turn off step by step</button></div>
      <div className="step-body">
        {main && (
          <button type="button" className="decision-src step-card" title="Click to inspect" onClick={() => usePreview.getState().pin(main.d)} {...hoverProps(main.d)}>
            <CardFrame d={main.d} size="xs" />
          </button>
        )}
        <div className="step-says" role="status" aria-live="polite">
          {events.length > shown.length && <p className="small muted">{events.length - shown.length} earlier in the log</p>}
          {shown.map((e) => <p key={e.entry.seq} className={cx('step-line', e.kind === 'cast' && 'step-main')}>{say(v, e) ?? <EventText e={e} />}</p>)}
          {!shown.length && <p className="step-line">Something happened. The log has the details.</p>}
          {main?.rules && main.d.oracle && !main.d.oracle.startsWith('(') && <div className="step-rules small muted"><RichText text={main.d.oracle} size="in" /></div>}
        </div>
      </div>
      <div className="step-btns">
        {step.turn === v.turn && <button type="button" className="btn" disabled={going} title="The bots play the rest of this turn without stopping. You are still asked when you can act." onClick={() => go('turn')}>Play out turn</button>}
        <button type="button" className="btn btn-primary btn-hero" aria-disabled={going} onClick={next}>Next <kbd className="kbd">Space</kbd></button>
      </div>
    </div>
  );
}
