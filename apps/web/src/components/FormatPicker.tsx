// The formats: the same switch in the lobby and on the ladder, tier and player pages.
import { FORMATS, type FormatId } from '@commandery/shared';
import { ExplainButton, explains } from './Explain';
import { cx } from '../lib/util';

export const PLAYABLE_FORMATS = Object.values(FORMATS).filter((f) => f.enabled);

export function FormatPicker({ value, onChange, disabled, className }: { value: FormatId; onChange(f: FormatId): void; disabled?: boolean; className?: string }) {
  return (
    <div className={cx('format-line', className)}>
      <div className="seg format-pick" role="group" aria-label="Format">
        {PLAYABLE_FORMATS.map((f) => (
          <button key={f.id} type="button" className={cx('seg-opt', value === f.id && 'on')} aria-pressed={value === f.id} disabled={disabled} onClick={() => onChange(f.id)} {...explains(f.id)}>
            {f.name}
          </button>
        ))}
      </div>
      <ExplainButton id="formats" label="What do these mean?" />
    </div>
  );
}

export function FormatSelect({ value, onChange, className = 'input' }: { value: FormatId; onChange(f: FormatId): void; className?: string }) {
  return (
    <span className="format-select">
      <select className={className} aria-label="Format" value={value} onChange={(e) => onChange(e.target.value as FormatId)} {...explains(value)}>
        {PLAYABLE_FORMATS.map((f) => (
          <option key={f.id} value={f.id}>
            {f.name}
          </option>
        ))}
      </select>
      <ExplainButton id="formats" label="What do these mean?" />
    </span>
  );
}
