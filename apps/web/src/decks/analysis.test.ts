import { describe, expect, it } from 'vitest';
import type { ClientCard, Color } from '@commandery/shared';
import { analyzeDeck, cardTags, isManaSource, producedColors } from './analysis';
import { groupDeck, defaultDeckName, partnerQuery, planSetCommander, setCommander, timeAgo, uniqueDeckName } from './deckOps';
import { SAMPLE_CARDS } from '../dev/sampleCards';

const byName = new Map(SAMPLE_CARDS.map((c) => [c.name, c]));
const get = (n: string) => byName.get(n)!;
const lookup = (n: string) => byName.get(n);
function mk(name: string, oracle: string, o: Partial<ClientCard> & { cost?: string } = {}): ClientCard {
  return { ...get('Sol Ring'), id: name, name, faces: [{ name, manaCost: o.cost ?? '{1}', typeLine: 'Artifact', oracle, colors: [] as Color[] }], ...o };
}

describe('mana sources', () => {
  it('lands and rocks', () => {
    expect(producedColors(get('Forest'))).toEqual(['G']);
    expect(producedColors(get('Sacred Foundry'))).toEqual(['W', 'R']);
    expect(producedColors(get('Command Tower'))).toEqual(['W', 'U', 'B', 'R', 'G']);
    expect(producedColors(get('Sol Ring'))).toEqual([]);
    expect(isManaSource(get('Sol Ring'))).toBe(true);
    expect(producedColors(get('Birds of Paradise'))).toEqual(['W', 'U', 'B', 'R', 'G']);
    expect(producedColors(get('Llanowar Elves'))).toEqual(['G']);
    expect(isManaSource(get('Lightning Bolt'))).toBe(false);
    // one-shot rituals are not sources
    expect(isManaSource(mk('Dark Ritual', 'Add {B}{B}{B}.', { types: ['instant'] }))).toBe(false);
  });
});

describe('tags', () => {
  const tags = (n: string) => [...cardTags(get(n))].sort();
  it('ramp', () => {
    expect(tags('Sol Ring')).toEqual(['ramp']);
    expect(tags('Cultivate')).toEqual(['ramp']);
    expect(tags('Rampant Growth')).toEqual(['ramp']);
    expect(tags('Llanowar Elves')).toEqual(['ramp']);
    expect(tags('Dockside Extortionist')).toContain('ramp'); // treasure
    expect(tags('Forest')).toEqual([]);
  });
  it('draw', () => {
    expect(tags('Rhystic Study')).toContain('draw');
    expect(tags('Harmonize')).toContain('draw');
    expect(tags('Mulldrifter')).toContain('draw');
    expect(tags('Sol Ring')).not.toContain('draw');
  });
  it('removal and wipes', () => {
    expect(tags('Swords to Plowshares')).toEqual(['removal']);
    expect(tags('Doom Blade')).toEqual(['removal']);
    expect(tags('Lightning Bolt')).toEqual(['removal']);
    expect(tags('Beast Within')).toContain('removal');
    expect(tags('Wrath of God')).toEqual(['wipe']);
    expect(tags('Blasphemous Act')).toContain('wipe');
    expect(tags('Counterspell')).toEqual([]); // not removal
    expect(cardTags(mk('Nope', 'Destroy all Zombies you control.')).has('wipe')).toBe(false);
  });
});

describe('analyzeDeck', () => {
  it('counts lands, pips, sources, tags and average mv', () => {
    const deck = { name: 'x', format: 'commander' as const, commanders: [], cards: [
      { name: 'Forest', count: 10 }, { name: 'Island', count: 5 }, { name: 'Command Tower', count: 1 }, { name: 'Sol Ring', count: 1 },
      { name: 'Cultivate', count: 1 }, { name: 'Swords to Plowshares', count: 1 }, { name: 'Wrath of God', count: 1 }, { name: 'Harmonize', count: 1 }, { name: 'Nope Card', count: 2 },
    ] };
    const s = analyzeDeck(deck, lookup);
    expect(s.lands).toBe(16);
    expect(s.nonlands).toBe(5);
    expect(s.unresolved).toBe(2);
    expect(s.sources.G).toBe(10 + 1); // forests + tower
    expect(s.landSources.G).toBe(11);
    expect(s.sources.U).toBe(5 + 1);
    expect(s.pips.G).toBe(3); // Cultivate {2}{G} + Harmonize {2}{G}{G}
    expect([s.ramp, s.draw, s.removal, s.wipes]).toEqual([2, 1, 1, 1]);
    expect(s.avgMv).toBeCloseTo((1 + 3 + 1 + 4 + 4) / 5);
  });
});

describe('groupDeck modes', () => {
  const deck = { name: 'x', format: 'commander' as const, commanders: [], cards: [{ name: 'Sol Ring', count: 1 }, { name: 'Forest', count: 3 }, { name: 'Cultivate', count: 1 }, { name: 'Ghalta, Primal Hunger', count: 1 }, { name: 'Swords to Plowshares', count: 1 }] };
  it('by mana value puts lands last', () => {
    expect(groupDeck(deck, lookup, 'mv').map((g) => g.type)).toEqual(['1', '3', '7+', 'Lands']);
  });
  it('by category prefers user tags, then auto categories', () => {
    const g = groupDeck(deck, lookup, 'category', { 'sol ring': 'My Rocks' });
    expect(g.map((x) => x.type)).toEqual(['Creatures', 'My Rocks', 'Ramp', 'Removal', 'Lands']);
  });
});

