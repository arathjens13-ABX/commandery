import { beforeEach, describe, expect, it } from 'vitest';
import { addCard, countOf, deckSize, groupDeck, manaCurve, primaryType, removeCard, setCommander, seededShuffle, expandDeck, sameDeck } from './deckOps';
import { useDecks } from './deckStore';
import { SAMPLE_CARDS } from '../dev/sampleCards';
import { getItem } from '../lib/storage';

const byName = new Map(SAMPLE_CARDS.map((c) => [c.name, c]));
const lookup = (n: string) => byName.get(n);

beforeEach(() => {
  useDecks.setState({ decks: [], currentId: null });
});

describe('deck store', () => {
  it('creates, renames, duplicates and deletes decks and persists them', () => {
    const s = useDecks.getState();
    const id = s.create('Test');
    expect(useDecks.getState().decks).toHaveLength(1);
    expect(useDecks.getState().currentId).toBe(id);
    useDecks.getState().rename(id, '  Fancy   Deck ');
    expect(useDecks.getState().decks[0]!.name).toBe('Fancy Deck');
    const dup = useDecks.getState().duplicate(id)!;
    expect(useDecks.getState().decks).toHaveLength(2);
    expect(useDecks.getState().decks.find((d) => d.id === dup)!.name).toBe('Fancy Deck copy');
    useDecks.getState().remove(dup);
    expect(useDecks.getState().decks).toHaveLength(1);
    expect(JSON.parse(getItem('commandery.decks.v1')!)).toHaveLength(1);
  });

  it('adds cards respecting maxCopies and removes them', () => {
    const id = useDecks.getState().create('T');
    const st = useDecks.getState();
    st.addCard(id, 'Sol Ring');
    st.addCard(id, 'Sol Ring'); // singleton cap
    st.addCard(id, 'Forest', 5, 999);
    st.addCard(id, 'Forest', 3, 999);
    const d = useDecks.getState().decks[0]!;
    expect(countOf(d, 'Sol Ring')).toBe(1);
    expect(countOf(d, 'Forest')).toBe(8);
    useDecks.getState().removeCard(id, 'Forest', 3);
    expect(countOf(useDecks.getState().decks[0]!, 'Forest')).toBe(5);
    useDecks.getState().removeCard(id, 'Sol Ring');
    expect(countOf(useDecks.getState().decks[0]!, 'Sol Ring')).toBe(0);
    expect(deckSize(useDecks.getState().decks[0]!)).toBe(5);
  });

  it('sets commanders with partner awareness and removes the card from the 99', () => {
    let d = { name: 'x', format: 'commander' as const, commanders: [] as string[], cards: [{ name: 'Edgar Markov', count: 1 }] };
    d = setCommander(d, 'Edgar Markov', () => false);
    expect(d.commanders).toEqual(['Edgar Markov']);
    expect(d.cards).toHaveLength(0);
    d = setCommander(d, 'Tymna the Weaver', () => true);
    expect(d.commanders).toEqual(['Edgar Markov', 'Tymna the Weaver']);
    d = setCommander(d, 'Krenko, Mob Boss', () => false);
    expect(d.commanders).toEqual(['Krenko, Mob Boss']);
  });
});

describe('deck ops', () => {
  it('is immutable and groups by type with a curve', () => {
    let d = { name: 'x', format: 'commander' as const, commanders: [], cards: [] as { name: string; count: number }[] };
    const d0 = d;
    d = addCard(d, 'Sol Ring');
    d = addCard(d, 'Lightning Bolt');
    d = addCard(d, 'Forest', 4, 999);
    d = addCard(d, 'Llanowar Elves');
    expect(d0.cards).toHaveLength(0);
    const groups = groupDeck(d, lookup);
    expect(groups.map((g) => g.type)).toEqual(['Creature', 'Instant', 'Artifact', 'Land']);
    expect(groups.find((g) => g.type === 'Land')!.count).toBe(4);
    const curve = manaCurve(d, lookup);
    expect(curve[1]).toBe(3); // Sol Ring, Bolt, Llanowar
    expect(curve.reduce((a, b) => a + b, 0)).toBe(3);
    expect(primaryType(byName.get('Forest'))).toBe('Land');
    expect(removeCard(d, 'Nope')).toBe(d);
  });

  it('shuffles deterministically', () => {
    const d = { name: 'x', format: 'commander' as const, commanders: [], cards: [{ name: 'A', count: 3 }, { name: 'B', count: 2 }] };
    const names = expandDeck(d);
    expect(names).toHaveLength(5);
    expect(seededShuffle(names, 7)).toEqual(seededShuffle(names, 7));
    expect([...seededShuffle(names, 7)].sort()).toEqual([...names].sort());
  });
});

