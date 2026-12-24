// Creature types known to the card database: "Changeling" / "is every creature type" matches any of them (702.73, 205.3m).
import type { CardDatabase } from './api.js';

const TYPES = new Set<string>();
/** every card type, supertype and subtype in the database (lowercase) */
const ALL = new Set<string>();
const seen = new WeakSet<CardDatabase>();

export function noteCreatureTypes(db: CardDatabase): void {
  if (seen.has(db)) return;
  seen.add(db);
  const add = (cardTypes: string[], subtypes: string[], supertypes: string[] = []) => {
    for (const s of [...cardTypes, ...subtypes, ...supertypes]) ALL.add(s.toLowerCase());
    if (!cardTypes.some((t) => ['Creature', 'Kindred', 'Tribal'].includes(t))) return;
    for (const s of subtypes) TYPES.add(s.toLowerCase());
  };
  for (const c of db.byId.values()) for (const f of c.faces) add(f.types.cardTypes, f.types.subtypes, f.types.supertypes);
  for (const t of db.tokens.values()) add(t.face.types.cardTypes, t.face.types.subtypes, t.face.types.supertypes);
  // a creature type no card is printed with: only animated lands have it (Blinkmoth Nexus)
  TYPES.add('blinkmoth');
  ALL.add('blinkmoth');
}
export const isCreatureType = (lower: string): boolean => TYPES.has(lower);
/** True when the database is loaded and has never seen this type word (so a capitalised filter word is really a property). */
export const isUnknownTypeWord = (lower: string): boolean => ALL.size > 0 && !ALL.has(lower);
