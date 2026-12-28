import { useEffect, useLayoutEffect, useRef, type ReactNode } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { create } from 'zustand';
import { GAME_WORDS, term, type TermId } from '../lib/glossary';
import { cx } from '../lib/util';

const SHOW_MS = 300;
const HIDE_MS = 100;
const GAP = 8;

export const explains = (id: TermId, opts: { tap?: boolean; note?: string } = {}) => ({ 'data-explain': id, ...(opts.tap ? { 'data-explain-tap': '' } : {}), ...(opts.note ? { 'data-explain-note': opts.note } : {}) });

export function Explain({ id, note, className, children }: { id: TermId; note?: string; className?: string; children: ReactNode }) {
  return (
    <button type="button" className={cx('explain', className)} onClick={(e) => e.stopPropagation()} {...explains(id, { tap: true, note })}>
      {children}
    </button>
  );
}

export function ExplainButton({ id, label, className }: { id: TermId; label?: string; className?: string }) {
  return <button type="button" className={cx('explain-q', className)} aria-label={label ?? `What does ${term(id)!.title} mean?`} onClick={(e) => e.stopPropagation()} {...explains(id, { tap: true })} />;
}

type How = 'hover' | 'focus' | 'pinned';
interface Shown {
  el: HTMLElement;
  id: string;
  how: How;
}
const useShown = create<{ shown: Shown | null }>(() => ({ shown: null }));
const show = (el: HTMLElement, how: How) => useShown.setState({ shown: { el, id: el.dataset.explain!, how } });
const hide = () => useShown.getState().shown && useShown.setState({ shown: null });

const owner = (t: EventTarget | null) => (t instanceof Element ? t.closest<HTMLElement>('[data-explain]') : null);
const inBubble = (t: EventTarget | null) => t instanceof Element && !!t.closest('.explain-pop');

function listen(): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  /** what the pending timer will show */
  let next: HTMLElement | null = null;
  let quiet: HTMLElement | null = null;
  let lastKey = '';
  let at = '';
  const now = () => useShown.getState().shown;
  const later = (fn: () => void, ms: number, el: HTMLElement | null) => {
    clearTimeout(timer);
    next = el;
    timer = setTimeout(() => {
      next = null;
      fn();
    }, ms);
  };
  const cancel = () => {
    clearTimeout(timer);
    next = null;
  };
  const over = (e: PointerEvent) => {
    if (e.pointerType === 'touch') return;
    const here = `${e.clientX},${e.clientY}`;
    if (here === at) return;
    at = here;
    const el = owner(e.target);
    if (el !== quiet) quiet = null;
    const cur = now();
    if (cur?.how === 'pinned') return;
    if (el && el === cur?.el) return cancel();
    if (el && el !== quiet) {
      if (el !== next) later(() => el.isConnected && show(el, 'hover'), cur ? HIDE_MS : SHOW_MS, el);
    } else if (cur?.how === 'hover') later(hide, HIDE_MS, null);
    else cancel();
  };
  const out = (e: PointerEvent) => {
    if (e.relatedTarget || e.pointerType === 'touch') return;
    cancel();
    if (now()?.how === 'hover') hide();
  };
  const down = (e: PointerEvent) => {
    lastKey = '';
    at = `${e.clientX},${e.clientY}`;
    if (inBubble(e.target)) return;
    const el = owner(e.target);
    const cur = now();
    if (el?.hasAttribute('data-explain-tap')) return; // click decides
    cancel();
    quiet = el;
    if (cur) hide();
  };
  const click = (e: MouseEvent) => {
    const el = owner(e.target);
    if (!el?.hasAttribute('data-explain-tap')) return;
    cancel();
    const cur = now();
    if (cur?.el === el && cur.how === 'pinned') hide();
    else show(el, 'pinned');
  };
  const focus = (e: FocusEvent) => {
    if (inBubble(e.target)) return;
    const el = owner(e.target);
    const cur = now();
    if (el && el === e.target && lastKey === 'Tab') show(el, 'focus');
    else if (cur && cur.how !== 'hover' && el !== cur.el) hide();
  };
  const blur = () => {
    if (now()?.how === 'focus') hide();
  };
  const key = (e: KeyboardEvent) => {
    lastKey = e.key;
    const cur = now();
    if (e.key === 'Escape') {
      cancel();
      if (!cur) return;
      const back = inBubble(document.activeElement);
      hide();
      if (back) cur.el.focus();
      if (cur.how === 'pinned') {
        e.preventDefault();
        e.stopImmediatePropagation();
      }
    } else if (e.key === 'Tab' && cur?.how === 'pinned') {
      const link = document.querySelector<HTMLElement>('.explain-pop a');
      if (link && document.activeElement === cur.el && !e.shiftKey) {
        e.preventDefault();
        link.focus();
      } else if (link && document.activeElement === link) {
        cur.el.focus();
        if (e.shiftKey) e.preventDefault();
        else hide();
      }
    }
  };
  const types = [['pointermove', over], ['pointerout', out], ['pointerdown', down], ['click', click], ['focusin', focus], ['focusout', blur], ['keydown', key]] as [string, EventListener][];
  for (const [t, f] of types) window.addEventListener(t, f, true);
  return () => {
    cancel();
    for (const [t, f] of types) window.removeEventListener(t, f, true);
  };
}

