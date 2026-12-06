import { describe, expect, it } from 'vitest';
import { applyCommanders, cleanCardName, createCardLookup, inferCommanders, normalizeName, parseDeckText, resolveCardName, type ClientCard, type Color } from '../src/index.js';
import { FMTS } from './fixtures.js';

const names = (t: string) => parseDeckText(t).deck.cards.map((c) => c.name);

describe('parseDeckText: section headers', () => {
  it('Archidekt "// Commander" comment headers + [Commander{top}] tags + category tags', () => {
    const r = parseDeckText(FMTS.archidekt_headers!);
    expect(r.deck.commanders).toEqual(["Atraxa, Praetors' Voice"]);
    expect(r.commanderSource).toBe('header');
    expect(names(FMTS.archidekt_headers!)).toEqual(['Sol Ring', 'Arcane Signet', 'Swords to Plowshares', 'Command Tower']);
    // [Ramp,Maybeboard] -> ignored, not in the 99
    expect(r.ignored.map((i) => [i.name, i.section])).toEqual([['Cultivate', 'maybeboard']]);
    expect(r.categories[normalizeName('Sol Ring')]).toBe('Ramp');
    expect(r.categories[normalizeName('Command Tower')]).toBe('Land');
  });

  it('a [Commander{top}] tag alone marks the commander', () => {
    const r = parseDeckText('1x Atraxa, Praetors\' Voice (c16) 28 [Commander{top}]\n1x Sol Ring (cmm) 400 [Ramp]\n');
    expect(r.deck.commanders).toEqual(["Atraxa, Praetors' Voice"]);
    expect(r.commanderSource).toBe('tag');
    expect(r.deck.cards).toEqual([{ name: 'Sol Ring', count: 1 }]);
  });

  it('"Commander (1)" then "Ramp (3)" / "Lands (1)": only the first block is commander', () => {
    const r = parseDeckText(FMTS.archidekt_catheaders_plain!);
    expect(r.deck.commanders).toEqual(["Atraxa, Praetors' Voice"]);
    expect(r.deck.cards.map((c) => c.name)).toEqual(['Sol Ring', 'Arcane Signet', 'Cultivate', 'Command Tower']);
    expect(r.categories[normalizeName('Cultivate')]).toBe('Ramp');
    expect(r.categories[normalizeName('Command Tower')]).toBe('Lands');
  });

  it('bare category headers without counts (Ramp / Draw)', () => {
    const r = parseDeckText(FMTS.cat_no_count_header!);
    expect(r.unknownLines).toEqual([]);
    expect(r.deck.cards.map((c) => c.name)).toEqual(['Sol Ring', 'Rhystic Study']);
    expect(r.categories[normalizeName('Rhystic Study')]).toBe('Draw');
  });

  it('unknown headers reset the commander section, any common form', () => {
    for (const hdr of ['Creatures (32)', 'Creatures', 'creatures:', '// Creatures', '## Creatures', 'Planeswalkers (2)', 'Win Conditions', 'My Weird Group (7)']) {
      const r = parseDeckText(`Commander\n1 Atraxa, Praetors' Voice\n${hdr}\n1 Sol Ring\n`);
      expect(r.deck.commanders, hdr).toEqual(["Atraxa, Praetors' Voice"]);
      expect(r.deck.cards, hdr).toEqual([{ name: 'Sol Ring', count: 1 }]);
    }
  });

  it('Moxfield sections: sideboard / maybeboard are reported, not added', () => {
    const r = parseDeckText(FMTS.moxfield_sections!);
    expect(r.deck.commanders).toEqual(["Atraxa, Praetors' Voice"]);
    expect(r.deck.cards.map((c) => c.name)).toEqual(['Sol Ring', 'Arcane Signet', 'Cultivate']);
    expect(r.ignored.map((i) => [i.name, i.section])).toEqual([
      ['Lurrus of the Dream-Den', 'sideboard'],
      ['Doubling Season', 'maybeboard'],
    ]);
  });

  it('header spellings: SIDEBOARD:, Maybeboard (2), Considering, Companion, Tokens, Mainboard (99)', () => {
    const r = parseDeckText('Mainboard (99)\n1 Sol Ring\nSIDEBOARD:\n1 A\nMaybeboard (2)\n1 B\nConsidering\n1 C\nTokens\n1 D\nCompanion\n1 E\nDeck:\n1 Arcane Signet\n');
    expect(r.deck.cards.map((c) => c.name)).toEqual(['Sol Ring', 'Arcane Signet']);
    expect(r.ignored.map((i) => i.section)).toEqual(['sideboard', 'maybeboard', 'maybeboard', 'tokens', 'companion']);
  });

  it('companions (header and *CMP*) are reported and kept out of the 99', () => {
    const a = parseDeckText(FMTS.companion!);
    expect(a.deck.commanders).toEqual(["Atraxa, Praetors' Voice"]);
    expect(a.deck.cards).toEqual([{ name: 'Sol Ring', count: 1 }]);
    expect(a.ignored[0]).toMatchObject({ name: 'Lurrus of the Dream-Den', section: 'companion' });
    const b = parseDeckText(FMTS.companion_line!);
    expect(b.deck.cards).toEqual([{ name: 'Sol Ring', count: 1 }]);
    expect(b.ignored[0]).toMatchObject({ section: 'companion' });
  });

  it('About / Name metadata, MTGA style', () => {
    const r = parseDeckText('About\nName Cool Arena Deck\n\nCommander\n1 Atraxa, Praetors\' Voice\n\nDeck\n1 Sol Ring\n');
    expect(r.detectedName).toBe('Cool Arena Deck');
    expect(r.deck.commanders).toHaveLength(1);
    const d = parseDeckText(FMTS.decklist_header_name!);
    expect(d.deck.name).toBe('My Cool Deck');
    expect(d.unknownLines).toEqual([]);
    expect(d.deck.cards).toEqual([{ name: 'Sol Ring', count: 1 }]);
  });

  it('caps commanders at 2 and reports the rest', () => {
    const r = parseDeckText('Commander\n1 A\n1 B\n1 C\n\nDeck\n1 Sol Ring\n');
    expect(r.deck.commanders).toEqual(['A', 'B']);
    expect(r.ignored[0]).toMatchObject({ name: 'C', section: 'extra-commander' });
  });

  it('*CMDR* markers (partner pair)', () => {
    const r = parseDeckText(FMTS.partner_marker!);
    expect(r.deck.commanders).toEqual(['Thrasios, Triton Hero', 'Tymna the Weaver']);
    expect(r.commanderSource).toBe('marker');
  });
});

