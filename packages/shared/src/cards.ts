import type { FormatId } from './game.js';

export type Color = 'W' | 'U' | 'B' | 'R' | 'G';
export const COLORS: Color[] = ['W', 'U', 'B', 'R', 'G'];

export interface ScriptAbility {
  kind: 'SP' | 'AB' | 'DB' | 'T' | 'S' | 'R';
  api: string;
  params: Record<string, string>;
  raw: string;
}

export interface CardTypes {
  supertypes: string[]; // Legendary, Basic, Snow, World
  cardTypes: string[];
  subtypes: string[];
}

export interface CardFace {
  name: string;
  /** Normalised to Scryfall style */
  manaCost: string | null;
  cmc: number;
  colors: Color[];
  types: CardTypes;
  typeLine: string;
  oracle: string; // Oracle text with real newlines
  power?: string;
  toughness?: string;
  loyalty?: string;
  defense?: string;
  /** Raw K */
  keywords: string[];
  abilities: ScriptAbility[];
  triggers: ScriptAbility[];
  statics: ScriptAbility[];
  replacements: ScriptAbility[];
  svars: Record<string, string>;
}

export type Layout =
  | 'normal'
  | 'transform' // DoubleFaced
  | 'modal_dfc' // Modal
  | 'split'
  | 'adventure'
  | 'flip'
  | 'meld'
  | 'omen'
  | 'prepare'
  | 'specialize'
  | 'vengeance'
  | 'other';

export type Legality = 'legal' | 'banned' | 'not_legal';

export type PartnerKind =
  | { kind: 'partner' }
  | { kind: 'partnerWith'; name: string }
  | { kind: 'friendsForever' }
  | { kind: 'chooseBackground' }
  | { kind: 'background' }
  | { kind: 'doctorsCompanion' }
  | { kind: 'doctor' }
  | { kind: 'other'; text: string };

export type CardFormat = 'commander' | 'duelCommander' | 'brawl' | 'oathbreaker';

export interface CardDef {
  /** Stable slug of the canonical name */
  id: string;
  /** Fire // Ice */
  name: string;
  layout: Layout;
  faces: CardFace[]; // faces[0] = front
  cmc: number;
  colorIdentity: Color[]; // WUBRG order
  legal: Record<CardFormat, Legality>;
  bannedAsCommander?: { duelCommander?: boolean };
  canBeCommander: boolean;
  partner?: PartnerKind;
  /** Number of copies allowed: Seven Dwarves */
  maxCopies: number;
  gameChanger: boolean;
  bracketFlags: { massLandDenial: boolean; extraTurn: boolean; chainedExtraTurn: boolean };
  image?: CardImage;
  /** City in a Bottle */
  firstSet?: string;
  releaseDate?: string;
  rarity?: 'common' | 'uncommon' | 'rare' | 'mythic' | 'special';
}

export interface CardImage {
  scryfallSet: string;
  collectorNumber: string;
  borrowed?: boolean;
}

export interface CardPicture {
  id: string;
  back?: boolean;
  artist: string;
  frame?: 'walker' | 'showcase';
}

export type SupportLevel = 'full' | 'partial' | 'manual';

/** Slim card for the browser (no scripts). */
export interface ClientCard {
  id: string;
  name: string;
  layout: Layout;
  faces: {
    name: string;
    manaCost: string | null;
    typeLine: string;
    oracle: string;
    power?: string;
    toughness?: string;
    loyalty?: string;
    defense?: string;
    colors: Color[];
  }[];
  cmc: number;
  colorIdentity: Color[];
  types: string[];
  subtypes: string[];
  legendary: boolean;
  legal: Record<CardFormat, Legality>;
  bannedAsCommander?: { duelCommander?: boolean };
  canBeCommander: boolean;
  partner?: PartnerKind;
  maxCopies: number;
  gameChanger: boolean;
  bracketFlags: CardDef['bracketFlags'];
  image?: CardImage & { pic?: CardPicture };
  releaseDate?: string;
  rarity?: CardDef['rarity'];
  support?: SupportLevel;
  /** Printed text of the parts played by hand */
  byHand?: string[];
}

export interface TokenDef {
  id: string;
  face: CardFace;
  image?: TokenImage;
}

/** Picture of a token. */
export interface TokenImage {
  scryfallSet: string;
  collectorNumber: string;
  alts?: { scryfallSet: string; collectorNumber: string }[];
  borrowed?: boolean;
}

export interface ClientToken {
  id: string;
  name: string;
  typeLine: string;
  power?: string;
  toughness?: string;
  colors: Color[];
  oracle: string;
  image?: TokenImage & { pic?: CardPicture };
}

export interface PreconDeck {
  id: string; // slug
  name: string;
  set: string;
  year?: number;
  commanders: string[];
  cards: { name: string; count: number }[];
  /** Sol Ring */
  swaps?: Partial<Record<Exclude<FormatId, 'commander'>, CardSwap[]>>;
  format?: FormatId;
}

/** One card exchanged for another. */
export interface CardSwap {
  out: string;
  in: string;
}

export interface BracketData {
  gameChangers: string[];
  massLandDenial: string[];
  extraTurns: string[];
  chainedExtraTurns: string[];
  combos: { timing: 'early_game' | 'late_game'; cards: string[] }[];
}

export interface FormatBanlists {
  commander: { banned: string[] };
  duelCommander: { banned: string[]; bannedAsCommander: string[]; updated: string };
  brawl: { banned: string[]; updated: string };
  oathbreaker: { banned: string[]; updated: string };
}

export function pictureUrl(pic: CardPicture, size: 'small' | 'normal' | 'large', side: 'front' | 'back' = 'front'): string {
  const hex = [...atob(pic.id.replace(/-/g, '+').replace(/_/g, '/'))].map((c) => c.charCodeAt(0).toString(16).padStart(2, '0')).join('');
  const id = hex.replace(/^(.{8})(.{4})(.{4})(.{4})/, '$1-$2-$3-$4-');
  return `https://cards.scryfall.io/${size}/${side}/${id[0]}/${id[1]}/${id}.jpg`;
}

export function scryfallImageUrl(
  image: { scryfallSet: string; collectorNumber: string },
  version: 'small' | 'normal' | 'large' | 'art_crop' = 'normal',
  face: 'front' | 'back' = 'front',
): string {
  const f = face === 'back' ? '&face=back' : '';
  return `https://api.scryfall.com/cards/${encodeURIComponent(image.scryfallSet)}/${encodeURIComponent(
    image.collectorNumber,
  )}?format=image&version=${version}${f}`;
}

export function slugify(name: string): string {
  return name
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}
