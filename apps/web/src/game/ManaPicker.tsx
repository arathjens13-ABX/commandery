// Colour-split mana picker: one tile per allowed colour with a count and -/+, a slot bar that fills as you allot mana, and
// quick fills (from your hand, even, all of one colour). Used by the chooseMana panel and inline in the Pay box.
import { useEffect, useRef } from 'react';
import type { ManaPick, ManaSymbol } from '@commandery/shared';
import { ManaSymbol as Pip } from '../components/ManaCost';
import { parseSymbol } from '../lib/mana';
import { cx } from '../lib/util';
import { COLOR_NAME, MANA_KEYS, allOf, countOf, countTotal, evenSplit, pickIsInstant, setCount, stepCount, suggestFromHand, type ManaCounts } from './manaPick';

export interface ManaPickerProps {
  pick: ManaPick;
  counts: ManaCounts;
  onChange(c: ManaCounts): void;
  /** instant picks (one colour for all of it): a tile click answers right away */
  onInstant?(sy: ManaSymbol): void;
  /** coloured pips wanted (cards in hand, or the cost being paid): drives "Suggest" and the "wanted" marks */
  demand?: ManaCounts;
  /** label of the suggest button ("From hand", "For this cost") */
  suggestLabel?: string;
  /** W/U/B/R/G/C add one, Shift+key removes one (only the main panel listens, not the Pay box rows) */
  keys?: boolean;
  compact?: boolean;
  /** the confirm (and cancel) buttons, shown at the start of the tools row so the panel stays short */
  actions?: React.ReactNode;
}

