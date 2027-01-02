import { useState } from 'react';
import { CALL_WORD, type HandVerdict } from '../lib/handVerdict';
import { ColorPips } from './ManaCost';

export function HandAdvice({ v }: { v: HandVerdict }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="hand-advice" data-call={v.call} data-peek="" role="status" aria-label="Advice on this hand">
      <p className="ha-line">
        <strong className="ha-call">{CALL_WORD[v.call]}</strong> <span>{v.reason}</span>{' '}
        <button type="button" className="ha-why" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? 'Less' : 'Why?'}</button>
      </p>
      {v.bottomText && <p className="ha-more">{v.bottomText}</p>}
      <div className="ha-facts">
        <span><b>{v.lands}</b> {v.lands === 1 ? 'land' : 'lands'}</span>
        <span><b>{v.ramp}</b> ramp</span>
        <span><b>{v.early}</b> {v.early === 1 ? 'play' : 'plays'} by turn 3</span>
        {v.colors.length > 0 && <span className="ha-pips"><ColorPips colors={v.colors} size="sm" /></span>}
      </div>
      {open && (
        <ul className="ha-list">
          {v.details.map((t) => <li key={t}>{t}</li>)}
        </ul>
      )}
    </div>
  );
}
