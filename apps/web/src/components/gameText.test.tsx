import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { splitSymbols, symbolWords } from '../lib/mana';
import { GameText, RichText } from './ManaCost';

const html = (text: string) => renderToStaticMarkup(<GameText text={text} />);
const names = (text: string) => [...html(text).matchAll(/aria-label="([^"]+)"/g)].map((m) => m[1]);
/** What is left to read once the symbols are taken out. */
const words = (text: string) => splitSymbols(text).map((s) => ('text' in s ? s.text : '')).join('');

describe('symbols in game text', () => {
  it('draws two green symbols for {G}{G} and keeps the words', () => {
    const t = 'Frontier Siege resolves: At the beginning of each of your main phases, add {G}{G}.';
    expect(names(t)).toEqual(['green mana', 'green mana']);
    expect(html(t)).not.toMatch(/[{}]/);
    expect(words(t)).toBe('Frontier Siege resolves: At the beginning of each of your main phases, add .');
  });
  it('knows every kind of symbol the card list uses', () => {
    const all = ['W', 'U', 'B', 'R', 'G', 'C', 'S', 'X', '0', '16', 'T', 'Q', 'E', 'P', 'H', 'TK', 'CHAOS', 'W/B', '2/R', 'C/G', 'B/P', 'R/G/P'];
    for (const s of all) {
      expect(names(`{${s}}`), s).toHaveLength(1);
      expect(html(`{${s}}`), s).not.toMatch(/[{}]/);
      expect(names(`{${s}}`)[0], s).not.toBe('');
    }
    expect(names('{W/B}{2/R}{B/P}{R/G/P}{T}')).toEqual(['white or black mana', '2 or red mana', 'black Phyrexian mana', 'red or green Phyrexian mana', 'tap']);
  });
  it('leaves other braces alone', () => {
    expect(html('{hello} {Targeted} {G')).toBe('{hello} {Targeted} {G');
    expect(names('{hello}')).toEqual([]);
  });
  it('keeps line breaks in rules text', () => {
    expect(renderToStaticMarkup(<RichText text={'{T}: Add {C}.\nDraw a card.'} />)).toContain('<br/>Draw a card.');
  });
  it('puts symbols in words for tooltips', () => {
    expect(symbolWords('add {G}{G}')).toBe('add 2 green mana');
    expect(symbolWords('{2}{W}{W}, {T}: Draw a card.')).toBe('2 mana, 2 white mana, tap: Draw a card.');
    expect(symbolWords('{X}{X}{R}')).toBe('2 X mana, red mana');
    expect(symbolWords('no symbols')).toBe('no symbols');
  });
});
