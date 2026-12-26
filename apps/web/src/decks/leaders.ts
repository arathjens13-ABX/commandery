// What can stand in a deck's command zone, in words for the deck builder: a commander, or an Oathbreaker with its signature spell.
import { bannedAsCommander, canBeSignature, canLead, commandZoneSize, FORMATS, type ClientCard, type DeckList, type FormatId } from '@commandery/shared';

export type LeaderStep = 'leader' | 'spell';

/** What the deck still needs before anything else, or null. */
export function leaderStep(deck: DeckList, isSpell: (name: string) => boolean): LeaderStep | null {
  const spells = deck.commanders.filter(isSpell).length;
  const leaders = deck.commanders.length - spells;
  if (!leaders) return 'leader';
  return deck.format === 'oathbreaker' && spells < leaders ? 'spell' : null;
}

/** Which place in the command zone a card can take in this format; null when none, or when it is banned from it. */
export function leaderRole(c: ClientCard, format: FormatId): LeaderStep | null {
  if (canLead(c, format)) return bannedAsCommander(c, format) ? null : 'leader';
  return format === 'oathbreaker' && canBeSignature(c) ? 'spell' : null;
}

/** "commander", "Oathbreaker" or "signature spell". */
export const roleName = (role: LeaderStep, format: FormatId): string => (role === 'spell' ? 'signature spell' : FORMATS[format].leader);

/** Why a card cannot take a place in the command zone. */
export function whyNotLeader(c: ClientCard, format: FormatId): string {
  if (bannedAsCommander(c, format)) return `${c.name} is banned as a commander in ${FORMATS[format].name}`;
  return format === 'oathbreaker' ? `${c.name} can be neither an Oathbreaker (a planeswalker) nor a signature spell (an instant or sorcery)` : `${c.name} cannot be a commander`;
}

/** The heading over the command zone of a deck. */
export function leadersTitle(deck: Pick<DeckList, 'format' | 'commanders'>): string {
  if (deck.format === 'oathbreaker') return deck.commanders.length > 2 ? 'Oathbreakers and signature spells' : 'Oathbreaker and signature spell';
  return `Commander${deck.commanders.length === 2 ? 's' : ''}`;
}

/** "the 99": how many cards the library has. */
export const mainSize = (format: FormatId): number => FORMATS[format].deckSize - commandZoneSize(format) / 2;
