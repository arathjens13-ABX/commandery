import { describe, expect, it } from 'vitest';
import type { ClientCard } from '@commandery/shared';
import { parseDeckText } from '@commandery/shared';
import { decodeDeck, encodeDeck, fromBase64Url, payloadFromHash, shareUrl, toBase64Url, type SharedDeck } from './shareLink';
import { NAV_INITIAL, isSlashFocus, navReduce, searchKeyAction, targetIndex } from './searchNav';
import { bottomCard, bottomNeeded, canDraw, handCards, handHints, keep, mulligan, newHand, nextTurn, turnRows, MAX_TURNS } from './testHandLogic';
import { exportDeck } from './exportFormats';
import { defaultPrecon, filterPrecons, findSavedPrecon } from '../lobby/quickPlay';
import { queueExplain } from '../lobby/playActions';

const bigDeck = (): SharedDeck => ({
  name: 'Atraxa, Praetors\' Voice',
  format: 'commander',
  commanders: ['Atraxa, Praetors\' Voice'],
  cards: Array.from({ length: 99 }, (_, i) => ({ name: `Some Fairly Long Card Name Number ${i * 7919 % 977}`, count: 1 })),
  companion: 'Lurrus of the Dream-Den',
});

describe('share link', () => {
  it('round-trips a 100-card deck and stays small', async () => {
    const d = bigDeck();
    const p = await encodeDeck(d);
    expect(p).toMatch(/^[zr][A-Za-z0-9_-]+$/);
    expect(p.length).toBeLessThan(3500);
    const back = await decodeDeck(p);
    expect(back).toEqual(d);
    const url = await shareUrl(d, 'https://x.test');
    expect(url.startsWith('https://x.test/decks/import#d=')).toBe(true);
    expect(payloadFromHash(url.split('/decks/import')[1]!)).toBe(p);
  });
  it('keeps the format, with every card of its command zone', async () => {
    for (const [format, commanders] of [['duel-commander', ['A', 'B']], ['brawl', ['A']], ['oathbreaker', ['Rowan', 'Will', 'Bolt', 'Counterspell']]] as [SharedDeck['format'], string[]][]) {
      const d: SharedDeck = { name: 'x', format, commanders, cards: [{ name: 'Island', count: 56 }] };
      expect(await decodeDeck(await encodeDeck(d))).toEqual(d);
    }
    // from a newer version of the site, with a format this one does not know
    const wire = toBase64Url(new TextEncoder().encode(JSON.stringify([1, 'x', 99, ['A'], ['1 B']])));
    expect((await decodeDeck('r' + wire)).format).toBe('commander');
  });
  it('real-looking names stay under a URL-friendly size', async () => {
    const d: SharedDeck = { name: 'x', format: 'commander', commanders: ['A'], cards: Array.from({ length: 99 }, (_, i) => ({ name: ['Sol Ring', 'Command Tower', 'Arcane Signet', 'Swords to Plowshares', 'Cultivate'][i % 5]! + ' ' + String.fromCharCode(65 + (i % 26)) + i, count: 1 })) };
    expect((await encodeDeck(d)).length).toBeLessThan(2000);
  });
  it('base64url helpers are inverse and URL safe', () => {
    const b = new Uint8Array([251, 255, 254, 0, 1, 2, 62, 63]);
    const s = toBase64Url(b);
    expect(s).not.toMatch(/[+/=]/);
    expect(Array.from(fromBase64Url(s))).toEqual(Array.from(b));
  });
  it('rejects garbage without throwing anything but a friendly error', async () => {
    await expect(decodeDeck('')).rejects.toThrow(/damaged/);
    await expect(decodeDeck('zAAAA')).rejects.toThrow();
    await expect(decodeDeck('r' + toBase64Url(new TextEncoder().encode('{"a":1}')))).rejects.toThrow(/not a Commandery deck/);
    await expect(decodeDeck('q' + 'AAAA')).rejects.toThrow(/damaged/);
  });
  it('payloadFromHash', () => {
    expect(payloadFromHash('#d=zabc')).toBe('zabc');
    expect(payloadFromHash('#x=1')).toBeNull();
    expect(payloadFromHash('')).toBeNull();
  });
});

