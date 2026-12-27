// Prepared (Secrets of Strixhaven): "While it's prepared, you may cast a copy of its spell. Doing so unprepares it."
// `special.prepared` on the permanent holds "<cardId>#<face>" of the spell. It is kept there, not looked up when needed, because a
// prepared permanent keeps its spell if it loses all abilities, stops being a creature or becomes a copy of something else.
// The copy itself is made in exile as it is cast (cast.ts castPrepared); until then it is only looked at, through `preparedCard`.
import type { CardFace, ObjectId, PlayerId } from '@commandery/shared';
import type { G } from './core.js';
import type { GameObject } from './state.js';

/** The prepare spell this permanent has, as "<cardId>#<face>". A creature without one can't become prepared. */
export function prepareSpellOf(g: G, o: GameObject): string | null {
  if (o.faceDown) return null;
  const face = g.copiableFace(o);
  // a token copy or a Clone has the prepare spell of what it copies
  const d = o.token || o.copyFace ? g.db.byName.get(face.name.toLowerCase()) : g.def(o);
  return d?.layout === 'prepare' && d.faces.length > 1 && d.faces[0].name === face.name ? `${d.id}#${d.faces.length - 1}` : null;
}

function read(g: G, o: GameObject): { cardId: string; faceIndex: number; face: CardFace } | null {
  if (o.zone !== 'battlefield' || !o.special?.prepared) return null;
  const v = o.special.prepared === true ? prepareSpellOf(g, o) : String(o.special.prepared);
  const at = v ? v.lastIndexOf('#') : -1;
  if (!v || at < 0) return null;
  const cardId = v.slice(0, at), faceIndex = Number(v.slice(at + 1));
  const face = g.db.byId.get(cardId)?.faces[faceIndex];
  return face ? { cardId, faceIndex, face } : null;
}

/** The spell a prepared permanent lets its controller cast, or null if it isn't prepared. */
export const preparedFace = (g: G, o: GameObject): CardFace | null => read(g, o)?.face ?? null;

/** The copy waiting in exile, to judge it (cost, timing, targets, what a bot thinks of it). Not part of the game. */
export function preparedCard(g: G, o: GameObject, player: PlayerId = o.controller): GameObject | null {
  const r = read(g, o);
  if (!r) return null;
  return {
    id: `${o.id}~prepared` as ObjectId, cardId: r.cardId, owner: player, controller: player, zone: 'exile', zoneOwner: player, faceIndex: r.faceIndex, faceDown: false, tapped: false,
    phasedOut: false, ts: o.ts, ctrlTs: o.ts, damage: 0, deathtouched: false, counters: {}, isToken: false, chosen: {}, remembered: [], imprinted: [], flags: {},
  };
}

/** The object a `cast` action casts: the card it names, or the spell of the prepared creature it names. */
export function castObject(g: G, a: { card: ObjectId; alt?: string }): GameObject | undefined {
  const o = g.s.objects[a.card];
  return o && a.alt === 'prepared' ? preparedCard(g, o) ?? undefined : o;
}
