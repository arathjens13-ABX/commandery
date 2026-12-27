import { createContext, useContext } from 'react';
import type { CardView, GameView, ManualOp, ObjectId, PlayerId } from '@commandery/shared';
import type { CardDisplay } from '../components/CardFrame';
import type { MenuItem } from '../components/Dialogs';
import type { AttackedBy } from './combat';
import type { Interaction } from './interaction';

export interface GameCtxValue {
  /** File a card report; absent where there is no real game to report (fixtures). */
  report?(card?: import('@commandery/shared').CardReportRef | null): void;
  view: GameView;
  you: PlayerId | null;
  readOnly: boolean;
  /** The game is over (server gameOver or finished view): no decisions, no tools. */
  finished?: boolean;
  /** CSS class suffix per object while a decision is active (target / selected / playable / ...). */
  hl: Record<ObjectId, string>;
  playerHl: Record<PlayerId, string>;
  /** Extra per-object overlay text (e.g. chosen attack target, mana option). */
  tags: Record<ObjectId, string>;
  /** Paying for attackers or blockers: where each of them stands. */
  paying?: Interaction['paying'];
  cardOf(o: CardView): CardDisplay;
  onObjectClick(id: ObjectId): void;
  onPlayerClick(id: PlayerId): void;
  objectMenu(o: CardView): MenuItem[];
  playerMenu(pid: PlayerId): MenuItem[];
  openZone(pid: PlayerId, zone: 'graveyard' | 'exile' | 'library' | 'command'): void;
  manualAllowed: boolean;
  manualWhy: string;
  manual(op: ManualOp): void;
  clockFor(pid: PlayerId): { bankMs?: number; running: boolean; remainingMs: number | null; connected?: boolean };
  pickMode: { kind: 'attach'; card: ObjectId } | null;
  /** Phone layout (tabs, bottom sheet). */
  phone: boolean;
  /** Phone held sideways: board left, decision right. */
  landscape: boolean;
  /** true = rated table, false = casual, null = unknown (spectator / replay). */
  rated: boolean | null;
  /** Per-tool availability (rated tables allow only a few tools outside manual resolution). */
  can(op: import('@commandery/shared').ManualOp['op']): { ok: boolean; why?: string };
  /** A manualResolve decision is pending for me. */
  resolving: boolean;
  /** Permanents that changed in the latest view (brief highlight). */
  changed: ReadonlySet<ObjectId>;
  /** Recent life changes per player (brief pop). */
  lifeDelta: Record<PlayerId, number>;
  /** Damage just marked on permanents (floating numbers); empty when animations are off. */
  dmgDelta?: Record<ObjectId, number>;
  /** Defending seats: how many creatures attack them and from where. */
  attackedBy: Record<PlayerId, AttackedBy>;
  /** The game is asking me to draw my card for the turn (manual draw setting). */
  drawPending?: boolean;
  /** Answer the manual draw prompt. */
  drawNow(): void;
  /** A card was dragged onto a zone: play it (hand to battlefield, when playable) or move it with the table tools. */
  dropCard(id: ObjectId, to: import('@commandery/shared').ZoneName): void;
  /** Cards that just arrived: 'fly' (a played card lands), 'drop' (entered from elsewhere), 'draw' (new in hand). */
  entered?: ReadonlyMap<ObjectId, 'fly' | 'drop' | 'draw'>;
}

export const GameCtx = createContext<GameCtxValue | null>(null);

export function useGame(): GameCtxValue {
  const v = useContext(GameCtx);
  if (!v) throw new Error('GameCtx missing');
  return v;
}

/** For components that may render outside a table (menus in tests). */
export function useGameMaybe(): GameCtxValue | null {
  return useContext(GameCtx);
}
