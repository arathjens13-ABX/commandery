// Cards you may play from a pile
import type { ObjectId, PlayerId } from '@commandery/shared';
import { GameText, ManaCost } from '../components/ManaCost';
import { hoverProps } from '../components/Preview';
import { symbolWords } from '../lib/mana';
import { cx } from '../lib/util';
import { useGame, type GameCtxValue } from './ctx';
import { canPlayNow, shortWhy, yoursToPlay, type PileZone } from './playWhy';

export function markText(g: GameCtxValue, pid: PlayerId, zone: PileZone): { text: string; now: boolean } | null {
  const v = g.view;
  const ids = g.readOnly || v.status !== 'playing' ? [] : yoursToPlay(v, pid, zone);
  if (!ids.length) return null;
  const now = ids.filter((id) => canPlayNow(v, id)).length;
  const short = ids.length === 1 && shortWhy(v, v.objects[ids[0]!]!) ? v.objects[ids[0]!]!.play!.short : undefined;
  return { text: now ? `Play ${now}` : short && short.split('}').length <= 3 ? `Needs ${short}` : `${ids.length} to play`, now: now > 0 };
}

export const markWords = (g: GameCtxValue, pid: PlayerId, zone: PileZone): string => {
  const m = markText(g, pid, zone);
  return m ? `. You may play from here: ${symbolWords(m.text)}` : '';
};

export function MayPlayMark({ pid, zone }: { pid: PlayerId; zone: PileZone }) {
  const m = markText(useGame(), pid, zone);
  return m && <span className={cx('may-play', m.now && 'may-play-now')}><GameText text={m.text} /></span>;
}

const ROWS = 6;

export function MayPlayList({ pid, zone, onPlay }: { pid: PlayerId; zone: PileZone; onPlay(id: ObjectId): void }) {
  const g = useGame();
  const v = g.view;
  const ids = g.readOnly || v.status !== 'playing' ? [] : yoursToPlay(v, pid, zone);
  if (!ids.length) return null;
  const sorted = [...ids].sort((a, b) => Number(canPlayNow(v, b)) - Number(canPlayNow(v, a)));
  return (
    <section className="may-list" aria-label="You may play from here">
      <h3>You may play from here</h3>
      <ul>
        {sorted.slice(0, ROWS).map((id) => {
          const o = v.objects[id]!;
          const now = canPlayNow(v, id);
          const why = shortWhy(v, o);
          return (
            <li key={id}>
              <b {...hoverProps(g.cardOf(o))}>{o.name}</b>
              {o.play!.cost && <ManaCost cost={o.play!.cost} size="sm" />}
              {why && <span className="may-why"><GameText text={why} /></span>}
              {now && <button type="button" className="btn btn-sm btn-primary" aria-label={`Play ${o.name}`} onClick={() => onPlay(id)}>Play</button>}
            </li>
          );
        })}
      </ul>
      {sorted.length > ROWS && <p className="muted small">And {sorted.length - ROWS} more, marked below.</p>}
    </section>
  );
}
