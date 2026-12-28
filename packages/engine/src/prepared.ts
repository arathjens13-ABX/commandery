import type { CardFace, ObjectId, PlayerId } from '@commandery/shared';
import type { G } from './core.js';
import type { GameObject } from './state.js';

export function prepareSpellOf(g: G, o: GameObject): string | null {
  if (o.faceDown) return null;
  const face = g.copiableFace(o);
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

export const preparedFace = (g: G, o: GameObject): CardFace | null => read(g, o)?.face ?? null;

export function preparedCard(g: G, o: GameObject, player: PlayerId = o.controller): GameObject | null {
  const r = read(g, o);
  if (!r) return null;
  return {
    id: `${o.id}~prepared` as ObjectId, cardId: r.cardId, owner: player, controller: player, zone: 'exile', zoneOwner: player, faceIndex: r.faceIndex, faceDown: false, tapped: false,
    phasedOut: false, ts: o.ts, ctrlTs: o.ts, damage: 0, deathtouched: false, counters: {}, isToken: false, chosen: {}, remembered: [], imprinted: [], flags: {},
  };
}

/** The object a `cast` action casts */
export function castObject(g: G, a: { card: ObjectId; alt?: string }): GameObject | undefined {
  const o = g.s.objects[a.card];
  return o && a.alt === 'prepared' ? preparedCard(g, o) ?? undefined : o;
}
