// A very large hand, opened in a window: every card at a readable size, with search, sort and type filters. When the game
// asks for many discards (end step, or a spell), you can pick the cards to keep instead and the rest are discarded.
import { useContext, useEffect, useMemo, useRef, useState } from 'react';
import { pickMissing, pickProblem, pickTotal, type DecisionResponse, type ObjectId } from '@commandery/shared';
import { GameText } from '../components/ManaCost';
import { Modal } from '../components/Modal';
import { usePreview } from '../components/Preview';
import { cx } from '../lib/util';
import { useToasts } from '../net/stores';
import { CardTile } from './BFCard';
import { GameCtx, useGame } from './ctx';
import { CardPicker, Keys } from './DecisionPanel';
import { fewerClicksToKeep, handChoice, keepView, type HandMode } from './handPick';
import type { Interaction } from './interaction';

/** The small button beside the hand. Lit while the game wants several cards from it. */
export function HandButton({ n, open, theirs, asks, onClick }: { n: number; open: boolean; /** a player you control */ theirs?: string; asks: boolean; onClick(): void }) {
  return (
    <button type="button" className={cx('hv-btn', asks && 'hv-btn-hot')} aria-expanded={open} aria-haspopup="dialog" onClick={onClick} title="See every card in a window you can scroll and search">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        <path d="M14 4h6v6M20 4l-7 7M10 20H4v-6M4 20l7-7" />
      </svg>
      <span>{theirs ? 'Open their hand' : 'Open hand'}</span>
      <b>{n} card{n === 1 ? '' : 's'}</b>
    </button>
  );
}

