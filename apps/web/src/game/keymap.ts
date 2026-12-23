// Keyboard shortcut map for the table (pure so it can be unit tested).
export type KeyIntent = 'primary' | 'cancel' | 'attackAll' | 'passEnd' | 'passStack' | 'passTurn';

export interface KeyLike {
  key: string;
  ctrlKey?: boolean;
  metaKey?: boolean;
  altKey?: boolean;
}

/**
 * Space / Enter = the primary action of the current panel (pass priority, confirm, auto-pay, keep hand ...).
 * Esc = cancel / deselect. A = attack with everything (attackers panel).
 * F2 = pass until end of turn, F4 = pass until the stack resolves, F6 = pass until my next turn.
 */
export function mapKey(e: KeyLike, kind: string | null, typing = false): KeyIntent | null {
  if (typing || e.ctrlKey || e.metaKey || e.altKey) return null;
  switch (e.key) {
    case ' ':
    case 'Spacebar':
    case 'Enter':
      return 'primary';
    case 'Escape':
      return 'cancel';
    case 'a':
    case 'A':
      return kind === 'declareAttackers' ? 'attackAll' : null;
    case 'F2':
      return 'passEnd';
    case 'F4':
      return 'passStack';
    case 'F6':
      return 'passTurn';
    default:
      return null;
  }
}

export const SHORTCUT_HELP: { keys: string; what: string }[] = [
  { keys: 'Space / Enter', what: 'Primary action (pass, confirm, auto-pay, keep)' },
  { keys: 'Esc', what: 'Cancel / deselect' },
  { keys: 'A', what: 'Attack with everything (declare attackers)' },
  { keys: 'F2', what: 'Pass until end of turn' },
  { keys: 'F4', what: 'Pass until the stack resolves' },
  { keys: 'F6', what: 'Pass until my next turn' },
  { keys: 'D', what: 'Draw a card (answers the draw prompt when you draw your own)' },
  { keys: 'T', what: 'Tap or untap the permanent under the pointer' },
  { keys: 'U', what: 'Untap all your permanents' },
  { keys: 'G / X', what: 'Look through your graveyard / exile' },
  { keys: 'R', what: 'Report the card under the pointer' },
];

/** Horizontal swipe detector for the phone tabs: -1 = next tab (swipe left), 1 = previous, 0 = none. */
export function swipeDir(dx: number, dy: number, min = 60): -1 | 0 | 1 {
  if (Math.abs(dx) < min || Math.abs(dy) > Math.abs(dx) * 0.6) return 0;
  return dx < 0 ? -1 : 1;
}
