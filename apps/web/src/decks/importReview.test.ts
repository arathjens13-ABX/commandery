import { describe, expect, it } from 'vitest';
import { createCardLookup, parseDeckText } from '@commandery/shared';
import { FMTS } from '../../../../packages/shared/test/fixtures';
import { SAMPLE_CARDS } from '../dev/sampleCards';
import { buildReview, pickLeader, summarize } from './importReview';

const lookup = createCardLookup(SAMPLE_CARDS);
const review = (text: string, opts = {}) => buildReview(parseDeckText(text), lookup, opts);

describe('import review', () => {
  it('Moxfield sections: matched, ignored sideboard/maybeboard, commander', () => {
    const r = review(FMTS.moxfield_sections!);
    expect(r.commanders).toEqual(["Atraxa, Praetors' Voice"]);
    expect(r.deck.cards.map((c) => c.name)).toEqual(['Sol Ring', 'Arcane Signet', 'Cultivate']);
    expect(r.matched).toBe(4);
    expect(r.unknownCount).toBe(0);
    expect(r.ignoredCount).toBe(2);
    expect(summarize(r)).toBe('4 matched, 2 ignored (Sideboard 1, Maybeboard 1)');
  });

  it('typos: unknown lines listed with suggestions, canonical names stored, never silently imported', () => {
    const r = review(FMTS.typos_unknown!, { suggestions: { 'Sol Rng': ['Sol Ring'] } });
    expect(r.unknown.map((u) => u.name)).toEqual(['Sol Rng', 'Totally Fake Card', 'Cultivate x', 'Rhystic Study (invalid']);
    expect(r.unknown[0]!.suggestions).toEqual(['Sol Ring']);
    // canonical: "command tower" / "Swords To Plowshares"
    const names = r.deck.cards.map((c) => c.name);
    expect(names).toContain('Command Tower');
    expect(names).toContain('Swords to Plowshares');
    expect(names).not.toContain('command tower');
    expect(r.deck.cards.find((c) => c.name === 'Sol Ring')!.count).toBe(2);
    expect(r.skipped.map((s) => s.name)).toContain('Totally Fake Card');
    expect(r.unknownCount).toBe(4);
  });

  it('a one-click fix replaces the typo with the suggestion', () => {
    const r = review(FMTS.typos_unknown!, { fixes: { 'Sol Rng': 'Sol Ring' } });
    expect(r.deck.cards.find((c) => c.name === 'Sol Ring')!.count).toBe(3);
    expect(r.unknown.find((u) => u.name === 'Sol Rng')!.replacedWith).toBe('Sol Ring');
    expect(r.unknownCount).toBe(3);
  });

  it('infers commander from a bare first block and from MTGO sideboard', () => {
    const a = review(FMTS.commander_blankline_moxfield_plain!);
    expect(a.commanders).toEqual(["Atraxa, Praetors' Voice"]);
    expect(a.commanderSource).toBe('first-block');
    expect(a.deck.cards.map((c) => c.name)).toEqual(['Sol Ring', 'Arcane Signet']);
    const b = review(FMTS.mtgo_dek!);
    expect(b.commanders).toEqual(["Atraxa, Praetors' Voice"]);
    expect(b.commanderSource).toBe('sideboard');
    expect(b.deck.cards).toHaveLength(4);
    expect(b.matched).toBe(5);
  });

  it('commander picker: changing the commander moves the old one back into the 99', () => {
    const r = review(FMTS.partner_marker!, { commanders: ["Atraxa, Praetors' Voice"] });
    expect(r.commanderSource).toBe('chosen');
    expect(r.commanders).toEqual(["Atraxa, Praetors' Voice"]);
    expect(r.deck.cards.map((c) => c.name)).toEqual(expect.arrayContaining(['Thrasios, Triton Hero', 'Tymna the Weaver', 'Sol Ring']));
    expect(r.candidates).toEqual(expect.arrayContaining(['Thrasios, Triton Hero', 'Tymna the Weaver']));
    const none = review(FMTS.partner_marker!, { commanders: [] });
    expect(none.commanders).toEqual([]);
    expect(none.commanderSource).toBe('none');
  });

  it('Oathbreaker: offers planeswalkers and signature spells apart, and reads both from the list', () => {
    const lk = createCardLookup([...SAMPLE_CARDS, { ...SAMPLE_CARDS[0]!, id: 'walker', name: 'Test Walker', faces: [{ ...SAMPLE_CARDS[0]!.faces[0]!, name: 'Test Walker' }], types: ['planeswalker'], legendary: true, canBeCommander: false, partner: undefined }]);
    const spell = SAMPLE_CARDS.find((c) => c.types.includes('instant'))!.name;
    const m = buildReview(parseDeckText(`Oathbreaker\n1 Test Walker\n1 ${spell}\n\nDeck\n1 Sol Ring`, 'oathbreaker'), lk);
    expect(m).toMatchObject({ commanders: ['Test Walker', spell], candidates: ['Test Walker'], spells: [spell] });
    const loose = buildReview(parseDeckText(`1 Test Walker\n1 ${spell}\n1 Sol Ring`, 'oathbreaker'), lk);
    expect(loose).toMatchObject({ commanders: [], candidates: ['Test Walker'], spells: [spell] });
    expect(buildReview(parseDeckText(`1 Test Walker\n1 ${spell}`), lk)).toMatchObject({ candidates: [], spells: [] });
    expect(pickLeader(lk, ['A', 'B'], 0, '')).toEqual([]);
    expect(pickLeader(lk, ['Test Walker'], 1, 'B')).toEqual(['Test Walker', 'B']);
  });
  it('nothing matched -> matched is 0 (the dialog disables Import)', () => {
    expect(review('<Deck><Cards Quantity="1" Sideboard="false" Name="Zzz" /></Deck>').matched).toBe(0);
    expect(review('hello world').matched).toBe(0);
  });

  it('Æ, single slash, front face resolve in the review', () => {
    const r = review("1 Delver of Secrets / Insectile Aberration\n1 Fire / Ice\n1 Sol Ring\n");
    expect(r.unknownCount).toBe(0);
    expect(r.deck.cards.map((c) => c.name)).toEqual(['Delver of Secrets', 'Fire // Ice', 'Sol Ring']);
  });

  it('carries categories keyed by canonical name', () => {
    const r = review(FMTS.archidekt_headers!);
    expect(r.categories['sol ring']).toBe('Ramp');
    expect(r.ignored.map((i) => i.name)).toEqual(['Cultivate']);
  });
});
