import { describe, expect, it } from 'vitest';
import {
  createCardLookup,
  estimateBracket,
  exportDeckText,
  formatOfText,
  legalVersion,
  preconToDeck,
  parseDeckText,
  validateDeck,
  type BracketData,
  type ClientCard,
  type Color,
  type PartnerKind,
} from '../src/index.js';

function card(name: string, o: Partial<ClientCard> & { faceNames?: string[] } = {}): ClientCard {
  const faces = (o.faceNames ?? [name]).map((n) => ({ name: n, manaCost: null, typeLine: 'Artifact', oracle: '', colors: [] as Color[] }));
  return {
    id: name.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
    name,
    layout: 'normal',
    faces,
    cmc: 1,
    colorIdentity: [],
    types: ['artifact'],
    subtypes: [],
    legendary: false,
    legal: { commander: 'legal', duelCommander: 'legal', brawl: 'legal', oathbreaker: 'legal' },
    canBeCommander: false,
    maxCopies: 1,
    gameChanger: false,
    bracketFlags: { massLandDenial: false, extraTurn: false, chainedExtraTurn: false },
    ...o,
  };
}
const cmdr = (name: string, ci: Color[], partner?: PartnerKind) =>
  card(name, { colorIdentity: ci, types: ['creature'], legendary: true, canBeCommander: true, partner });

const DB: ClientCard[] = [
  cmdr('Atraxa, Praetors\' Voice', ['W', 'U', 'B', 'G']),
  cmdr('Thrasios, Triton Hero', ['G', 'U'], { kind: 'partner' }),
  cmdr('Tymna the Weaver', ['W', 'B'], { kind: 'partner' }),
  cmdr('Rowan Kenrith', ['R'], { kind: 'partnerWith', name: 'Will Kenrith' }),
  cmdr('Will Kenrith', ['U'], { kind: 'partnerWith', name: 'Rowan Kenrith' }),
  cmdr('Wilson, Refined Grizzly', ['G'], { kind: 'chooseBackground' }),
  card('Agent of the Iron Throne', { colorIdentity: ['B'], types: ['enchantment'], subtypes: ['Background'], canBeCommander: true, partner: { kind: 'background' } }),
  cmdr('Rose Tyler', ['W'], { kind: 'doctorsCompanion' }),
  cmdr('The Tenth Doctor', ['U', 'R'], { kind: 'doctor' }),
  cmdr('Survivor A', ['G'], { kind: 'other', text: 'Survivors' }),
  cmdr('Survivor B', ['R'], { kind: 'other', text: 'Survivors' }),
  cmdr('Hero One', ['W'], { kind: 'friendsForever' }),
  cmdr('Hero Two', ['U'], { kind: 'friendsForever' }),
  card('Sol Ring'),
  card('Mana Crypt', { legal: { commander: 'banned', duelCommander: 'banned' } }),
  card('Everythingamajig', { legal: { commander: 'not_legal', duelCommander: 'not_legal' } }),
  card('Rhystic Study', { colorIdentity: ['U'], gameChanger: true }),
  card('Lightning Bolt', { colorIdentity: ['R'] }),
  card('Forest', { types: ['land'], colorIdentity: ['G'], maxCopies: 999 }),
  card('Plains', { types: ['land'], colorIdentity: ['W'], maxCopies: 999 }),
  card('Relentless Rats', { colorIdentity: ['B'], maxCopies: 999 }),
  card('Delver of Secrets', { layout: 'transform', faceNames: ['Delver of Secrets', 'Insectile Aberration'], colorIdentity: ['U'] }),
  card('Fire // Ice', { layout: 'split', faceNames: ['Fire', 'Ice'], colorIdentity: ['U', 'R'] }),
];
const lookup = createCardLookup(DB);

const BR: BracketData = {
  gameChangers: ['Rhystic Study', 'Cyclonic Rift', 'Demonic Tutor', 'Vampiric Tutor', 'Smothering Tithe'],
  massLandDenial: ['Armageddon'],
  extraTurns: ['Time Warp', 'Temporal Manipulation', 'Walk the Aeons', 'Nexus of Fate'],
  chainedExtraTurns: ['Expropriate'],
  combos: [
    { timing: 'late_game', cards: ['Kiki-Jiki, Mirror Breaker', 'Zealous Conscripts'] },
    { timing: 'early_game', cards: ['Thassa\'s Oracle', 'Demonic Consultation'] },
  ],
};

