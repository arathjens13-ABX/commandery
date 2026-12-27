import { describe, expect, it } from 'vitest';
import { CardIndex, parseTerms } from './search';
import { SAMPLE_CARDS } from '../dev/sampleCards';

const idx = new CardIndex(SAMPLE_CARDS);
const names = (r: { cards: { name: string }[] }) => r.cards.map((c) => c.name);

describe('card search', () => {
  it('indexes the sample', () => {
    expect(idx.size).toBeGreaterThan(50);
    expect(idx.getByName("atraxa, praetors' voice")?.colorIdentity).toEqual(['W', 'U', 'B', 'G']);
  });

  it('matches name substrings and ranks prefix matches first', () => {
    const r = idx.search({ text: 'sol', legalOnly: false });
    expect(names(r)).toContain('Sol Ring');
    expect(names(r)[0]!.toLowerCase().startsWith('sol')).toBe(true);
  });

  it('supports oracle/type prefixes and negation', () => {
    expect(parseTerms('t:goblin -o:target "draw a card"')).toEqual([
      { field: 'type', value: 'goblin', neg: false },
      { field: 'oracle', value: 'target', neg: true },
      { field: 'any', value: 'draw a card', neg: false },
    ]);
    const r = idx.search({ text: 't:instant o:damage', legalOnly: false });
    expect(names(r)).toContain('Lightning Bolt');
    expect(names(r)).not.toContain('Sol Ring');
  });

  it('filters color identity: within vs includes vs exact', () => {
    const within = idx.search({ colors: ['G'], colorMode: 'within', legalOnly: false, limit: 500 });
    expect(names(within)).toContain('Forest');
    expect(names(within)).toContain('Sol Ring'); // colorless fits
    expect(names(within)).not.toContain('Lightning Bolt');
    const includes = idx.search({ colors: ['R'], colorMode: 'includes', legalOnly: false, limit: 500 });
    expect(names(includes)).toContain('Lightning Bolt');
    expect(names(includes)).not.toContain('Sol Ring');
    const exact = idx.search({ colors: ['R', 'G'], colorMode: 'exact', legalOnly: false, limit: 500 });
    for (const c of exact.cards) expect([...c.colorIdentity].sort().join('')).toBe('GR');
  });

  it('filters type, cmc range, commander-only, game changer and legal-only', () => {
    const creatures = idx.search({ types: ['creature'], cmcMin: 0, cmcMax: 1, legalOnly: false, limit: 500 });
    for (const c of creatures.cards) {
      expect(c.types).toContain('creature');
      expect(c.cmc).toBeLessThanOrEqual(1);
    }
    const cmd = idx.search({ commanderOnly: true, legalOnly: false, limit: 500 });
    expect(cmd.total).toBeGreaterThan(0);
    for (const c of cmd.cards) expect(c.canBeCommander).toBe(true);
    const gc = idx.search({ gameChanger: true, legalOnly: false, limit: 500 });
    for (const c of gc.cards) expect(c.gameChanger).toBe(true);
    const legal = idx.search({ legalOnly: true, limit: 500 });
    expect(names(legal)).not.toContain('Mana Crypt');
    const all = idx.search({ legalOnly: false, limit: 500 });
    expect(all.total).toBeGreaterThan(legal.total - 1);
  });

  it('sorts and pages', () => {
    const byCmc = idx.search({ sort: 'cmc', legalOnly: false, limit: 500 });
    const cmcs = byCmc.cards.map((c) => c.cmc);
    expect([...cmcs].sort((a, b) => a - b)).toEqual(cmcs);
    const p1 = idx.search({ sort: 'name', legalOnly: false, limit: 10, offset: 0 });
    const p2 = idx.search({ sort: 'name', legalOnly: false, limit: 10, offset: 10 });
    expect(p1.cards).toHaveLength(10);
    expect(p1.cards[9]!.name < p2.cards[0]!.name).toBe(true);
    expect(p1.total).toBe(p2.total);
    const desc = idx.search({ sort: 'name', desc: true, legalOnly: false, limit: 3 });
    expect(desc.cards[0]!.name > desc.cards[1]!.name).toBe(true);
  });
});

