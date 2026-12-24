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

const plain = (s: string) => s.trim().toLowerCase();

export function DeckHero({ name, commanders, cards, identity, meta, facts, aside, slim, className, children }: {
  name: string;
  commanders: string[];
  /** Card data of the commanders, for the art. */
  cards: ClientCard[];
  identity: string[];
  /** Extra words after the commander line. */
  meta?: ReactNode;
  /** One line of numbers under the commander line. */
  facts?: ReactNode;
  /** Shown on the right where there is room. */
  aside?: ReactNode;
  slim?: boolean;
  className?: string;
  children?: ReactNode;
}) {
  const leaders = commanders.join(' + ');
  return (
    <section className={cx('deck-hero', slim && 'slim', !!aside && 'has-aside', className)} aria-label="Your deck">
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
      <div className="dh-main">
        <h2 className={cx('dh-name', name.length > 34 ? 'xlong' : name.length > 24 && 'long')} title={name}>
          {name}
        </h2>
        <p className="dh-sub">
          {/* a deck is often named after its commander: say it once */}
          {leaders && plain(leaders) !== plain(name) && <span className="dh-leaders">{leaders}</span>}
          {identity.length > 0 && <ColorPips colors={identity} size="sm" />}
          {meta}
        </p>
        {facts && <p className="dh-stats">{facts}</p>}
        {children}
      </div>
      {aside && <div className="dh-aside">{aside}</div>}
    </section>
  );
}