/** Build a legal 100-card deck: commanders + Sol Ring + N basics of `land`. */
function deckWith(commanders: string[], land = 'Forest', extra: { name: string; count: number }[] = []) {
  const extraN = extra.reduce((a, e) => a + e.count, 0);
  return {
    name: 't',
    format: 'commander' as const,
    commanders,
    cards: [{ name: 'Sol Ring', count: 1 }, ...extra, { name: land, count: 100 - commanders.length - 1 - extraN }],
  };
}

describe('parseDeckText', () => {
  it('parses plain lists, counts and set suffixes', () => {
    const { deck, unknownLines } = parseDeckText('1 Sol Ring\n1x Rhystic Study (CMM) 400\n35 Forest\n2 Lightning Bolt [M10] *F*\n');
    expect(unknownLines).toEqual([]);
    expect(deck.commanders).toEqual([]);
    expect(deck.cards).toEqual([
      { name: 'Sol Ring', count: 1 },
      { name: 'Rhystic Study', count: 1 },
      { name: 'Forest', count: 35 },
      { name: 'Lightning Bolt', count: 2 },
    ]);
  });

  it('parses a Moxfield-style export with Commander section', () => {
    const txt = `Commander\n1 Atraxa, Praetors' Voice (CMM) 1\n\nDeck\n1 Sol Ring (C21) 263\n1 Fire // Ice (DMR) 215\n1 Delver of Secrets // Insectile Aberration\n\nSideboard\n1 Mana Crypt\n`;
    const { deck, unknownLines } = parseDeckText(txt);
    expect(unknownLines).toEqual([]);
    expect(deck.commanders).toEqual(["Atraxa, Praetors' Voice"]);
    expect(deck.cards.map((c) => c.name)).toEqual(['Sol Ring', 'Fire // Ice', 'Delver of Secrets // Insectile Aberration']);
  });

  it('handles *CMDR* markers, headers with counts, Archidekt tags, duplicates and Name lines', () => {
    const txt = `Name Atraxa Goodstuff\nCommander (1)\n1 Atraxa, Praetors' Voice\nMainboard (3)\n1x Sol Ring ^Have,#37d67a^\n1 Sol Ring\n1 Thrasios, Triton Hero *CMDR*\n// a comment\nmystery!!!###\n`;
    const { deck, unknownLines } = parseDeckText(txt);
    expect(deck.name).toBe('Atraxa Goodstuff');
    expect(deck.commanders).toEqual(["Atraxa, Praetors' Voice", 'Thrasios, Triton Hero']);
    expect(deck.cards).toEqual([{ name: 'Sol Ring', count: 2 }]);
    expect(unknownLines).toEqual(['mystery!!!###']);
  });

  it('round-trips through exportDeckText', () => {
    const d = { name: 'x', format: 'commander' as const, commanders: ['Atraxa, Praetors\' Voice'], cards: [{ name: 'Sol Ring', count: 1 }, { name: 'Forest', count: 30 }] };
    const out = exportDeckText(d);
    expect(out).toContain('Commander\n1 Atraxa');
    const back = parseDeckText(out).deck;
    expect(back.commanders).toEqual(d.commanders);
    expect(back.cards.sort((a, b) => a.name.localeCompare(b.name))).toEqual([{ name: 'Forest', count: 30 }, { name: 'Sol Ring', count: 1 }]);
  });
});

