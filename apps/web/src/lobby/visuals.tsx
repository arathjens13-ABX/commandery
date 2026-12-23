// Lobby visuals: commander portraits and the round-table diagrams used for open tables and the table room.
import { useEffect } from 'react';
import { normalizeName, type ClientCard } from '@commandery/shared';
import { artFocus } from '../cards/artFocus';
import { artCropUrl, useImageHealth, useImageSet } from '../cards/images';
import { useCardCache } from '../cards/store';
import { cx } from '../lib/util';

/** Card data for commander names (looked up in the local card DB; missing names are skipped). */
export function useCommanderCards(names: string[]): ClientCard[] {
  const key = names.join('|');
  const byName = useCardCache((s) => s.byName);
  const byId = useCardCache((s) => s.byId);
  useEffect(() => {
    if (names.length) void useCardCache.getState().ensureNames(names);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return names.map((n) => byId[byName[normalizeName(n)] ?? byName[normalizeName(n.split('//')[0]!.trim())] ?? '']).filter((c): c is ClientCard => !!c);
}

const ORDER = ['W', 'U', 'B', 'R', 'G'] as const;
export function identityOf(cards: ClientCard[]): string[] {
  const s = new Set<string>(cards.flatMap((c) => c.colorIdentity));
  return ORDER.filter((c) => s.has(c));
}

function PortraitFace({ card, name }: { card?: ClientCard; name: string }) {
  const set = useImageSet(card?.image);
  const full = set?.normal[0];
  const cropUrl = artCropUrl(full);
  const crop = useImageHealth((s) => cropUrl && s.broken.has(cropUrl)) ? null : cropUrl;
  const url = crop ?? full;
  const { x, top, bottom } = artFocus(card?.image);
  // a face fills about two thirds of the frame; one that already fills the painting is left alone
  const zoom = Math.min(2, Math.max(1, 65 / (bottom - top)));
  const ident = card ? card.colorIdentity : [];
  const bands = ident.length ? ident.map((c) => `var(--mana-${c.toLowerCase()})`) : ['var(--mana-n)'];
  const grad = bands.length === 1 ? `${bands[0]}, ${bands[0]}` : bands.join(', ');
  return (
    <span className={cx('portrait-face', url && 'has-art')} style={{ ['--ident' as string]: `linear-gradient(135deg, ${grad})` }}>
      {url ? <img className={crop ? undefined : 'whole-card'} style={crop ? { objectPosition: `${x}% 0`, transformOrigin: `50% ${(top + bottom) / 2}%`, transform: `scale(${zoom.toFixed(2)})` } : undefined} src={url} alt="" draggable={false} /> : <b aria-hidden>{name.trim().charAt(0)}</b>}
    </span>
  );
}

/** Commander art cropped to the illustration; colour-identity bands with an initial when there is no art. */
export function CommanderPortrait({ names, size = 'md', className }: { names: string[]; size?: 'xs' | 'sm' | 'md' | 'lg'; className?: string }) {
  const cards = useCommanderCards(names);
  const shown = names.length ? names.slice(0, 2) : ['?'];
  return (
    <span className={cx('portrait', `portrait-${size}`, shown.length > 1 && 'portrait-pair', className)} aria-hidden>
      {shown.map((n) => (
        <PortraitFace key={n} name={n} card={cards.find((c) => normalizeName(c.name) === normalizeName(n) || c.faces.some((f) => normalizeName(f.name) === normalizeName(n)))} />
      ))}
    </span>
  );
}

/** Seat positions around an oval, first seat at the bottom (where "you" sit), going clockwise. Percent of the box. */
export function seatPositions(n: number, rx = 42, ry = 38): { x: number; y: number }[] {
  return Array.from({ length: n }, (_, i) => {
    const a = Math.PI / 2 + (i * 2 * Math.PI) / n;
    return { x: 50 + rx * Math.cos(a), y: 50 + ry * Math.sin(a) };
  });
}

export type SeatMark = 'you' | 'player' | 'bot' | 'open' | 'ready';

/** Small round-table diagram: one mark per seat. */
export function TableGlyph({ seats, size = 88, label }: { seats: SeatMark[]; size?: number; label?: string }) {
  const pos = seatPositions(seats.length, 38, 38);
  return (
    <svg className="table-glyph" width={size} height={size} viewBox="0 0 100 100" role={label ? 'img' : undefined} aria-label={label} aria-hidden={label ? undefined : true}>
      <circle className="tg-top" cx="50" cy="50" r="24" />
      <circle className="tg-rim" cx="50" cy="50" r="19" />
      {pos.map((p, i) => (
        <circle key={i} className={`tg-seat tg-${seats[i]}`} cx={p.x} cy={p.y} r={seats.length > 4 ? 8 : 9.5} />
      ))}
    </svg>
  );
}
