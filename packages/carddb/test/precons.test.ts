import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { createCardLookup, validateDeck } from '@commandery/shared';
import type { BracketData, ClientCard, PreconDeck } from '@commandery/shared';

const DIR = join(dirname(fileURLToPath(import.meta.url)), '../../../data/generated');
const load = <T>(f: string): T => JSON.parse(readFileSync(join(DIR, f), 'utf8')) as T;

describe('precon decks', () => {
  const cards = load<ClientCard[]>('cards.client.json');
  const precons = load<PreconDeck[]>('precons.json');
  const brackets = load<BracketData>('brackets.json');
  const lookup = createCardLookup(cards);

  it('at least 90% of precons validate as Commander decks', () => {
    const failures: string[] = [];
    let ok = 0;
    let maxBracket = 0;
    const highBracket: string[] = [];
    for (const p of precons) {
      const v = validateDeck({ name: p.name, format: 'commander', commanders: p.commanders, cards: p.cards }, lookup, brackets);
      if (v.ok) {
        ok++;
        maxBracket = Math.max(maxBracket, v.bracket.bracket);
        if (v.bracket.bracket > 3) highBracket.push(`${p.name} (${v.bracket.bracket})`);
      } else failures.push(`${p.set} ${p.name}: ${v.errors.slice(0, 3).join(' | ')}`);
    }
    // eslint-disable-next-line no-console
    console.log(`precons valid: ${ok}/${precons.length}\nhigh bracket: ${highBracket.join(', ')}\nfailures:\n${failures.join('\n')}`);
    expect(precons.length).toBeGreaterThanOrEqual(180);
    expect(ok / precons.length).toBeGreaterThanOrEqual(0.9);
  });

  it('commanders use a clean picture: no text over the art, no blurry promo', () => {
    const image = (n: string) => cards.find((c) => c.name === n)?.image;
    expect(image('Inalla, Archmage Ritualist')?.scryfallSet).not.toBe('fca');
    expect(image("Captain N'ghathrod")).not.toEqual({ scryfallSet: 'sld', collectorNumber: '2183' });
    for (const n of new Set(precons.flatMap((p) => p.commanders))) expect(image(n)?.scryfallSet, n).not.toBe('prm');
  });

  it('precon data is well-formed', () => {
    for (const p of precons) {
      expect(p.commanders.length).toBeGreaterThanOrEqual(1);
      expect(p.name).not.toMatch(/\[/);
    }
    const ids = new Set(precons.map((p) => p.id));
    expect(ids.size).toBe(precons.length);
  });
});
