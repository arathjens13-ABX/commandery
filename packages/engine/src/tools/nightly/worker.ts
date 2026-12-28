// One nightly worker process
import { openSync, writeSync } from 'node:fs';
import { loadDbSync } from '../shared.js';
import type { GameSpec } from './decks.js';
import { playGame } from './play.js';

const db = loadDbSync();
const fd = openSync(process.argv[2], 'w');
let n = 0;
function beat(what: string): void {
  n++;
  const line = `${n} ${what}`.replace(/\n/g, ' ').slice(0, 480);
  writeSync(fd, line.padEnd(500) + '\n', 0);
}
process.on('message', (m: { spec: GameSpec }) => {
  process.send!({ report: playGame(db, m.spec, { beat }) });
});
process.send!({ ready: true });
