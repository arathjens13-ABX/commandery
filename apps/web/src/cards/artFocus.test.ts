import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { ClientCard, PreconDeck } from '@commandery/shared';
import { artFocus, artPosition, faceBackground } from './artFocus';

const load = <T>(f: string): T => JSON.parse(readFileSync(join(import.meta.dirname, '../../../../data/generated', f), 'utf8')) as T;
const cards = new Map(load<ClientCard[]>('cards.client.json').map((c) => [c.name, c]));
const commanders = [...new Set(load<PreconDeck[]>('precons.json').flatMap((d) => d.commanders))].map((n) => ({ name: n, image: cards.get(n)?.image }));
const usual = artFocus(undefined);

/** The part of the picture's height on show, in percent, when a frame shows `shown` percent of it. */
const window = (pos: string, shown: number) => {
  const start = (parseFloat(pos.split(' ')[1]!) / 100) * (100 - shown);
  return [start, start + shown] as const;
};

describe('commander art framing', () => {
  it('knows where the face is for nearly every ready-made commander', () => {
    const missing = commanders.filter((c) => JSON.stringify(artFocus(c.image)) === JSON.stringify(usual)).map((c) => c.name);
    // new decks arrive with card updates and use the usual spot until their art has been looked at
    expect(missing.length, missing.join(', ')).toBeLessThan(commanders.length * 0.1);
  });

  it('keeps every head in a wide frame that hides part of the painting', () => {
    for (const { name, image } of commanders) {
      const f = artFocus(image);
      for (const shown of [60, 70, 80]) {
        const [from, to] = window(artPosition(f), shown);
        expect(from, `${name}: top of the head at ${shown}%`).toBeLessThanOrEqual(f.top + 1);
        expect(to, `${name}: chin at ${shown}%`).toBeGreaterThanOrEqual(Math.min(f.bottom, f.top + shown) - 1);
      }
    }
  });

  it('puts the middle of every face inside the small round pictures', () => {
    for (const { name, image } of commanders) {
      const f = artFocus(image);
      const [, y, , , h] = faceBackground(f).replace(/%/g, '').split(' ').map(Number) as [number, number, number, number, number];
      const middle = (f.top + f.bottom) / 2;
      const at = (middle * h) / 100 - ((h - 100) * y) / 100;
      expect(at, name).toBeGreaterThan(8);
      expect(at, name).toBeLessThan(92);
    }
  });
});