function Points({ points }: { points: NonNullable<ReturnType<typeof term>>['points'] }) {
  if (!points?.length) return null;
  return (
    <ul>
      {points.map((p) => (typeof p === 'string' ? <li key={p}>{p}</li> : <li key={p[0]}><b>{p[0]}</b>: {p[1]}</li>))}
    </ul>
  );
}

function Bubble({ shown }: { shown: Shown }) {
  const box = useRef<HTMLDivElement>(null);
  const { el, id } = shown;
  const t = term(id);
  const inGame = useLocation().pathname.startsWith('/game/');
  const pinned = shown.how === 'pinned';
  const more = pinned && t?.more && !inGame && !el.closest('.modal') ? t.more : null;
  useLayoutEffect(() => {
    const place = () => {
      const b = box.current;
      if (!b) return;
      const r = el.getBoundingClientRect();
      const gone = !el.isConnected || (!r.width && !r.height) || r.bottom < 0 || r.top > innerHeight;
      if (gone) return void hide();
      const w = b.offsetWidth;
      const h = b.offsetHeight;
      const below = r.bottom + GAP + h <= innerHeight || r.top < innerHeight - r.bottom;
      b.style.left = `${Math.round(Math.max(GAP, Math.min(document.documentElement.clientWidth - w - GAP, r.left + r.width / 2 - w / 2)))}px`;
      b.style.top = `${Math.round(Math.max(GAP, Math.min(innerHeight - h - GAP, below ? r.bottom + GAP : r.top - GAP - h)))}px`;
    };
    place();
    const before = el.getAttribute('aria-describedby');
    el.setAttribute('aria-describedby', 'explain-pop');
    addEventListener('scroll', place, true);
    addEventListener('resize', place);
    const poll = setInterval(place, 250);
    return () => {
      if (before) el.setAttribute('aria-describedby', before);
      else el.removeAttribute('aria-describedby');
      removeEventListener('scroll', place, true);
      removeEventListener('resize', place);
      clearInterval(poll);
    };
  }, [el, id, pinned]);
  if (!t) return null;
  const stop = (e: { stopPropagation(): void }) => e.stopPropagation();
  return (
    <div ref={box} id="explain-pop" role="tooltip" className={cx('explain-pop', pinned && 'explain-pinned')} onPointerDown={stop} onMouseDown={stop} onClick={stop}>
      <strong>{t.title}</strong>
      <p>{t.text}</p>
      <Points points={t.points} />
      {el.dataset.explainNote && <p className="explain-note">{el.dataset.explainNote}</p>}
      {more && (
        <Link to={more} onClick={hide}>
          Read more
        </Link>
      )}
    </div>
  );
}

export function ExplainHost() {
  const shown = useShown((s) => s.shown);
  const { pathname } = useLocation();
  useEffect(listen, []);
  useEffect(() => void hide(), [pathname]);
  return shown ? <Bubble key={shown.id} shown={shown} /> : null;
}

export function WordList({ fold }: { fold?: boolean }) {
  return (
    <div className="word-list">
      {GAME_WORDS.map((g, i) => {
        const words = (
          <dl>
            {g.ids.map((id) => {
              const t = term(id)!;
              return (
                <div key={id}>
                  <dt>{t.title}</dt>
                  <dd>{t.text}</dd>
                </div>
              );
            })}
          </dl>
        );
        return fold ? (
          <details key={g.title} open={i === 0}>
            <summary>
              <h3>{g.title}</h3> <span className="muted">{g.ids.length}</span>
            </summary>
            {words}
          </details>
        ) : (
          <section key={g.title}>
            <h3>{g.title}</h3>
            {words}
          </section>
        );
      })}
    </div>
  );
}
