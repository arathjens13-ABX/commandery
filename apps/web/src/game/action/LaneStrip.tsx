// The strip that opens over the middle bar: who hits whom and for how much, a spell and what it took, or a chain of triggers
// as steps. Drawn from plain state, so it is also what the smaller styles use for their text.
import { type CSSProperties, type ReactNode } from 'react';
import type { CardView, GameView } from '@commandery/shared';
import { artCropUrl, useImageSet } from '../../cards/images';
import { artFocus } from '../../cards/artFocus';
import type { CardDisplay } from '../../components/CardFrame';
import { cx } from '../../lib/util';
import { seatColor } from '../LaneTable';
import { chainFrom, chainLength, type Chain } from '../scenes';

/** `big`: the number that counts, such as power or life. */
export type LaneTile = { card?: CardView; name: string; says: string; big?: string; tough?: number; hurt?: number; state?: 'hit' | 'dead' | 'gone'; color?: string };
/** One lane: who comes from the left, what the lane is about, and who stands at its end. `from` and `to` colour the ground. */
export interface LaneRow { key: string; left: LaneTile[]; right: LaneTile[]; sign: string; from: string; to: string; more?: number; leftMore?: number; /** Small pictures in place of full tiles, for a crowd. */ small?: boolean }
export type LaneState = { rows: LaneRow[] };

type CardOf = (o: CardView) => CardDisplay;

/** A card's picture without its frame. Plain colour while it loads, or with art switched off. */
export function Art({ o, cardOf, className }: { o?: CardView; cardOf: CardOf; className?: string }) {
  const d = o && cardOf(o);
  const set = useImageSet(d && !d.hidden ? d.image : undefined);
  const url = artCropUrl(set?.normal[o?.faceIndex ?? 0] ?? set?.normal[0]);
  const f = artFocus(d?.image);
  return <span className={cx('ax-art', className)} style={url ? { backgroundImage: `url("${url}")`, backgroundPosition: `${f.x}% ${f.top}%` } : undefined} />;
}

function Tile({ t, cardOf, cls, at, busy }: { t: LaneTile; cardOf: CardOf; cls: string; at?: string; busy?: boolean }) {
  const pips = t.tough && t.tough > 0 && t.tough <= 12 ? t.tough : 0;
  return (
    <div className={cx('ax-tile', cls, t.state && `ax-tile-${t.state}`)} data-lane={at} data-at-work={busy || undefined} style={t.color ? ({ '--c': t.color } as CSSProperties) : undefined}>
      {t.card && <Art o={t.card} cardOf={cardOf} />}
      <span className="ax-tile-text">
        <b>{t.name}</b>
        {t.says && <span className="ax-tile-says">{t.says}</span>}
        {pips > 0 && <span className="ax-pips">{Array.from({ length: pips }, (_, i) => <i key={i} className={cx(i >= pips - (t.hurt ?? 0) && 'off')} />)}</span>}
      </span>
      {t.big !== undefined && <span className="ax-big" key={t.big}>{t.big}</span>}
    </div>
  );
}

function Strip({ children, cls }: { children: ReactNode; cls?: string }) {
  return <div className={cx('ax-lane', cls)} aria-hidden><div className="ax-lane-in">{children}</div></div>;
}

export function LaneStrip({ s, cardOf }: { s: LaneState; cardOf: CardOf }) {
  return (
    <Strip cls={s.rows.length > 2 ? 'ax-lane-many' : undefined}>
      {s.rows.map((r, n) => (
        <div className="ax-row" key={r.key} style={{ '--from': r.from, '--to': r.to } as CSSProperties}>
          <span className="ax-left">
            {r.left.map((t, i) => <Tile key={t.card?.id ?? i} t={t} cardOf={cardOf} cls="ax-from" at={`${n}-left-${i}`} />)}
            {!!r.leftMore && <span className="ax-more">+{r.leftMore} more</span>}
          </span>
          <span className="ax-track"><i /><span className="ax-sign" key={r.sign}>{r.sign}</span></span>
          <span className={cx('ax-right', r.small && 'ax-crowd')}>
            {r.right.map((t, i) => <Tile key={t.card?.id ?? i} t={t} cardOf={cardOf} cls="ax-to" at={`${n}-right-${i}`} />)}
            {!!r.more && <span className="ax-more">+{r.more}</span>}
          </span>
        </div>
      ))}
    </Strip>
  );
}

const MOST_STEPS = 4;
/** A chain of triggers, in the order they resolve: what is done, what is next and what waits. */
export function ChainStrip({ c, v, cardOf }: { c: Chain; v: GameView; cardOf: CardOf }) {
  // the top of the stack resolves first
  const order = [...c.steps].reverse();
  const at = Math.max(0, order.findIndex((s) => s.done < s.n));
  const first = Math.max(0, Math.min(at - 1, order.length - MOST_STEPS));
  const shown = order.slice(first, first + MOST_STEPS);
  const total = chainLength(c);
  const done = c.steps.reduce((n, s) => n + s.done, 0);
  const from = chainFrom(c);
  return (
    <Strip cls="ax-chain">
      <span className="ax-chain-head"><b>{total} triggers</b>{from && <span>from {from}</span>}<span>{done === total ? 'All done' : `${done} of ${total} done`}</span></span>
      <span className="ax-steps">
        {first > 0 && <span className="ax-more">+{first}</span>}
        {shown.map((s) => (
          <Tile key={s.key} cardOf={cardOf} busy={s.key === c.now} cls={cx('ax-step', s.done >= s.n ? 'ax-step-done' : s.key === c.now && 'ax-step-now')} t={{ card: s.card, name: s.n > 1 ? `${s.name} ×${s.n}` : s.name, says: s.says || (s.done >= s.n ? 'Done' : s.key === c.now ? 'Next' : 'Waiting'), color: seatColor(v, s.controller) }} />
        ))}
        {first + MOST_STEPS < order.length && <span className="ax-more">+{order.length - first - MOST_STEPS}</span>}
      </span>
    </Strip>
  );
}