describe('parseDeckText: bare first block (MTGA convention)', () => {
  it('reports a 1-card first block followed by a blank line', () => {
    const r = parseDeckText(FMTS.commander_blankline_moxfield_plain!);
    expect(r.firstBlock).toEqual(["Atraxa, Praetors' Voice"]);
    expect(r.deck.commanders).toEqual([]);
    expect(r.deck.cards).toHaveLength(3);
  });
  it('does not when a Deck header opens the list, or the first block is big', () => {
    expect(parseDeckText('Deck\n1 Sol Ring\n\n1 Arcane Signet\n').firstBlock).toEqual([]);
    expect(parseDeckText('1 A\n1 B\n1 C\n\n1 D\n').firstBlock).toEqual([]);
    expect(parseDeckText('1 A\n1 B\n').firstBlock).toEqual([]);
    expect(parseDeckText('1 A\n4 B\n\n1 D\n').firstBlock).toEqual([]);
  });
  it('supports 2-card (partner) first blocks', () => {
    expect(parseDeckText('1 Thrasios, Triton Hero\n1 Tymna the Weaver\n\n1 Sol Ring\n').firstBlock).toEqual(['Thrasios, Triton Hero', 'Tymna the Weaver']);
  });
});

describe('parseDeckText: card line forms', () => {
  it('counts, set codes, collector numbers, foil/etched, tags', () => {
    const lines = [
      '1x Sol Ring (cmm) 400 [Ramp]',
      '2 Lightning Bolt [M10] *F*',
      '1 Arcane Signet (CMM) 297 *E*',
      '1 Esika\'s Chariot (KHM) 168a',
      '1 Rhystic Study (CMR) 291 (foil)',
      '1 Cultivate #ramp',
      '1 Swords to Plowshares (STA) 7 ^Have,#37d67a^',
      '1 Command Tower [CMM:436]',
      '1X Island',
      'Sol Ring x2',
    ];
    const r = parseDeckText(lines.join('\n'));
    expect(r.unknownLines).toEqual([]);
    expect(r.deck.cards.map((c) => c.name)).toEqual(['Sol Ring', 'Lightning Bolt', 'Arcane Signet', "Esika's Chariot", 'Rhystic Study', 'Cultivate', 'Swords to Plowshares', 'Command Tower', 'Island']);
    expect(r.deck.cards[0]!.count).toBe(3); // 1 + x2
  });
  it('does not eat card names that start with X or contain digits', () => {
    expect(names('1 Xenagos, the Reveler\n2 Xira Arien')).toEqual(['Xenagos, the Reveler', 'Xira Arien']);
    expect(cleanCardName('Delver of Secrets // Insectile Aberration (ISD) 51').name).toBe('Delver of Secrets // Insectile Aberration');
  });
  it('tab-separated lines', () => {
    const r = parseDeckText('1\tSol Ring\tCMM\n');
    expect(r.deck.cards).toEqual([{ name: 'Sol Ring', count: 1 }]);
  });
  it('flags unreadable lines', () => {
    expect(parseDeckText('1 Sol Ring\nmystery!!!###\n42\n').unknownLines).toEqual(['mystery!!!###', '42']);
  });
  it('typos fixture: bare names and junk survive parsing', () => {
    const r = parseDeckText(FMTS.typos_unknown!);
    expect(r.deck.commanders).toEqual(["Atraxa, Praetors' Voice"]);
    expect(r.deck.cards.find((c) => c.name === 'Sol Ring')!.count).toBe(2);
    expect(r.deck.cards.map((c) => c.name)).toContain('Cultivate x'); // left for the resolver to flag
  });
  it('merges duplicates case-insensitively', () => {
    const r = parseDeckText(FMTS.dupes_overcount!);
    expect(r.deck.cards.find((c) => c.name === 'Sol Ring')!.count).toBe(2);
  });
});

