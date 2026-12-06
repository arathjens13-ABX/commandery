import { useEffect, useId, useMemo, useRef, useState } from 'react';
import type { PreconDeck } from '@commandery/shared';
import { NAV_INITIAL, navReduce, type NavState } from '../decks/searchNav';
import { filterPrecons, preconLabel } from './quickPlay';

/** Searchable precon dropdown (combobox): type to filter by name, set or commander; arrows + Enter to choose. */
export function PreconPicker({ precons, value, onChange, disabled }: { precons: PreconDeck[]; value: PreconDeck | null; onChange(p: PreconDeck): void; disabled?: boolean }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const [nav, setNav] = useState<NavState>(NAV_INITIAL);
  const id = useId();
  const box = useRef<HTMLDivElement>(null);
  const list = useMemo(() => filterPrecons(precons, q, 50), [precons, q]);
  useEffect(() => setNav(NAV_INITIAL), [q, open]);
  useEffect(() => {
    if (!open) return;
    const h = (e: MouseEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', h);
    return () => document.removeEventListener('mousedown', h);
  }, [open]);
  useEffect(() => {
    if (nav.active >= 0) document.getElementById(`${id}-${nav.active}`)?.scrollIntoView({ block: 'nearest' });
  }, [nav.active, id]);
  const pick = (p: PreconDeck) => {
    onChange(p);
    setOpen(false);
    setQ('');
  };
  return (
    <div className="precon-picker" ref={box}>
      <input
        className="input"
        role="combobox"
        aria-label="Choose a precon deck"
        aria-expanded={open}
        aria-controls={`${id}-list`}
        aria-autocomplete="list"
        aria-activedescendant={open && nav.active >= 0 ? `${id}-${nav.active}` : undefined}
        placeholder="Search precons by name, set or commander..."
        disabled={disabled}
        value={open ? q : value ? preconLabel(value) : ''}
        onFocus={(e) => {
          setOpen(true);
          e.currentTarget.select();
        }}
        onClick={() => setOpen(true)}
        onChange={(e) => {
          setQ(e.target.value);
          setOpen(true);
        }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            setOpen(true);
            setNav((s) => navReduce(s, e.key as 'ArrowDown' | 'ArrowUp', list.length));
          } else if (e.key === 'Enter' && open && list.length) {
            e.preventDefault();
            pick(list[nav.active >= 0 ? nav.active : 0]!);
          } else if (e.key === 'Escape' && open) {
            e.stopPropagation();
            setOpen(false);
            setQ('');
          }
        }}
      />
      {open && (
        <ul id={`${id}-list`} role="listbox" aria-label="Precon decks" className="precon-pop">
          {list.map((p, i) => (
            <li key={p.id} id={`${id}-${i}`} role="option" aria-selected={value?.id === p.id} className={nav.active === i ? 'on' : value?.id === p.id ? 'cur' : undefined} onMouseDown={(e) => e.preventDefault()} onClick={() => pick(p)}>
              <strong>{p.name}</strong> <span className="badge">{p.set}</span>
              <div className="muted small">{p.commanders.join(' + ')}</div>
            </li>
          ))}
          {!list.length && <li className="muted small" role="option" aria-selected="false" aria-disabled>No precon matches "{q}".</li>}
        </ul>
      )}
    </div>
  );
}
