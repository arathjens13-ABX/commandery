// Deck analysis: Rampant Growth
import type { ClientCard, Color, DeckList } from '@commandery/shared';
import { parseManaCost } from '../lib/mana';

export const COLORS: Color[] = ['W', 'U', 'B', 'R', 'G'];
/** What these checks read of a card */
export type CardText = Pick<ClientCard, 'types' | 'subtypes'> & { faces: { oracle: string }[] };
export type Lookup = (name: string) => ClientCard | undefined;

const BASIC_LAND_COLOR: Record<string, Color> = { plains: 'W', island: 'U', swamp: 'B', mountain: 'R', forest: 'G' };

export function rules(card: CardText): string {
  return card.faces
    .map((f) => f.oracle)
    .join('\n')
    .replace(/\([^)]*\)/g, ' ')
    .toLowerCase();
}

export function producedColors(card: CardText): Color[] {
  const out = new Set<Color>();
  const isLand = card.types.includes('land');
  if (isLand) for (const s of card.subtypes) { const c = BASIC_LAND_COLOR[s.toLowerCase()]; if (c) out.add(c); }
  const text = rules(card);
  // sentences containing a tap-for-mana ability
  const re = /\{t\}[^.\n]*?\badd\b([^.\n]*)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    const seg = m[1]!;
    if (/any (one )?(color|type)|any color|of the chosen color|color of your commander|a color among|each color/.test(seg)) COLORS.forEach((c) => out.add(c));
    for (const sym of seg.matchAll(/\{([wubrg])\}/g)) out.add(sym[1]!.toUpperCase() as Color);
  }
  return COLORS.filter((c) => out.has(c));
}

export function isManaSource(card: CardText): boolean {
  if (producedColors(card).length) return true;
  const text = rules(card);
  return /\{t\}[^.\n]*?\badd\b[^.\n]*\{[c0-9wubrg]\}/.test(text) || /\{t\}[^.\n]*?\badd\b[^.\n]*(mana|any)/.test(text);
}

export type CardTag = 'ramp' | 'draw' | 'removal' | 'wipe';

export function cardTags(card: CardText | undefined): Set<CardTag> {
  const tags = new Set<CardTag>();
  if (!card || card.types.includes('land')) return tags;
  const text = rules(card);
  if (!text) return tags;
  const isPermanent = !card.types.includes('instant') && !card.types.includes('sorcery');
  if ((isPermanent && isManaSource(card)) || /search your library for [^.]*\b(land|plains|island|swamp|mountain|forest)\b[^.]*onto the battlefield/.test(text) || /create (a|an|one|two|three|\w+) treasure/.test(text)) tags.add('ramp');
  if (/\bdraws? (a|an|one|two|three|four|five|x|\d+|that many|cards? equal)\b[^.]*\bcards?\b|\bdraws? a card\b|\bdraw (two|three|four|x|\d+) cards\b/.test(text)) tags.add('draw');
  const sentences = text.split(/[.\n]/);
  for (const s of sentences) {
    const mine = /\byou control\b|\byour\b/.test(s);
    if (!mine && (/\b(destroy|exile) (all|each)\b/.test(s) || /deals? (\d+|x) damage to each (other )?(creature|opponent and each creature)/.test(s) || /\ball creatures get -\d+\/-\d+/.test(s) || /\beach creature gets -\d+\/-\d+/.test(s))) tags.add('wipe');
    if (/\b(destroy|exile) (up to \w+ )?(other |another )?(target|each of up to)\b/.test(s) || /deals? (\d+|x) damage to (any target|target|up to)/.test(s) || /target [\w ,-]*(creature|permanent)[\w ,-]* gets? -\d+\/-\d+/.test(s) || /target (player|opponent) sacrifices/.test(s) || /\bfights? (target|another)/.test(s)) {
      if (!/\bcounter target\b/.test(s)) tags.add('removal');
    }
  }
  return tags;
}

export interface DeckStats {
  /** cards in the 99 (excludes commanders) */
  total: number;
  lands: number;
  nonlands: number;
  avgMv: number;
  /** coloured pips in nonland costs, by colour */
  pips: Record<Color, number>;
  sources: Record<Color, number>;
  /** just lands, by colour */
  landSources: Record<Color, number>;
  manaSources: number;
  ramp: number;
  draw: number;
  removal: number;
  wipes: number;
  unresolved: number;
}

const zero = (): Record<Color, number> => ({ W: 0, U: 0, B: 0, R: 0, G: 0 });

export function analyzeDeck(deck: DeckList, lookup: Lookup): DeckStats {
  const s: DeckStats = { total: 0, lands: 0, nonlands: 0, avgMv: 0, pips: zero(), sources: zero(), landSources: zero(), manaSources: 0, ramp: 0, draw: 0, removal: 0, wipes: 0, unresolved: 0 };
  let mvSum = 0;
  for (const e of deck.cards) {
    s.total += e.count;
    const c = lookup(e.name);
    if (!c) {
      s.unresolved += e.count;
      continue;
    }
    const isLand = c.types.includes('land');
    const prod = producedColors(c);
    if (isLand) {
      s.lands += e.count;
    } else {
      s.nonlands += e.count;
      mvSum += c.cmc * e.count;
      for (const sym of parseManaCost(c.faces[0]?.manaCost)) {
        if (sym.kind === 'color' || sym.kind === 'phyrexian') for (const col of sym.colors) s.pips[col as Color] += e.count;
        else if (sym.kind === 'hybrid') for (const col of sym.colors) s.pips[col as Color] += e.count / sym.colors.length;
        else if (sym.kind === 'twobrid') for (const col of sym.colors) s.pips[col as Color] += e.count;
      }
    }
    if (prod.length) for (const col of prod) { s.sources[col] += e.count; if (isLand) s.landSources[col] += e.count; }
    if (isLand ? isManaSource(c) : isManaSource(c) && !c.types.includes('instant') && !c.types.includes('sorcery')) s.manaSources += e.count;
    const t = cardTags(c);
    if (t.has('ramp')) s.ramp += e.count;
    if (t.has('draw')) s.draw += e.count;
    if (t.has('removal')) s.removal += e.count;
    if (t.has('wipe')) s.wipes += e.count;
  }
  s.avgMv = s.nonlands ? mvSum / s.nonlands : 0;
  for (const col of COLORS) s.pips[col] = Math.round(s.pips[col] * 10) / 10;
  return s;
}

export function activeColors(st: DeckStats, identity: Color[]): Color[] {
  return COLORS.filter((c) => identity.includes(c) || st.pips[c] > 0 || st.sources[c] > 0);
}

export function autoCategory(card: ClientCard | undefined): string {
  if (!card) return 'Unknown';
  if (card.types.includes('land')) return 'Lands';
  const t = cardTags(card);
  if (t.has('wipe')) return 'Board wipes';
  if (t.has('removal')) return 'Removal';
  if (t.has('ramp')) return 'Ramp';
  if (t.has('draw')) return 'Card draw';
  const first = ['creature', 'planeswalker', 'battle', 'instant', 'sorcery', 'artifact', 'enchantment'].find((x) => card.types.includes(x));
  return first ? first[0]!.toUpperCase() + first.slice(1) + 's' : 'Other';
}
