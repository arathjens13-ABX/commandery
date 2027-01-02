import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { artFileOf, artPrinting, readArt, type ArtFile, type ClientCard, type ClientToken } from '@commandery/shared';

const DIR = join(dirname(fileURLToPath(import.meta.url)), '../../../data/generated');
const load = <T>(f: string): T => JSON.parse(readFileSync(join(DIR, f), 'utf8')) as T;
const files = new Map(Array.from({ length: 256 }, (_, i) => i.toString(16).padStart(2, '0')).map((n) => [n, load<ArtFile>(`art/${n}.json`)]));
const rows = (id: string) => files.get(artFileOf(id))!.cards[id] ?? [];

describe('the printings of each card', () => {
  const cards = load<ClientCard[]>('cards.client.json').filter((c) => c.legal.commander !== 'not_legal');
  it('are all readable and have a set name', () => {
    const bad: string[] = [];
    for (const f of files.values()) for (const [id, rs] of Object.entries(f.cards)) for (const r of rs) if (!readArt(r[0]) || !f.sets[r[0].slice(0, r[0].indexOf('/'))]) bad.push(`${id} ${r[0]}`);
    expect(bad).toEqual([]);
  });
  it('are there for every card you can play, with the usual one among them', () => {
    expect(cards.filter((c) => !rows(c.id).length).map((c) => c.name)).toEqual([]);
    const usual = (c: ClientCard) => `${c.image!.scryfallSet}/${c.image!.collectorNumber}`.toLowerCase();
    expect(cards.filter((c) => c.image && !rows(c.id).some((r) => artPrinting(r[0]) === usual(c))).map((c) => `${c.name} ${usual(c)}`)).toEqual([]);
  });
  it('have the back of every card with two sides', () => {
    expect(cards.filter((c) => c.image?.pic?.back).flatMap((c) => rows(c.id).filter((r) => !readArt(r[0])!.pic.back).map((r) => `${c.name} ${artPrinting(r[0])}`))).toEqual([]);
  });
  it('know the famous ones', () => {
    expect(rows('sol-ring').length).toBeGreaterThan(100);
    expect(rows('forest').length).toBeGreaterThan(400);
    expect(readArt(rows('sol-ring').find((r) => artPrinting(r[0]) === 'ltc/410')![0])!.hard).toBe(true);
    const treasure = load<ClientToken[]>('tokens.client.json').find((t) => t.name === 'Treasure Token')!;
    expect(rows(`tok:${treasure.id}`).length).toBeGreaterThan(5);
  });
  it('show a crossover only when Magic has no paper printing of its own', () => {
    const usual = (c: ClientCard) => rows(c.id).find((r) => artPrinting(r[0]) === `${c.image!.scryfallSet}/${c.image!.collectorNumber}`.toLowerCase());
    const crossover = new Set(cards.filter((c) => usual(c)?.[3].includes('c')).map((c) => c.name));
    for (const n of ['Sol Ring', 'Arcane Signet', 'Command Tower', 'Forest', 'Lightning Bolt', 'Swords to Plowshares']) expect(crossover.has(n), n).toBe(false);
    for (const n of ['The One Ring', 'Cloud, Midgar Mercenary']) expect(crossover.has(n), n).toBe(true);
  });
});
