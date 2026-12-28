// CR 702.73, 205.3m
import type { CardDatabase } from './api.js';

const TYPES = new Set<string>();
// CR 205.3g: Dryad Arbor
export const NOT_CREATURE_TYPES = new Set([
  'attraction', 'blood', 'bobblehead', 'clue', 'contraption', 'equipment', 'food', 'fortification', 'gold', 'incubator', 'infinity', 'junk', 'lander', 'map', 'powerstone', 'spacecraft', 'stone', 'treasure', 'vehicle',
  'aura', 'background', 'cartouche', 'case', 'class', 'curse', 'role', 'room', 'rune', 'saga', 'shard', 'shrine',
  'cave', 'desert', 'forest', 'gate', 'island', 'lair', 'locus', 'mine', 'mountain', 'plains', 'planet', 'power-plant', 'sphere', 'swamp', 'tower', 'town', "urza's",
  'adventure', 'arcane', 'lesson', 'omen', 'trap', 'siege',
]);
const ALL = new Set<string>();
const seen = new WeakSet<CardDatabase>();

export function noteCreatureTypes(db: CardDatabase): void {
  if (seen.has(db)) return;
  seen.add(db);
  const add = (cardTypes: string[], subtypes: string[], supertypes: string[] = []) => {
    for (const s of [...cardTypes, ...subtypes, ...supertypes]) ALL.add(s.toLowerCase());
    if (!cardTypes.some((t) => ['Creature', 'Kindred', 'Tribal'].includes(t))) return;
    for (const s of subtypes) if (!NOT_CREATURE_TYPES.has(s.toLowerCase())) TYPES.add(s.toLowerCase());
  };
  for (const c of db.byId.values()) for (const f of c.faces) add(f.types.cardTypes, f.types.subtypes, f.types.supertypes);
  for (const t of db.tokens.values()) add(t.face.types.cardTypes, t.face.types.subtypes, t.face.types.supertypes);
  // Blinkmoth Nexus
  TYPES.add('blinkmoth');
  ALL.add('blinkmoth');
}
export const isCreatureType = (lower: string): boolean => TYPES.has(lower);
export const isUnknownTypeWord = (lower: string): boolean => ALL.size > 0 && !ALL.has(lower);
