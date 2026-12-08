import { Fragment, useEffect, useRef, useState } from 'react';
import type { GameView, LogEntry, StackItemView, TargetRef } from '@commandery/shared';
import { displayFromClient, type CardDisplay } from '../components/CardFrame';
import { hoverProps } from '../components/Preview';
import { RichText } from '../components/ManaCost';
import { useCardCache } from '../cards/store';
import { cx } from '../lib/util';
import { useGame } from './ctx';
import { STEP_LABELS, STEP_ORDER, playerName } from './helpers';
import { linkify } from './log';
import { classifyLog, filterLog, friendlyLog, groupLogByTurn, type LogFilter } from './logview';
import { useSettings } from '../lib/settings';
import type { ChatLine } from '../net/stores';
import { useStackHover } from './StackFx';
import { addStopName } from './AutoToggles';
import { ChatText, QuickTalk } from './TableTalk';

export function useNow(ms = 500): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(t);
  }, [ms]);
  return now;
}

export function StepTracker({ view }: { view: GameView }) {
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
  return (
    <div className="steps" aria-label="Turn tracker">
      <div className="steps-info">
        {mulligan ? (
          <span className="badge badge-warn">Mulligans</span>
        ) : (
          <>
            <span className="badge">Turn {view.turn}</span>
            {view.you && <span className="badge" title="How many turns you have taken this game">You: {view.players.find((p) => p.id === view.you)?.turnsTaken ?? 0} turns</span>}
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
          <span key={s} className={cx('step', view.step === s && 'step-on', stopSet.has(s) && 'step-stop')} title={`${STEP_LABELS[s]}${stopSet.has(s) ? ' (you stop here)' : ''}`}>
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

export function StackPanel({ view }: { view: GameView }) {
  const g = useGame();
  const byId = useCardCache((s) => s.byId);
  const items = [...view.stack].reverse();
  const preview = (it: StackItemView): CardDisplay | null => {
    const o = (it.sourceId && view.objects[it.sourceId]) || view.objects[it.id];
    if (o) return g.cardOf(o);
    const c = it.cardId ? byId[it.cardId] : undefined;
    return c ? displayFromClient(c) : { key: 'st' + it.id, name: it.name, oracle: it.text, colors: [], faceIndex: 0 };
  };
  return (
    <div className="panel stack-panel">
      <div className="panel-title">Stack {items.length ? `(${items.length})` : ''}</div>
      {items.length === 0 ? (
        <div className="muted small">Stack is empty</div>
      ) : (
        <ol className="stack-list">
          {items.map((it, i) => {
            const hl = g.hl[it.id];
            return (
              <li
                key={it.id}
                className={cx('stack-item', i === 0 && 'stack-top', hl && 'hl-' + hl, it.targets.length > 0 && 'has-targets')}
                data-stack-id={it.id}
                data-stack-source={it.sourceId}
                data-stack-name={it.name}
                onClick={() => g.onObjectClick(it.id)}
                {...hoverProps(preview(it))}
                onPointerEnter={() => useStackHover.getState().set(it.id)}
                onPointerLeave={() => useStackHover.getState().set(null)}
              >
                <div className="stack-head">
                  <span className={`badge kind-${it.kind}`}>{it.kind === 'spell' ? 'Spell' : it.kind === 'activated' ? 'Ability' : 'Trigger'}</span>
                  <strong>{it.name}</strong>
                  <span className="muted small">{playerName(view, it.controller)}</span>
                  {i === 0 && <span className="stack-next">resolves next</span>}
                  {it.isCopy && <span className="badge">copy</span>}
                  {it.manual && <span className="badge badge-warn" title="The engine cannot automate this; its controller will resolve it manually">manual</span>}
                </div>
                <div className="stack-text small" title={it.text}>
                  <RichText text={it.text} />
                </div>
                <div className="stack-meta small">
                  {it.x != null && <span className="badge">X={it.x}</span>}
                  {it.kicked ? <span className="badge">kicked{it.kicked > 1 ? ` x${it.kicked}` : ''}</span> : null}
                  {it.alt && <span className="badge">{it.alt}</span>}
                  {it.castFrom && it.castFrom !== 'hand' && <span className="badge">from {it.castFrom}</span>}
                  {it.modes?.map((m, k) => (
                    <span key={k} className="badge">
                      {m}
                    </span>
                  ))}
                  {it.targets.length > 0 && <span className="muted">→ {it.targets.map((t) => refName(view, t)).join(', ')}</span>}
                  {view.you && it.kind === 'triggered' && (
                    <button type="button" className="stack-tool" title={`Don't stop for ${it.name} triggers again this session (undo in Settings)`} onClick={(e) => { e.stopPropagation(); const st = useSettings.getState(); st.set({ stops: addStopName(st.stops, 'autoYield', it.name) }); }}>
                      Always yield
                    </button>
                  )}
                  {view.you && it.kind === 'spell' && it.controller !== view.you && (
                    <button type="button" className="stack-tool" title={`Always stop when an opponent casts ${it.name}`} onClick={(e) => { e.stopPropagation(); const st = useSettings.getState(); st.set({ stops: addStopName(st.stops, 'watchFor', it.name) }); }}>
                      Watch this card
                    </button>
                  )}
                </div>
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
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

function ObjLink({ id, lref, view }: { id: string; lref?: import('@commandery/shared').LogRef; view: GameView }) {
  const g = useGame();
  const byId = useCardCache((s) => s.byId);
  const o = view.objects[id];
  const card = lref?.cardId ? byId[lref.cardId] : undefined;
  const d: CardDisplay | null = o ? g.cardOf(o) : card ? displayFromClient(card, lref?.faceIndex ?? 0) : lref ? { key: 'lr' + id, name: lref.name, colors: [], faceIndex: 0 } : null;
  return (
    <span className="log-obj" {...hoverProps(d)} onClick={() => o && g.onObjectClick(id)}>
      {o?.name ?? lref?.name ?? id}
    </span>
  );
}

export function LogLine({ e, view }: { e: LogEntry; view: GameView }) {
  const toks = linkify(e.text, e.refs);
  const cls = classifyLog(e.text);
  return (
    <div className={cx('log-line', `log-${e.kind}`, cls !== 'other' && `log-c-${cls}`, /^Auto: /.test(e.text) && 'log-auto')}>
      {toks.map((t, i) =>
        t.type === 'text' ? (
          <Fragment key={i}>{friendlyLog(t.text)}</Fragment>
        ) : t.type === 'player' ? (
          <strong key={i} className="log-player">
            {playerName(view, t.id)}
          </strong>
        ) : (
          <ObjLink key={i} id={t.id} lref={t.ref} view={view} />
        ),
      )}
    </div>
  );
}

export function LogPanel({ view, log }: { view: GameView; log: LogEntry[] }) {
  const box = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const [mode, setMode] = useState<LogFilter>('all');
  const nameOf = (id: string) => playerName(view, id);
  const entries = filterLog(log.filter((e) => e.kind !== 'chat'), mode, view.you);
  const groups = groupLogByTurn(entries, nameOf);
  useEffect(() => {
    const el = box.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [log.length, mode]);
  return (
    <div className="log-wrap">
      <div className="log-filter" role="group" aria-label="Log filter">
        {(['all', 'mine', 'combat'] as const).map((m) => (
          <button key={m} className={cx('chip', mode === m && 'chip-on')} onClick={() => setMode(m)} disabled={m === 'mine' && !view.you}>
            {m === 'all' ? 'All' : m === 'mine' ? 'Mine' : 'Combat'}
          </button>
        ))}
      </div>
      <div
        className="log-box"
        ref={box}
        onScroll={(e) => {
          const el = e.currentTarget;
          stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
        }}
      >
        {groups.map((g) => (
          <div key={`${g.turn}-${g.entries[0]?.seq ?? ''}`} className="log-group">
            <div className="log-turn-head">{g.turn === 0 ? 'Setup' : `Turn ${g.turn}`}{g.who ? ` · ${g.who}` : ''}</div>
            {g.entries.map((e) => (
              <LogLine key={e.seq} e={e} view={view} />
            ))}
          </div>
        ))}
        {!groups.length && <div className="muted small">Nothing to show.</div>}
      </div>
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
