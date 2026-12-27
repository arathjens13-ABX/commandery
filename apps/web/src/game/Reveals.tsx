// Hidden information the rules let you see: reveal windows ("Bob reveals his hand", "you look at Bob's hand",
// "reveal the top three"), opponents' known hand cards on their mat, a known top of library, and a list of
// everything you were shown this game.
import { useEffect, useMemo, useRef, useState } from 'react';
import type { CardView, GameView, ObjectId, PlayerId, RevealWindow } from '@commandery/shared';
import { hoverProps, usePreview } from '../components/Preview';
import { cx } from '../lib/util';
import { CardTile } from './BFCard';
import { useGame } from './ctx';
import { playerName } from './helpers';

const ZONE_WORD: Record<string, string> = { hand: 'in hand', library: 'in library', graveyard: 'in graveyard', exile: 'in exile', battlefield: 'on battlefield', stack: 'on the stack', command: 'in command zone' };

/** Heading for a reveal window, from the viewer's side of the table. */
export function revealTitle(view: GameView, r: RevealWindow): string {
  const me = view.you;
  const by = r.by === me ? 'You' : playerName(view, r.by);
  const cards = r.cards.map((id) => view.objects[id]).filter(Boolean);
  const allHand = cards.length > 0 && cards.every((o) => o!.zone === 'hand' && o!.owner === r.by) && cards.length >= (view.players.find((p) => p.id === r.by)?.handCount ?? 0);
  const n = r.cards.length;
  if (r.reason === 'explore') return `${by} explored ${n === 1 ? 'a card' : `${n} cards`}`;
  const what = allHand ? `${r.by === me ? 'your' : 'their'} hand` : n === 1 ? 'a card' : `${n} cards`;
  if (r.to === 'all') return `${by} ${r.by === me ? 'reveal' : 'reveals'} ${what}`;
  if (r.by === me) return `You reveal ${what} to ${r.to.map((p) => playerName(view, p)).join(', ')}`;
  if (allHand) return `You look at ${playerName(view, r.by)}'s hand`;
  return `${by} shows you ${what}`;
}

/** Windows worth showing: skip ones that only show me cards I can already see (my own revealed hand cards, permanents). */
export function interestingReveals(view: GameView): RevealWindow[] {
  return view.revealed.filter((r) => {
    const objs = r.cards.map((id) => view.objects[id]);
    if (!objs.some(Boolean)) return false;
    if (r.by !== view.you) return true;
    return objs.some((o) => o && o.zone !== 'hand' && o.zone !== 'battlefield');
  });
}

/** Reveals in a row by one player for the same reason share a window: seven creatures exploring would cover the whole table. */
export function mergeReveals(wins: RevealWindow[]): (RevealWindow & { ids: number[] })[] {
  const out: (RevealWindow & { ids: number[] })[] = [];
  for (const r of wins) {
    const last = out.at(-1);
    if (last && last.by === r.by && last.reason === r.reason && String(last.to) === String(r.to)) {
      last.ids.push(r.id);
      last.cards = [...last.cards, ...r.cards.filter((c) => !last.cards.includes(c))];
    } else out.push({ ...r, ids: [r.id] });
  }
  return out;
}

export interface SeenCard {
  key: string;
  /** the object it was when seen (it may have moved or gone since) */
  objId?: ObjectId;
  cardId?: string;
  name: string;
  owner: PlayerId;
  turn: number;
  how: string;
  from: string;
}

/** Remembers every card you were shown from a hidden zone (hand / library) this game. */
export function useSeenCards(view: GameView): SeenCard[] {
  const [seen, setSeen] = useState<SeenCard[]>([]);
  const keys = useRef(new Set<string>());
  useEffect(() => {
    const add: SeenCard[] = [];
    const note = (id: ObjectId, how: string) => {
      const o = view.objects[id];
      if (!o || !o.name || o.owner === view.you) return;
      if (o.zone !== 'hand' && o.zone !== 'library') return;
      const key = `${view.turn}:${id}`;
      if (keys.current.has(key)) return;
      keys.current.add(key);
      add.push({ key, objId: id, cardId: o.cardId, name: o.name, owner: o.owner, turn: view.turn, how, from: o.zone });
    };
    for (const r of view.revealed) for (const id of r.cards) note(id, r.reason);
    for (const p of view.players) {
      if (p.id === view.you) continue;
      for (const id of view.zones[p.id]?.hand ?? []) note(id, 'seen in hand');
      const top = view.zones[p.id]?.libraryTopKnown;
      if (top) note(top, 'top of library');
    }
    if (add.length) setSeen((s) => [...s, ...add]);
  }, [view]);
  return seen;
}