/** Stays mounted while closed, so what you picked to keep survives a look at the table. */
export function HandWindow({ open, ids, owner, ix, respond, onClose }: { open: boolean; ids: ObjectId[]; /** set when it is the hand of a player you control */ owner?: string; ix: Interaction; respond(r: DecisionResponse): void; onClose(): void }) {
  const g = useGame();
  const pending = !g.readOnly && !g.finished && g.view.pending?.mine ? g.view.pending.decision : null;
  const d = handChoice(pending, ids);
  const did = d?.id ?? null;
  const [store, setStore] = useState<{ id: number | null; mode: HandMode | null; keep: ObjectId[] }>({ id: null, mode: null, keep: [] });
  const cur = store.id === did ? store : { id: did, mode: null, keep: [] };

  if (!open) return null;

  const from = d?.from ?? ids;
  const sel = d ? ix.st.cards : [];
  const canKeep = !!d?.canKeep;
  const v = keepView(from, d?.max ?? 0, cur.keep, sel);
  const mode: HandMode = !canKeep || v.foreign ? 'discard' : (cur.mode ?? (fewerClicksToKeep(from.length, d!.max) ? 'keep' : 'discard'));
  const keeping = mode === 'keep';
  const missing = d ? pickMissing(d.rule, d.from, sel) : null;
  const ready = !!d && sel.length >= d.min && sel.length <= d.max && !missing && !pickProblem(d.rule, sel);
  const confirm = () => {
    if (!ready) return;
    respond({ kind: 'cards', cards: sel });
    onClose();
  };
  const switchTo = (m: HandMode) => {
    if (m === mode) return;
    // a finished choice carries over either way; an unfinished one starts again
    const done = sel.length === d!.max;
    setStore({ id: did, mode: m, keep: m === 'keep' && done ? from.filter((id) => !sel.includes(id)) : [] });
    if (!done) ix.patch(() => ({ cards: [] }));
  };
  const pick = (id: ObjectId) => {
    usePreview.getState().hide(); // the card may move to the other row, which would leave its preview behind
    if (keeping) {
      if (!v.keep.includes(id) && v.keep.length >= v.need) {
        useToasts.getState().push(`You already keep ${v.need}. Click a kept card to put it back.`);
        return;
      }
      const keep = v.keep.includes(id) ? v.keep.filter((x) => x !== id) : [...v.keep, id];
      setStore({ id: did, mode: 'keep', keep });
      ix.patch(() => ({ cards: keep.length === v.need ? from.filter((x) => !keep.includes(x)) : [] }));
      return;
    }
    const plays = pending?.kind === 'priority' && g.hl[id] === 'playable';
    ix.onObjectClick(id);
    if (plays) onClose();
  };

  const word = d?.discard ? 'Discard' : 'Choose';
  const wanted = d ? (d.min === d.max ? `${d.max}` : d.max >= from.length ? 'any number' : `${d.min}-${d.max}`) : '';
  const status = !d ? null
    : keeping ? <>Keeping <b>{v.keep.length}</b> of {v.need}. {ready ? `The other ${d.max} will be discarded.` : `Pick ${v.need - v.keep.length} more to keep.`}</>
    : <>{d.discard ? 'Discarding' : 'Chosen'} <b>{sel.length}</b>{d.min === d.max ? <> of {d.max}.{ready ? '' : ` Pick ${d.max - sel.length} more.`}</> : <> (choose {wanted}).</>}</>;
  const waiting = !d && pending && pending.kind !== 'priority' ? pending.prompt : null;
  const canPlay = pending?.kind === 'priority' && ids.some((id) => g.hl[id] === 'playable');
  const foot = (
    <div className="hv-foot">
      <span className="hv-count" role="status">
        {status ?? (waiting ? <><b>The game is waiting for you:</b> <GameText text={waiting} /></> : canPlay ? 'Cards with a glow can be played. Click one to play it.' : `${ids.length} card${ids.length === 1 ? '' : 's'}`)}
      </span>
      {d && (
        <button className="btn btn-primary" disabled={!ready} onClick={confirm}>
          {word} {d.min === d.max ? d.max : sel.length}
          <kbd className="kbd">Space</kbd>
        </button>
      )}
      {d?.cancellable && <button className="btn" onClick={() => { respond({ kind: 'cancel' }); onClose(); }}>Cancel</button>}
      <button className={cx('btn', waiting && 'btn-primary')} onClick={onClose}>{d || waiting ? 'Look at the table' : 'Close'}</button>
    </div>
  );
  const pool = keeping ? from.filter((id) => !v.keep.includes(id)) : from;
  return (
    <Modal title={d ? <GameText text={d.prompt} /> : owner ? `${owner}'s hand` : 'Your hand'} wide footer={foot} onClose={onClose}>
      {d && <Keys ownModal onPrimary={confirm} />}
      <Body>
        {d?.rule && (
          <div className="pick-rule">
            {d.rule.text}
            {d.rule.total && ` (${pickTotal(d.rule, sel)} so far)`}
            {sel.length > 0 && missing && `, ${missing}`}
          </div>
        )}
        {canKeep && (
          <div className="hv-modes" role="group" aria-label="How to choose">
            <button className={cx('chip', keeping && 'chip-on')} aria-pressed={keeping} onClick={() => switchTo('keep')}>Pick the {v.need} to keep</button>
            <button className={cx('chip', !keeping && 'chip-on')} aria-pressed={!keeping} onClick={() => switchTo('discard')}>Pick the {d!.max} to discard</button>
          </div>
        )}
        {keeping ? (
          <KeepMarks keep={v.keep}>
            <div className="group-title">Keeping ({v.keep.length} of {v.need})</div>
            <div className="hv-keep" aria-label="Cards you keep">
              {v.keep.map((id) => <CardTile key={id} id={id} size="md" onClickOverride={() => pick(id)} />)}
              {Array.from({ length: Math.max(0, Math.min(7, v.need) - v.keep.length) }, (_, i) => <span key={i} className="hv-slot" aria-hidden />)}
            </div>
            <div className={cx('hv-rest', ready && 'hv-rest-out')} aria-label={ready ? 'Cards that will be discarded' : 'The rest of your hand'}>
              <CardPicker ids={pool} onPick={pick} hand={ids.length} />
            </div>
          </KeepMarks>
        ) : <CardPicker ids={pool} onPick={pick} hand={ids.length} />}
      </Body>
    </Modal>
  );
}

/** Takes the focus itself, so opening the window neither types into the search box nor brings up a phone's keyboard. */
function Body({ children }: { children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => ref.current?.focus({ preventScroll: true }), []);
  return <div ref={ref} tabIndex={-1} className="hv">{children}</div>;
}

/** While choosing what to keep, the "picked" look means kept. */
function KeepMarks({ keep, children }: { keep: ObjectId[]; children: React.ReactNode }) {
  const g = useContext(GameCtx)!;
  const value = useMemo(() => {
    const hl = { ...g.hl };
    for (const id of Object.keys(hl)) if (hl[id] === 'selected') hl[id] = 'legal';
    for (const id of keep) hl[id] = 'selected';
    return { ...g, hl };
  }, [g, keep]);
  return <GameCtx.Provider value={value}>{children}</GameCtx.Provider>;
}
