import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { artFileOf, type ArtRow, type DeckList, type GameView } from '@commandery/shared';
import { ArtBook, showArt } from '../src/cards/art.js';
import type { ServerHandle } from '../src/server.js';
import { fixtureDeck, startServer, TestClient } from './helpers.js';

const PIC = 'f0b9b5dad3fa4d70a71aaa';
const code = (k: string, by = 'Someone') => `${k}|${PIC}||${by}`;
const ART: Record<string, ArtRow[]> = {
  'sol-ring': [[code('cmm/703'), 2023, 0, 'b'], [code('lea/269'), 1993, 1, 'o']],
  wastes: [[code('ogw/183'), 2016, 0, 'f']],
  'fixture-commander': [[code('sld/1'), 2024, 0, 'b']],
};
let dir = '';
let srv: ServerHandle;
beforeAll(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'art-'));
  fs.mkdirSync(path.join(dir, 'art'));
  const files: Record<string, { sets: object; cards: Record<string, ArtRow[]> }> = {};
  for (const [id, rows] of Object.entries(ART)) (files[artFileOf(id)] ??= { sets: {}, cards: {} }).cards[id] = rows;
  for (const [n, f] of Object.entries(files)) fs.writeFileSync(path.join(dir, 'art', `${n}.json`), JSON.stringify(f));
  srv = await startServer({ dataDir: dir });
});
afterAll(async () => {
  await srv.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

describe('art of a deck', () => {
  const deck: DeckList = fixtureDeck();
  const lookup = (n: string) => ({ id: n.toLowerCase().replace(/ /g, '-') });
  it("keeps only real printings of the deck's own cards", () => {
    const book = new ArtBook(dir);
    expect(book.ofDeck({ 'sol-ring': code('cmm/703', 'Old spelling'), wastes: code('cmm/703'), 'black-lotus': code('lea/1'), 'fixture-commander': 5 }, deck, lookup)).toEqual({ 'sol-ring': code('cmm/703') });
    for (const raw of [undefined, null, 'x', [], {}, { __proto__: 1 }, { 'sol-ring': '|' }]) expect(book.ofDeck(raw, deck, lookup)).toBeUndefined();
  });
  it('shows a viewer only the art of cards they can see', () => {
    const view = {
      objects: { a: { owner: 'p1', cardId: 'sol-ring' }, b: { owner: 'p1' }, c: { owner: 'p2', cardId: 'wastes' }, t: { owner: 'p2', isToken: true, artCardId: 'sol-ring' } },
      players: [{ id: 'p1', commanders: [{ cardId: 'fixture-commander' }] }, { id: 'p2', commanders: [] }],
    } as unknown as GameView;
    const all = { 'sol-ring': code('cmm/703'), wastes: code('ogw/183'), 'fixture-commander': code('sld/1') };
    expect(showArt(view, new Map([['p1', all]])).art).toEqual({ p1: { 'sol-ring': all['sol-ring'], 'fixture-commander': all['fixture-commander'] } });
    expect(showArt(view, new Map([['p2', all]])).art).toEqual({ p2: { wastes: all.wastes, 'sol-ring': all['sol-ring'] } });
    expect(showArt(view, new Map())).toBe(view);
  });
});

describe('art at a table', () => {
  it('reaches every player, and the replay', async () => {
    const a = await TestClient.login(srv, 'Artful');
    const b = await TestClient.login(srv, 'Plain');
    const made = await a.req({ t: 'createTable', format: 'commander', maxPlayers: 2, bracket: null, rated: false, deck: { ...fixtureDeck(), art: { 'fixture-commander': code('sld/1'), 'sol-ring': code('fake/1') } } });
    expect(made.t).toBe('table');
    const id = made.table.id as string;
    await b.req({ t: 'joinTable', tableId: id, deck: fixtureDeck('Fixture Commander Two') });
    for (const c of [a, b]) await c.req({ t: 'ready', tableId: id, ready: true });
    a.send({ t: 'startTable', tableId: id });
    for (const c of [a, b]) {
      const v = await c.waitFor((m) => m.t === 'gameView', 5000, true);
      expect(v.view.art).toEqual({ [a.userId]: { 'fixture-commander': code('sld/1') } });
    }
    const gameId = (await a.waitFor((m) => m.t === 'gameView', 5000, true)).gameId as string;
    a.send({ t: 'game', gameId, version: 0, input: { type: 'concede' } });
    await a.waitFor((m) => m.t === 'gameOver', 8000, true);
    const r = await a.req({ t: 'getReplay', gameId });
    expect(JSON.stringify(r)).toContain('sld/1|');
    await a.close();
    await b.close();
  });
  it('serves the lists, and looks printings up for an import', async () => {
    const list = await fetch(`${srv.url}/data/art/${artFileOf('sol-ring')}.json`);
    expect(((await list.json()) as { cards: typeof ART }).cards['sol-ring']).toHaveLength(2);
    for (const bad of ['zz.json', '..%2fmeta.json', 'aa.json/x']) expect((await fetch(`${srv.url}/data/art/${bad}`)).status, bad).toBe(404);
    const got = await fetch(`${srv.url}/api/art?want=${encodeURIComponent('sol-ring:CMM/703,wastes:cmm/703,nope,constructor:a/1')}`);
    expect(await got.json()).toEqual({ 'sol-ring': code('cmm/703') });
  });
});
