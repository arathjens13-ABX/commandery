import type { CardImage, CardPicture } from './cards.js';

/** A chosen printing: set/number|picture id|marks|artist */
export type ArtCode = string;

/** code, year, painting, looks, language, other printed name */
export type ArtRow = [code: ArtCode, year: number, painting: number, looks: string, lang?: string, as?: string];

export interface ArtFile {
  sets: Record<string, string>;
  cards: Record<string, ArtRow[]>;
}

export interface ChosenArt extends CardImage {
  pic: CardPicture;
  /** Japanese, textless */
  hard?: boolean;
}

const ART_RE = /^([a-z0-9]{2,8})\/([^|/\s]{1,14})\|([\w-]{22})\|(2?[WS]?h?)\|([^|]{0,120})$/;

export function readArt(code: unknown): ChosenArt | null {
  const m = typeof code === 'string' ? ART_RE.exec(code) : null;
  if (!m) return null;
  const marks = m[4]!;
  const frame = marks.includes('W') ? 'walker' : marks.includes('S') ? 'showcase' : undefined;
  return {
    scryfallSet: m[1]!,
    collectorNumber: m[2]!,
    pic: { id: m[3]!, artist: m[5]!, ...(marks.includes('2') ? { back: true } : {}), ...(frame ? { frame } : {}) },
    ...(marks.includes('h') ? { hard: true } : {}),
  };
}

/** cmm/703 */
export const artPrinting = (code: ArtCode): string => code.slice(0, code.indexOf('|'));

export const tokenArtId = (tokenId: string): string => `tok:${tokenId}`;

/** Which file holds a card's printings */
export function artFileOf(cardId: string): string {
  let h = 0;
  for (let i = 0; i < cardId.length; i++) h = (Math.imul(h, 31) + cardId.charCodeAt(i)) >>> 0;
  return (h % 256).toString(16).padStart(2, '0');
}

export function findArt(rows: readonly ArtRow[] | undefined, printing: string): ArtCode | undefined {
  const k = `${printing.toLowerCase()}|`;
  return rows?.find((r) => r[0].toLowerCase().startsWith(k))?.[0];
}

export const ART_MAX = 400;

export function readArtMap(raw: unknown): Record<string, ArtCode> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  return Object.fromEntries(Object.entries(raw).filter(([id, c]) => /^[a-z0-9:_-]{1,160}$/.test(id) && readArt(c)).slice(0, ART_MAX)) as Record<string, ArtCode>;
}