describe('search keyboard nav', () => {
  it('moves, clamps and resets', () => {
    let s = NAV_INITIAL;
    s = navReduce(s, 'ArrowDown', 3);
    expect(s.active).toBe(0);
    s = navReduce(s, 'ArrowDown', 3);
    s = navReduce(s, 'ArrowDown', 3);
    s = navReduce(s, 'ArrowDown', 3);
    expect(s.active).toBe(2);
    s = navReduce(s, 'ArrowUp', 3);
    expect(s.active).toBe(1);
    expect(navReduce({ active: 0 }, 'ArrowUp', 3).active).toBe(-1);
    expect(navReduce(s, 'End', 5).active).toBe(4);
    expect(navReduce(s, 'reset', 5)).toEqual(NAV_INITIAL);
    expect(navReduce({ active: 7 }, 'ArrowDown', 0)).toEqual(NAV_INITIAL);
    expect(navReduce({ active: 9 }, 'ArrowUp', 3).active).toBe(1);
  });
  it('Enter adds the top result when nothing is highlighted, Shift+Enter sets commander', () => {
    expect(targetIndex(NAV_INITIAL, 4)).toBe(0);
    expect(targetIndex({ active: 2 }, 4)).toBe(2);
    expect(searchKeyAction({ key: 'Enter' }, NAV_INITIAL, 4)).toEqual({ kind: 'add', index: 0 });
    expect(searchKeyAction({ key: 'Enter', shiftKey: true }, { active: 3 }, 4)).toEqual({ kind: 'commander', index: 3 });
    expect(searchKeyAction({ key: 'Enter' }, NAV_INITIAL, 0)).toBeNull();
    expect(searchKeyAction({ key: 'ArrowDown' }, NAV_INITIAL, 2)).toEqual({ kind: 'nav', key: 'ArrowDown' });
    expect(searchKeyAction({ key: 'a' }, NAV_INITIAL, 2)).toBeNull();
    expect(searchKeyAction({ key: 'Enter', ctrlKey: true }, NAV_INITIAL, 2)).toBeNull();
  });
  it('slash focuses search unless typing', () => {
    expect(isSlashFocus({ key: '/', target: { tagName: 'BODY' } })).toBe(true);
    expect(isSlashFocus({ key: '/', target: { tagName: 'INPUT' } })).toBe(false);
    expect(isSlashFocus({ key: '/', target: { tagName: 'DIV', isContentEditable: true } })).toBe(false);
    expect(isSlashFocus({ key: 'a', target: null })).toBe(false);
  });
});

describe('test hand', () => {
  const names = Array.from({ length: 60 }, (_, i) => (i % 3 === 0 ? `Land ${i}` : `Spell ${i}`));
  const info = (n: string) => ({ land: n.startsWith('Land'), cmc: n.startsWith('Land') ? 0 : (n.length % 5) + 1 });
  it('keeps a 7-card hand and draws turn by turn up to the limit', () => {
    let s = keep(newHand(names, 42));
    expect(s.phase).toBe('kept');
    expect(handCards(s)).toHaveLength(7);
    for (let t = 1; t <= MAX_TURNS; t++) {
      expect(canDraw(s)).toBe(true);
      s = nextTurn(s);
      expect(handCards(s)).toHaveLength(7 + t);
    }
    expect(canDraw(s)).toBe(false);
    expect(nextTurn(s).turn).toBe(MAX_TURNS);
    const rows = turnRows(s, info);
    expect(rows).toHaveLength(MAX_TURNS);
    expect(rows[0]!.drew).toBe(handCards(s).find((c) => c.drawnOnTurn === 1)!.name);
    for (const r of rows) expect(r.landDrops).toBeLessThanOrEqual(r.turn);
  });
  it('London mulligan: first is free, then bottom N-1 cards', () => {
    let s = newHand(names, 1);
    s = mulligan(s, 2);
    expect(s.mulligans).toBe(1);
    expect(bottomNeeded(s)).toBe(0);
    expect(keep(s).phase).toBe('kept');
    s = mulligan(s, 3);
    expect(bottomNeeded(s)).toBe(1);
    s = keep(s);
    expect(s.phase).toBe('bottoming');
    expect(canDraw(s)).toBe(false);
    s = bottomCard(s, 2);
    expect(s.phase).toBe('kept');
    expect(handCards(s)).toHaveLength(6);
    expect(handCards(s).some((c) => c.index === 2)).toBe(false);
    s = mulligan(s, 4);
    s = mulligan(s, 5);
    s = keep(s);
    s = bottomCard(s, 0);
    expect(s.phase).toBe('bottoming');
    s = bottomCard(s, 0); // same card twice ignored
    expect(s.bottomed).toHaveLength(1);
    s = bottomCard(s, 1);
    s = bottomCard(s, 9); // out of range ignored
    expect(s.phase).toBe('bottoming');
    s = bottomCard(s, 2);
    expect(s.phase).toBe('kept');
    expect(handCards(s)).toHaveLength(7 - 3);
  });
  it('hints describe land counts', () => {
    const lands = (n: number) => Array.from({ length: 7 }, (_, i) => ({ name: i < n ? `Land ${i}` : `Spell ${i}` }));
    expect(handHints(lands(1), info)[0]!.tone).toBe('bad');
    expect(handHints(lands(3), info).some((h) => h.tone === 'good')).toBe(true);
    expect(handHints(lands(6), info)[0]!.tone).toBe('warn');
    expect(handHints(lands(1), info, 3)[0]!.tone).toBe('warn');
  });
});

