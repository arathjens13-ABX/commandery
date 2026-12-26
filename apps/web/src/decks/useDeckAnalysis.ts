import { useEffect, useMemo } from 'react';
import { canBeSignature, canLead, checkPartnerPair, validateDeck, type BracketData, type ClientCard, type DeckList, type DeckValidation, type FormatId } from '@commandery/shared';
import { normalizeName } from '@commandery/shared';
import { cacheLookup, useCardCache } from '../cards/store';
import { EMPTY_BRACKETS, useBrackets } from '../lib/data';

export const EMPTY_VALIDATION: DeckValidation = {
  ok: false,
  errors: [],
  warnings: [],
  size: 0,
  colorIdentity: [],
  bracket: { bracket: 1, label: 'Exhibition', gameChangers: [], massLandDenial: [], extraTurns: [], chainedExtraTurns: [], earlyCombos: [], lateCombos: [], reasons: [] },
};

/** Resolve the deck's cards via the card worker, then validate synchronously with the shared validator. */
export function useDeckAnalysis(deck: DeckList | null, brackets?: BracketData | null) {
  const rev = useCardCache((s) => s.rev);
  const ensureNames = useCardCache((s) => s.ensureNames);
  const bd = useBrackets();
  const names = useMemo(() => (deck ? [...deck.commanders, ...deck.cards.map((c) => c.name)] : []), [deck]);
  useEffect(() => {
    if (names.length) void ensureNames(names);
  }, [names, ensureNames]);
  const lookup = useMemo(() => cacheLookup(), [rev]); // eslint-disable-line react-hooks/exhaustive-deps
  const validation = useMemo<DeckValidation>(() => {
    if (!deck) return EMPTY_VALIDATION;
    try {
      return validateDeck(deck, lookup, brackets ?? bd.data ?? EMPTY_BRACKETS);
    } catch (e) {
      return { ...EMPTY_VALIDATION, errors: ['Validation unavailable: ' + String((e as Error)?.message ?? e)] };
    }
  }, [deck, lookup, bd.data, brackets]);
  // names the card worker has not answered for yet (the card DB is still loading): not "unknown", just pending
  const pending = useMemo(() => {
    const st = useCardCache.getState();
    return names.some((n) => !st.byName[normalizeName(n)] && !st.missing[normalizeName(n)]);
  }, [names, rev]); // eslint-disable-line react-hooks/exhaustive-deps
  return { lookup, validation, rev, pending };
}

export function canPairFactory(lookup: (n: string) => ClientCard | undefined) {
  return (a: string, b: string): boolean => {
    const ca = lookup(a);
    const cb = lookup(b);
    if (!ca || !cb) return false;
    try {
      return checkPartnerPair(ca, cb) === null;
    } catch {
      return false;
    }
  };
}

/** Whether a card can only be a signature spell in a deck of this format (see `planSetCommander`). */
export function isSpellFactory(lookup: (n: string) => ClientCard | undefined, format: FormatId) {
  return (name: string): boolean => {
    const c = format === 'oathbreaker' ? lookup(name) : undefined;
    return !!c && !canLead(c, format) && canBeSignature(c);
  };
}