export function ManaPicker({ pick, counts, onChange, onInstant, demand = {}, suggestLabel = 'From hand', keys = false, compact = false, actions }: ManaPickerProps) {
  const instant = pickIsInstant(pick) && !!onInstant;
  const total = countTotal(counts);
  const full = total === pick.amount;
  const suggestion = suggestFromHand(pick, demand);
  const ref = useRef({ pick, counts, onChange, onInstant, instant });
  ref.current = { pick, counts, onChange, onInstant, instant };

  useEffect(() => {
    if (!keys) return;
    const h = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const sy = MANA_KEYS[e.key.toLowerCase()];
      const r = ref.current;
      if (!sy || !r.pick.colors.includes(sy)) return;
      // the table's own letter shortcuts (U untap all, G graveyard) wait while mana colours are being chosen
      e.preventDefault();
      e.stopImmediatePropagation();
      if (r.instant) r.onInstant!(sy);
      else r.onChange(stepCount(r.pick, r.counts, sy, e.shiftKey ? -1 : 1));
    };
    window.addEventListener('keydown', h, true);
    return () => window.removeEventListener('keydown', h, true);
  }, [keys]);

  const wanted = (sy: ManaSymbol) => countOf(demand, sy) > 0;

  if (instant) {
    return (
      <div className={cx('mpick', 'mpick-instant', compact && 'mpick-compact')} role="group" aria-label="Choose a color">
        {pick.colors.map((sy) => (
          <button key={sy} className={cx('mtile', 'mtile-btn', wanted(sy) && 'mtile-wanted')} onClick={() => onInstant!(sy)} title={`${pick.amount > 1 ? `${pick.amount} ` : ''}${COLOR_NAME[sy]}${keys ? ` (${sy})` : ''}${wanted(sy) ? ' (cards in your hand want it)' : ''}`} aria-label={`${pick.amount} ${COLOR_NAME[sy]}`}>
            <Pip sym={parseSymbol(sy)} size="lg" decorative />
            {pick.amount > 1 && <span className="mtile-n">×{pick.amount}</span>}
          </button>
        ))}
      </div>
    );
  }

  // slot bar: one cell per mana (proportional bands once X gets big)
  const cells: (ManaSymbol | null)[] = [];
  for (const sy of pick.colors) for (let i = 0; i < countOf(counts, sy); i++) cells.push(sy);
  while (cells.length < pick.amount) cells.push(null);
  const banded = pick.amount > 24;

  return (
    <div className={cx('mpick', compact && 'mpick-compact')}>
      <div className={cx('mbar', banded && 'mbar-banded')} aria-label={`${total} of ${pick.amount} mana chosen`}>
        {banded
          ? [...pick.colors.filter((sy) => countOf(counts, sy) > 0).map((sy) => ({ sy, n: countOf(counts, sy) })), ...(pick.amount > total ? [{ sy: null, n: pick.amount - total }] : [])].map((b, i) => (
              <span key={i} className={cx('mcell', b.sy ? `mcell-${b.sy.toLowerCase()}` : 'mcell-empty')} style={{ flexGrow: b.n }}>
                {b.n > 1 ? b.n : ''}
              </span>
            ))
          : cells.map((sy, i) =>
              sy ? (
                <button key={i} className={cx('mcell', `mcell-${sy.toLowerCase()}`)} onClick={() => onChange(stepCount(pick, counts, sy, -1))} title={`Remove one ${COLOR_NAME[sy]}`} aria-label={`Remove one ${COLOR_NAME[sy]}`} />
              ) : (
                <span key={i} className="mcell mcell-empty" />
              ),
            )}
      </div>
      <div className="mtiles" style={{ gridTemplateColumns: `repeat(${pick.colors.length}, minmax(0, 1fr))` }}>
        {pick.colors.map((sy) => {
          const n = countOf(counts, sy);
          return (
            <div key={sy} className={cx('mtile', n > 0 && 'mtile-on', wanted(sy) && 'mtile-wanted')}>
              <button className="mtile-pip" onClick={() => onChange(stepCount(pick, counts, sy, 1))} title={`Add one ${COLOR_NAME[sy]}${keys ? ` (${sy}; Shift+${sy} removes)` : ''}`} aria-label={`Add one ${COLOR_NAME[sy]}`}>
                <Pip sym={parseSymbol(sy)} size="lg" decorative />
              </button>
              <div className="mtile-step">
                <button className="mstep" onClick={() => onChange(stepCount(pick, counts, sy, -1))} disabled={!n} aria-label={`One less ${COLOR_NAME[sy]}`}>
                  −
                </button>
                <input
                  className="input mtile-num"
                  type="number"
                  min={0}
                  max={pick.amount}
                  value={n}
                  onChange={(e) => onChange(setCount(pick, counts, sy, Number(e.target.value)))}
                  onFocus={(e) => e.target.select()}
                  aria-label={`${COLOR_NAME[sy]} mana`}
                />
                <button className="mstep" onClick={() => onChange(stepCount(pick, counts, sy, 1))} disabled={pick.different && n >= 1} aria-label={`One more ${COLOR_NAME[sy]}`}>
                  +
                </button>
              </div>
              {!pick.different && (
                <button className="mtile-all" onClick={() => onChange(allOf(pick, sy))} title={`All ${pick.amount} ${COLOR_NAME[sy]}`}>
                  all
                </button>
              )}
            </div>
          );
        })}
      </div>
      <div className="row gap wrap mpick-tools">
        {actions}
        <span className={cx('mpick-count', full && 'good')}>
          {total} of {pick.amount}
        </span>
        {suggestion && (
          <button className="btn btn-xs" onClick={() => onChange(suggestion)} title="Split it the way the coloured costs of your cards want">
            {suggestLabel}
          </button>
        )}
        {pick.different && <span className="muted small">different colors</span>}
        {pick.colors.length > 1 && !pick.different && (
          <button className="btn btn-xs" onClick={() => onChange(evenSplit(pick))}>
            Even
          </button>
        )}
        <button className="btn btn-xs" onClick={() => onChange({})} disabled={!total}>
          Clear
        </button>
      </div>
    </div>
  );
}
