// The deck block at the top of the lobby and the deck builder: name, commander, art, and whatever actions the page offers.
import type { ReactNode } from 'react';
import type { ClientCard } from '@commandery/shared';
import { artFocus, artPosition } from '../cards/artFocus';
import { artCropUrl, useImageHealth, useImageSet } from '../cards/images';
import { cx } from '../lib/util';
import { ColorPips } from './ManaCost';

function Art({ card }: { card: ClientCard }) {
  const set = useImageSet(card.image);
  const full = set?.normal[0];
  const cropUrl = artCropUrl(set?.large?.[0] ?? full);
  const crop = useImageHealth((s) => cropUrl && s.broken.has(cropUrl)) ? null : cropUrl;
  if (!full) return null;
  return (
    <figure className="dh-art">
      <img key={full} className={crop ? `frame-${set?.frame ?? 'none'}` : 'whole-card'} style={crop ? { objectPosition: artPosition(artFocus(card.image)) } : undefined} src={crop ?? full} alt="" draggable={false} />
      <figcaption>
        {set?.artist ? `Art by ${set.artist}. ` : ''}™ &amp; © Wizards of the Coast
      </figcaption>
    </figure>
  );
}

export function DeckHero({ name, commanders, cards, identity, meta, stats, slim, className, children }: {
  name: string;
  commanders: string[];
  /** Card data of the commanders, for the art. */
  cards: ClientCard[];
  identity: string[];
  /** Extra words after the commander line. */
  meta?: ReactNode;
  stats?: [value: ReactNode, label: string][];
  slim?: boolean;
  className?: string;
  children?: ReactNode;
}) {
  return (
    <section className={cx('deck-hero', slim && 'slim', className)} aria-label="Your deck">
      <div className="dh-main">
        <h2 className={cx('dh-name', name.length > 34 ? 'xlong' : name.length > 20 && 'long')} title={name}>
          {name}
        </h2>
        <p className="dh-sub">
          {commanders.length > 0 && <span>{commanders.join(' + ')}</span>}
          {identity.length > 0 && <ColorPips colors={identity} size="sm" />}
          {meta}
        </p>
        {stats && (
          <dl className="dh-stats">
            {stats.map(([v, label]) => (
              <div key={label}>
                <dt>{label}</dt>
                <dd>{v}</dd>
              </div>
            ))}
          </dl>
        )}
        {children}
      </div>
      <div className={cx('dh-arts', cards.length > 1 && 'pair')} aria-hidden={cards.length ? undefined : true}>
        {cards.length > 0 && (
          <span className="dh-noart" aria-hidden>
            <ColorPips colors={identity} size="lg" />
          </span>
        )}
        {cards.slice(0, 2).map((c) => (
          <Art key={c.id} card={c} />
        ))}
      </div>
    </section>
  );
}
