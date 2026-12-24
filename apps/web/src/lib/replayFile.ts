// Replay files: the frames of one game, exactly as the replay viewer shows them, so a file opens the same way for good,
// also after the game has left the server or the rules code has changed. Gzipped JSON; plain JSON is read too.
import { unpackSteps, type GameResult, type GameView, type ReplayNotes, type ReplayStep } from '@commandery/shared';
import type { ReplayEntry } from '../net/stores';

const KIND = 'commandery-replay';
const VERSION = 1;
export const REPLAY_EXT = '.cmdreplay';
/** Far above any real game; stops a broken or hostile file from filling the memory. */
const MAX_TEXT = 150_000_000;
const MAX_FRAMES = 20_000;

interface ReplayFile {
  kind: typeof KIND;
  version: number;
  gameId: string;
  savedAt: string;
  result?: GameResult;
  notes?: ReplayNotes;
  steps: ReplayStep[];
}

const NOT_A_REPLAY = 'That is not a Commandery replay file, or it is damaged.';

async function through(data: Blob, stream: ReadableWritablePair<Uint8Array, BufferSource>, limit = Infinity): Promise<Blob> {
  const reader = data.stream().pipeThrough(stream).getReader();
  const parts: BlobPart[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return new Blob(parts);
    size += value.byteLength;
    if (size > limit) {
      void reader.cancel();
      throw new Error('That replay file is too large to open.');
    }
    parts.push(value as BlobPart);
  }
}

export async function writeReplay(entry: ReplayEntry): Promise<Blob> {
  const file: ReplayFile = { kind: KIND, version: VERSION, gameId: entry.frames[0]!.gameId, savedAt: new Date().toISOString(), result: entry.result, notes: entry.notes, steps: entry.steps };
  const plain = new Blob([JSON.stringify(file)]);
  const packed = typeof CompressionStream === 'undefined' ? plain : await through(plain, new CompressionStream('gzip'));
  return new Blob([packed], { type: 'application/octet-stream' });
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const looksLikeView = (v: unknown): v is GameView =>
  isObj(v) && typeof v.gameId === 'string' && typeof v.turn === 'number' && Array.isArray(v.players) && v.players.length > 0 && isObj(v.objects) && isObj(v.zones) && Array.isArray(v.stack) && Array.isArray(v.log);

/** Reads a replay file. Throws an Error whose message can be shown to the player. */
export async function readReplay(data: Blob): Promise<ReplayEntry> {
  const head = new Uint8Array(await data.slice(0, 2).arrayBuffer());
  const gzipped = head[0] === 0x1f && head[1] === 0x8b;
  if (gzipped && typeof DecompressionStream === 'undefined') throw new Error('This browser is too old to open replay files. Update it, or use another browser.');
  if (!gzipped && data.size > MAX_TEXT) throw new Error(NOT_A_REPLAY);
  let f: Partial<ReplayFile>;
  try {
    const plain = gzipped ? await through(data, new DecompressionStream('gzip'), MAX_TEXT) : data;
    f = JSON.parse(await plain.text()) as Partial<ReplayFile>;
  } catch (e) {
    throw e instanceof Error && /too large/.test(e.message) ? e : new Error(NOT_A_REPLAY);
  }
  if (!isObj(f) || f.kind !== KIND) throw new Error(NOT_A_REPLAY);
  if (typeof f.version !== 'number' || f.version > VERSION) throw new Error('This replay was saved by a newer version of Commandery. Reload the page and try again.');
  if (!Array.isArray(f.steps) || !f.steps.length || f.steps.length > MAX_FRAMES) throw new Error(NOT_A_REPLAY);
  let frames: GameView[];
  try {
    frames = unpackSteps(null, f.steps);
  } catch {
    throw new Error(NOT_A_REPLAY);
  }
  if (!frames.every(looksLikeView)) throw new Error(NOT_A_REPLAY);
  return { frames, steps: f.steps, chunks: 1, total: 1, result: f.result, notes: f.notes };
}

/** commandery-2026-12-24-turn-9-Krenko-vs-Atraxa.cmdreplay, with -hands-hidden for a copy to share */
export function replayFileName(entry: ReplayEntry, handsHidden = false, at = new Date()): string {
  const last = entry.frames.at(-1)!;
  const day = `${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, '0')}-${String(at.getDate()).padStart(2, '0')}`;
  const who = last.players.map((p) => (p.commanders[0]?.name ?? p.name).split(/,| \/\/ /)[0]!.replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '')).filter(Boolean);
  return `commandery-${day}-turn-${last.turn}-${who.join('-vs-').slice(0, 90)}${handsHidden ? '-hands-hidden' : ''}${REPLAY_EXT}`;
}