describe('validateDeck', () => {
  it('accepts a legal deck and reports identity', () => {
    const v = validateDeck(deckWith(["Atraxa, Praetors' Voice"], 'Forest'), lookup, BR);
    expect(v.errors).toEqual([]);
    expect(v.ok).toBe(true);
    expect(v.size).toBe(100);
    expect(v.colorIdentity).toEqual(['W', 'U', 'B', 'G']);
  });

  it('is case-insensitive and accepts face names and "A // B"', () => {
    const d = deckWith(["atraxa, praetors' voice"], 'forest', [
      { name: 'fire // ice', count: 1 },
      { name: 'Ice', count: 0 },
      { name: 'Insectile Aberration', count: 1 },
    ]);
    const v = validateDeck(d, lookup, BR);
    expect(v.errors.filter((e) => e.startsWith('Unknown'))).toEqual([]);
    // Fire // Ice has R in identity, outside WUBG
    expect(v.errors.some((e) => e.includes('Fire // Ice') && e.includes('R'))).toBe(true);
  });

  it('wrong total, unknown, banned, not_legal, duplicates, identity', () => {
    const d = {
      name: 't',
      format: 'commander' as const,
      commanders: ["Atraxa, Praetors' Voice"],
      cards: [
        { name: 'Sol Ring', count: 2 },
        { name: 'Mana Crypt', count: 1 },
        { name: 'Everythingamajig', count: 1 },
        { name: 'Lightning Bolt', count: 1 },
        { name: 'Nonexistent Card', count: 1 },
        { name: 'Relentless Rats', count: 40 },
      ],
    };
    const v = validateDeck(d, lookup, BR);
    expect(v.ok).toBe(false);
    expect(v.errors.some((e) => /must have exactly 100/.test(e) && e.includes('47'))).toBe(true);
    expect(v.errors).toContain('Unknown card: "Nonexistent Card"');
    expect(v.errors.some((e) => e.startsWith('Mana Crypt is banned'))).toBe(true);
    expect(v.errors.some((e) => e.startsWith('Everythingamajig is not legal'))).toBe(true);
    expect(v.errors.some((e) => e.startsWith('Sol Ring: 2 copies'))).toBe(true);
    expect(v.errors.some((e) => e.startsWith('Lightning Bolt') && e.includes('outside') && e.endsWith('R.'))).toBe(true);
    expect(v.errors.some((e) => e.startsWith('Relentless Rats'))).toBe(false); // 999 copies; B is in identity
  });

  it('commander commander-count, eligibility and singleton includes the commander', () => {
    let v = validateDeck({ ...deckWith(['Sol Ring']), commanders: ['Sol Ring'] }, lookup, BR);
    expect(v.errors.some((e) => e.includes('Sol Ring cannot be a commander'))).toBe(true);
    expect(v.errors.some((e) => e.includes('Sol Ring: 2 copies'))).toBe(true);
    v = validateDeck({ name: 'x', format: 'commander', commanders: [], cards: [{ name: 'Forest', count: 100 }] }, lookup, BR);
    expect(v.errors).toContain('No commander chosen.');
  });

  it('partner pairing rules', () => {
    const ok = (a: string, b: string, land = 'Forest') => validateDeck(deckWith([a, b], land), lookup, BR);
    const pairErr = (v: ReturnType<typeof ok>) => v.errors.filter((e) => /cannot be commanders together/.test(e));
    expect(pairErr(ok('Thrasios, Triton Hero', 'Tymna the Weaver'))).toEqual([]);
    expect(pairErr(ok('Rowan Kenrith', 'Will Kenrith'))).toEqual([]);
    expect(pairErr(ok('Wilson, Refined Grizzly', 'Agent of the Iron Throne'))).toEqual([]);
    expect(pairErr(ok('Agent of the Iron Throne', 'Wilson, Refined Grizzly'))).toEqual([]);
    expect(pairErr(ok('Rose Tyler', 'The Tenth Doctor'))).toEqual([]);
    expect(pairErr(ok('Survivor A', 'Survivor B'))).toEqual([]);
    expect(pairErr(ok('Hero One', 'Hero Two'))).toEqual([]);
    expect(pairErr(ok('Thrasios, Triton Hero', 'Rowan Kenrith'))).toHaveLength(1);
    expect(pairErr(ok('Rowan Kenrith', 'Tymna the Weaver'))).toHaveLength(1);
    expect(pairErr(ok('Thrasios, Triton Hero', 'Survivor A'))).toHaveLength(1);
    expect(pairErr(ok('Hero One', 'Survivor A'))).toHaveLength(1);
    expect(pairErr(ok('Wilson, Refined Grizzly', 'Thrasios, Triton Hero'))).toHaveLength(1);
    expect(pairErr(ok("Atraxa, Praetors' Voice", 'Thrasios, Triton Hero'))).toHaveLength(1);
    // Background alone
    const solo = validateDeck(deckWith(['Agent of the Iron Throne'], 'Forest'), lookup, BR);
    expect(solo.errors.some((e) => e.includes('Background'))).toBe(true);
  });

  it('warns about no lands and reports a bracket', () => {
    const d = { name: 'x', format: 'commander' as const, commanders: ["Atraxa, Praetors' Voice"], cards: [{ name: 'Sol Ring', count: 1 }, { name: 'Rhystic Study', count: 1 }] };
    const v = validateDeck(d, lookup, BR);
    expect(v.warnings.some((w) => /no lands/i.test(w))).toBe(true);
    expect(v.bracket.bracket).toBe(3);
    expect(v.bracket.label).toBe('Upgraded');
    expect(v.bracket.gameChangers).toEqual(['Rhystic Study']);
  });

  it('duel commander uses its own legality', () => {
    const c = card('Dual Banned', { legal: { commander: 'legal', duelCommander: 'banned', brawl: 'legal', oathbreaker: 'legal' } });
    const lk = createCardLookup([...DB, c]);
    const d = { ...deckWith(["Atraxa, Praetors' Voice"], 'Forest', [{ name: 'Dual Banned', count: 1 }]), format: 'duel-commander' as const };
    expect(validateDeck(d, lk, BR).errors.some((e) => e.startsWith('Dual Banned is banned'))).toBe(true);
    expect(validateDeck({ ...d, format: 'commander' }, lk, BR).errors.some((e) => e.startsWith('Dual Banned'))).toBe(false);
  });
});

