// ============================================================================
// Card data contract. Produced by @commandery/carddb from Forge card scripts,
// consumed by the engine (full form) and the web client (slim form).
// ============================================================================

import type { FormatId } from './game.js';

export type Color = 'W' | 'U' | 'B' | 'R' | 'G';
export const COLORS: Color[] = ['W', 'U', 'B', 'R', 'G'];

/** One parsed Forge script line such as
 *  `A:SP$ DealDamage | ValidTgts$ Any | NumDmg$ 3 | SpellDescription$ ...`
 *  -> { kind: 'SP', api: 'DealDamage', params: { ValidTgts: 'Any', NumDmg: '3', SpellDescription: '...' } }
 *  For T:/S:/R: lines there is no SP/AB/DB head, so `kind` is the line type and `api` is the value of
 *  `Mode$` (triggers/statics) or `Event$` (replacements). */
export interface ScriptAbility {
  /** 'SP' spell ability, 'AB' activated ability, 'DB' sub-ability (from an SVar),
   *  'T' trigger, 'S' static, 'R' replacement */
  kind: 'SP' | 'AB' | 'DB' | 'T' | 'S' | 'R';
  /** Effect API (DealDamage, ChangeZone...), trigger Mode, static Mode or replacement Event. */
  api: string;
  /** Every `Key$ Value` pair on the line, values untrimmed of inner spaces but outer-trimmed. */
  params: Record<string, string>;
  /** Original line text, for debugging and manual fallback. */
  raw: string;
}

export interface CardTypes {
  supertypes: string[]; // Legendary, Basic, Snow, World
  cardTypes: string[]; // Creature, Artifact, Enchantment, Land, Planeswalker, Instant, Sorcery, Battle, Kindred(Tribal)
  subtypes: string[]; // Elf, Warrior, Equipment, Aura, Forest, Saga ...
}

export interface CardFace {
  name: string;
  /** Normalised to Scryfall style: "{2}{G}{G}", "{X}{R}", "{W/U}", "{2/W}", "{G/P}", "{S}". null = no cost (lands, back faces). */
  manaCost: string | null;
  cmc: number;
  colors: Color[]; // from cost, or Colors: line / color indicator when present
  types: CardTypes;
  typeLine: string; // e.g. "Legendary Creature — Phyrexian Angel Horror"
  oracle: string; // Oracle text with real newlines
  power?: string; // may be "*", "1+*"
  toughness?: string;
  loyalty?: string;
  defense?: string;
  /** Raw K: lines, e.g. "Flying", "Equip:2", "Kicker:1 G", "Partner", "Ward:2" */
  keywords: string[];
  /** A: lines (spells/activated abilities), SVar sub-abilities are NOT inlined; resolve via svars. */
  abilities: ScriptAbility[];
  triggers: ScriptAbility[];
  statics: ScriptAbility[];
  replacements: ScriptAbility[];
  /** All SVar:Name:Value lines. Values may be abilities ("DB$ GainLife | ...") or expressions ("Count$...", "Targeted$CardPower"). */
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

/** How a card can share the command zone. */
export type PartnerKind =
  | { kind: 'partner' }
  | { kind: 'partnerWith'; name: string }
  | { kind: 'friendsForever' }
  | { kind: 'chooseBackground' }
  | { kind: 'background' }
  | { kind: 'doctorsCompanion' }
  | { kind: 'doctor' }
  | { kind: 'other'; text: string }; // "Partner—Survivors" style variants: compare text equality

/** The formats a card's legality is kept for (FORMATS[...].legality says which one a format goes by). */
export type CardFormat = 'commander' | 'duelCommander' | 'brawl' | 'oathbreaker';

/** Full card definition (server + engine). Keyed by `id`. */
export interface CardDef {
  /** Stable slug of the canonical name: "atraxa-praetors-voice". */
  id: string;
  /** Canonical English name. For split cards "Fire // Ice"; for DFCs the FRONT face name. */
  name: string;
  layout: Layout;
  faces: CardFace[]; // faces[0] = front
  cmc: number; // of the card as a whole (split: sum)
  colorIdentity: Color[]; // WUBRG order
  legal: Record<CardFormat, Legality>;
  /** Duel Commander "BannedAsCommander": legal in the 99 but not as commander. */
  bannedAsCommander?: { duelCommander?: boolean };
  /** Legendary creature (or "can be your commander" text, or Background/partner-able per rules) */
  canBeCommander: boolean;
  partner?: PartnerKind;
  /** Number of copies allowed: 1 normally; 999 = unlimited (basics, "A deck can have any number of cards named"); 7 Seven Dwarves; 9 Nazgûl. */
  maxCopies: number;
  gameChanger: boolean;
  bracketFlags: { massLandDenial: boolean; extraTurn: boolean; chainedExtraTurn: boolean };
  /** Printing used for images. scryfallSet is lowercase Scryfall code. */
  image?: CardImage;
  /** Set of the earliest printing (lowercase code), for "originally printed in ..." (City in a Bottle). */
  firstSet?: string;
  /** Latest release date among printings, YYYY-MM-DD (for "newest first" sort). */
  releaseDate?: string;
  rarity?: 'common' | 'uncommon' | 'rare' | 'mythic' | 'special';
}

/** The printing whose picture stands for a card. */
export interface CardImage {
  scryfallSet: string;
  collectorNumber: string;
  /** It is a different card's printing: show only the painting. */
  borrowed?: boolean;
}

/** Where a picture is on Scryfall's picture host, known in advance so the browser need not look it up. */
export interface CardPicture {
  /** Scryfall's id of the printing, its 16 bytes in base64url: a quarter of a megabyte less to download than the usual form. */
  id: string;
  /** The back has a picture too. */
  back?: boolean;
  artist: string;
  /** Edges of the card frame that still show in the art-only picture. */
  frame?: 'walker' | 'showcase';
}

/** Rules-automation coverage, computed by @commandery/engine's coverage tool. */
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
  /** cardTypes of front face, lowercased, for filters */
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
}