describe('deck library', () => {
  it('createFrom gives unique, commander-based default names and keeps import metadata', () => {
    const list = { name: 'Imported deck', format: 'commander' as const, commanders: ["Atraxa, Praetors' Voice"], cards: [{ name: 'Sol Ring', count: 1 }] };
    const a = useDecks.getState().createFrom({ ...list, categories: { 'sol ring': 'Ramp' }, source: { site: 'archidekt', id: '1' }, skipped: [{ name: 'Sol Rng', count: 1 }] });
    const b = useDecks.getState().createFrom(list);
    const c = useDecks.getState().createFrom({ ...list, name: "Atraxa, Praetors' Voice" });
    const names = useDecks.getState().decks.map((d) => d.name);
    expect(names.sort()).toEqual(["Atraxa, Praetors' Voice", "Atraxa, Praetors' Voice (2)", "Atraxa, Praetors' Voice (3)"]);
    const da = useDecks.getState().decks.find((d) => d.id === a)!;
    expect(da.categories).toEqual({ 'sol ring': 'Ramp' });
    expect(da.source).toEqual({ site: 'archidekt', id: '1' });
    expect(da.skipped).toEqual([{ name: 'Sol Rng', count: 1 }]);
    expect(b).not.toBe(c);
  });
  it('setCheck does not bump "last edited"; dismissSkipped removes one entry', () => {
    const id = useDecks.getState().createFrom({ name: 'X', format: 'commander', commanders: [], cards: [], skipped: [{ name: 'A', count: 1 }, { name: 'B', count: 2 }] });
    const t0 = useDecks.getState().decks[0]!.updatedAt;
    useDecks.getState().setCheck(id, { ok: true, errors: 0, at: 5 });
    expect(useDecks.getState().decks[0]!.updatedAt).toBe(t0);
    expect(useDecks.getState().decks[0]!.check?.ok).toBe(true);
    useDecks.getState().dismissSkipped(id, 'A');
    expect(useDecks.getState().decks[0]!.skipped).toEqual([{ name: 'B', count: 2 }]);
  });
  it('restores a backup, ignoring junk and renaming duplicates', () => {
    useDecks.getState().create('Mine');
    const n = useDecks.getState().restore([
      { id: 'zzz', name: 'Mine', format: 'commander', commanders: ['A'], cards: [{ name: 'Sol Ring', count: 1 }, { name: 'bad', count: -3 }], updatedAt: 1 },
      { nope: true },
      null,
    ]);
    expect(n).toBe(1);
    const d = useDecks.getState().decks.find((x) => x.name === 'Mine (2)')!;
    expect(d.cards).toEqual([{ name: 'Sol Ring', count: 1 }]);
    expect(d.id).not.toBe('zzz');
    expect(useDecks.getState().restore('garbage')).toBe(0);
  });
});

describe('sameDeck', () => {
  const d = { name: 'A', format: 'commander' as const, commanders: ['Esika, God of the Tree // The Prismatic Bridge'], cards: [{ name: 'Sol Ring', count: 1 }, { name: 'Forest', count: 2 }] };
  it('ignores the name, the order and how a two-faced card is written', () => {
    expect(sameDeck(d, { ...d, name: 'B', commanders: ['Esika, God of the Tree'], cards: [{ name: 'Forest', count: 1 }, { name: 'Sol Ring', count: 1 }, { name: 'forest', count: 1 }] })).toBe(true);
  });
  it('sees a different count, card or commander', () => {
    expect(sameDeck(d, { ...d, cards: [{ name: 'Sol Ring', count: 1 }, { name: 'Forest', count: 3 }] })).toBe(false);
    expect(sameDeck(d, { ...d, cards: [{ name: 'Sol Ring', count: 1 }, { name: 'Island', count: 2 }] })).toBe(false);
    expect(sameDeck(d, { ...d, commanders: ['Sol Ring'] })).toBe(false);
  });
});