describe('parseDeckText: files', () => {
  it('Moxfield CSV with header row', () => {
    const r = parseDeckText(FMTS.csv!);
    expect(r.inputFormat).toBe('csv');
    expect(r.deck.cards.map((c) => c.name)).toEqual(['Sol Ring', "Atraxa, Praetors' Voice"]);
    expect(r.unknownLines).toEqual([]);
  });
  it('Archidekt CSV with Category column', () => {
    const csv = 'Quantity,Name,Finish,Edition Code,Category\n1,"Atraxa, Praetors\' Voice",Normal,c16,Commander\n1,Sol Ring,Normal,cmm,Ramp\n1,Cultivate,Normal,c21,Maybeboard\n1,Lurrus,Normal,iko,Sideboard\n';
    const r = parseDeckText(csv);
    expect(r.deck.commanders).toEqual(["Atraxa, Praetors' Voice"]);
    expect(r.deck.cards).toEqual([{ name: 'Sol Ring', count: 1 }]);
    expect(r.ignored.map((i) => i.section)).toEqual(['maybeboard', 'sideboard']);
  });
  it('TSV with header row', () => {
    const r = parseDeckText(FMTS.tsv_tabbed!);
    expect(r.deck.cards).toEqual([{ name: 'Sol Ring', count: 1 }, { name: 'Arcane Signet', count: 1 }]);
  });
  it('MTGO .dek XML: sideboard ignored, entities decoded, never "0 cards"', () => {
    const r = parseDeckText(FMTS.mtgo_xml!);
    expect(r.inputFormat).toBe('dek');
    expect(r.deck.cards.map((c) => c.name)).toEqual(['Sol Ring', 'Arcane Signet']);
    expect(r.ignored[0]).toMatchObject({ name: "Atraxa, Praetors' Voice", section: 'sideboard' });
    const e = parseDeckText('<Deck><Cards Quantity="2" Sideboard="false" Name="Sword of Fire &amp; Ice" /></Deck>');
    expect(e.deck.cards).toEqual([{ name: 'Sword of Fire & Ice', count: 2 }]);
  });
  it('MTGO text: commander in SB is reported as ignored sideboard', () => {
    const r = parseDeckText(FMTS.mtgo_dek!);
    expect(r.deck.cards).toHaveLength(4);
    expect(r.ignored[0]).toMatchObject({ section: 'sideboard', name: "Atraxa, Praetors' Voice" });
  });
});

