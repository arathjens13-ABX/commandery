// PROTOTYPE (not for merge): three ways to handle a very large hand. ?handui=window|tray|keep
import { useState } from 'react';
import type { DecisionResponse, ObjectId } from '@commandery/shared';
import { Modal } from '../components/Modal';
import { cx } from '../lib/util';
import { CardTile } from './BFCard';
import { useGame } from './ctx';
import { CardPicker } from './DecisionPanel';
import type { Interaction } from './interaction';

export type HandUi = 'window' | 'tray' | 'keep';

export function HandButton({ n, open, onClick, discard }: { n: number; open: boolean; onClick(): void; discard: number }) {
  return (
    <button type="button" className={cx('hv-btn', discard > 0 && 'hv-btn-hot')} aria-expanded={open} onClick={onClick}>
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M14 4h6v6M20 4l-7 7M10 20H4v-6M4 20l7-7" /></svg>
      <span>{open ? 'Close hand' : 'Open hand'}</span>
      <b>{n} cards</b>
    </button>
  );
}

export function HandView({ ui, ids, ix, respond, onClose }: { ui: HandUi; ids: ObjectId[]; ix: Interaction; respond(r: DecisionResponse): void; onClose(): void }) {
  const g = useGame();
  const pend = g.view.pending;
  const d = pend?.mine && pend.decision.kind === 'chooseCards' && pend.decision.from.every((id) => ids.includes(id)) ? pend.decision : null;
  const [mode, setMode] = useState<'discard' | 'keep'>(ui === 'keep' ? 'keep' : 'discard');
  const [keep, setKeep] = useState<ObjectId[]>([]);
  const nKeep = d ? ids.length - d.max : 0;
  const keeping = !!d && mode === 'keep';
  const sel = keeping ? ids.filter((id) => !keep.includes(id)) : ix.st.cards;
  const ready = !!d && (keeping ? keep.length === nKeep : sel.length === d.max);
  const pick = (id: ObjectId) => {
    if (keeping) setKeep((k) => (k.includes(id) ? k.filter((x) => x !== id) : k.length < nKeep ? [...k, id] : k));
    else { ix.onObjectClick(id); if (!d) onClose(); }
  };
  const count = !d ? null : keeping ? <>Keeping <b>{keep.length}</b> of {nKeep}. {ready ? `The other ${d.max} will be discarded.` : `Pick ${nKeep - keep.length} more.`}</> : <>Discarding <b>{sel.length}</b> of {d.max}.{ready ? '' : ` Pick ${d.max - sel.length} more.`}</>;
  const foot = (
    <div className="hv-foot">
      <span className="hv-count">{count ?? `${ids.length} cards. Click one to play it.`}</span>
      {d && <button className="btn btn-primary" disabled={!ready} onClick={() => respond({ kind: 'cards', cards: sel })}>Discard {d.max}</button>}
      <button className="btn" onClick={onClose}>{ui === 'tray' ? 'Close' : 'Look at the table'}</button>
    </div>
  );
  if (ui === 'tray') {
    return (
      <section className="hv-tray" aria-label="Your whole hand">
        {foot}
        <div className="hv-tray-cards">{ids.map((id) => <CardTile key={id} id={id} size="md" onClickOverride={() => pick(id)} />)}</div>
      </section>
    );
  }
  const title = d ? `Discard down to ${nKeep} cards` : 'Your hand';
  return (
    <Modal title={title} wide footer={foot} onClose={onClose}>
      {d && ui === 'keep' && (
        <div className="hv-modes" role="group" aria-label="How to choose">
          <button className={cx('chip', keeping && 'chip-on')} aria-pressed={keeping} onClick={() => setMode('keep')}>Pick the {nKeep} to keep</button>
          <button className={cx('chip', !keeping && 'chip-on')} aria-pressed={!keeping} onClick={() => setMode('discard')}>Pick the {d.max} to discard</button>
        </div>
      )}
      {keeping ? (
        <>
          <div className="group-title">Keeping ({keep.length} of {nKeep})</div>
          <div className="hv-keep">
            {keep.map((id) => <CardTile key={id} id={id} size="md" onClickOverride={() => pick(id)} />)}
            {Array.from({ length: nKeep - keep.length }, (_, i) => <span key={i} className="hv-slot" aria-hidden />)}
          </div>
          <div className="hv-rest"><CardPicker ids={ids.filter((id) => !keep.includes(id))} onPick={pick} group={false} /></div>
        </>
      ) : <CardPicker ids={ids} onPick={pick} group={false} />}
    </Modal>
  );
}
