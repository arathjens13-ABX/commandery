import { picturesBlocked, retryImages, useImageHealth } from '../cards/images';
import { useSettings } from '../lib/settings';
import { cx } from '../lib/util';

/** One-click card art on/off (the same setting as Settings -> Card images). */
export function ImagesToggle({ className, compact }: { className?: string; compact?: boolean }) {
  const off = useSettings((s) => s.textOnly);
  const set = useSettings((s) => s.set);
  return (
    <button
      type="button"
      className={cx('btn btn-sm img-toggle', !off && 'btn-on', className)}
      aria-pressed={!off}
      onClick={() => set({ textOnly: !off })}
      title={off ? 'Card art is off (text cards). Click to load card art from Scryfall.' : 'Card art is on. Click to switch to text-only cards.'}
    >
      {compact ? 'Art' : 'Card art'}: {off ? 'Off' : 'On'}
    </button>
  );
}

/** Subtle notice shown when the image service could not be reached. */
export function ImageNotice() {
  const lookups = useImageHealth((s) => s.failed);
  const blocked = useImageHealth((s) => s.silent || picturesBlocked(s.broken));
  const off = useSettings((s) => s.textOnly);
  const set = useSettings((s) => s.set);
  if (!(lookups || blocked) || off) return null;
  return (
    <div className="image-notice small" role="status">
      <span>{blocked ? 'Card pictures are not loading, so cards are shown as text.' : 'Some card pictures could not be looked up, so those cards are shown as text.'} It will keep trying. A VPN, work network or ad blocker can cause this.</span>
      <button className="btn-link" onClick={retryImages}>
        Retry
      </button>
      <span aria-hidden>·</span>
      <button className="btn-link" onClick={() => set({ textOnly: true })}>
        Stop trying (text only)
      </button>
    </div>
  );
}