export interface TokenDef {
  /** Forge token script id, e.g. "w_1_1_soldier" */
  id: string;
  face: CardFace;
  image?: TokenImage;
}

/** Picture of a token. */
export interface TokenImage {
  scryfallSet: string;
  collectorNumber: string;
  /** Other printings of the same token, tried in order when the first has no picture. */
  alts?: { scryfallSet: string; collectorNumber: string }[];
  /** The token was never printed: this is a similar one, so show only its painting, not its frame and text. */
  borrowed?: boolean;
}

/** Slim token for the browser (manual "create token" picker, token rendering). */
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
  name: string; // "Tyranid Swarm"
  set: string; // "40K"
  year?: number;
  commanders: string[];
  cards: { name: string; count: number }[];
  /** What to swap so this Commander deck is legal in another format (in Duel Commander often nothing but Sol Ring). No entry: it cannot be played there. */
  swaps?: Partial<Record<Exclude<FormatId, 'commander'>, CardSwap[]>>;
  /** A deck made for this format, and playable in no other. Absent: a Commander deck. */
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
  /** cards is always length 2 in Forge's data */
  combos: { timing: 'early_game' | 'late_game'; cards: string[] }[];
}

export interface FormatBanlists {
  commander: { banned: string[] };
  /** `updated`: date of the announcement the list is from, YYYY-MM-DD. */
  duelCommander: { banned: string[]; bannedAsCommander: string[]; updated: string };
  brawl: { banned: string[]; updated: string };
  oathbreaker: { banned: string[]; updated: string };
}

/** Address of a picture on Scryfall's picture host. It stays the same when Scryfall replaces the scan. */
export function pictureUrl(pic: CardPicture, size: 'small' | 'normal' | 'large', side: 'front' | 'back' = 'front'): string {
  const hex = [...atob(pic.id.replace(/-/g, '+').replace(/_/g, '/'))].map((c) => c.charCodeAt(0).toString(16).padStart(2, '0')).join('');
  const id = hex.replace(/^(.{8})(.{4})(.{4})(.{4})/, '$1-$2-$3-$4-');
  return `https://cards.scryfall.io/${size}/${side}/${id[0]}/${id[1]}/${id}.jpg`;
}

/** Scryfall image URL (works from any browser; the server never fetches it). */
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
