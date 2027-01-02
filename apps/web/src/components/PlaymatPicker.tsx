import { useSettings, type Playmats } from '../lib/settings';
import { cx } from '../lib/util';

export function PlaymatPicker({ small = false }: { small?: boolean }) {
  const playmats = useSettings((s) => s.playmats);
  const set = useSettings((s) => s.set);
  return (
    <label className={cx('row gap', small && 'small')}>
      Commander playmats
      <select className="input input-sm" value={playmats} aria-label="Commander playmats" onChange={(e) => set({ playmats: e.target.value as Playmats })}>
        <option value="all">everyone's</option>
        <option value="mine">only mine</option>
        <option value="off">off</option>
      </select>
    </label>
  );
}
