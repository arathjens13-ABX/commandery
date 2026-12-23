// One nightly worker process: gets game specs over IPC, plays them, sends reports back. It writes what it is doing to a
// status file with a synchronous write, so the parent can still read it after a hang has frozen this process.
import { openSync, writeSync } from 'node:fs';
import { loadDbSync } from '../shared.js';
import type { GameSpec } from './decks.js';
import { playGame } from './play.js';

const db = loadDbSync();
const fd = openSync(process.argv[2], 'w');
let last = 0;
let n = 0;
function beat(what: string): void {
  n++;
  // a resolution is always written (that is where hangs happen); the rest at most every 200 ms
  const now = Date.now();
  if (!what.includes('resolving') && now - last < 200) return;
  last = now;
  const line = `${n} ${what}`.replace(/\n/g, ' ').slice(0, 480);
  writeSync(fd, line.padEnd(500) + '\n', 0);
}
process.on('message', (m: { spec: GameSpec }) => {
  process.send!({ report: playGame(db, m.spec, { beat }) });
});
process.send!({ ready: true });