describe('export formats', () => {
  const card = (name: string, set: string, num: string, extra: Partial<ClientCard> = {}) => ({ name, types: ['artifact'], subtypes: [], faces: [{ oracle: '{T}: Add {C}{C}.' }], image: { scryfallSet: set, collectorNumber: num }, ...extra }) as unknown as ClientCard;
  const db: Record<string, ClientCard> = {
    'Sol Ring': card('Sol Ring', 'cmm', '400'),
    'Command Tower': card('Command Tower', 'cmm', '350', { types: ['land'] }),
  };
  const lookup = (n: string) => db[n];
  const deck = { name: 'T', format: 'commander' as const, commanders: ['Sol Ring'], cards: [{ name: 'Command Tower', count: 1 }, { name: 'Sol Ring', count: 2 }, { name: 'Mystery', count: 1 }] };
  it('plain has no set codes', () => {
    const t = exportDeck(deck, lookup, { style: 'plain' });
    expect(t).toBe('Commander\n1 Sol Ring\n\nDeck\n1 Command Tower\n1 Mystery\n2 Sol Ring\n');
  });
  it('moxfield adds (SET) number', () => {
    const t = exportDeck(deck, lookup, { style: 'moxfield' });
    expect(t).toContain('1 Sol Ring (CMM) 400');
    expect(t).toContain('1 Command Tower (CMM) 350');
    expect(t).toContain('1 Mystery\n');
  });
  it('archidekt uses 1x, lowercase set and category tags', () => {
    const t = exportDeck(deck, lookup, { style: 'archidekt', categories: true });
    expect(t).toContain('1x Command Tower (cmm) 350 [Lands]');
    expect(t).toMatch(/2x Sol Ring \(cmm\) 400 \[(Ramp|Artifacts)\]/);
  });
  it('moxfield categories become // groups and the output parses back', () => {
    const t = exportDeck({ ...deck, commanders: [] }, lookup, { style: 'moxfield', categories: true, companion: 'Lurrus' });
    expect(t).toMatch(/\/\/ Lands \(1\)/);
    expect(t).toContain('Companion\n1 Lurrus');
    const p = parseDeckText(t);
    expect(p.deck.cards.map((c) => c.name).sort()).toEqual(['Command Tower', 'Mystery', 'Sol Ring']);
    expect(p.ignored.some((i) => i.section === 'companion')).toBe(true);
  });
  it('setCodes:false drops printings', () => {
    expect(exportDeck(deck, lookup, { style: 'moxfield', setCodes: false })).not.toContain('(CMM)');
  });
});

describe('quick play helpers', () => {
  const precons = [
    { id: 'a-one', name: 'Alpha One', set: 'AAA', year: 2020, commanders: ['Cmdr A'], cards: [{ name: 'X', count: 1 }] },
    { id: 'cmm-sliver-swarm', name: 'Sliver Swarm', set: 'CMM', year: 2023, commanders: ['Sliver Gravemother'], cards: [{ name: 'Y', count: 2 }] },
  ];
  it('default prefers last choice, then the preferred list, then the first', () => {
    expect(defaultPrecon(precons, 'a-one')!.id).toBe('a-one');
    expect(defaultPrecon(precons, 'gone')!.id).toBe('cmm-sliver-swarm');
    expect(defaultPrecon([precons[0]!])!.id).toBe('a-one');
    expect(defaultPrecon([])).toBeNull();
  });
  it('filters by every word across name, set, year and commander', () => {
    expect(filterPrecons(precons, 'sliver cmm').map((p) => p.id)).toEqual(['cmm-sliver-swarm']);
    expect(filterPrecons(precons, 'gravemother 2023')).toHaveLength(1);
    expect(filterPrecons(precons, 'nope')).toHaveLength(0);
    expect(filterPrecons(precons, '')).toHaveLength(2);
  });
  it('finds an already saved copy of a precon', () => {
    const saved = [{ id: '1', name: 'My copy', format: 'commander' as const, commanders: ['Cmdr A'], cards: [{ name: 'X', count: 1 }], updatedAt: 1 }];
    expect(findSavedPrecon(saved, precons[0]!)?.id).toBe('1');
    expect(findSavedPrecon(saved, precons[1]!)).toBeUndefined();
  });
  it('explains queue widening', () => {
    expect(queueExplain(10, null)).toMatch(/Any bracket/);
    expect(queueExplain(10, 3)).toMatch(/50s to go/);
    expect(queueExplain(70, 3)).toMatch(/2-4/);
    expect(queueExplain(5, 1)).toMatch(/1-2/);
  });
});

