import { useEffect, useRef, useState } from 'react';
import type { GameView, TargetRef } from '@commandery/shared';
import { Explain, explains } from '../components/Explain';
import { STOP_NOTE, stepTerm } from '../lib/glossary';
import { cx, plural } from '../lib/util';
import { STEP_LABELS, STEP_ORDER, playerName } from './helpers';
import { useSettings } from '../lib/settings';
import type { ChatLine } from '../net/stores';
import { ChatText, QuickTalk } from './TableTalk';

export function useNow(ms = 500): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(t);
  }, [ms]);
  return now;
}

/** `small` is the phone's: whose turn it is, and one quiet line under it. */
export function StepTracker({ view, small }: { view: GameView; small?: boolean }) {
  const stops = useSettings((st) => st.stops);
  const pv = view.players.find((p) => p.id === view.activePlayer);
  const pend = view.pending;
  // who the game is waiting on right now (never a stale priority holder; never me, I get a badge instead)
  const waitOn = pend && !pend.mine && pend.player !== view.activePlayer ? view.players.find((p) => p.id === pend.player) : null;
  const kind = view.pending?.mine ? view.pending.decision.kind : null;
  const declaring = kind === 'declareAttackers' || kind === 'declareBlockers';
  const mulligan = view.status === 'mulligan' || view.turn === 0;
  const myTurn = view.you != null && view.activePlayer === view.you;
  const stopSet = new Set<string>(view.you ? (myTurn ? stops.myTurn : stops.opponentsTurn) : []);
  if (small) {
    const on = !mulligan && view.status !== 'finished' ? view.step : null;
    return (
      <div className="steps steps-small" aria-label="Turn tracker">
        <strong className="steps-who">{mulligan ? 'Opening hands' : myTurn ? 'Your turn' : `${pv?.name ?? view.activePlayer}'s turn`}</strong>
        <div className="steps-line">
          {!mulligan && <span>Turn {view.turn}</span>}
          {on && (
            <span className={cx('step step-on', stopSet.has(on) && 'step-stop')} {...explains(stepTerm(on), { tap: true, note: stopSet.has(on) ? STOP_NOTE : undefined })}>
              {STEP_LABELS[on]}
            </span>
          )}
          {!mulligan && view.dayNight && <span data-mark={view.dayNight}><Explain id={view.dayNight}>{view.dayNight === 'day' ? 'Day' : 'Night'}</Explain></span>}
          {!declaring && !mulligan && view.status !== 'finished' && waitOn && <span className="steps-wait">waiting for {waitOn.name}</span>}
        </div>
      </div>
    );
  }
  return (
    <div className="steps" aria-label="Turn tracker">
      <div className="steps-info">
        {mulligan ? (
          <span className="badge badge-warn">Mulligans</span>
        ) : (
          <>
            <span className="badge">Turn {view.turn}</span>
            {view.dayNight && <span className="badge" data-mark={view.dayNight}><Explain id={view.dayNight}>{view.dayNight === 'day' ? 'Day' : 'Night'}</Explain></span>}
            {view.you && <span className="badge" title="How many turns you have taken this game">You: {plural(view.players.find((p) => p.id === view.you)?.turnsTaken ?? 0, 'turn')}</span>}
            <span>
              <strong>{pv?.name ?? view.activePlayer}</strong>'s turn
            </span>
          </>
        )}
        {!declaring && !mulligan && view.status !== 'finished' && (waitOn ? (
          <span className="muted" title="The game is waiting for this player">
            waiting for <strong>{waitOn.name}</strong>
          </span>
        ) : view.pending?.mine ? (
          <span className="badge badge-active" title="The game is waiting for you">your decision</span>
        ) : null)}
      </div>
      <div className="steps-row">
        {STEP_ORDER.filter((s) => s !== 'cleanup' && s !== 'untap').map((s) => (
          <span key={s} className={cx('step', view.step === s && 'step-on', stopSet.has(s) && 'step-stop')} {...explains(stepTerm(s), { tap: true, note: stopSet.has(s) ? STOP_NOTE : undefined })}>
            {STEP_LABELS[s]}
          </span>
        ))}
      </div>
    </div>
  );
}

function refName(view: GameView, r: TargetRef): string {
  return r.kind === 'player' ? playerName(view, r.id) : (view.objects[r.id]?.name ?? view.stack.find((s) => s.id === r.id)?.name ?? r.id);
}

export function CombatSummary({ view }: { view: GameView }) {
  if (!view.combat || !view.combat.attackers.length) return null;
  return (
    <div className="panel combat-panel">
      <div className="panel-title">Combat</div>
      <ul className="combat-list small">
        {view.combat.attackers.map((a) => (
          <li key={a.id}>
            <strong>{view.objects[a.id]?.name ?? a.id}</strong> → {refName(view, a.target)}
            {a.blockedBy.length ? (
              <span className="muted">
                {' '}
                blocked by {a.blockedBy.map((b) => view.objects[b]?.name ?? b).join(', ')}
              </span>
            ) : (
              <span className="muted"> (unblocked)</span>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

export function ChatPanel({ lines, onSend, disabled, placeholder, label, quick, onPing }: { lines: ChatLine[]; onSend(text: string): void; disabled?: boolean; placeholder?: string; label?: string; quick?: boolean; onPing?(id: string): void }) {
  const [text, setText] = useState('');
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = box.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [lines.length]);
  return (
    <div className="chat">
      <div className="log-box" ref={box}>
        {lines.map((l, i) => (
          <div key={i} className={cx('chat-line', l.system && 'chat-system')}>
            {l.system ? null : l.text.startsWith('/me ') ? (
              <em className="chat-emote">
                * {l.from} <ChatText text={l.text.slice(4)} onPing={onPing} />
              </em>
            ) : (
              <strong className="chat-from">{l.from}: </strong>
            )}
            {l.system ? l.text : !l.text.startsWith('/me ') ? <ChatText text={l.text} onPing={onPing} /> : null}
          </div>
        ))}
        {!lines.length && <div className="muted small">No messages yet.</div>}
      </div>
      {quick && <QuickTalk onSend={onSend} disabled={disabled} />}
      <form
        className="chat-form"
        onSubmit={(e) => {
          e.preventDefault();
          const t = text.trim();
          if (!t) return;
          onSend(t.slice(0, 300));
          setText('');
        }}
      >
        <input className="input" value={text} onChange={(e) => setText(e.target.value)} placeholder={placeholder ?? (quick ? 'Say something... ([[Card Name]] links a card)' : 'Say something...')} maxLength={300} disabled={disabled} aria-label={label ?? placeholder ?? 'Chat message'} />
      </form>
    </div>
  );
}
