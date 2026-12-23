import { useEffect } from 'react';
import { GameText } from './ManaCost';
import { useToasts } from '../net/stores';

export function Toasts() {
  const items = useToasts((s) => s.items);
  const dismiss = useToasts((s) => s.dismiss);
  // keyboard users: Ctrl/Cmd+Z runs the newest "Undo" toast (they auto-dismiss after 15 s, so the button is not always reachable)
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.key.toLowerCase() !== 'z') return;
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
      const undo = [...useToasts.getState().items].reverse().find((x) => x.action?.label === 'Undo');
      if (!undo) return;
      e.preventDefault();
      undo.action!.run();
      dismiss(undo.id);
    };
    document.addEventListener('keydown', h);
    return () => document.removeEventListener('keydown', h);
  }, [dismiss]);
  return (
    <div className="toasts" role="status" aria-live="polite">
      {items.map((t) => (
        <div key={t.id} className={`toast toast-${t.kind}`} onClick={() => dismiss(t.id)} onKeyDown={(e) => e.key === 'Escape' && dismiss(t.id)}>
          <GameText text={t.text} />
          {t.action && (
            <button
              className="btn btn-xs toast-action"
              onClick={(e) => {
                e.stopPropagation();
                t.action!.run();
                dismiss(t.id);
              }}
              title={t.action.label === 'Undo' ? 'Ctrl+Z also works' : undefined}
            >
              {t.action.label}
            </button>
          )}
        </div>
      ))}
    </div>
  );
}
