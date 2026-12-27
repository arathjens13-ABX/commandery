// Where each card's picture is on Scryfall (../pictures.tsv), so browsers can load it without asking Scryfall for its address first.
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { normalizeName } from '@commandery/shared';
import type { CardPicture } from '@commandery/shared';

export const PICTURES_FILE = join(dirname(fileURLToPath(import.meta.url)), '../pictures.tsv');

export interface PrintingRef {
  scryfallSet: string;
  collectorNumber: string;
}

/** Another printing to show for a card whose own printings have no picture. */
export interface StandIn extends PrintingRef {
  /** It is the picture of a different card (the paper version of an Arena rebalance): show only its painting. */
  borrowed?: boolean;
}

export interface Pictures {
  printings: Map<string, CardPicture>;
  standIns: Map<string, StandIn>;
}

export const printingKey = (set: string, collector: string): string => `${set}/${collector}`.toLowerCase();

/**
 * Two kinds of lines, tab-separated:
 *   set/number, Scryfall id, marks (2 = has a back, W = planeswalker frame, S = showcase frame), artist
 *   =card name, set/number to show instead, B when borrowed
 */
export function parsePictures(text: string): Pictures {
  const out: Pictures = { printings: new Map(), standIns: new Map() };
  for (const line of text.split(/\r?\n/)) {
    if (!line || line.startsWith('#')) continue;
    const [key, value, marks = '', artist = ''] = line.split('\t') as [string, string, string?, string?];
    if (key.startsWith('=')) {
      const slash = value.indexOf('/');
      const s: StandIn = { scryfallSet: value.slice(0, slash), collectorNumber: value.slice(slash + 1) };
      if (marks.includes('B')) s.borrowed = true;
      out.standIns.set(normalizeName(key.slice(1)), s);
      continue;
    }
    const p: CardPicture = { id: Buffer.from(value.replace(/-/g, ''), 'hex').toString('base64url'), artist };
    if (marks.includes('2')) p.back = true;
    if (marks.includes('W')) p.frame = 'walker';
    else if (marks.includes('S')) p.frame = 'showcase';
    out.printings.set(key.toLowerCase(), p);
  }
  return out;
}

export function loadPictures(file = PICTURES_FILE): Pictures {
  return parsePictures(existsSync(file) ? readFileSync(file, 'utf8') : '');
}
