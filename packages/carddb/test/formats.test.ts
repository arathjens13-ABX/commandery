// The card pools and banlists of Brawl and Oathbreaker (src/brawl.ts, src/oathbreaker.ts) and the ready-made decks for them.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { STAND_IN_NAMES, canBeSignature, canLead, createCardLookup, preconToDeck, validateDeck, type BracketData, type ClientCard, type FormatBanlists, type FormatId, type PreconDeck } from '@commandery/shared';
import { BRAWL_ALSO_ON_ARENA, BRAWL_BANLIST_DATE, BRAWL_MAX_SWAPS, BRAWL_NOT_ON_ARENA } from '../src/brawl.js';
import { OATHBREAKER_BANLIST_DATE, OATHBREAKER_BANNED, OATHBREAKER_BANNED_OTHER } from '../src/oathbreaker.js';

const DIR = join(dirname(fileURLToPath(import.meta.url)), '../../../data/generated');
const load = <T>(f: string): T => JSON.parse(readFileSync(join(DIR, f), 'utf8')) as T;
const cards = load<ClientCard[]>('cards.client.json');
const lookup = createCardLookup(cards);
const precons = load<PreconDeck[]>('precons.json');
const lists = load<FormatBanlists>('formats.json');
const brackets = load<BracketData>('brackets.json');
const decksOf = (f: FormatId) => precons.flatMap((p) => { const deck = preconToDeck(p, f); return deck ? [{ p, deck }] : []; });
const problems = (f: FormatId) => decksOf(f).flatMap(({ p, deck }) => validateDeck(deck, lookup, brackets).errors.map((e) => `${p.name}: ${e}`));

describe('brawl', () => {
  it('has the cards of MTG Arena and the official banlist', () => {
    expect(lists.brawl.banned).toHaveLength(37);
    expect(lists.brawl.updated).toBe(BRAWL_BANLIST_DATE);
    for (const n of lists.brawl.banned) expect(lookup(n)?.legal.brawl, n).toBe('banned');
    for (const n of BRAWL_NOT_ON_ARENA) expect(lookup(n)?.legal.brawl, n).toBe('not_legal');
    for (const n of BRAWL_ALSO_ON_ARENA) expect(lookup(n)?.legal.brawl, n).toBe('legal');
    const legal = cards.filter((c) => c.legal.brawl === 'legal').length;
    expect(legal).toBeGreaterThan(15_000);
    expect(legal).toBeLessThan(cards.length * 0.6);
  });
  it('ready-made decks are valid, and not too far from the original', () => {
    expect(problems('brawl')).toEqual([]);
    expect(decksOf('brawl').length).toBeGreaterThanOrEqual(10);
    for (const { p } of decksOf('brawl')) expect(p.swaps!.brawl!.length, p.name).toBeLessThanOrEqual(BRAWL_MAX_SWAPS);
  });
  it('has enough stand-ins for a whole deck, in every color', () => {
    const legal = STAND_IN_NAMES.map((n) => lookup(n)!).filter((c) => c.legal.brawl === 'legal' && !c.types.includes('land'));
    for (const color of ['W', 'U', 'B', 'R', 'G'] as const) expect(legal.filter((c) => c.colorIdentity.join() === color).length, color).toBeGreaterThanOrEqual(18);
  });
});

describe('oathbreaker', () => {
  it('has the official banlist, and every name on it is a card', () => {
    const all = [...OATHBREAKER_BANNED, ...OATHBREAKER_BANNED_OTHER];
    expect(OATHBREAKER_BANNED).toHaveLength(43);
    expect(new Set(all).size).toBe(all.length);
    for (const n of all) expect(lookup(n)?.legal.oathbreaker, n).not.toBe('legal');
    expect(lists.oathbreaker.updated).toBe(OATHBREAKER_BANLIST_DATE);
  });
  it('ready-made decks are valid: a planeswalker, its signature spell and 58 cards, enough of them lands', () => {
    expect(problems('oathbreaker')).toEqual([]);
    const decks = decksOf('oathbreaker');
    expect(decks.length).toBeGreaterThanOrEqual(10);
    expect(new Set(decks.map(({ p }) => p.id)).size).toBe(decks.length);
    for (const { p, deck } of decks) {
      const [walker, spell] = deck.commanders.map((n) => lookup(n)!);
      expect(canLead(walker!, 'oathbreaker') && canBeSignature(spell!), p.name).toBe(true);
      const lands = deck.cards.reduce((n, c) => n + (lookup(c.name)!.types.includes('land') ? c.count : 0), 0);
      expect(lands, p.name).toBeGreaterThanOrEqual(22);
      expect(lands, p.name).toBeLessThanOrEqual(26);
    }
  });
  it('they are for Oathbreaker only', () => {
    for (const f of ['commander', 'duel-commander', 'brawl'] as const) expect(decksOf(f).filter(({ p }) => p.format), f).toEqual([]);
  });
});