describe('the same deck for Duel Commander', () => {
  const duelBanned = (name: string, o: Parameters<typeof card>[1] = {}) => card(name, { legal: { commander: 'legal', duelCommander: 'banned', brawl: 'legal', oathbreaker: 'legal' }, ...o });
  const lk = createCardLookup([
    ...DB.filter((c) => c.name !== 'Sol Ring'), duelBanned('Sol Ring'), duelBanned('Dig', { types: ['sorcery'], colorIdentity: ['U'] }), duelBanned('Banned Land', { types: ['land'] }),
    card('Arcane Signet'), card('Mind Stone'), card('Ponder', { types: ['sorcery'], colorIdentity: ['U'] }),
    { ...cmdr('Banned Leader', ['G']), bannedAsCommander: { duelCommander: true } },
  ]);
  const deck = deckWith(["Atraxa, Praetors' Voice"], 'Forest', [{ name: 'Dig', count: 1 }, { name: 'Banned Land', count: 1 }, { name: 'Arcane Signet', count: 1 }]);

  it('exchanges banned cards for ones that fit, and is then valid', () => {
    const { deck: duel, swaps, left } = legalVersion(deck, 'duel-commander', lk);
    // the first stand-in is in the deck already, so the second one; a land gives way to a basic
    expect(swaps).toEqual([{ out: 'Sol Ring', in: 'Mind Stone' }, { out: 'Dig', in: 'Ponder' }, { out: 'Banned Land', in: 'Plains' }]);
    expect(left).toEqual([]);
    expect(duel.format).toBe('duel-commander');
    expect(duel.cards.reduce((n, c) => n + c.count, 0)).toBe(99);
    expect(deck.cards[0]!.name).toBe('Sol Ring');
  });

  it('leaves a legal deck as it is, and names a commander that is banned', () => {
    const fine = { ...deckWith(["Atraxa, Praetors' Voice"]), cards: [{ name: 'Forest', count: 99 }] };
    expect(legalVersion(fine, 'duel-commander', lk)).toEqual({ deck: { ...fine, format: 'duel-commander' }, swaps: [], left: [] });
    expect(legalVersion({ ...fine, commanders: ['Banned Leader'] }, 'duel-commander', lk).left).toEqual(['Banned Leader']);
    expect(validateDeck({ ...fine, format: 'duel-commander', commanders: ['Banned Leader'] }, lk, BR).ok).toBe(false);
    expect(validateDeck({ ...fine, commanders: ['Banned Leader'] }, lk, BR).errors.some((e) => /banned/.test(e))).toBe(false);
  });

  it('a ready-made deck without a Duel version cannot be played there', () => {
    const p = { id: 'x', name: 'X', set: 'TST', commanders: ['A'], cards: [{ name: 'Sol Ring', count: 1 }, { name: 'Forest', count: 98 }] };
    expect(preconToDeck(p)!.cards).toEqual(p.cards);
    expect(preconToDeck(p, 'duel-commander')).toBeNull();
    expect(preconToDeck({ ...p, swaps: { 'duel-commander': [{ out: 'Sol Ring', in: 'Forest' }] } }, 'duel-commander')).toMatchObject({ format: 'duel-commander', cards: [{ name: 'Forest', count: 99 }] });
  });

  it('a deck made for one format is played in that format only', () => {
    const p = { id: 'o', name: 'O', set: 'OATH', format: 'oathbreaker' as const, commanders: ['A', 'B'], cards: [{ name: 'Forest', count: 58 }] };
    expect(preconToDeck(p, 'oathbreaker')).toMatchObject({ format: 'oathbreaker', commanders: ['A', 'B'] });
    for (const f of ['commander', 'duel-commander', 'brawl'] as const) expect(preconToDeck(p, f), f).toBeNull();
  });
});

