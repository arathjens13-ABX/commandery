import { FORMATS, GAME_VARIANTS, type FormatId } from '@commandery/shared';
import { describe, expect, it } from 'vitest';
import { STEP_ORDER } from '../game/helpers';
import { KEYWORD_TAGS } from '../game/readability';
import { ALL_TERMS, GAME_WORDS, bracketTerm, counterTerm, keywordTerm, stepTerm, term, variantTerm } from './glossary';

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
  it('explains any counter, and a keyword however the game writes it', () => {
    const say = (k: string) => term(counterTerm(k))!;
    expect(say('RAD').text).toContain('lose 1 life');
    expect(say('LOYALTY')).toBe(say('loyalty'));
    expect(say('P1P1')).toEqual(say('+1/+1'));
    expect(say('P1P1').text).toContain('power by +1');
    expect(say('Flying').text).toContain('flying or reach');
    expect(say('SLIME').title).toBe('Slime counter');
    expect(['Ward:2', 'ward {2}', 'First Strike', 'Hexproof from black', 'Ring-bearer:3'].map(keywordTerm)).toEqual(['keyword-ward', 'keyword-ward', 'keyword-first strike', 'keyword-hexproof', 'ring']);
    expect(keywordTerm('Flashback:2 R')).toBeUndefined();
    for (const [kw] of KEYWORD_TAGS) expect(keywordTerm(kw), kw).toBeTruthy();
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
