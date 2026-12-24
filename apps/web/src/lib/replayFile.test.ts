import { describe, expect, it } from 'vitest';
import { packStep, type GameView } from '@commandery/shared';
import { loadFixtures } from '../pages/DevFixtures';
import type { ReplayEntry } from '../net/stores';
import { readReplay, replayFileName, writeReplay } from './replayFile';

const base = JSON.parse(JSON.stringify(loadFixtures().find((f) => f.name === 'priority')!.view)) as GameView;
const frames = [base, { ...base, turn: base.turn + 1 }, { ...base, turn: base.turn + 2, log: base.log.slice(1) }];
const entry: ReplayEntry = { frames, steps: frames.map((f, i) => packStep(frames[i - 1] ?? null, f)), chunks: 1, total: 1, result: { winner: null, placements: [], turns: 3, reason: 'x' }, notes: { updated: true } };
const file = (o: unknown) => new Blob([JSON.stringify(o)]);
const good = { kind: 'commandery-replay', version: 1, steps: entry.steps };

describe('replay files', () => {
  it('opens to the same frames, result and notes', async () => {
    const blob = await writeReplay(entry);
    const r = await readReplay(blob);
    expect(r.frames).toEqual(frames);
    expect(r.result).toEqual(entry.result);
    expect(r.notes).toEqual({ updated: true });
    expect(blob.size).toBeLessThan(JSON.stringify(frames).length / 3);
    // and can be saved again from what was read
    expect((await readReplay(await writeReplay(r))).frames).toEqual(frames);
  });
  it('also reads one that a browser or mail program unpacked', async () => {
    expect((await readReplay(file(good))).frames).toEqual(frames);
  });
  it.each([
    ['empty', new Blob([])],
    ['text', new Blob(['hello'])],
    ['damaged gzip', new Blob([new Uint8Array([0x1f, 0x8b, 1, 2, 3])])],
    ['other json', file({ decks: [] })],
    ['null', file(null)],
    ['no frames', file({ ...good, steps: [] })],
    ['frames that are not tables', file({ ...good, steps: [{ v: { turn: 1 } }] })],
    ['steps that make no sense', file({ ...good, steps: [{ i: { 0: { v: 1 } } }] })],
    ['a first step without a change', file({ ...good, steps: [null] })],
  ])('refuses %s', async (_n, b) => {
    await expect(readReplay(b)).rejects.toThrow(/not a Commandery replay file/);
  });
  it('names a version from the future as such', async () => {
    await expect(readReplay(file({ ...good, version: 2 }))).rejects.toThrow(/newer version/);
  });
  it('has a file name that says which game it was', () => {
    const v = { ...base, turn: 9, players: base.players.slice(0, 2).map((p, i) => ({ ...p, commanders: [{ ...p.commanders[0]!, name: ['Krenko, Mob Boss', 'Jötun Grunt // Back'][i]! }] })) } as GameView;
    expect(replayFileName({ ...entry, frames: [v] }, false, new Date(2026, 11, 4))).toBe('commandery-2026-12-04-turn-9-Krenko-vs-Jötun-Grunt.cmdreplay');
    expect(replayFileName({ ...entry, frames: [v] }, true, new Date(2026, 11, 4))).toBe('commandery-2026-12-04-turn-9-Krenko-vs-Jötun-Grunt-hands-hidden.cmdreplay');
  });
});