describe('Brawl', () => {
  const basic = (name: string, c: Color) => card(name, { types: ['land'], colorIdentity: [c], maxCopies: 999, faces: [{ name, manaCost: null, typeLine: `Basic Land \u2014 ${name}`, oracle: '', colors: [] }] });
  const lk = createCardLookup([
    cmdr('Leader', ['G']), cmdr('Golem', []), card('Walker', { types: ['planeswalker'], legendary: true, colorIdentity: ['G'] }),
    card('Paper Only', { legal: { commander: 'legal', duelCommander: 'legal', brawl: 'not_legal', oathbreaker: 'legal' } }),
    basic('Forest', 'G'), basic('Island', 'U'),
  ]);
  const errors = (commander: string, ...cards: [string, number][]) => validateDeck({ name: 'b', format: 'brawl', commanders: [commander], cards: cards.map(([name, count]) => ({ name, count })) }, lk, BR).errors;
  it('has 100 cards, and a legendary planeswalker can lead it', () => {
    expect(errors('Leader', ['Forest', 99])).toEqual([]);
    expect(errors('Walker', ['Forest', 99])).toEqual([]);
    expect(errors('Leader', ['Forest', 58])[0]).toMatch(/exactly 100/);
    expect(validateDeck({ name: 'c', format: 'commander', commanders: ['Walker'], cards: [{ name: 'Forest', count: 99 }] }, lk, BR).errors).toEqual(['Walker cannot be a commander.']);
  });
  it('refuses cards that are not on Arena', () => {
    expect(errors('Leader', ['Paper Only', 1], ['Forest', 98])).toEqual(['Paper Only is not legal in Brawl.']);
  });
  it('903.12e: a colorless commander allows basic lands of one type', () => {
    expect(errors('Golem', ['Island', 99])).toEqual([]);
    expect(errors('Golem', ['Island', 50], ['Forest', 49])).toEqual([expect.stringMatching(/one type only/)]);
    expect(errors('Leader', ['Island', 99])[0]).toMatch(/color identity outside/);
  });
});

