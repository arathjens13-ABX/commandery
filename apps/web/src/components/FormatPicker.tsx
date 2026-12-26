// Commander or Duel Commander: the same switch in the lobby and on the ladder, tier and player pages.
import { FORMATS, type FormatId } from '@commandery/shared';
import { cx } from '../lib/util';

export const PLAYABLE_FORMATS = Object.values(FORMATS).filter((f) => f.enabled);

export function FormatPicker({ value, onChange, disabled, className }: { value: FormatId; onChange(f: FormatId): void; disabled?: boolean; className?: string }) {
  return (
    <div className={cx('seg format-pick', className)} role="group" aria-label="Format">
      {PLAYABLE_FORMATS.map((f) => (
        <button key={f.id} type="button" className={cx('seg-opt', value === f.id && 'on')} aria-pressed={value === f.id} disabled={disabled} onClick={() => onChange(f.id)}>
          {f.name}
        </button>
      ))}
    </div>
  );
}

export function FormatSelect({ value, onChange, className = 'input' }: { value: FormatId; onChange(f: FormatId): void; className?: string }) {
  return (
    <select className={className} aria-label="Format" value={value} onChange={(e) => onChange(e.target.value as FormatId)}>
      {PLAYABLE_FORMATS.map((f) => (
        <option key={f.id} value={f.id}>
          {f.name}
        </option>
      ))}
    </select>
  );
}
