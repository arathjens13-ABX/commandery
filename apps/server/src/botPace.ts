// How fast bots play
import { BOT_PACES, type BotPace, type LogEntry, type PlayerId } from '@commandery/shared';

const QUIET = /^Turn \d+:|^The game begins|\btriggers: |\bresolves\b|\bdoes nothing\b|\benters the battlefield\.?$|\bsearches (?:their|your) library|\bshuffles?\b|\bchooses? |\bputs (?:a card|\d+ cards?)\b|\bkeeps(?: after \d+ mulligans?| .*\bhand\b.*)?\.?$|\bmulligans?\b|\bpasses\b/i;

/** Worth a pause on a bot's turn. On a person's turn, only what the bots do. */
export function worthAPause(e: LogEntry, people: ReadonlySet<PlayerId>, botTurn: boolean): boolean {
  if (e.kind !== 'action' && e.kind !== 'game') return false;
  if (e.kind === 'action') return !(e.player && people.has(e.player));
  return botTurn && !QUIET.test(e.text);
}

/** Several people at one table: the slowest wins, and nobody else waits for a button */
export function sharedPace(paces: BotPace[]): BotPace {
  if (!paces.length) return 'normal';
  const slowest = BOT_PACES[Math.max(...paces.map((p) => BOT_PACES.indexOf(p)))]!;
  return slowest === 'step' && paces.length > 1 ? 'relaxed' : slowest;
}
