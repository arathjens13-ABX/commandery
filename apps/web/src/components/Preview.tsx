// Global card preview: a large card near the cursor edge on hover, or pinned (tap-to-inspect) on touch devices.
import { useEffect, type MouseEvent } from 'react';
import { create } from 'zustand';
import { CardFrame, type CardDisplay, type CardFaceText } from './CardFrame';
import { GameText, ManaCost, RichText } from './ManaCost';
import { term } from '../lib/glossary';
import { useReport } from '../game/ReportCard';

/** Bounding box of the hovered element (viewport coordinates). Optional: only set by anchored hovers (deckbuilder). */
export interface PreviewAnchor {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

interface PreviewState {
  d: CardDisplay | null;
  x: number;
  anchor?: PreviewAnchor | null;
  above?: boolean;
  /** Pinned previews stay until dismissed (touch "Inspect"). */
  pinned: boolean;
  show(d: CardDisplay, x: number, anchor?: PreviewAnchor | null, above?: boolean): void;
  pin(d: CardDisplay): void;
  hide(): void;
  unpin(): void;
}

export const usePreview = create<PreviewState>((set, get) => ({
  d: null,
  x: 0,
  pinned: false,
  show: (d, x, anchor, above) => !get().pinned && set({ d, x, anchor: anchor ?? null, above: !!above }),
  pin: (d) => set({ d, pinned: true }),
  hide: () => !get().pinned && set({ d: null }),
  unpin: () => set({ d: null, pinned: false }),
}));

const noHover = () => typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(hover: none)').matches;

export interface HoverOptions {
  /** wait this long before showing (ms); the deckbuilder uses ~250 so a mouse crossing the list does not flash previews */
  delay?: number;
  /** position beside the hovered element instead of at the screen edge, and keep clear of `[data-preview-avoid]` regions */
  anchored?: boolean;
  /** hand cards: show the preview right above the hovered card (over my own board), never over the opponents */
  above?: boolean;
}

let hoverTimer: ReturnType<typeof setTimeout> | null = null;
/** What the preview is about. A card that is played is taken off the page under the mouse, and then no mouseleave ever comes. */
let hovered: Element | null = null;
const clearHoverTimer = () => {
  if (hoverTimer) clearTimeout(hoverTimer);
  hoverTimer = null;
};

export function hoverProps(d: CardDisplay | null | undefined, opts?: HoverOptions) {
  if (!d) return {};
  const anchorOf = (e: MouseEvent): PreviewAnchor | null => {
    if (!opts?.anchored && !opts?.above) return null;
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    return { left: r.left, right: r.right, top: r.top, bottom: r.bottom };
  };
  const go = (e: MouseEvent) => {
    const x = e.clientX;
    const a = anchorOf(e);
    const el = e.currentTarget as Element;
    hovered = el;
    clearHoverTimer();
    if (opts?.delay) hoverTimer = setTimeout(() => el.isConnected && usePreview.getState().show(d, x, a, opts.above), opts.delay);
    else usePreview.getState().show(d, x, a, opts?.above);
  };
  return {
    onMouseEnter: (e: MouseEvent) => {
      if (!noHover()) go(e);
    },
    onMouseMove: (e: MouseEvent) => {
      if (noHover()) return;
      const s = usePreview.getState();
      if (s.d?.key !== d.key && !hoverTimer) go(e);
    },
    onMouseLeave: () => {
      clearHoverTimer();
      usePreview.getState().hide();
    },
  };
}

/** Deckbuilder preset: delayed, anchored beside the row, never over the search toolbar. */
export const deckHover = (d: CardDisplay | null | undefined) => hoverProps(d, { delay: 250, anchored: true });

const PV_W = 280;
const PV_H = 410;

/** Pure placement: beside the anchor on the side with more room, clamped to the viewport and below avoid regions it overlaps horizontally. */
export function placePreview(a: PreviewAnchor, vw: number, vh: number, avoid: PreviewAnchor[] = [], margin = 10): { left: number; top: number; scale: number } {
  const roomL = a.left - margin;
  const roomR = vw - a.right - margin;
  const side = roomL >= 200 || roomL >= roomR ? 'left' : 'right';
  const room = Math.max(120, side === 'left' ? roomL : roomR);
  const scale = Math.min(1, room / PV_W);
  const w = PV_W * scale;
  const h = PV_H * scale;
  const left = side === 'left' ? a.left - margin - w : a.right + margin;
  let top = (a.top + a.bottom) / 2 - h / 2;
  for (const r of avoid) if (left < r.right && left + w > r.left && top < r.bottom + 6) top = Math.max(top, r.bottom + 6);
  top = Math.max(margin, Math.min(top, vh - h - margin));
  return { left: Math.max(margin, left), top, scale };
}

/** Pure placement for hand cards: centred over the card, bottom edge just above it, scaled to fit under the top of the screen. */
export function placeAbove(a: PreviewAnchor, vw: number, vh: number, topLimit = 60, margin = 8): { left: number; bottom: number; scale: number } {
  const room = Math.max(120, a.top - topLimit - margin);
  const scale = Math.min(1, room / PV_H);
  const w = PV_W * scale;
  const cx = (a.left + a.right) / 2;
  const left = Math.max(margin, Math.min(cx - w / 2, vw - w - margin));
  return { left, bottom: vh - a.top + margin, scale };
}

export function PreviewHost() {
  const { d, x, anchor, above, pinned, unpin } = usePreview();
  const report = useReport((s) => s.open);
  useEffect(() => {
    if (!d || pinned) return;
    const t = setInterval(() => {
      if (hovered && !hovered.isConnected) usePreview.getState().hide();
    }, 100);
    return () => clearInterval(t);
  }, [d, pinned]);
  if (!d) return null;
  let left = typeof window !== 'undefined' && x > window.innerWidth / 2;
  // keep the preview off the game table's right-hand dock (decision panel / stack / log)
  let style: { right?: number } | undefined;
  const dock = typeof document !== 'undefined' ? document.querySelector('.table-side') : null;
  const dockLeft = dock ? dock.getBoundingClientRect().left : null;
  if (dockLeft != null && dockLeft > 200 && typeof window !== 'undefined') {
    if (x < dockLeft) {
      left = false;
      style = { right: window.innerWidth - dockLeft + 12 };
    } else left = true;
  }
  const body = (
    <>
      <CardFrame d={d} size="lg" halves />
      {d.notes && d.notes.length ? (
        <div className="preview-notes">
          {d.notes.map((n, i) => (
            <div key={i}>{n}</div>
          ))}
        </div>
      ) : null}
    </>
  );
  if (anchor && above && !pinned && typeof window !== 'undefined') {
    const p = placeAbove(anchor, window.innerWidth, window.innerHeight);
    return (
      <div className="preview-host preview-above" style={{ left: p.left, bottom: p.bottom, top: 'auto', right: 'auto', transform: `scale(${p.scale})`, transformOrigin: 'bottom left' }} aria-hidden>
        {body}
      </div>
    );
  }
  if (anchor && !pinned && typeof window !== 'undefined') {
    const avoid = [...document.querySelectorAll('[data-preview-avoid]')].map((el) => {
      const r = el.getBoundingClientRect();
      return { left: r.left, right: r.right, top: r.top, bottom: r.bottom };
    });
    const p = placePreview(anchor, window.innerWidth, window.innerHeight, avoid);
    return (
      <div className="preview-host preview-anchored" style={{ left: p.left, top: p.top, right: 'auto', transform: `scale(${p.scale})`, transformOrigin: 'top left' }} aria-hidden>
        {body}
      </div>
    );
  }
  if (pinned)
    return (
      <div className="preview-pinned" onClick={unpin} role="dialog" aria-label={`Card: ${d.name}`}>
        <div className="preview-pinned-card" onClick={(e) => e.stopPropagation()}>
          <div className="inspect-card">
            <CardFrame d={d} size="lg" />
            <button className="btn btn-primary" onClick={unpin} autoFocus>
              Close
            </button>
            {report && (
              <button className="btn btn-sm" onClick={() => { unpin(); report({ name: d.name, objectId: d.key }); }}>
                Report this card
              </button>
            )}
          </div>
          {!d.hidden && <CardTextPanel d={d} />}
        </div>
      </div>
    );
  return (
    <div className={`preview-host ${left ? 'left' : 'right'}`} style={style} aria-hidden>
      {body}
    </div>
  );
}

function ptLine(f: CardFaceText): string | null {
  if (f.power != null && f.toughness != null) return `${f.power}/${f.toughness}`;
  if (f.loyalty != null) return `Loyalty ${f.loyalty}`;
  if (f.defense != null) return `Defense ${f.defense}`;
  return null;
}

function FaceText({ f }: { f: CardFaceText }) {
  const pt = ptLine(f);
  return (
    <section className="inspect-face">
      <h3 className="inspect-name">
        <span>{f.name}</span>
        {f.manaCost ? <ManaCost cost={f.manaCost} size="sm" /> : null}
      </h3>
      {f.typeLine && <div className="inspect-type">{f.typeLine}</div>}
      {f.oracle ? (
        <div className="inspect-oracle">
          {f.oracle.split('\n').map((line, i) => (
            <p key={i}>
              <RichText text={line} />
            </p>
          ))}
        </div>
      ) : (
        <p className="inspect-oracle muted">No rules text.</p>
      )}
      {pt && <div className="inspect-pt">{pt}</div>}
    </section>
  );
}

/** The card's rules text in plain type, so it can be read on non-English, full-art or busy printings. */
export function CardTextPanel({ d }: { d: CardDisplay }) {
  return (
    <div className="inspect-text" aria-label={`Rules text of ${d.name}`}>
      <FaceText f={d} />
      {d.notes && d.notes.length > 0 && (
        <section className="inspect-state">
          <h4>On the table now</h4>
          <ul>
            {d.notes.map((n, i) => (
              <li key={i}><GameText text={n} /></li>
            ))}
          </ul>
        </section>
      )}
      {d.words && d.words.length > 0 && (
        <section className="inspect-state inspect-words">
          <h4>What it means</h4>
          <dl>
            {d.words.map((id) => (
              <div key={id}><dt>{term(id)!.title}</dt><dd>{term(id)!.text}{term(id)!.points && <ul>{term(id)!.points!.map((p) => <li key={String(p)}>{String(p)}</li>)}</ul>}</dd></div>
            ))}
          </dl>
        </section>
      )}
      {d.altFaces?.map((f) => (
        <div key={f.name} className="inspect-alt">
          <div className="inspect-alt-h">Other face</div>
          <FaceText f={f} />
        </div>
      ))}
    </div>
  );
}
