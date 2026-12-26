// "What else does about the same?": the card that is closest to a given one, for ready-made decks of a format that lacks some of its cards.
import type { ClientCard } from '@commandery/shared';

const KINDS = ['land', 'creature', 'planeswalker', 'battle', 'instant', 'sorcery', 'artifact', 'enchantment'];
const kindOf = (c: ClientCard) => KINDS.find((k) => c.types.includes(k)) ?? 'other';

/** The words of the rules text, with the card's own name taken out, its keywords and creature types, and the kind of permanent it is. */
function words(c: ClientCard): Set<string> {
  const out = new Set<string>();
  for (const f of c.faces) {
    const own = f.name.split(/,| \/\/ /)[0]!;
    const text = f.oracle.replaceAll(f.name, '~').replaceAll(own, '~').replace(/\([^)]*\)/g, ' ').toLowerCase();
    const ws = text.match(/\{[^}]+\}|[+-]\d+\/[+-]\d+|[a-z']+/g) ?? [];
    ws.forEach((w, i) => {
      out.add(w);
      if (ws[i + 1]) out.add(`${w} ${ws[i + 1]}`);
    });
  }
  for (const s of c.subtypes) out.add(`type:${s.toLowerCase()}`);
  return out;
}

/** Picks from `cards`. Always the same answer for the same cards, so the decks do not change from build to build. */
export function closestCard(cards: readonly ClientCard[]): (card: ClientCard, ok: (c: ClientCard) => boolean) => ClientCard | undefined {
  const pool = cards.filter((c) => c.maxCopies === 1 && c.image).map((card) => ({ card, kind: kindOf(card), words: words(card) }));
  const seen = new Map<string, number>();
  for (const p of pool) for (const w of p.words) seen.set(w, (seen.get(w) ?? 0) + 1);
  const weight = (w: string) => Math.log((pool.length + 1) / (seen.get(w) ?? 0.5)) ** 2 * (w.startsWith('type:') ? 2 : 1);
  const size = (ws: Set<string>) => Math.sqrt([...ws].reduce((n, w) => n + weight(w), 0)) || 1;
  const sizes = pool.map((p) => size(p.words));
  return (card, ok) => {
    const kind = kindOf(card), mine = words(card), mySize = size(mine);
    let best: ClientCard | undefined, top = -1;
    pool.forEach((p, i) => {
      if (p.kind !== kind || Math.abs(p.card.cmc - card.cmc) > 2 || !ok(p.card)) return;
      let same = 0;
      for (const w of mine) if (p.words.has(w)) same += weight(w);
      const colors = p.card.colorIdentity.filter((c) => card.colorIdentity.includes(c)).length - p.card.colorIdentity.filter((c) => !card.colorIdentity.includes(c)).length;
      const score = same / (mySize * sizes[i]!) - 0.08 * Math.abs(p.card.cmc - card.cmc) + 0.03 * colors;
      if (score > top) [top, best] = [score, p.card];
    });
    return best;
  };
}
