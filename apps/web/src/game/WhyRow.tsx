import { CardFrame } from '../components/CardFrame';
import { RichText } from '../components/ManaCost';
import { hoverProps, usePreview } from '../components/Preview';
import { whyLine } from './askWhy';
import { useGame } from './ctx';

/** Reason for a choice */
export function WhyRow({ title, picture }: { title: string; picture?: boolean }) {
  const g = useGame();
  const d = g.view.pending?.mine && !g.readOnly ? g.view.pending.decision : null;
  const line = d && whyLine(g.view, d, title);
  if (!d || !line) return null;
  const card = d.why!.card ? g.cardOf(d.why!.card) : null;
  const look = card ? { onClick: () => usePreview.getState().pin(card), ...hoverProps(card) } : {};
  return (
    <div className="why-row" data-testid="why-row">
      {picture && card && <button type="button" className="decision-src" aria-label={`Look at ${line.name}`} {...look}><CardFrame d={card} size="xs" /></button>}
      <div className="why-say" data-peek>
        <p className="why-line">
          {line.before}
          {card ? <button type="button" className="btn-link why-name" title="See the whole card" {...look}>{line.name}</button> : <b>{line.name}</b>}
          {line.after}
          {line.because && <>, because of <b>{line.because}</b></>}
        </p>
        {line.text && <div className="why-text" tabIndex={0} role="note" aria-label={`What ${line.name} says`}><RichText text={line.text} size="in" /></div>}
      </div>
    </div>
  );
}
