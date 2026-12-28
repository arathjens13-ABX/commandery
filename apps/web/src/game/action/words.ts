// What the looks say about a fight, a spell or a trigger.
import type { CardView } from '@commandery/shared';
import { whyText, type FightResult } from '../scenes';
import { bare } from '../stackGroups';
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
export const removed = (b: Parameters<Look['removal']>[1]) => whyText({ verb: b.verb, by: bare(b.spell.name) });
export const did = (b: Parameters<Look['step']>[1]) => (b.step.dealt && Object.keys(b.step.dealt).length ? b.step.says : b.step.n > 1 ? `${b.step.done} of ${b.step.n}` : 'Triggers');
