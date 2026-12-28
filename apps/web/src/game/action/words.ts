// What the looks say about a fight, a spell or a trigger.
import type { CardView, GameView, PlayerId } from '@commandery/shared';
import { whyText, type FightResult } from '../scenes';
import { bare, who } from '../stackGroups';
import { names, type Look } from './set';

export const alive = (f: FightResult) => [f.attacker, ...f.blockers].filter((o) => !f.dead.includes(o.id));
export const deadOf = (f: FightResult) => [f.attacker, ...f.blockers].filter((o) => f.dead.includes(o.id));
export const lives = (o: CardView) => Math.max(1, (o.toughness ?? 1) - o.damage);
export const outcome = (f: FightResult): string => {
  const dead = deadOf(f);
  if (!dead.length) return 'Nobody dies.';
  if (!alive(f).length) return 'Nobody survives.';
  return `${names(dead)} ${dead.length > 1 ? 'die' : 'dies'}.`;
};
/** "You take 7", "Bot 1 takes 7": a player as the one who does it, with the verb to match. */
const FOR_YOU = { takes: 'take', goes: 'go', is: 'are' };
export const doing = (v: GameView, player: PlayerId, verb: keyof typeof FOR_YOU): string => `${who(v, player)} ${player === v.you ? FOR_YOU[verb] : verb}`;
/** The same player in the middle of a sentence. */
export const them = (v: GameView, player: PlayerId): string => (player === v.you ? 'you' : who(v, player));
export const removed = (b: Parameters<Look['removal']>[1]) => whyText({ verb: b.verb, by: bare(b.spell.name) });
export const did = (b: Parameters<Look['step']>[1]) => (b.step.dealt && Object.keys(b.step.dealt).length ? b.step.says : b.step.n > 1 ? `${b.step.done} of ${b.step.n}` : 'Triggers');
