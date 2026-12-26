// What dropping a dragged card on a zone does. Kept pure (no React, no sockets) so it can be unit tested:
// GameTable turns the plan into an action, a click, a toast, a confirm dialog or a manual op.
//
// Rules:
// - Hand -> battlefield (and your commander from the command zone) is "play it": the land drop or cast the game offers, never a free move. If the game offers no way
//   to play the card right now (can't pay, wrong timing, land drop used), say so instead of moving it.
// - Anything else (battlefield -> graveyard, hand -> exile, ...) is a manual table move. It needs a confirm, except while
//   you are resolving a manual effect, where moving cards by hand is the point.
import type { CardView, Decision, ManualOp, ZoneName } from '@commandery/shared';

export type DropPlan =
  | { kind: 'none' }
  | { kind: 'action'; actionId: string }
  | { kind: 'click' } // show the card's action menu (or the "can't pay" toast) exactly like a click would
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
  obj: CardView | undefined;
  to: ZoneName;
  decision: Decision | null | undefined;
  readOnly: boolean;
  /** The card's action menu is already open (it is highlighted 'selected'). */
  menuOpen: boolean;
}

/** A card that is cast from the command zone: a commander, or an Oathbreaker's signature spell (the only instants and sorceries there). */
export const castFromCommand = (o: CardView): boolean => o.zone === 'command' && (o.isCommander || !!o.types?.some((t) => t === 'instant' || t === 'sorcery'));

export function planDrop({ obj: o, to, decision: d, readOnly, menuOpen }: DropInput): DropPlan {
  if (!o || readOnly || o.zone === to) return { kind: 'none' };
  const name = o.name ?? 'This card';
  const resolving = d?.kind === 'manualResolve';
  if ((o.zone === 'hand' || castFromCommand(o)) && to === 'battlefield' && !resolving) {
    if (d?.kind !== 'priority') return { kind: 'refuse', why: `${name} can't be played now: wait until it's your move.` };
    const mine = d.actions.filter((a) => 'card' in a && a.card === o.id);
    const plays = mine.filter((a) => (a.type === 'playLand' || a.type === 'cast') && !('affordable' in a && a.affordable === false));
    if (plays.length === 1) return { kind: 'action', actionId: plays[0]!.id };
    if (mine.length) return menuOpen ? { kind: 'none' } : { kind: 'click' };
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
