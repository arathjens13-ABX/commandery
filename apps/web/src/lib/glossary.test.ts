import { FORMATS, GAME_VARIANTS, type FormatId } from '@commandery/shared';
import { describe, expect, it } from 'vitest';
import { STEP_ORDER } from '../game/helpers';
import { ALL_TERMS, GAME_WORDS, bracketTerm, stepTerm, term, variantTerm } from './glossary';

describe('glossary', () => {
  it('explains every format with its own numbers', () => {
    for (const f of Object.keys(FORMATS) as FormatId[]) {
      const t = term(f)!;
      expect(t, f).toBeTruthy();
      expect(t.points!.join(' ')).toContain(`${FORMATS[f].deckSize}-card decks, ${FORMATS[f].startingLife} life`);
      expect(term('formats')!.points!.map((p) => p[0])).toContain(FORMATS[f].name);
    }
  });
  it('has every bracket, variant and step of a turn', () => {
    for (const b of [null, 1, 2, 3, 4, 5]) expect(term(bracketTerm(b)), `bracket ${b}`).toBeTruthy();
    for (const v of [null, ...GAME_VARIANTS]) expect(term(variantTerm(v)), `variant ${v}`).toBeTruthy();
    for (const s of STEP_ORDER) expect(term(stepTerm(s)), s).toBeTruthy();
    for (const g of GAME_WORDS) for (const id of g.ids) expect(term(id), id).toBeTruthy();
  });
  it('keeps the texts short and free of mana codes', () => {
    for (const id of ALL_TERMS) {
      const t = term(id)!;
      expect(t.text.length, id).toBeLessThan(260);
      expect(JSON.stringify(t), id).not.toMatch(/\{[0-9WUBRGCXT]\}/);
    }
    expect(term('toString')).toBeUndefined();
  });
});
