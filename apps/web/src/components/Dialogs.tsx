// Promise-based prompt/confirm dialogs and a context-menu host.
import { useEffect, useLayoutEffect, useRef, useState, type MouseEvent, type TouchEvent } from 'react';
import { create } from 'zustand';
import { symbolWords } from '../lib/mana';
import { GameText } from './ManaCost';
import { Modal } from './Modal';

interface DialogReq {
  title: string;
  kind: 'number' | 'text' | 'confirm';
  value: string;
  min?: number;
  max?: number;
  body?: string;
  /** return an error message to block OK (inline validation) */
  validate?: (v: string) => string | null;
  resolve(v: string | null): void;
}
const useDialog = create<{ req: DialogReq | null }>(() => ({ req: null }));

function open(req: Omit<DialogReq, 'resolve'>): Promise<string | null> {
  return new Promise((resolve) => {
    useDialog.getState().req?.resolve(null);
    useDialog.setState({ req: { ...req, resolve } });
  });
}

export async function askNumber(title: string, def = 1, min = 0, max = 999): Promise<number | null> {
  const v = await open({ title, kind: 'number', value: String(def), min, max });
  if (v == null) return null;
  const n = Number(v);
  return Number.isFinite(n) ? Math.max(min, Math.min(max, Math.trunc(n))) : null;
}
export function askText(title: string, def = '', validate?: (v: string) => string | null): Promise<string | null> {
  return open({ title, kind: 'text', value: def, validate });
}
export async function confirmDialog(title: string, body?: string): Promise<boolean> {
  return (await open({ title, kind: 'confirm', value: '', body })) === 'yes';
}

export function DialogHost() {
  const req = useDialog((s) => s.req);
  const [val, setVal] = useState('');
  useEffect(() => setVal(req?.value ?? ''), [req]);
  if (!req) return null;
  const err = req.kind === 'text' && req.validate ? req.validate(val) : null;
  const close = (v: string | null) => {
    req.resolve(v);
    useDialog.setState({ req: null });
  };
  return (
    <Modal title={req.title} onClose={() => close(null)}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (err) return;
          close(req.kind === 'confirm' ? 'yes' : val);
        }}
      >
        {req.body && <p className="muted">{req.body}</p>}
        {req.kind !== 'confirm' && (
          <input
            autoFocus
            className="input"
            style={{ width: '100%' }}
            type={req.kind === 'number' ? 'number' : 'text'}
            min={req.min}
            max={req.max}
            value={val}
            onChange={(e) => setVal(e.target.value)}
            maxLength={req.kind === 'text' ? 200 : undefined}
          />
        )}
        {err && <div className="warn-line small" role="alert">{err}</div>}
        <div className="row gap end" style={{ marginTop: 12 }}>
          <button type="button" className="btn" onClick={() => close(null)}>
            Cancel
          </button>
          <button type="submit" className="btn btn-primary" disabled={!!err} autoFocus={req.kind === 'confirm'}>
            {req.kind === 'confirm' ? 'Confirm' : 'OK'}
          </button>
        </div>
      </form>
    </Modal>
  );
}

// ------------------------------------------------------------ context menu --
export interface MenuItem {
  label?: string;
  onClick?: () => void;
  disabled?: boolean;
  title?: string;
  separator?: boolean;
  header?: boolean;
  danger?: boolean;
}
const useMenu = create<{ at: { x: number; y: number; items: MenuItem[]; title?: string } | null }>(() => ({ at: null }));

export function openMenu(x: number, y: number, items: MenuItem[], title?: string): void {
  useMenu.setState({ at: { x, y, items, title } });
}
export function closeMenu(): void {
  useMenu.setState({ at: null });
}

/** Right-click + long-press trigger props for any element. */
export function contextTrigger(items: () => MenuItem[], title?: () => string | undefined) {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let start: { x: number; y: number } | null = null;
  const clear = () => {
    if (timer) clearTimeout(timer);
    timer = null;
  };
  return {
    onContextMenu: (e: MouseEvent) => {
      e.preventDefault();
      e.stopPropagation();
      openMenu(e.clientX, e.clientY, items(), title?.());
    },
    onTouchStart: (e: TouchEvent) => {
      const t = e.touches[0]!;
      start = { x: t.clientX, y: t.clientY };
      clear();
      timer = setTimeout(() => {
        if (start) openMenu(start.x, start.y, items(), title?.());
      }, 520);
    },
    onTouchMove: (e: TouchEvent) => {
      const t = e.touches[0]!;
      if (start && Math.hypot(t.clientX - start.x, t.clientY - start.y) > 10) clear();
    },
    onTouchEnd: clear,
    onTouchCancel: clear,
  };
}

export function MenuHost() {
  const at = useMenu((s) => s.at);
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ x: 0, y: 0 });
  useEffect(() => {
    if (!at) return;
    const close = () => closeMenu();
    const key = (e: KeyboardEvent) => e.key === 'Escape' && close();
    const down = (e: MouseEvent | globalThis.MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) close();
    };
    window.addEventListener('mousedown', down);
    window.addEventListener('keydown', key);
    window.addEventListener('scroll', close, true);
    window.addEventListener('resize', close);
    return () => {
      window.removeEventListener('mousedown', down);
      window.removeEventListener('keydown', key);
      window.removeEventListener('scroll', close, true);
      window.removeEventListener('resize', close);
    };
  }, [at]);
  // its own size, before it is drawn: not squeezed by the edge it opens at, nor scaled by its opening animation
  useLayoutEffect(() => {
    if (!at || !ref.current) return;
    const { offsetWidth: w, offsetHeight: h } = ref.current;
    setPos({ x: Math.max(6, Math.min(at.x, window.innerWidth - w - 6)), y: Math.max(6, Math.min(at.y, window.innerHeight - h - 6)) });
  }, [at]);
  if (!at) return null;
  return (
    <div ref={ref} className="ctx-menu" style={{ left: pos.x || at.x, top: pos.y || at.y }} role="menu" onContextMenu={(e) => e.preventDefault()}>
      {at.title && <div className="ctx-title">{at.title}</div>}
      {at.items.map((it, i) =>
        it.separator ? (
          <div key={i} className="ctx-sep" />
        ) : it.header ? (
          <div key={i} className="ctx-head">
            <GameText text={it.label ?? ''} />
          </div>
        ) : (
          <button
            key={i}
            role="menuitem"
            className={`ctx-item ${it.danger ? 'danger' : ''}`}
            disabled={it.disabled}
            title={it.title && symbolWords(it.title)}
            onClick={() => {
              closeMenu();
              it.onClick?.();
            }}
          >
            <GameText text={it.label ?? ''} />
          </button>
        ),
      )}
    </div>
  );
}
