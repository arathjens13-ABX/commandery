import { useEffect, useId, useRef, type ReactNode } from 'react';

const FOCUSABLE = 'a[href],button:not([disabled]),input:not([disabled]):not([type=hidden]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';
/** open modals, topmost last: only the topmost reacts to Escape / Tab */
const stack: symbol[] = [];

export function Modal({ title, onClose, children, wide, footer, label }: { title?: ReactNode; onClose?: () => void; children: ReactNode; wide?: boolean; footer?: ReactNode; /** accessible name when there is no title */ label?: string }) {
  const titleId = useId();
  const box = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    const me = Symbol('modal');
    stack.push(me);
    const opener = document.activeElement as HTMLElement | null;
    const el = box.current;
    // focus: an autofocus field if the content has one, else the dialog itself
    if (el && !el.contains(document.activeElement)) {
      const first = el.querySelector<HTMLElement>('.modal-body input:not([type=hidden]), .modal-body textarea, .modal-body select, .modal-body button');
      (first ?? el).focus({ preventScroll: true });
    }
    const h = (e: KeyboardEvent) => {
      if (stack[stack.length - 1] !== me) return;
      if (e.key === 'Escape') {
        if (closeRef.current) {
          e.stopPropagation();
          closeRef.current();
        }
      } else if (e.key === 'Tab' && el) {
        const items = [...el.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((x) => x.offsetParent !== null || x === document.activeElement);
        if (!items.length) {
          e.preventDefault();
          el.focus();
          return;
        }
        const firstEl = items[0]!;
        const lastEl = items[items.length - 1]!;
        const act = document.activeElement;
        if (e.shiftKey && (act === firstEl || act === el)) {
          e.preventDefault();
          lastEl.focus();
        } else if (!e.shiftKey && act === lastEl) {
          e.preventDefault();
          firstEl.focus();
        } else if (!el.contains(act)) {
          e.preventDefault();
          firstEl.focus();
        }
      }
    };
    window.addEventListener('keydown', h, true);
    return () => {
      window.removeEventListener('keydown', h, true);
      const i = stack.indexOf(me);
      if (i >= 0) stack.splice(i, 1);
      if (opener && document.contains(opener)) opener.focus({ preventScroll: true });
    };
  }, []);
  const named = title != null && title !== '';
  return (
    <div
      className="modal-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose?.();
      }}
    >
      <div ref={box} tabIndex={-1} className={`modal ${wide ? 'modal-wide' : ''}`} role="dialog" aria-modal="true" aria-labelledby={named ? titleId : undefined} aria-label={named ? undefined : label}>
        {named && (
          <div className="modal-head">
            <h2 className="modal-title" id={titleId}>
              {title}
            </h2>
            {onClose && (
              <button className="btn btn-ghost" onClick={onClose} aria-label="Close dialog">
                <span aria-hidden>✕</span>
              </button>
            )}
          </div>
        )}
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-foot">{footer}</div>}
      </div>
    </div>
  );
}
