// Cards the rules engine does not play fully
import { normalizeName, type ClientCard } from '@commandery/shared';

export interface HandPlayed {
  card: ClientCard;
  role?: 'commander' | 'companion';
  parts: string[];
}

interface Names {
  commanders: string[];
  cards: { name: string; count: number }[];
  companion?: string;
}

/** Commanders first, then the companion, then the rest by name */
export function handPlayed(deck: Names, lookup: (name: string) => ClientCard | undefined): HandPlayed[] {
  const out: HandPlayed[] = [];
  const seen = new Set<string>();
  const add = (name: string, role?: HandPlayed['role']) => {
    const card = lookup(name);
    if (!card || seen.has(card.id) || (card.support !== 'partial' && card.support !== 'manual')) return;
    seen.add(card.id);
    out.push({ card, ...(role ? { role } : {}), parts: card.byHand ?? [] });
  };
  for (const n of deck.commanders) add(n, 'commander');
  if (deck.companion) add(deck.companion, 'companion');
  const rest = deck.cards.filter((c) => c.count > 0).map((c) => c.name);
  for (const n of rest.sort((a, b) => normalizeName(a).localeCompare(normalizeName(b)))) add(n);
  return out;
}

export const handPlayedTitle = (n: number): string => `${n} card${n === 1 ? '' : 's'} the game can't fully play for you`;
