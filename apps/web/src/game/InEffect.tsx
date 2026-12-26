// What is still going on that the stack doesn't show: effects that last, abilities waiting for their moment, and what the
// cards on the table do to the rest of it. A short strip under the stack, and the whole list in the feed's place.
import { explains } from '../components/Explain';
import { useEffect, useState, type CSSProperties } from 'react';
import type { GameView, LingeringEffect } from '@commandery/shared';
import { fold } from '../cards/search';
import { useCardCache } from '../cards/store';
import { displayFromClient } from '../components/CardFrame';
import { GameText } from '../components/ManaCost';
import { hoverProps } from '../components/Preview';
import { cx } from '../lib/util';
import { useGame } from './ctx';
import { seatColor } from './LaneTable';
import { nameList, who, whose } from './stackGroups';

const all = (v: GameView): LingeringEffect[] => v.lingering ?? [];
/** What is about to happen or in force for a while, leaving out what is simply printed on the cards in play. */
export const lingeringNow = (v: GameView): LingeringEffect[] => all(v).filter((r) => r.kind !== 'always');

/** "until end of turn", from the viewer's side of the table. */
export function endsWhen(v: GameView, r: LingeringEffect): string {
  const turn = `${whose(v, r.untilPlayer ?? r.controller).replace(/^Your$/, 'your')} next turn`;
  switch (r.until) {
    case 'turn': return 'until end of turn';
    case 'combat': return 'until end of combat';
    case 'nextTurn': return `until ${turn}`;
    case 'endOfNextTurn': return `until the end of ${turn}`;
    case 'duringTurn': return `during ${turn}`;
    case 'card': return `while ${r.name} stays`;
    case 'control': return `while ${who(v, r.controller) === 'You' ? 'you control' : `${who(v, r.controller)} controls`} ${r.name}`;
    case 'tapped': return `while ${r.name} stays tapped`;
    case 'counter': return 'while it has the counter';
    case 'game': return 'for the rest of the game';
    default: return '';
  }
}

/** The cards an effect is about: "Llanowar Elves and 3 Soldier Tokens". The card that made it is already named. */
export function aboutCards(v: GameView, r: LingeringEffect): string {
  const n = new Map<string, number>();
  const ids = (r.on ?? []).filter((id) => !(id === r.sourceId && r.on!.length === 1));
  for (const id of ids) { const name = v.objects[id]?.name; if (name) n.set(name, (n.get(name) ?? 0) + 1); }
  const names = [...n].map(([name, k]) => (k > 1 ? `${k}× ${name}` : name));
  return nameList(names.length > 4 ? [...names.slice(0, 3), `${names.length - 3} more`] : names);
}

function Row({ r, onPoint, brief = false }: { r: LingeringEffect; onPoint(ids: string[] | null): void; brief?: boolean }) {
  const g = useGame();
  const v = g.view;
  const byId = useCardCache((s) => s.byId);
  const byName = useCardCache((s) => s.byName);
  const o = r.sourceId ? v.objects[r.sourceId] : undefined;
  const c = byId[byName[fold(r.name)] ?? ''];
  const d = o?.name ? g.cardOf(o) : c ? displayFromClient(c) : null;
  const about = aboutCards(v, r);
  const ends = endsWhen(v, r);
  const point = [...(r.on ?? []), ...(r.sourceId ? [r.sourceId] : [])];
  return (
    <li className={cx('nx-fx', `nx-fx-${r.kind}`)} style={{ ['--seat' as string]: seatColor(v, r.controller) } as CSSProperties} onPointerEnter={() => onPoint(point)} onPointerLeave={() => onPoint(null)}>
      <p><b className={cx(d && 'nx-link')} {...hoverProps(d)}>{r.name}</b>{(r.count ?? 1) > 1 && r.kind !== 'always' && <b className="nx-ev-n">×{r.count}</b>}{!brief && r.kind !== 'always' && <span className="nx-fx-who">{who(v, r.controller)}</span>}</p>
      {r.text.split('\n').map((t) => <p key={t} className="nx-fx-say" {...(/\bgoaded\b/.test(t) ? explains('goaded', { tap: true }) : {})}><GameText text={t} /></p>)}
      {(about || ends) && <p className="nx-fx-on">{about && <>On <b>{about}</b></>}{about && ends && ', '}{ends && (about ? ends : ends[0]!.toUpperCase() + ends.slice(1))}</p>}
    </li>
  );
}

/** Rings the cards on the table that a line is about while the pointer is on it. */
function Pointed({ ids }: { ids: string[] | null }) {
  const safe = (ids ?? []).filter((id) => /^[\w:.-]+$/.test(id));
  if (!safe.length) return null;
  return <style>{`${safe.map((id) => `.tile[data-id="${id}"],.tile[data-members~="${id}"]`).join(',')}{outline:3px solid #ffd479 !important;outline-offset:2px;z-index:6}`}</style>;
}

function usePoint(v: GameView) {
  const [ids, set] = useState<string[] | null>(null);
  // a line that goes away under the pointer never says the pointer left
  useEffect(() => { set(null); }, [v.lingering?.length]);
  return [ids, set] as const;
}

const STRIP = 3;

/** Always in the same place under the stack; takes no room while nothing is going on. */
export function EffectsStrip({ open, onOpen }: { open: boolean; onOpen(): void }) {
  const v = useGame().view;
  const [ids, point] = usePoint(v);
  const rows = all(v);
  if (!rows.length || v.status !== 'playing') return null;
  const now = lingeringNow(v);
  const cards = rows.length - now.length;
  const say = [now.length && `${now.length} now`, cards && `${cards} card${cards === 1 ? '' : 's'} always on`].filter(Boolean).join(', ');
  return (
    <section className="nx-going" aria-label="In effect">
      <button type="button" className="nx-going-head" aria-expanded={open} onClick={onOpen} {...explains('inEffect')}>
        <h2>In effect</h2><span>{say}</span><i>{open ? 'Close' : 'Show all'}</i>
      </button>
      {!open && now.length > 0 && <ul>{now.slice(0, STRIP).map((r) => <Row key={r.id} r={r} onPoint={point} brief />)}</ul>}
      {!open && now.length > STRIP && <button type="button" className="nx-tool" onClick={onOpen}>{now.length - STRIP} more</button>}
      <Pointed ids={ids} />
    </section>
  );
}

/** The whole list, in the feed's place. */
export function EffectsPanel() {
  const v = useGame().view;
  const [ids, point] = usePoint(v);
  const rows = all(v);
  const of = (k: LingeringEffect['kind']) => rows.filter((r) => r.kind === k);
  const always = v.players.map((p) => ({ p, rows: of('always').filter((r) => r.controller === p.id) })).filter((x) => x.rows.length);
  return (
    <div className="nx-fx-all">
      {!rows.length && <p className="nx-ev">Nothing is in effect right now.</p>}
      {([['soon', 'About to happen'], ['lasting', 'For now']] as const).map(([k, title]) => of(k).length > 0 && (
        <section key={k} aria-label={title}><h3>{title}</h3><ul>{of(k).map((r) => <Row key={r.id} r={r} onPoint={point} />)}</ul></section>
      ))}
      {always.map(({ p, rows: own }) => (
        <section key={p.id} aria-label={`${whose(v, p.id)} cards`}><h3 style={{ color: seatColor(v, p.id) }}>{whose(v, p.id)} cards, while they stay in play</h3><ul>{own.map((r) => <Row key={r.id} r={r} onPoint={point} />)}</ul></section>
      ))}
      <Pointed ids={ids} />
    </div>
  );
}