// ---- name resolution
function c(name: string, o: Partial<ClientCard> & { faceNames?: string[] } = {}): ClientCard {
  const faces = (o.faceNames ?? [name]).map((n) => ({ name: n, manaCost: null, typeLine: 'Artifact', oracle: '', colors: [] as Color[] }));
  return { id: name.toLowerCase().replace(/[^a-z0-9]+/g, '-'), name, layout: 'normal', faces, cmc: 1, colorIdentity: [], types: ['artifact'], subtypes: [], legendary: false, legal: { commander: 'legal', duelCommander: 'legal' }, canBeCommander: false, maxCopies: 1, gameChanger: false, bracketFlags: { massLandDenial: false, extraTurn: false, chainedExtraTurn: false }, ...o };
}
const cm = (name: string, ci: Color[], partner?: ClientCard['partner']) => c(name, { types: ['creature'], legendary: true, canBeCommander: true, colorIdentity: ci, partner });
const DB = [
  cm("Atraxa, Praetors' Voice", ['W', 'U', 'B', 'G']),
  cm('Thrasios, Triton Hero', ['G', 'U'], { kind: 'partner' }),
  cm('Tymna the Weaver', ['W', 'B'], { kind: 'partner' }),
  c('Sol Ring'),
  c('Æther Vial'),
  c('Ætherflux Reservoir'),
  c('Fire // Ice', { layout: 'split', faceNames: ['Fire', 'Ice'] }),
  c('Wear // Tear', { layout: 'split', faceNames: ['Wear', 'Tear'] }),
  c('Delver of Secrets', { layout: 'transform', faceNames: ['Delver of Secrets', 'Insectile Aberration'] }),
  c("Lim-Dûl's Vault"),
  c('Jötun Grunt'),
  c('Bala Ged Recovery', { layout: 'modal_dfc', faceNames: ['Bala Ged Recovery', 'Bala Ged Sanctuary'] }),
];
const lk = createCardLookup(DB);

describe('name resolution', () => {
  const find = (n: string) => resolveCardName(lk, n)?.name;
  it('Æ/æ <-> ae', () => {
    expect(find('Æther Vial')).toBe('Æther Vial');
    expect(find('Aether Vial')).toBe('Æther Vial');
    expect(find('aether vial')).toBe('Æther Vial');
    expect(find('Ætherflux Reservoir')).toBe('Ætherflux Reservoir');
    expect(find('AEtherflux Reservoir')).toBe('Ætherflux Reservoir');
    expect(normalizeName('Æther')).toBe('aether');
  });
  it('single slash -> double slash, with or without spaces', () => {
    expect(find('Fire / Ice')).toBe('Fire // Ice');
    expect(find('Wear/Tear')).toBe('Wear // Tear');
    expect(find('Fire // Ice')).toBe('Fire // Ice');
    expect(find('Delver of Secrets / Insectile Aberration')).toBe('Delver of Secrets');
  });
  it('front-face only, accents, curly quotes', () => {
    expect(find('Fire')).toBe('Fire // Ice');
    expect(find('Bala Ged Recovery')).toBe('Bala Ged Recovery');
    expect(find('Bala Ged Recovery // Bala Ged Sanctuary')).toBe('Bala Ged Recovery');
    expect(find('Lim-Dul’s Vault')).toBe("Lim-Dûl's Vault");
    expect(find('Jotun Grunt')).toBe('Jötun Grunt');
    expect(find('Totally Fake Card')).toBeUndefined();
  });
});

describe('commander inference', () => {
  it('first block of one legendary card', () => {
    const r = parseDeckText(FMTS.commander_blankline_moxfield_plain!);
    expect(inferCommanders(r, lk)).toEqual({ commanders: ["Atraxa, Praetors' Voice"], source: 'first-block' });
    const d = applyCommanders(r.deck, ["Atraxa, Praetors' Voice"]);
    expect(d.commanders).toEqual(["Atraxa, Praetors' Voice"]);
    expect(d.cards.map((x) => x.name)).toEqual(['Sol Ring', 'Arcane Signet']);
  });
  it('first block is not used when its cards cannot be commanders', () => {
    const r = parseDeckText('1 Sol Ring\n\n1 Fire // Ice\n');
    expect(inferCommanders(r, lk).source).toBe('none');
  });
  it('first block of a partner pair; unpaired partner-less 2-block rejected', () => {
    expect(inferCommanders(parseDeckText('1 Thrasios, Triton Hero\n1 Tymna the Weaver\n\n1 Sol Ring\n'), lk).commanders).toHaveLength(2);
    expect(inferCommanders(parseDeckText("1 Atraxa, Praetors' Voice\n1 Tymna the Weaver\n\n1 Sol Ring\n"), lk).source).toBe('none');
  });
  it('MTGO: commander in the sideboard', () => {
    const r = parseDeckText(FMTS.mtgo_dek!);
    expect(inferCommanders(r, lk)).toEqual({ commanders: ["Atraxa, Praetors' Voice"], source: 'sideboard' });
  });
  it('explicit commanders win', () => {
    expect(inferCommanders(parseDeckText(FMTS.moxfield_sections!), lk).source).toBe('explicit');
  });
});
