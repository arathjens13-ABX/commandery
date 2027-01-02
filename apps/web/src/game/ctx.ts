import { createContext, useContext } from 'react';
import type { CardView, GameView, ManualOp, ObjectId, PlayerId } from '@commandery/shared';
import type { CardDisplay } from '../components/CardFrame';
import type { MenuItem } from '../components/Dialogs';
import type { AttackedBy } from './combat';
import type { Interaction } from './interaction';

export interface GameCtxValue {
  report?(card?: import('@commandery/shared').CardReportRef | null): void;
  view: GameView;
  you: PlayerId | null;
  readOnly: boolean;
  finished?: boolean;
  hl: Record<ObjectId, string>;
  playerHl: Record<PlayerId, string>;
  tags: Record<ObjectId, string>;
  /** Paying for attackers or blockers */
  paying?: Interaction['paying'];
  cardOf(o: CardView): CardDisplay;
  /** Art this player chose */
  artOf?(pid: PlayerId): Record<string, string> | undefined;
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
  phone: boolean;
  /** Phone held sideways */
  landscape: boolean;
  rated: boolean | null;
  can(op: import('@commandery/shared').ManualOp['op']): { ok: boolean; why?: string };
  resolving: boolean;
  changed: ReadonlySet<ObjectId>;
  /** Recent life changes per player (brief pop). */
  lifeDelta: Record<PlayerId, number>;
  dmgDelta?: Record<ObjectId, number>;
  /** Defending seats */
  attackedBy: Record<PlayerId, AttackedBy>;
  drawPending?: boolean;
  /** Answer the manual draw prompt. */
  drawNow(): void;
  dropCard(id: ObjectId, to: import('@commandery/shared').ZoneName): void;
  entered?: ReadonlyMap<ObjectId, 'fly' | 'drop' | 'draw' | 'pop'>;
}

export const GameCtx = createContext<GameCtxValue | null>(null);

export function useGame(): GameCtxValue {
  const v = useContext(GameCtx);
  if (!v) throw new Error('GameCtx missing');
  return v;
}

export function useGameMaybe(): GameCtxValue | null {
  return useContext(GameCtx);
}
