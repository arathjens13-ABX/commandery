import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { CardDef, TokenDef } from '@commandery/shared';
import type { CardDatabase } from '../api.js';
import { noteCreatureTypes } from '../creatureTypes.js';

export function buildDatabase(cards: CardDef[], tokens: TokenDef[]): CardDatabase {
  const byId = new Map<string, CardDef>();
  const byName = new Map<string, CardDef>();
  for (const c of cards) {
    byId.set(c.id, c);
    byName.set(c.name.toLowerCase(), c);
    for (const f of c.faces) if (!byName.has(f.name.toLowerCase())) byName.set(f.name.toLowerCase(), c);
  }
  const tk = new Map<string, TokenDef>();
  for (const t of tokens) tk.set(t.id, t);
  const db = { byId, byName, tokens: tk };
  noteCreatureTypes(db);
  return db;
}

/** Load data/generated/cards.full.json + tokens.json from `dir`. */
export async function loadCardDatabase(dir: string): Promise<CardDatabase> {
  const cards = JSON.parse(await readFile(join(dir, 'cards.full.json'), 'utf8')) as CardDef[];
  let tokens: TokenDef[] = [];
  try { tokens = JSON.parse(await readFile(join(dir, 'tokens.json'), 'utf8')) as TokenDef[]; } catch { /* tokens optional */ }
  return buildDatabase(cards, tokens);
}
