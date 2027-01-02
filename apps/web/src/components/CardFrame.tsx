// Card rendering
import { symbolWords } from '../lib/mana';
import { readableKeywords } from '../game/forgeText';
import type { CSSProperties } from 'react';
import { tokenArtId, type ArtCode, type CardView, type ClientCard, type ClientToken, type SupportLevel } from '@commandery/shared';
import { artCropUrl, imageOf, useChosenRef, useImageHealth, useImageSet, type ImageRef } from '../cards/images';
import { ArtPanel } from './ArtPanel';
import { useSettings } from '../lib/settings';
import { ManaCost, RichText } from './ManaCost';
import { counterInfo, sortedCounters } from '../game/readability';
import { counterTerm, keywordTerm, type TermId } from '../lib/glossary';

const capFirst = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);
import { cx } from '../lib/util';

export interface CardDisplay {
  key: string;
  name: string;
  manaCost?: string | null;
  typeLine?: string;
  oracle?: string;
  power?: string | number;
  toughness?: string | number;
  loyalty?: string | number;
  defense?: string | number;
  colors: string[];
  image?: ImageRef;
  faceIndex: number;
  artFace?: number;
  /** Face-down / unknown card. */
  hidden?: boolean;
  support?: SupportLevel;
  notes?: string[];
  words?: TermId[];
  altFaces?: CardFaceText[];
}

export interface CardFaceText {
  name: string;
  manaCost?: string | null;
  typeLine?: string;
  oracle?: string;
  power?: string | number;
  toughness?: string | number;
  loyalty?: string | number;
  defense?: string | number;
}

function otherFaces(card: ClientCard | undefined, faceIndex: number): CardFaceText[] | undefined {
  if (!card || card.faces.length < 2) return undefined;
  return card.faces
    .filter((_, i) => i !== faceIndex)
    .map((f) => ({ name: f.name, manaCost: f.manaCost, typeLine: f.typeLine, oracle: f.oracle, power: f.power, toughness: f.toughness, loyalty: f.loyalty, defense: f.defense }));
}

export function displayFromClient(card: ClientCard, faceIndex = 0, art?: Record<string, ArtCode>): CardDisplay {
  const f = card.faces[faceIndex] ?? card.faces[0]!;
  return {
    key: card.id + ':' + faceIndex,
    name: f.name,
    manaCost: f.manaCost,
    typeLine: f.typeLine,
    oracle: f.oracle,
    power: f.power,
    toughness: f.toughness,
    loyalty: f.loyalty,
    defense: f.defense,
    colors: f.colors,
    image: imageOf(card, art?.[card.id]),
    faceIndex,
    support: card.support,
    altFaces: otherFaces(card, faceIndex),
  };
}

const tokenImage = (t: ClientToken): ImageRef | undefined => t.image && { ...t.image, card: tokenArtId(t.id) };

export function displayFromToken(t: ClientToken): CardDisplay {
  return { key: 'tok:' + t.id, name: t.name, typeLine: t.typeLine, oracle: t.oracle, power: t.power, toughness: t.toughness, colors: t.colors, image: tokenImage(t), faceIndex: 0 };
}

export function displayFromView(o: CardView, card?: ClientCard, token?: ClientToken, artCard?: ClientCard, art?: Record<string, ArtCode>): CardDisplay {
  if (!o.name && !card && !token) return { key: o.id, name: 'Face-down card', colors: [], faceIndex: 0, hidden: true };
  const face = card?.faces[o.faceIndex] ?? card?.faces[0];
  const pic = o.isToken ? artCard : card;
  const notes: string[] = [];
  if (o.chosenTypes?.length) notes.push(`Chosen type: ${o.chosenTypes.join(', ')}`);
  if (o.exiledWith?.length) notes.push(`Exiled with it: ${o.exiledWith.join(', ')}`);
  if (o.sector) notes.push(`Sector: ${o.sector.charAt(0).toUpperCase()}${o.sector.slice(1)}`);
  if (o.damage) notes.push(`Damage: ${o.damage}`);
  for (const [k, v] of sortedCounters(o.counters)) notes.push(capFirst(counterInfo(k, v).full));
  const kws = readableKeywords(o.keywords);
  if (kws.length) notes.push('Keywords: ' + kws.join(', '));
  if (o.suspected) notes.push('Suspected');
  // Celestial Archon
  const bestow = o.keywords.find((k) => k.startsWith('Bestow:'))?.split(':')[1];
  if (bestow && !o.attachedTo && o.zone === 'battlefield') notes.push("Not attached to a creature, so its “enchanted creature” text does nothing. It attaches only when cast for its bestow cost.");
  if (bestow && o.zone === 'hand') notes.push(`Cast normally, it is a creature and boosts nothing else. To attach it to a creature, cast it for its bestow cost: ${symbolWords(bestow.split(/\s+/).map((x) => `{${x}}`).join(''))}`);
  if (o.prepared) notes.push(`Prepared: ${o.prepared.name} can be cast for ${symbolWords(o.prepared.manaCost)}`);
  const sick = o.summoningSick && o.zone === 'battlefield' && o.types?.includes('creature');
  const words = [...new Set([...(o.suspected ? ['suspected' as const] : []), ...(o.prepared ? ['prepared' as const] : []), ...(sick ? ['sick' as const] : []), ...(/\bemblem\b/i.test(`${o.name} ${o.typeLine}`) ? ['emblem' as const] : []), ...sortedCounters(o.counters).map(([k]) => counterTerm(k)), ...o.keywords.flatMap((k) => keywordTerm(k) ?? [])])];
  return {
    key: o.id,
    name: o.name ?? face?.name ?? token?.name ?? 'Unknown',
    manaCost: o.manaCost ?? face?.manaCost ?? null,
    typeLine: o.typeLine ?? face?.typeLine ?? token?.typeLine,
    oracle: o.text ?? face?.oracle ?? token?.oracle,
    power: o.power ?? face?.power ?? token?.power,
    toughness: o.toughness ?? face?.toughness ?? token?.toughness,
    loyalty: o.loyalty ?? face?.loyalty,
    defense: o.defense ?? face?.defense,
    colors: o.colors ?? face?.colors ?? token?.colors ?? [],
    image: o.isToken && !artCard ? token && tokenImage(token) : o.faceDown && !o.cardId ? undefined : pic && imageOf(pic, art?.[pic.id]),
    faceIndex: o.faceIndex,
    artFace: o.isToken ? o.artFace : undefined,
    hidden: o.faceDown && !o.name,
    support: o.support,
    notes,
    words,
    altFaces: o.faceDown && !o.name ? undefined : otherFaces(card, o.faceIndex),
  };
}