describe('deck library helpers', () => {
  it('unique names, default names', () => {
    expect(uniqueDeckName(['Atraxa'], 'atraxa')).toBe('atraxa (2)');
    expect(uniqueDeckName(['Atraxa', 'Atraxa (2)'], 'Atraxa')).toBe('Atraxa (3)');
    expect(uniqueDeckName([], 'Fresh')).toBe('Fresh');
    const l = { name: 'Imported deck', format: 'commander' as const, commanders: ['Thrasios, Triton Hero', 'Tymna the Weaver'], cards: [] };
    expect(defaultDeckName(l)).toBe('Thrasios, Triton Hero + Tymna the Weaver');
    expect(defaultDeckName({ ...l, name: 'My Deck' })).toBe('My Deck');
    expect(defaultDeckName({ ...l, name: '', commanders: [] })).toBe('Imported deck');
  });
  it('time ago', () => {
    expect(timeAgo(1000, 1000 + 5_000)).toBe('just now');
    expect(timeAgo(0, 5 * 60_000)).toBe('5m ago');
    expect(timeAgo(0, 3 * 3600_000)).toBe('3h ago');
    expect(timeAgo(0, 2 * 86400_000)).toBe('2d ago');
  });
  it('plans commander replacement', () => {
    const canPair = (a: string, b: string) => a.startsWith('Th') && b.startsWith('Ty');
    const d = (commanders: string[]) => ({ name: 'x', format: 'commander' as const, commanders, cards: [] });
    expect(planSetCommander(d([]), 'Atraxa', canPair)).toMatchObject({ action: 'set', replaced: [] });
    expect(planSetCommander(d(['Thrasios']), 'Tymna', canPair)).toMatchObject({ action: 'pair', commanders: ['Thrasios', 'Tymna'], replaced: [] });
    expect(planSetCommander(d(['Atraxa']), 'Thrasios', canPair)).toMatchObject({ action: 'replace', replaced: ['Atraxa'] });
    expect(planSetCommander(d(['Thrasios', 'Tymna']), 'Atraxa', canPair)).toMatchObject({ action: 'replace', replaced: ['Thrasios', 'Tymna'] });
    expect(planSetCommander(d(['Atraxa']), 'atraxa', canPair).action).toBe('noop');
  });
  it('Oathbreaker: signature spells have places of their own', () => {
    const canPair = (a: string, b: string) => a === 'Rowan' && b === 'Will';
    const isSpell = (n: string) => ['Bolt', 'Shock', 'Counter'].includes(n);
    const d = (...commanders: string[]) => ({ name: 'x', format: 'oathbreaker' as const, commanders, cards: [{ name: 'Bolt', count: 1 }] });
    const plan = (deck: ReturnType<typeof d>, name: string) => { const p = planSetCommander(deck, name, canPair, isSpell); return [p.action, p.commanders, p.replaced]; };
    expect(plan(d(), 'Bolt')).toEqual(['set', ['Bolt'], []]);
    expect(plan(d('Bolt'), 'Rowan')).toEqual(['set', ['Rowan', 'Bolt'], []]);
    expect(plan(d('Rowan', 'Bolt'), 'Shock')).toEqual(['replace', ['Rowan', 'Shock'], ['Bolt']]);
    expect(plan(d('Rowan', 'Bolt'), 'Will')).toEqual(['pair', ['Rowan', 'Will', 'Bolt'], []]);
    expect(plan(d('Rowan', 'Will', 'Bolt'), 'Counter')).toEqual(['set', ['Rowan', 'Will', 'Bolt', 'Counter'], []]);
    expect(plan(d('Rowan', 'Will', 'Bolt', 'Counter'), 'Chandra')).toEqual(['replace', ['Chandra', 'Bolt'], ['Rowan', 'Will', 'Counter']]);
    expect(setCommander(d('Rowan'), 'Bolt', canPair, isSpell)).toMatchObject({ commanders: ['Rowan', 'Bolt'], cards: [] });
  });
  it('partner queries and they find the right cards', async () => {
    const { CardIndex } = await import('../cards/search');
    const idx = new CardIndex(SAMPLE_CARDS);
    const q = partnerQuery(get('Thrasios, Triton Hero'))!;
    expect(q.query).toBe('is:partner');
    const names = idx.search({ text: q.query, legalOnly: false, limit: 50 }).cards.map((c) => c.name);
    expect(names).toContain('Tymna the Weaver');
    expect(names).not.toContain("Atraxa, Praetors' Voice");
    expect(partnerQuery(get('Wilson, Refined Grizzly'))!.query).toBe('is:background');
    expect(partnerQuery(get('Krenko, Mob Boss'))).toBeNull();
  });
});