describe('Oathbreaker', () => {
  const walker = (name: string, ci: Color[], partner?: PartnerKind) => card(name, { types: ['planeswalker'], legendary: true, colorIdentity: ci, partner });
  const spell = (name: string, ci: Color[]) => card(name, { types: ['instant'], colorIdentity: ci });
  const lk = createCardLookup([
    walker('Red', ['R']), walker('Rowan', ['R'], { kind: 'partnerWith', name: 'Will' }), walker('Will', ['U'], { kind: 'partnerWith', name: 'Rowan' }), cmdr('Creature', ['R']),
    spell('Bolt', ['R']), spell('Counter', ['U']), spell('Shock', ['R']), card('Adventure', { types: ['creature'], colorIdentity: ['R'] }), card('Plain Rock'),
    card('Mountain', { types: ['land'], colorIdentity: ['R'], maxCopies: 999 }),
  ]);
  const errors = (commanders: string[], main = 60 - commanders.length) => validateDeck({ name: 'o', format: 'oathbreaker', commanders, cards: [{ name: 'Mountain', count: main }] }, lk, BR).errors;
  it('is 60 cards: a planeswalker, an instant or sorcery in its colors, and 58 more', () => {
    expect(errors(['Red', 'Bolt'])).toEqual([]);
    expect(errors(['Red', 'Bolt'], 98)).toEqual([expect.stringMatching(/exactly 60/)]);
    expect(errors(['Red'])).toEqual(['No signature spell chosen.']);
    expect(errors(['Bolt'])).toEqual(['No Oathbreaker chosen.']);
    expect(errors([])).toEqual(['No Oathbreaker chosen.', 'No signature spell chosen.']);
    expect(errors(['Creature', 'Bolt'])).toEqual(expect.arrayContaining([expect.stringMatching(/^Creature can be neither/), 'No Oathbreaker chosen.']));
    expect(errors(['Red', 'Adventure'])).toEqual(expect.arrayContaining([expect.stringMatching(/^Adventure can be neither/)]));
    expect(errors(['Red', 'Counter'])).toEqual([expect.stringMatching(/outside the colors of its Oathbreaker: Counter/)]);
    expect(errors(['Red', 'Bolt', 'Shock'])).toEqual(['A deck with one Oathbreaker has one signature spell.']);
  });
  it('partners bring a signature spell each, in either order', () => {
    expect(errors(['Rowan', 'Will', 'Bolt', 'Counter'])).toEqual([]);
    expect(errors(['Rowan', 'Will', 'Counter', 'Bolt'])).toEqual([]);
    expect(errors(['Rowan', 'Will', 'Bolt'])).toEqual(['Each Oathbreaker needs its own signature spell.']);
    expect(errors(['Rowan', 'Will', 'Bolt', 'Shock'])).toEqual([expect.stringMatching(/outside the colors/)]);
    expect(errors(['Red', 'Rowan', 'Bolt', 'Shock'])).toEqual([expect.stringMatching(/cannot be Oathbreakers together/)]);
  });
  it('lists say so themselves, and come back the same', () => {
    const deck = { name: 'Fire', format: 'oathbreaker' as const, commanders: ['Red', 'Bolt'], cards: [{ name: 'Mountain', count: 58 }] };
    const text = exportDeckText(deck);
    expect(formatOfText(text)).toBe('oathbreaker');
    expect(parseDeckText(text, 'oathbreaker').deck).toMatchObject({ format: 'oathbreaker', commanders: deck.commanders, cards: deck.cards });
    for (const list of ['Oathbreaker (1)\n1 Red\n\nSignature Spell (1)\n1 Bolt\n\nDeck\n58 Mountain', '1x Red [Oathbreaker]\n1x Bolt [Signature Spell]\n58x Mountain [Land]']) {
      expect(formatOfText(list), list).toBe('oathbreaker');
      expect(parseDeckText(list, 'oathbreaker').deck.commanders).toEqual(['Red', 'Bolt']);
    }
    expect(formatOfText('Commander\n1 Oathbreaker of Something\n\nDeck\n1 Sol Ring')).toBeUndefined();
  });
});

describe('estimateBracket', () => {
  const b = (names: string[]) => estimateBracket(names, BR);
  it('is 2 (Core) with nothing flagged', () => {
    const e = b(['Sol Ring']);
    expect(e.bracket).toBe(2);
    expect(e.label).toBe('Core');
  });
  it('game changers: 1-3 -> 3, 4+ -> 4', () => {
    expect(b(['rhystic study']).bracket).toBe(3);
    expect(b(['Rhystic Study', 'Cyclonic Rift', 'Demonic Tutor']).bracket).toBe(3);
    expect(b(['Rhystic Study', 'Cyclonic Rift', 'Demonic Tutor', 'Vampiric Tutor']).bracket).toBe(4);
  });
  it('extra turns 2/3/4+ -> 2/3/4', () => {
    expect(b(['Time Warp']).bracket).toBe(2);
    expect(b(['Time Warp', 'Walk the Aeons']).bracket).toBe(2);
    expect(b(['Time Warp', 'Walk the Aeons', 'Nexus of Fate']).bracket).toBe(3);
    expect(b(['Time Warp', 'Walk the Aeons', 'Nexus of Fate', 'Temporal Manipulation']).bracket).toBe(4);
  });
  it('mass land denial and chained extra turns -> 4', () => {
    expect(b(['Armageddon']).bracket).toBe(4);
    expect(b(['Expropriate']).bracket).toBe(4);
  });
  it('combos: late -> 3, early -> 4', () => {
    const late = b(['Kiki-Jiki, Mirror Breaker', 'Zealous Conscripts']);
    expect(late.bracket).toBe(3);
    expect(late.lateCombos).toEqual([['Kiki-Jiki, Mirror Breaker', 'Zealous Conscripts']]);
    expect(b(['Kiki-Jiki, Mirror Breaker']).bracket).toBe(2);
    const early = b(["Thassa's Oracle", 'Demonic Consultation']);
    expect(early.bracket).toBe(4);
    expect(early.earlyCombos).toHaveLength(1);
    expect(early.reasons.length).toBeGreaterThan(0);
  });
  it('never auto-assigns bracket 5', () => {
    expect(b([...BR.gameChangers, ...BR.massLandDenial, ...BR.extraTurns]).bracket).toBe(4);
  });
});
