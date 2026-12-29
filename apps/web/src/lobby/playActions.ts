import { FORMATS, type BotLevel, type DeckList, type FormatId, type GameVariant, type TableSummary } from '@commandery/shared';
import { conn } from '../net/socket';
import { useToasts } from '../net/stores';
import { botLevel } from './botLevel';

export const LOBBY_DECK_KEY = 'commandery.lobbyDeck';

const fail = (e: unknown): false => {
  useToasts.getState().push(String((e as Error)?.message ?? e), 'error');
  return false;
};

/** A bot seat of an earlier game */
export interface BotSeat {
  preconId?: string;
  level?: BotLevel;
}

export async function playVsBots(deck: DeckList | null, bots: number | BotSeat[] = 3, title = 'Practice game', variant?: GameVariant, format: FormatId = deck?.format ?? 'commander'): Promise<boolean> {
  const seats: BotSeat[] = typeof bots === 'number' ? Array.from({ length: Math.min(bots, FORMATS[format].maxPlayers - 1) }, () => ({})) : bots;
  try {
    const created = await conn.request<{ t: 'table'; table: TableSummary }>({ t: 'createTable', format, title, maxPlayers: seats.length + 1, bracket: null, rated: false, ...(deck ? { deck } : { randomDecks: true }), practice: true, ...(variant ? { variant } : {}) });
    const id = created.table.id;
    for (const s of seats) {
      const add = (preconId?: string) => conn.request({ t: 'addBot', tableId: id, level: s.level ?? botLevel(), ...(preconId ? { preconId } : {}) });
      await (s.preconId ? add(s.preconId).catch(() => add()) : add());
    }
    await conn.request({ t: 'ready', tableId: id, ready: true });
    await conn.request({ t: 'startTable', tableId: id });
    return true;
  } catch (e) {
    return fail(e);
  }
}

/** Guided first game */
export async function playGuided(): Promise<boolean> {
  try {
    await conn.request({ t: 'guidedGame' });
    return true;
  } catch (e) {
    return fail(e);
  }
}

export async function fillWithBots(table: TableSummary, readyHost = true): Promise<boolean> {
  try {
    for (let i = table.players.length; i < table.maxPlayers; i++) await conn.request({ t: 'addBot', tableId: table.id, level: botLevel() });
    if (readyHost) await conn.request({ t: 'ready', tableId: table.id, ready: true });
    return true;
  } catch (e) {
    return fail(e);
  }
}

export async function joinQueue(deck: DeckList, podSize = FORMATS[deck.format].maxPlayers, bracket: 1 | 2 | 3 | 4 | 5 | null = null): Promise<boolean> {
  try {
    await conn.request({ t: 'queue', format: deck.format, podSize, bracket, deck });
    return true;
  } catch (e) {
    return fail(e);
  }
}

export async function openTable(deck: DeckList, title?: string, unlisted = false): Promise<boolean> {
  try {
    await conn.request({ t: 'createTable', format: deck.format, title, maxPlayers: FORMATS[deck.format].maxPlayers, bracket: null, rated: false, deck, unlisted });
    return true;
  } catch (e) {
    return fail(e);
  }
}

export function queueExplain(elapsedSec: number, bracket: number | null, widenSec = 60): string {
  if (bracket === null) return 'Any bracket: you will be matched with the first players who fit your pod size.';
  if (elapsedSec >= widenSec) return `Widened: matching bracket ${Math.max(1, bracket - 1)}-${Math.min(5, bracket + 1)} now.`;
  return `Matching bracket ${bracket} first. After ${widenSec}s the search widens to neighbouring brackets (${Math.max(1, bracket - 1)}-${Math.min(5, bracket + 1)}). ${widenSec - elapsedSec}s to go.`;
}

export const VARIANT_INFO: Record<GameVariant, { name: string; blurb: string }> = {
  planechase: { name: 'Planechase', blurb: 'A shared plane changes the rules. On your turn, roll the planar die for chaos or to planeswalk.' },
  archenemy: { name: 'Archenemy', blurb: 'The host is the archenemy: 60 life, first turn, and a scheme each turn. Everyone else wins together.' },
};
