// Getting hold of replays: from the server, into a file, and back out of one.
import { readReplay, replayFileName, writeReplay } from '../lib/replayFile';
import { saveFile } from '../lib/util';
import { conn, RequestError } from './socket';
import { putReplay, replayKey, useReplays, useSession, type ReplayEntry } from './stores';

/** Where a replay opened from a file is kept (and its address: /replay/file). */
export const FILE_REPLAY = 'file';
/** A long game takes the server a while to rebuild. */
const REBUILD_MS = 120_000;

const complete = (id: string): ReplayEntry | null => {
  const r = useReplays.getState().replays[id];
  return r && r.chunks >= r.total ? r : null;
};

const loading = new Map<string, Promise<ReplayEntry>>();

/** The whole replay of a finished game. Asks the server only when it is not in memory; waits out its "one at a time" limit. */
export function loadReplay(gameId: string, hideHands = false): Promise<ReplayEntry> {
  const key = replayKey(gameId, hideHands);
  const have = complete(key);
  if (have) return Promise.resolve(have);
  const running = loading.get(key);
  if (running) return running;
  const p = fetchReplay(gameId, hideHands).finally(() => loading.delete(key));
  loading.set(key, p);
  return p;
}

async function fetchReplay(gameId: string, hideHands: boolean): Promise<ReplayEntry> {
  const giveUp = Date.now() + REBUILD_MS;
  for (;;) {
    try {
      await conn.request({ t: 'getReplay', gameId, ...(hideHands ? { hideHands } : {}) }, REBUILD_MS);
      break;
    } catch (e) {
      const wait = e instanceof RequestError && e.code === 'rate_limited' ? e.retryAfterMs : undefined;
      if (wait === undefined || Date.now() + wait > giveUp) throw e;
      await new Promise((r) => setTimeout(r, wait + 100));
    }
  }
  // the first part has arrived; the rest follows on its own
  return new Promise((resolve, reject) => {
    const done = (fn: () => void) => {
      clearTimeout(timer);
      offReplays();
      offSession();
      fn();
    };
    const check = () => {
      const r = complete(replayKey(gameId, hideHands));
      if (r) done(() => resolve(r));
    };
    const timer = setTimeout(() => done(() => reject(new Error('The replay did not arrive completely. Try again.'))), REBUILD_MS);
    const offReplays = useReplays.subscribe(check);
    const offSession = useSession.subscribe((s) => {
      if (s.conn !== 'open') done(() => reject(new Error('connection lost')));
    });
    check();
  });
}

export async function downloadReplay(id: string, hideHands = false): Promise<void> {
  const entry = await loadReplay(id, hideHands);
  saveFile(await writeReplay(entry), replayFileName(entry, hideHands));
}

/** Reads a replay file and keeps it for the /replay/file page. */
export async function openReplayFile(file: Blob): Promise<void> {
  putReplay(FILE_REPLAY, await readReplay(file));
}