import { placePreview } from '../components/Preview';
import { buildReview, describeImportValidation } from './importReview';
import type { DeckValidation } from '@commandery/shared';

describe('preview placement', () => {
  const vw = 1440;
  const vh = 900;
  it('sits beside a deck-list row, clear of the toolbar above the results', () => {
    const toolbar = { left: 262, right: 1070, top: 60, bottom: 230 };
    const row = { left: 1060, right: 1420, top: 150, bottom: 176 }; // right column, near the top
    const p = placePreview(row, vw, vh, [toolbar]);
    expect(p.left + 280 * p.scale).toBeLessThanOrEqual(row.left);
    expect(p.top).toBeGreaterThanOrEqual(toolbar.bottom + 6);
    expect(p.top + 410 * p.scale).toBeLessThanOrEqual(vh);
  });
  it('for a results row it scales into the left library column instead of covering the deck', () => {
    const row = { left: 262, right: 1070, top: 400, bottom: 426 };
    const p = placePreview(row, vw, vh, []);
    expect(p.left + 280 * p.scale).toBeLessThanOrEqual(row.left);
    expect(p.scale).toBeLessThan(1);
    expect(p.scale).toBeGreaterThan(0.5);
  });
  it('stays inside the viewport at the bottom edge', () => {
    const p = placePreview({ left: 1060, right: 1400, top: 860, bottom: 890 }, vw, vh, []);
    expect(p.top + 410 * p.scale).toBeLessThanOrEqual(vh - 10 + 0.01);
  });
});

describe('import review copy', () => {
  const v = (errors: string[]): DeckValidation => ({ ok: errors.length === 0, errors, warnings: [], size: 5, colorIdentity: [], bracket: {} as never });
  it('a short deck is not called an issue', () => {
    const n = describeImportValidation(v(['Commander decks must have exactly 100 cards (found 5).']), 5);
    expect(n.tone).toBe('info');
    expect(n.text).toMatch(/5\/100/);
    expect(n.text).not.toMatch(/issue/);
  });
  it('real rule problems are counted separately from size', () => {
    const n = describeImportValidation(v(['Commander decks must have exactly 100 cards (found 5).', 'Sol Ring is banned in Commander.', 'x']), 5);
    expect(n.tone).toBe('warn');
    expect(n.text).toMatch(/2 rule problems/);
    expect(n.text).toMatch(/5\/100/);
    expect(describeImportValidation(v([]), 100).tone).toBe('good');
  });
  it('keeps a companion out of the ignored list and the 100', () => {
    const cards: Record<string, unknown> = {
      'sol ring': { id: '1', name: 'Sol Ring', types: ['artifact'], subtypes: [], faces: [{ name: 'Sol Ring', oracle: '' }], canBeCommander: false, colorIdentity: [], legal: { commander: 'legal' }, maxCopies: 1 },
      lurrus: { id: '2', name: 'Lurrus of the Dream-Den', types: ['creature'], subtypes: [], faces: [{ name: 'Lurrus of the Dream-Den', oracle: '' }], canBeCommander: true, colorIdentity: ['W', 'B'], legal: { commander: 'legal' }, maxCopies: 1 },
    };
    const lookup = (n: string) => {
      const k = n.toLowerCase();
      return (cards[k] ?? (k.startsWith('lurrus') ? cards.lurrus : undefined)) as never;
    };
    const parsed = parseDeckText('Deck\n1 Sol Ring\n\nCompanion\n1 Lurrus of the Dream-Den\n');
    const m = buildReview(parsed, lookup, {});
    expect(m.companion).toBe('Lurrus of the Dream-Den');
    expect(m.ignoredCount).toBe(0);
    expect(m.deck.cards.map((c) => c.name)).toEqual(['Sol Ring']);
  });
});