// ------------------------------------------------------------------ tray ----
/** Floating panel for reveal windows. Opens on its own for each new window; dismissed windows stay listed under "Seen". */
export function RevealTray() {
  const g = useGame();
  const v = g.view;
  const wins = useMemo(() => interestingReveals(v), [v]);
  const [closed, setClosed] = useState<Set<number>>(new Set());
  const open = mergeReveals(wins.filter((r) => !closed.has(r.id)));
  if (!open.length) return null;
  const close = (ids: number[]) => setClosed((s) => new Set([...s, ...ids]));
  return (
    <div className="reveal-tray" role="region" aria-label="Revealed cards">
      {open.map((r) => (
        <section key={r.ids[0]} className="reveal-win">
          <header className="reveal-head">
            <span className="reveal-eye" aria-hidden>
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                <path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z" />
                <circle cx="12" cy="12" r="3" />
              </svg>
            </span>
            <span className="reveal-title">
              <strong>{revealTitle(v, r)}</strong>
              {r.reason && r.reason !== 'explore' && <span className="muted small"> · {r.reason}</span>}
            </span>
            <button className="btn btn-sm" onClick={() => close(r.ids)}>
              Got it
            </button>
          </header>
          <div className="reveal-cards">
            {r.cards.map((id) => {
              const o = v.objects[id];
              if (!o) return null;
              return (
                <figure key={id} className="reveal-card">
                  <CardTile id={id} size={r.cards.length > 4 ? 'sm' : 'md'} showBadges={false} onClickOverride={() => usePreview.getState().pin(g.cardOf(o))} />
                  <figcaption className="muted small">{ZONE_WORD[o.zone] ?? o.zone}</figcaption>
                </figure>
              );
            })}
          </div>
        </section>
      ))}
    </div>
  );
}

// ------------------------------------------------------------ opponent hand ----
/** Known cards in an opponent's hand, plus card backs for the rest. Only rendered when something is known. */
export function KnownHand({ pid }: { pid: PlayerId }) {
  const g = useGame();
  const v = g.view;
  const p = v.players.find((x) => x.id === pid);
  const known = (v.zones[pid]?.hand ?? []).filter((id) => v.objects[id]);
  if (!p || !known.length) return null;
  const rest = Math.max(0, p.handCount - known.length);
  return (
    <div className="known-hand" aria-label={`${p.name}'s hand: ${known.length} known, ${rest} unknown`}>
      <span className="known-hand-label">Hand</span>
      {known.map((id) => (
        <CardTile key={id} id={id} variant="chip" showBadges={false} />
      ))}
      {rest > 0 && (
        <span className="known-hand-backs" title={`${rest} card${rest === 1 ? '' : 's'} you haven't seen`}>
          {Array.from({ length: Math.min(rest, 7) }, (_, i) => (
            <span key={i} className="card-back-mini" aria-hidden />
          ))}
          <span className="muted small">+{rest} unknown</span>
        </span>
      )}
    </div>
  );
}

/** "Top: Island" chip for a library whose top card is known to you. */
export function LibraryTop({ pid }: { pid: PlayerId }) {
  const g = useGame();
  const id = g.view.zones[pid]?.libraryTopKnown;
  const o = id ? g.view.objects[id] : undefined;
  if (!o) return null;
  return (
    <button className="wt-chip wt-chip-btn wt-chip-top" title="The top card of this library is known to you. Click to inspect." onClick={(e) => { e.stopPropagation(); usePreview.getState().pin(g.cardOf(o)); }}>
      Top: {o.name}
    </button>
  );
}

// ------------------------------------------------------------------ seen list ----
/** The card's name: hover for the full card preview, click to pin it. */
function SeenName({ s }: { s: SeenCard }) {
  const g = useGame();
  const live = s.objId ? g.view.objects[s.objId] : undefined;
  const d = g.cardOf(live && live.name === s.name ? live : ({ id: s.key, cardId: s.cardId, name: s.name, faceIndex: 0, counters: {}, keywords: [] } as unknown as CardView));
  return (
    <button type="button" className="seen-name seen-name-btn" title="Hover to see the card, click to pin it" {...hoverProps(d, { anchored: true })} onClick={() => usePreview.getState().pin(d)}>
      {s.name}
    </button>
  );
}

export function SeenPanel({ seen }: { seen: SeenCard[] }) {
  const g = useGame();
  const v = g.view;
  const [who, setWho] = useState<PlayerId | 'all'>('all');
  const opps = v.players.filter((p) => p.id !== v.you);
  const rows = [...seen].reverse().filter((s) => who === 'all' || s.owner === who);
  return (
    <div className="seen-panel">
      <p className="muted small">Cards from opponents' hands and libraries that you were shown this game. They may have moved since.</p>
      <div className="row gap wrap">
        <button className={cx('chip', who === 'all' && 'chip-on')} onClick={() => setWho('all')}>
          All
        </button>
        {opps.map((p) => (
          <button key={p.id} className={cx('chip', who === p.id && 'chip-on')} onClick={() => setWho(p.id)}>
            {p.name}
          </button>
        ))}
      </div>
      {rows.length === 0 ? (
        <div className="muted small seen-empty">Nothing yet. When a card shows you an opponent's hand or reveals cards from a library, they're listed here.</div>
      ) : (
        <ul className="seen-list">
          {rows.map((s) => (
            <li key={s.key}>
              <SeenName s={s} />
              <span className="muted small">
                {playerName(v, s.owner)}'s {s.from} · turn {s.turn}
                {s.how ? ` · ${s.how}` : ''}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
