// Deck analysis: pure, unit-tested. Everything is a HEURISTIC over oracle text (we have no tag database). The rules are
// intentionally conservative and are documented here and in the README so players know what the numbers mean:
//
//  mana source   a land that taps for a colour (basic land subtypes in the type line, or "{T}: Add {X}" / "any color" text),
//                or a nonland permanent with a "{T}: Add ..." mana ability (rocks and dorks). One-shot rituals ("Add {B}{B}{B}" with
//                no {T}) are not sources. Reported per colour, and "lands only" separately.
//  ramp          a nonland card that is a mana source, OR searches the library for a land and puts it onto the battlefield
//                (Cultivate, Rampant Growth, Farseek), OR creates Treasure tokens.
//  draw          a nonland card whose rules text (reminder text removed) says "draw(s) a card / N cards / cards equal to".
//  removal       a nonland card with "destroy|exile [up to N] [another] target ...", "deals N damage to (any) target", "target creature
//                gets -N/-N" or "target player/opponent sacrifices". Counterspells and bounce are NOT removal.
//  board wipe    "destroy|exile all|each ...", "deals N damage to each creature", "all creatures get -N/-N" where the sentence does
//                not say "you control" / "your".
//  pips          coloured mana symbols in nonland mana costs, weighted by copies; hybrid symbols count half for each colour.
import type { ClientCard, Color, DeckList } from '@commandery/shared';
import { parseManaCost } from '../lib/mana';

export const COLORS: Color[] = ['W', 'U', 'B', 'R', 'G'];
export type Lookup = (name: string) => ClientCard | undefined;

const BASIC_LAND_COLOR: Record<string, Color> = { plains: 'W', island: 'U', swamp: 'B', mountain: 'R', forest: 'G' };

/** Oracle text of the front face without reminder text, lowercased. */
function rules(card: ClientCard): string {
  return card.faces
    .map((f) => f.oracle)
    .join('\n')
    .replace(/\([^)]*\)/g, ' ')
    .toLowerCase();
}

/** Colours a permanent can tap for. 'any' = any colour. Empty array = none (or colourless only). */
export function producedColors(card: ClientCard): Color[] {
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
    // "{W} or {U}" handled above; "one mana of any color" above
  }
  return COLORS.filter((c) => out.has(c));
}

/** True when the card taps for mana (any colour or colourless). */
export function isManaSource(card: ClientCard): boolean {
  if (producedColors(card).length) return true;
  const text = rules(card);
  return /\{t\}[^.\n]*?\badd\b[^.\n]*\{[c0-9wubrg]\}/.test(text) || /\{t\}[^.\n]*?\badd\b[^.\n]*(mana|any)/.test(text);
}

export type CardTag = 'ramp' | 'draw' | 'removal' | 'wipe';

export function cardTags(card: ClientCard | undefined): Set<CardTag> {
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
  /** mana sources by colour: lands + rocks/dorks (commanders excluded) */
  sources: Record<Color, number>;
  /** just lands, by colour */
  landSources: Record<Color, number>;
  /** total mana sources (rocks, dorks, lands that tap for mana) */
  manaSources: number;
  ramp: number;
  draw: number;
  removal: number;
  wipes: number;
  /** names not found in the card DB (excluded from every number above) */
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

/** Colours present in the deck's pips, ordered WUBRG, for the balance bars. */
export function activeColors(st: DeckStats, identity: Color[]): Color[] {
  return COLORS.filter((c) => identity.includes(c) || st.pips[c] > 0 || st.sources[c] > 0);
}

/** Category used by the "category" group-by when the user did not tag the card. */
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
