// The coach's box at the table
import { useEffect, useMemo, useRef, useState } from 'react';
import type { Decision, DecisionResponse, GameView } from '@commandery/shared';
import { GameText } from '../components/ManaCost';
import { loadJSON, saveJSON } from '../lib/storage';
import { cx } from '../lib/util';
import { LESSONS, coachTip, lessonsIn, onPhone, type CoachTip, type LessonId } from './coachTips';
import type { IxState } from './interaction';

const KEY = 'commandery.coach.v1';
interface Saved { gameId: string; learned: LessonId[]; seen: string[]; hidden: boolean; done: boolean }

const fresh = (gameId: string): Saved => ({ gameId, learned: [], seen: [], hidden: false, done: false });
function load(gameId: string): Saved {
  const s = loadJSON<Partial<Saved> | null>(KEY, null);
  return s?.gameId === gameId && Array.isArray(s.learned) && Array.isArray(s.seen) ? { ...fresh(gameId), ...s } : fresh(gameId);
}

export interface CoachState {
  on: boolean;
  tip: CoachTip | null;
  saved: Saved;
  /** All lessons done, not yet answered */
  finish: boolean;
  hidden: boolean;
  setHidden(v: boolean): void;
  keepPlaying(): void;
  answered(d: Decision, r: DecisionResponse): void;
}

export function useCoach(view: GameView, st: IxState, playing: boolean): CoachState {
  const on = !!view.guided && playing;
  const [saved, setSaved] = useState(() => load(view.gameId));
  const put = (f: (s: Saved) => Partial<Saved>) =>
    setSaved((s) => {
      const next = { ...s, ...f(s) };
      saveJSON(KEY, next);
      return next;
    });
  const now = useMemo(() => (on ? coachTip(view, st) : null), [on, view, st]);
  // between two of your own choices the last tip stays
  const last = useRef<CoachTip | null>(null);
  const tip = now ?? last.current;
  useEffect(() => {
    const before = last.current;
    if (!now) return;
    last.current = now;
    if (before && before.id !== now.id) put((s) => (s.seen.includes(before.id) ? {} : { seen: [...s.seen, before.id] }));
  }, [now]);
  const d = view.pending?.mine ? view.pending.decision : null;
  return {
    on,
    tip: now ? now : tip && { ...tip, now: '', cards: undefined, press: undefined },
    saved,
    finish: on && !saved.done && saved.learned.length === LESSONS.length && d?.kind === 'priority' && !view.stack.length && view.activePlayer === view.you,
    hidden: saved.hidden,
    setHidden: (hidden) => put(() => ({ hidden })),
    keepPlaying: () => put(() => ({ done: true })),
    answered: (dec, r) => {
      if (!on) return;
      const got = lessonsIn(view, dec, r);
      if (got.length) put((s) => ({ learned: [...new Set([...s.learned, ...got])] }));
    },
  };
}

const safe = (id: string) => /^[\w:.-]+$/.test(id);

function Glow({ tip }: { tip: CoachTip }) {
  const at = [
    ...(tip.press ? [`[data-coach="${tip.press}"]`] : (tip.cards ?? []).filter(safe).flatMap((id) => [`.table-root .tile[data-id="${id}"]`, `.table-root .tile[data-members~="${id}"]`, `[data-coach-card="${id}"]`])),
  ];
  if (!at.length) return null;
  return <style>{`${at.join(',')}{outline:3px solid var(--coach);outline-offset:3px;animation:coach-glow 1.6s ease-in-out infinite}`}</style>;
}

export function Coach({ c, view, tab, onFinish }: { c: CoachState; view: GameView; /** phone */ tab?: 'you' | 'opps' | 'log'; onFinish?(): void }) {
  const [open, setOpen] = useState<string | null>(null);
  const tip = c.tip && tab ? onPhone(c.tip, view, tab) : c.tip;
  const card = c.on && !c.hidden && !c.finish && tab && !tip?.press ? tip?.cards?.[0] : undefined;
  useEffect(() => {
    if (card && safe(card)) document.querySelector(`.table-phone .tile[data-id="${card}"]`)?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [card, tab]);
  if (!c.on || c.hidden) return null;
  const n = c.saved.learned.length;
  if (c.finish)
    return (
      <section className="coach coach-done" aria-label="Coach">
        <strong className="coach-title">You know the basics</strong>
        <ul className="coach-list">
          {LESSONS.map(([id, label]) => <li key={id}>{label}</li>)}
        </ul>
        <p>Play on and win this one, or stop here and try a deck of your own.</p>
        <div className="row gap wrap">
          <button type="button" className="btn btn-primary" onClick={c.keepPlaying}>Keep playing</button>
          {onFinish && <button type="button" className="btn" onClick={onFinish}>Finish here</button>}
        </div>
      </section>
    );
  if (!tip) return null;
  const first = !c.saved.seen.includes(tip.id);
  const showWhy = first || open === tip.id;
  return (
    <section className="coach" aria-label="Coach">
      <Glow tip={tip} />
      <div className="coach-head">
        <strong className="coach-title">{tip.title}</strong>
        {!c.saved.done && <span className="coach-count" title={LESSONS.map(([id, label]) => `${c.saved.learned.includes(id) ? '✓' : '○'} ${label}`).join('\n')}>{n} of {LESSONS.length} learned</span>}
        <button type="button" className="btn btn-xs" onClick={() => c.setHidden(true)} title="You can bring the coach back in the table menu">Hide</button>
      </div>
      {showWhy && <p className="coach-why"><GameText text={tip.why} /></p>}
      <p className={cx('coach-now', !tip.now && 'coach-wait')} aria-live="polite">
        <GameText text={tip.now || 'One moment...'} />
        {!first && <button type="button" className="btn-link coach-more" aria-expanded={showWhy} onClick={() => setOpen(showWhy ? null : tip.id)}>{showWhy ? 'Less' : 'Why?'}</button>}
      </p>
    </section>
  );
}