function frameColor(colors: string[], typeLine?: string): string {
  if (typeLine?.includes('Land') && !colors.length) return 'land';
  if (colors.length === 0) return 'art';
  if (colors.length > 1) return 'gold';
  return colors[0]!.toLowerCase();
}

export type CardSize = 'xs' | 'sm' | 'md' | 'lg';

export function CardFrame({ d, size = 'md', className, style, halves, readable }: { d: CardDisplay; size?: CardSize; className?: string; style?: CSSProperties; halves?: boolean; /** Japanese art: show the usual card */ readable?: boolean }) {
  const chosen = useChosenRef(d.image);
  const image = readable && chosen?.hard ? { ...d.image!, plain: true } : chosen;
  const imageSize = useSettings((s) => s.imageSize);
  const set = useImageSet(d.hidden ? undefined : image && { ...image, plain: true });
  const off = useSettings((s) => s.textOnly);
  const artFace = d.artFace ?? d.faceIndex;
  const crop = artCropUrl(set?.normal[artFace] ?? set?.normal[0]);
  const cropBroken = useImageHealth((s) => !!crop && s.broken.has(crop));
  const useSmall = size === 'xs' || size === 'sm' || (size === 'md' && imageSize === 'small');
  const url = set ? (useSmall ? set.small : set.normal)[artFace] ?? (useSmall ? set.small : set.normal)[0] : undefined;
  if (d.hidden) {
    return (
      <div className={cx('card', 'card-' + size, 'card-back', className)} style={style} title="Face-down card">
        <span>?</span>
      </div>
    );
  }
  if (url && !image?.borrowed) {
    return (
      <div className={cx('card', 'card-' + size, 'card-img', className)} style={style}>
        <img src={url} alt={d.name} loading="lazy" draggable={false} />
      </div>
    );
  }
  const fc = frameColor(d.colors, d.typeLine);
  const hasPT = d.power != null && d.toughness != null;
  return (
    <div className={cx('card', 'card-' + size, 'card-text', !off && 'card-art', 'fc-' + fc, className)} style={style}>
      <div className="card-head">
        <span className="card-name">{d.name}</span>
        {d.manaCost ? <ManaCost cost={d.manaCost} size="sm" /> : null}
      </div>
      {!off && <ArtPanel name={d.name} typeLine={d.typeLine} colors={d.colors} url={cropBroken ? null : crop} />}
      <div className="card-type">{d.typeLine}</div>
      {size !== 'xs' && (d.oracle || (halves && d.altFaces)) ? (
        <div className="card-oracle">
          {d.oracle ? <RichText text={d.oracle} /> : null}
          {halves && d.altFaces?.map((f) => (
            <div key={f.name} className="card-half">
              <div className="card-head">
                <span className="card-name">{f.name}</span>
                {f.manaCost ? <ManaCost cost={f.manaCost} size="sm" /> : null}
              </div>
              <div className="card-type">{f.typeLine}</div>
              {f.oracle ? <RichText text={f.oracle} /> : null}
            </div>
          ))}
        </div>
      ) : null}
      {hasPT ? (
        <div className="card-pt">
          {d.power}/{d.toughness}
        </div>
      ) : d.loyalty != null ? (
        <div className="card-pt">◆{d.loyalty}</div>
      ) : d.defense != null ? (
        <div className="card-pt">▣{d.defense}</div>
      ) : null}
    </div>
  );
}
