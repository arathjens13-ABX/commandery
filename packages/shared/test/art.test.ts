import { describe, expect, it } from 'vitest';
import { artFileOf, artPrinting, findArt, parseDeckText, readArt, readArtMap, SAVE_KEY_RE, type ArtRow } from '../src/index.js';

const PIC = 'f0b9b5dad3fa4d70a71aaa';
const code = `cmm/703|${PIC}|2Sh|Mark Tedin`;

describe('chosen art', () => {
  it('reads a code, and nothing that is not one', () => {
    expect(readArt(code)).toEqual({ scryfallSet: 'cmm', collectorNumber: '703', hard: true, pic: { id: PIC, artist: 'Mark Tedin', back: true, frame: 'showcase' } });
    for (const bad of [undefined, 3, '', 'cmm/703', `cmm/703|${PIC}`, `cmm/703|../../x|| `, `cm m/1|${PIC}||x`, `cmm/703|${PIC}|X|a`]) expect(readArt(bad), String(bad)).toBeNull();
    expect(artPrinting(code)).toBe('cmm/703');
    expect(readArtMap({ 'sol-ring': code, 'tok:c_a_treasure_sac': code, bad: 'x', 'Not An Id': code })).toEqual({ 'sol-ring': code, 'tok:c_a_treasure_sac': code });
    expect(readArtMap([code])).toEqual({});
  });
  it('finds a printing by set and number', () => {
    const rows: ArtRow[] = [[`cmm/7031|${PIC}||a`, 2023, 0, ''], [code, 2023, 1, 'b']];
    expect(findArt(rows, 'CMM/703')).toBe(code);
    expect(findArt(rows, 'cmm/70')).toBeUndefined();
    expect(artFileOf('sol-ring')).toMatch(/^[0-9a-f]{2}$/);
  });
  it('has a place on the account', () => {
    expect(SAVE_KEY_RE.test('art:f')).toBe(true);
    expect(SAVE_KEY_RE.test('art:g')).toBe(false);
  });
});

describe('printings in a list', () => {
  const of = (t: string) => parseDeckText(t).printings;
  it('text from Moxfield, Arena and Archidekt', () => {
    expect(of('Commander\n1 Atraxa, Praetors\' Voice (CM2) 10 *F*\n\nDeck\n1 Sol Ring (CMM) 703\n1x Arcane Signet (plst) M3C-283 [Ramp]\n1 Forest (SLD) 1494★\n1 Opt\n1 Island (UNF)')).toEqual({
      "atraxa, praetors' voice": 'cm2/10', 'sol ring': 'cmm/703', 'arcane signet': 'plst/m3c-283', forest: 'sld/1494★',
    });
  });
  it('CSV columns', () => {
    const r = parseDeckText('Count,Name,Edition,Collector Number\n1,"Sol Ring",cmm,703\n1,Opt,Dominaria United,60\n');
    expect(r.printings).toEqual({ 'sol ring': 'cmm/703' });
    expect(r.deck.cards.map((c) => c.name)).toEqual(['Sol Ring', 'Opt']);
  });
});
