// Tokens that were never printed (or whose printing is not listed) borrow a painting, so no token is without art.
import { normalizeName, type CardDef, type TokenDef } from '@commandery/shared';

/** How alike two tokens look. 0 = nothing in common worth showing. */
export function likeness(a: TokenDef, b: TokenDef): number {
  const shared = (x: string[], y: string[]) => x.filter((v) => y.includes(v)).length;
  const kinds = shared(a.face.types.subtypes, b.face.types.subtypes);
  const types = shared(a.face.types.cardTypes, b.face.types.cardTypes);
  if (!types) return 0;
  const unshared = b.face.types.subtypes.length - kinds;
  const colors = [...a.face.colors].sort().join() === [...b.face.colors].sort().join();
  return kinds * 20 + types * 6 - unshared * 3 + (a.face.name === b.face.name ? 8 : 0) + (colors ? 5 : 0) + (a.face.power === b.face.power && a.face.toughness === b.face.toughness ? 1 : 0);
}

/** Gives every token without a picture one: the card it is named after, or else the most similar token's painting. */
export function fillTokenImages(tokens: TokenDef[], cards: CardDef[]): void {
  const printed = tokens.filter((t) => t.image);
  const byName = new Map(cards.filter((c) => c.image).map((c) => [normalizeName(c.name), c]));
  for (const t of tokens) {
    if (t.image) continue;
    const card = byName.get(normalizeName(t.face.name));
    if (card?.image && card.faces[0]!.types.cardTypes.some((x) => t.face.types.cardTypes.includes(x))) {
      t.image = { ...card.image };
      continue;
    }
    let best: TokenDef | undefined;
    let score = 0;
    for (const p of printed) {
      const s = likeness(t, p);
      if (s > score) [best, score] = [p, s];
    }
    if (best) t.image = { ...best.image!, borrowed: true };
  }
}
