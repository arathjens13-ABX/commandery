// Creature types known to the card database: "Changeling" / "is every creature type" matches any of them (702.73, 205.3m).
import type { CardDatabase } from './api.js';

const TYPES = new Set<string>();
const seen = new WeakSet<CardDatabase>();

export function noteCreatureTypes(db: CardDatabase): void {
  if (seen.has(db)) return;
  seen.add(db);
  const add = (cardTypes: string[], subtypes: string[]) => {
    if (!cardTypes.some((t) => ['Creature', 'Kindred', 'Tribal'].includes(t))) return;
    for (const s of subtypes) TYPES.add(s.toLowerCase());
  };
  for (const c of db.byId.values()) for (const f of c.faces) add(f.types.cardTypes, f.types.subtypes);
  for (const t of db.tokens.values()) add(t.face.types.cardTypes, t.face.types.subtypes);
}
export const isCreatureType = (lower: string): boolean => TYPES.has(lower);
