// What sits on a player besides their life: counters, the monarch, the Ring and so on, with the explainer for each. Both tables show these.
import type { PlayerView } from '@commandery/shared';
import { counterTerm, type TermId } from '../lib/glossary';
import { counterName } from './readability';

export interface PlayerMark {
  say: string;
  id?: TermId;
  note?: string;
  /** How it stands out: an honor, or something to worry about. */
  tone?: 'gold' | 'warn' | 'bad';
}

export function playerMarks(p: PlayerView): PlayerMark[] {
  const out: PlayerMark[] = [];
  if (p.poison > 0) out.push({ say: `Poison ${p.poison}`, id: counterTerm('poison'), tone: p.poison >= 8 ? 'bad' : 'warn' });
  for (const [k, n] of Object.entries(p.counters)) if (n) out.push({ say: `${counterName(k)} ${n}`, id: counterTerm(k), ...(counterName(k) === 'Rad' ? { tone: 'warn' as const } : {}) });
  if (p.isMonarch) out.push({ say: 'Monarch', id: 'monarch', tone: 'gold' });
  if (p.hasInitiative) out.push({ say: 'Initiative', id: 'initiative', tone: 'gold' });
  if (p.hasCityBlessing) out.push({ say: "City's blessing", id: 'cityBlessing', tone: 'gold' });
  if (p.ringLevel) out.push({ say: `The Ring ${p.ringLevel}`, id: 'ring', note: p.ringLevel >= 4 ? 'This Ring has all four.' : `This Ring has the first ${p.ringLevel === 1 ? 'one' : p.ringLevel} so far.` });
  if (p.speed) out.push({ say: p.speed >= 4 ? 'Max speed' : `Speed ${p.speed}`, id: 'speed' });
  if (p.dungeonsCompleted?.length) out.push({ say: `Dungeons ${p.dungeonsCompleted.length}`, id: 'dungeon', note: `Completed: ${p.dungeonsCompleted.join(', ')}.` });
  return out;
}
