// Duel Commander's banlist (kept by hand, see src/duelCommander.ts) and the Duel versions of the ready-made decks.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { STAND_IN_NAMES, createCardLookup, preconToDeck, validateDeck } from '@commandery/shared';
import type { BracketData, ClientCard, FormatBanlists, PreconDeck } from '@commandery/shared';
import { DUEL_BANLIST_DATE, DUEL_BANNED, DUEL_BANNED_AS_COMMANDER, DUEL_BANNED_OTHER } from '../src/duelCommander.js';

const DIR = join(dirname(fileURLToPath(import.meta.url)), '../../../data/generated');
const load = <T>(f: string): T => JSON.parse(readFileSync(join(DIR, f), 'utf8')) as T;
const lookup = createCardLookup(load<ClientCard[]>('cards.client.json'));
const precons = load<PreconDeck[]>('precons.json');

describe('duel commander', () => {
  it('has the whole banlist, and every name on it is a card', () => {
    expect(DUEL_BANNED).toHaveLength(79);
    expect(DUEL_BANNED_AS_COMMANDER).toHaveLength(26);
    const all = [...DUEL_BANNED, ...DUEL_BANNED_AS_COMMANDER, ...DUEL_BANNED_OTHER];
    expect(new Set(all).size).toBe(all.length);
    expect(all.filter((n) => !lookup(n))).toEqual([]);
    for (const n of [...DUEL_BANNED, ...DUEL_BANNED_OTHER]) expect(lookup(n)!.legal.duelCommander, n).not.toBe('legal');
    for (const n of DUEL_BANNED_AS_COMMANDER) expect(lookup(n), n).toMatchObject({ legal: { duelCommander: 'legal' }, bannedAsCommander: { duelCommander: true } });
    expect(load<FormatBanlists>('formats.json').duelCommander.updated).toBe(DUEL_BANLIST_DATE);
  });

  it('follows the announcement of 30 November 2026, and is a list of its own', () => {
    expect(lookup("Uro, Titan of Nature's Wrath")!.legal.duelCommander).toBe('legal');
    expect(lookup('Geist of Saint Traft')).toMatchObject({ legal: { duelCommander: 'legal' }, canBeCommander: true });
    expect(lookup('Geist of Saint Traft')!.bannedAsCommander?.duelCommander).toBeFalsy();
    expect(lookup('Sol Ring')!.legal).toMatchObject({ commander: 'legal', duelCommander: 'banned' });
    expect(lookup('Primeval Titan')!.legal).toMatchObject({ commander: 'banned', duelCommander: 'legal' });
  });

  it('every stand-in for a banned card is a legal card', () => {
    for (const n of STAND_IN_NAMES) expect(lookup(n)?.legal.duelCommander, n).toBe('legal');
  });

  it('ready-made decks have a valid Duel version, unless their commander is banned', () => {
    const brackets = load<BracketData>('brackets.json');
    const bad: string[] = [], out: string[] = [];
    for (const p of precons.filter((x) => !x.format)) {
      const duel = preconToDeck(p, 'duel-commander');
      if (!duel) { out.push(p.commanders[0]!); continue; }
      const errors = validateDeck(duel, lookup, brackets).errors.filter((e) => !e.startsWith('Unknown card'));
      if (errors.length) bad.push(`${p.name}: ${errors[0]}`);
    }
    expect(bad).toEqual([]);
    expect(out.length).toBeLessThan(10);
    for (const n of out) expect(lookup(n)!.bannedAsCommander?.duelCommander, n).toBe(true);
  });
});
