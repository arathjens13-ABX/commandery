import type { ChatLine } from '../src/net/stores';
/** Table talk scripted over each recorded game: [recorded frame, speaker, text]. */
export const TALK: Record<string, [number, string, string][]> = {
  '4p': [
    [20, 'Morgan', 'so who has a board wipe'], [21, 'Riley', 'dont look at me'], [22, 'Sam', 'one sec, reading my hand'], [23, 'Sam', '[[Promise of Loyalty]]. Everyone keeps one creature'],
    [24, 'Riley', 'noooo'], [25, 'Morgan', 'I was just about to swing with everything I have on the table, this is honestly the worst possible time for this'], [26, 'Sam', 'sorry not sorry'],
    [28, 'Riley', 'oh wait, all my slumlord triggers'], [31, 'Avery', 'everyone loses 1 from my archer too'], [40, 'Morgan', 'and seven counters on [[Black Market]]'], [47, 'Sam', 'I regret this'], [59, 'Riley', 'five rats, thank you Sam'],
  ],
  '3p': [
    [25, 'Riley', '[[All That Glitters]] on the scavenger'], [27, 'Morgan', 'how big is that now?'], [28, 'Riley', 'big enough'], [32, 'Riley', 'splitting attacks between you two'], [33, 'Avery', 'hang on, what are all these triggers'],
    [36, 'Riley', 'dogmeat, preston, then veronica'], [43, 'Morgan', 'Serra blocks Preston'], [44, 'Riley', 'did not think that through'], [51, 'Morgan', 'your turn Avery'],
  ],
  '2p': [
    [5, 'Morgan', 'this one is going to hurt'], [8, 'Avery', 'my commander, come on'], [12, 'Morgan', 'attacking with everything'], [15, 'Avery', 'four life. cool cool cool'],
    [24, 'Morgan', 'upkeep stuff'], [29, 'Morgan', '[[Baral\'s Expertise]]'], [32, 'Avery', 'wait how many triggers is that'], [33, 'Morgan', 'two drakes, two pumps, two from guttersnipe'], [41, 'Avery', 'ouch'],
  ],
};
export function talkUpTo(scene: string, src: number): (ChatLine & { src: number })[] {
  return (TALK[scene] ?? []).filter(([f]) => f <= src).map(([f, from, text]) => ({ from, text, src: f, ts: 1_770_000_000_000 + f * 4000 }));
}