describe('Scryfall-style syntax', () => {
  const q = (text: string, extra: object = {}) => idx.search({ text, legalOnly: false, limit: 500, ...extra });
  const all = (text: string) => names(q(text));

  it('color / identity operators', () => {
    expect(all('c:g t:creature')).toContain('Llanowar Elves');
    expect(all('c:g t:creature')).not.toContain('Krenko, Mob Boss');
    expect(all('color:red')).toContain('Lightning Bolt');
    expect(all('c=ur')).toContain("Kraum, Ludevic's Opus");
    expect(all('c>=u')).toContain('Counterspell');
    for (const c of q('id:wub').cards) expect(c.colorIdentity.every((x) => 'WUB'.includes(x))).toBe(true);
    expect(all('id:wub')).toContain('Sol Ring'); // colorless fits
    expect(all('id<=wub')).toContain('Esper Sentinel');
    expect(all('id=wubg')).toEqual(expect.arrayContaining(["Atraxa, Praetors' Voice", 'Atraxa, Grand Unifier']));
    expect(all('id=wubg')).not.toContain('Sol Ring');
    expect(all('id:esper')).toContain('Swords to Plowshares');
    expect(all('c:c t:artifact')).toContain('Sol Ring');
    expect(all('c:m')).toContain("Kraum, Ludevic's Opus"); // multicolor
    expect(all('c:m')).not.toContain('Lightning Bolt');
    expect(all('id:wubrg is:commander')).toContain('Kenrith, the Returned King');
  });

  it('numeric: mv / cmc / pow / tou', () => {
    for (const c of q('cmc<=2').cards) expect(c.cmc).toBeLessThanOrEqual(2);
    expect(all('mv=3')).toContain('Cultivate');
    expect(all('mv>=9')).toEqual(expect.arrayContaining(['Blasphemous Act', 'Ghalta, Primal Hunger']));
    expect(all('mv:12')).toEqual(['Ghalta, Primal Hunger']);
    expect(all('pow>=6 t:creature')).toEqual(expect.arrayContaining(['Ghalta, Primal Hunger', 'Avacyn, Angel of Hope']));
    expect(all('pow>=6')).not.toContain('Krenko, Mob Boss');
    expect(all('pow=0')).toContain('Birds of Paradise');
    expect(all('tou>100')).toEqual([]);
  });

  it('rarity, is:, set', () => {
    expect(all('r:mythic')).toContain('Cyclonic Rift');
    expect(all('r:mythic')).not.toContain('Sol Ring');
    expect(all('r>=rare t:instant')).toContain('Cyclonic Rift');
    expect(all('is:commander')).toContain('Krenko, Mob Boss');
    expect(all('is:commander')).not.toContain('Sol Ring');
    expect(all('is:gamechanger')).toContain('Rhystic Study');
    expect(all('is:partner')).toContain('Thrasios, Triton Hero');
    expect(all('is:choosebackground')).toEqual(['Wilson, Refined Grizzly']);
  });

  it('negation, OR and parentheses', () => {
    expect(all('t:land -id>=g')).not.toContain('Forest');
    expect(all('t:land -id>=g')).toContain('Command Tower');
    expect(all('(t:elf or t:goblin)')).toEqual(expect.arrayContaining(['Llanowar Elves']));
    const a = all('c:r or c:u t:instant');
    expect(a).toContain('Lightning Bolt'); // c:r
    expect(a).toContain('Counterspell'); // c:u t:instant
    expect(a).not.toContain('Mulldrifter'); // blue creature, not an instant
    expect(all('(c:r or c:u) t:instant')).not.toContain('Mulldrifter');
    expect(all('-(c:g or c:u) t:instant')).toEqual(expect.arrayContaining(['Lightning Bolt', 'Swords to Plowshares']));
    expect(all('-(c:g or c:u) t:instant')).not.toContain('Counterspell');
    expect(all('c:g -t:creature t:sorcery')).toContain('Cultivate');
  });

  it('quoted phrases, exact name, regex', () => {
    expect(all('o:"draw a card"')).toContain('Rhystic Study');
    expect(all('"search your library"')).toContain('Cultivate');
    expect(all('!"sol ring"')).toEqual(['Sol Ring']);
    expect(all('!sol')).toEqual([]);
    expect(all('o:/^\\{T\\}: Add/')).toContain('Sol Ring');
    expect(q('o:/(/').hints?.[0]).toMatch(/Invalid regular expression/);
  });

  it('folds Æ and single slashes', () => {
    expect(all('fire / ice')).toContain('Fire // Ice');
    expect(all('Fire // Ice')).toContain('Fire // Ice');
    const ae = new CardIndex([{ ...SAMPLE_CARDS[0]!, id: 'ae', name: 'Æther Vial', faces: [{ ...SAMPLE_CARDS[0]!.faces[0]!, name: 'Æther Vial' }] }]);
    expect(ae.search({ text: 'aether vial', legalOnly: false }).total).toBe(1);
    expect(ae.search({ text: 'Æther Vial', legalOnly: false }).total).toBe(1);
    expect(ae.search({ text: 'ÆTHER', legalOnly: false }).total).toBe(1);
    expect(ae.getByName('Aether Vial')?.name).toBe('Æther Vial');
  });

  it('unknown operators produce a visible hint and are ignored', () => {
    const r = q('x:foo t:creature');
    expect(r.hints?.[0]).toMatch(/Unknown filter "x:", ignored/);
    expect(r.total).toBe(q('t:creature').total);
    expect(q('id:zzz').hints?.[0]).toMatch(/Unknown color "zzz"/);
    expect(q('is:banana').hints?.[0]).toMatch(/Unknown "is:banana"/);
    expect(q('mv>=abc').hints?.[0]).toMatch(/needs a number/);
    expect(q('t:creature').hints).toBeUndefined();
  });

  it('fuzzy "did you mean" for empty plain-name searches', () => {
    expect(q('sol rng').total).toBe(0);
    expect(q('sol rng').suggestions?.[0]).toBe('Sol Ring');
    expect(q('rhystic stduy').suggestions).toContain('Rhystic Study');
    expect(q('swords to plowshare').total).toBeGreaterThan(0); // substring still matches
    expect(q('zzzzqqqq').suggestions).toBeUndefined();
    expect(q('t:creature zzzz').suggestions).toBeUndefined(); // only for plain name searches
    expect(idx.suggest('Cultivat', 2)[0]).toBe('Cultivate');
    expect(idx.suggest('Rhystic Stduy (invalid', 2)[0]).toBe('Rhystic Study'); // trailing junk is ignored
  });

  it('lists cards you can play before jokes and digital ones, unless another order was asked for', () => {
    const like = (name: string, over: object) => ({ ...SAMPLE_CARDS.find((c) => c.name === 'Sol Ring')!, id: name, name, faces: [{ ...SAMPLE_CARDS[0]!.faces[0]!, name }], ...over });
    const some = new CardIndex([like('A-Bolt', { legal: { commander: 'not_legal' } }), like('Bolt of Banned', { legal: { commander: 'banned' } }), like('Bolt', { legal: { commander: 'legal' } })] as never);
    expect(names(some.search({ text: '', legalOnly: false }))).toEqual(['Bolt', 'Bolt of Banned', 'A-Bolt']);
    expect(names(some.search({ text: 'bolt', legalOnly: false }))).toEqual(['Bolt', 'Bolt of Banned', 'A-Bolt']);
    expect(names(some.search({ text: '', legalOnly: false, sort: 'name' }))).toEqual(['A-Bolt', 'Bolt', 'Bolt of Banned']);
  });
});
