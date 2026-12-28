import { bannedAsCommander, canBeSignature, canLead, commandZoneSize, FORMATS, type ClientCard, type DeckList, type FormatId } from '@commandery/shared';

export type LeaderStep = 'leader' | 'spell';

export function leaderStep(deck: DeckList, isSpell: (name: string) => boolean): LeaderStep | null {
  const spells = deck.commanders.filter(isSpell).length;
  const leaders = deck.commanders.length - spells;
  if (!leaders) return 'leader';
  return deck.format === 'oathbreaker' && spells < leaders ? 'spell' : null;
}

export function leaderRole(c: ClientCard, format: FormatId): LeaderStep | null {
  if (canLead(c, format)) return bannedAsCommander(c, format) ? null : 'leader';
  return format === 'oathbreaker' && canBeSignature(c) ? 'spell' : null;
}

export const roleName = (role: LeaderStep, format: FormatId): string => (role === 'spell' ? 'signature spell' : FORMATS[format].leader);

export function whyNotLeader(c: ClientCard, format: FormatId): string {
  if (bannedAsCommander(c, format)) return `${c.name} is banned as a commander in ${FORMATS[format].name}`;
  return format === 'oathbreaker' ? `${c.name} can be neither an Oathbreaker (a planeswalker) nor a signature spell (an instant or sorcery)` : `${c.name} cannot be a commander`;
}

export function leadersTitle(deck: Pick<DeckList, 'format' | 'commanders'>): string {
  if (deck.format === 'oathbreaker') return deck.commanders.length > 2 ? 'Oathbreakers and signature spells' : 'Oathbreaker and signature spell';
  return `Commander${deck.commanders.length === 2 ? 's' : ''}`;
}

export const mainSize = (format: FormatId): number => FORMATS[format].deckSize - commandZoneSize(format) / 2;
