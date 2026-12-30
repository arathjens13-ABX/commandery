import type { CardView, Decision, GameView, ManualOp, ZoneName } from '@commandery/shared';

import { fullWhy } from './playWhy';

export type DropPlan =
  | { kind: 'none' }
  | { kind: 'action'; actionId: string }
  | { kind: 'click' }
  | { kind: 'refuse'; why: string }
  | { kind: 'manual'; op: ManualOp; confirm?: { title: string; body: string } };

const ZONE_WORD: Partial<Record<ZoneName, string>> = {
  battlefield: 'the battlefield',
  graveyard: 'your graveyard',
  exile: 'exile',
  library: 'the top of your library',
  hand: 'your hand',
};

export interface DropInput {
  view?: GameView;
  obj: CardView | undefined;
  to: ZoneName;
  decision: Decision | null | undefined;
  readOnly: boolean;
  menuOpen: boolean;
}

export const castFromCommand = (o: CardView): boolean => o.zone === 'command' && (o.isCommander || !!o.types?.some((t) => t === 'instant' || t === 'sorcery'));

export function planDrop({ view, obj: o, to, decision: d, readOnly, menuOpen }: DropInput): DropPlan {
  if (!o || readOnly || o.zone === to) return { kind: 'none' };
  const name = o.name ?? 'This card';
  const resolving = d?.kind === 'manualResolve';
  if ((o.zone === 'hand' || castFromCommand(o)) && to === 'battlefield' && !resolving) {
    if (d?.kind !== 'priority') return { kind: 'refuse', why: `${name} can't be played now: wait until it's your move.` };
    const mine = d.actions.filter((a) => 'card' in a && a.card === o.id);
    const plays = mine.filter((a) => (a.type === 'playLand' || a.type === 'cast') && !('affordable' in a && a.affordable === false));
    if (plays.length === 1) return { kind: 'action', actionId: plays[0]!.id };
    if (mine.length) return menuOpen ? { kind: 'none' } : { kind: 'click' };
    const why = view && fullWhy(view, o);
    if (why) return { kind: 'refuse', why };
    const land = !!o.types?.includes('land');
    return {
      kind: 'refuse',
      why: land
        ? `${name} can't be played now: you get one land per turn, in your main phase with an empty stack.`
        : `${name} can't be cast now: check the timing (main phase and empty stack, unless it has flash) and your mana.`,
    };
  }
  const op: ManualOp = { op: 'move', card: o.id, to, position: to === 'library' ? 'top' : undefined };
  if (resolving) return { kind: 'manual', op };
  return {
    kind: 'manual',
    op,
    confirm: { title: `Move ${name} to ${ZONE_WORD[to] ?? to}?`, body: 'This is a manual table move: no costs are paid and no rules run. Everyone sees it in the log.' },
  };
}
