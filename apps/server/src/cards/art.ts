import fs from 'node:fs';
import path from 'node:path';
import { artFileOf, artPrinting, findArt, type ArtCode, type ArtFile, type ArtRow, type DeckList, type GameView, type PlayerId } from '@commandery/shared';

const KEEP = 48;
const ART_LINES = 80;
export const ART_FILE_RE = /^\/data\/art\/([0-9a-f]{2}\.json)$/;

/** Which printings exist, so nobody can show one card with another card's picture. */
export class ArtBook {
  private files = new Map<string, ArtFile>();

  constructor(private dir: string) {}

  private file(name: string): ArtFile {
    let f = this.files.get(name);
    if (!f) {
      try {
        f = JSON.parse(fs.readFileSync(path.join(this.dir, 'art', `${name}.json`), 'utf8')) as ArtFile;
      } catch {
        f = { sets: {}, cards: {} };
      }
    }
    this.files.delete(name);
    this.files.set(name, f);
    if (this.files.size > KEEP) this.files.delete(this.files.keys().next().value!);
    return f;
  }

  rows(cardId: string): ArtRow[] | undefined {
    const { cards } = this.file(artFileOf(cardId));
    return Object.hasOwn(cards, cardId) ? cards[cardId] : undefined;
  }

  /** The art of a deck, for the cards in it. */
  ofDeck(raw: unknown, deck: DeckList, lookup: (name: string) => { id: string } | undefined): Record<string, ArtCode> | undefined {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
    const want = raw as Record<string, unknown>;
    const out: Record<string, ArtCode> = {};
    for (const name of [...deck.commanders, ...deck.cards.map((c) => c.name)]) {
      const id = lookup(name)?.id;
      if (!id || out[id] || !Object.hasOwn(want, id)) continue;
      const code = want[id];
      if (typeof code !== 'string' || code.length > 200) continue;
      const found = findArt(this.rows(id), artPrinting(code));
      if (found) out[id] = found;
    }
    return Object.keys(out).length ? out : undefined;
  }

  /** card:set/number,card:set/number */
  lookUp(want: string): Record<string, ArtCode> {
    const out: Record<string, ArtCode> = {};
    for (const w of want.split(',').slice(0, ART_LINES)) {
      const at = w.indexOf(':');
      const id = w.slice(0, at);
      const code = at > 0 ? findArt(this.rows(id), w.slice(at + 1)) : undefined;
      if (code) out[id] = code;
    }
    return out;
  }
}

export type SeatArt = ReadonlyMap<PlayerId, Record<string, ArtCode>>;

export const seatArt = (seats: { id: PlayerId; deck: { art?: Record<string, ArtCode> } }[]): SeatArt => new Map(seats.flatMap((s) => (s.deck.art ? [[s.id, s.deck.art] as const] : [])));

/** Only for cards this viewer can see. */
export function showArt(v: GameView, arts: SeatArt): GameView {
  if (!arts.size) return v;
  const art: NonNullable<GameView['art']> = {};
  const add = (owner: PlayerId, cardId: string | undefined) => {
    const mine = arts.get(owner);
    if (cardId && mine && Object.hasOwn(mine, cardId)) (art[owner] ??= {})[cardId] = mine[cardId]!;
  };
  for (const o of Object.values(v.objects)) {
    add(o.owner, o.cardId);
    add(o.owner, o.artCardId);
  }
  for (const p of v.players) for (const c of p.commanders) add(p.id, c.cardId);
  return { ...v, art };
}
