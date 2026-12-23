import { describe, expect, it } from 'vitest';
import { artCropUrl } from '../cards/images';
import { DECK_COLORS, deckColor } from './deckColor';
import { APP_THEMES, savedTheme, TABLE_THEMES } from './settings';

describe('saved theme', () => {
  it('moves people on the old default to the new one, once', () => {
    expect(savedTheme(APP_THEMES, 'starfall', undefined)).toBe('clean');
    expect(savedTheme(APP_THEMES, 'starfall', 2)).toBe('starfall');
    expect(savedTheme(TABLE_THEMES, 'starfall', undefined)).toBe('clean');
  });
  it('keeps a theme somebody picked, and ignores names that no longer exist', () => {
    expect(savedTheme(APP_THEMES, 'atlas', undefined)).toBe('atlas');
    expect(savedTheme(APP_THEMES, 'gone', 2)).toBe('clean');
    expect(savedTheme(APP_THEMES, undefined, undefined)).toBe('clean');
  });
});

describe('deck color', () => {
  const luminance = (hex: string) => {
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)) as [number, number, number];
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  it('is dark enough for white text for every identity', () => {
    for (const [id, hex] of [...Object.entries(DECK_COLORS), ['WUBRG', deckColor(['W', 'U', 'B', 'R', 'G'])] as const]) expect(1.05 / (luminance(hex) + 0.05), id).toBeGreaterThanOrEqual(4.5);
  });
  it('has its own color for every identity of up to three colors, in any order', () => {
    const c = ['W', 'U', 'B', 'R', 'G'];
    const ids = ['', ...c, ...c.flatMap((a, i) => c.slice(i + 1).map((b) => a + b)), ...c.flatMap((a, i) => c.slice(i + 1).flatMap((b, j) => c.slice(i + j + 2).map((d) => a + b + d)))];
    expect(Object.keys(DECK_COLORS).sort()).toEqual(ids.sort());
    expect(deckColor(['G', 'B'])).toBe(DECK_COLORS.BG);
  });
});

describe('art without its card frame', () => {
  it('comes from the address of the full card', () => {
    expect(artCropUrl('https://cards.scryfall.io/normal/front/a/b/x.jpg?1')).toBe('https://cards.scryfall.io/art_crop/front/a/b/x.jpg?1');
    expect(artCropUrl('https://example.com/normal/x.jpg')).toBeNull();
    expect(artCropUrl(undefined)).toBeNull();
  });
});
