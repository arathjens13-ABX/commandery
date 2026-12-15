// Network actions shared by the lobby and the deck page: one-click "Play vs 3 bots", queue, open table.
import type { DeckList, GameVariant, TableSummary } from '@commandery/shared';
import { conn } from '../net/socket';
import { useToasts } from '../net/stores';
import { getItem, setItem } from '../lib/storage';

export const LOBBY_DECK_KEY = 'commandery.lobbyDeck';

/** "Allow banned cards" house rule (temporary): remembered so every bot game button uses it. */
const ALLOW_BANNED_KEY = 'commandery.allowBanned';
export const getAllowBanned = (): boolean => getItem(ALLOW_BANNED_KEY) === '1';
export const saveAllowBanned = (on: boolean): void => setItem(ALLOW_BANNED_KEY, on ? '1' : '0');

const fail = (e: unknown): false => {
  useToasts.getState().push(String((e as Error)?.message ?? e), 'error');
  return false;
};

/** Create an unrated table, fill it with bots, ready up and start. The game view opens through the usual gameStart handling. */
export async function playVsBots(deck: DeckList, bots = 3, title = 'Practice game', variant?: GameVariant, allowBanned = getAllowBanned()): Promise<boolean> {
  try {
    const created = await conn.request<{ t: 'table'; table: TableSummary }>({ t: 'createTable', format: 'commander', title, maxPlayers: bots + 1, bracket: null, rated: false, deck, practice: true, ...(variant ? { variant } : {}), ...(allowBanned ? { allowBanned } : {}) });
    const id = created.table.id;
    for (let i = 0; i < bots; i++) await conn.request({ t: 'addBot', tableId: id });
    await conn.request({ t: 'ready', tableId: id, ready: true });
    await conn.request({ t: 'startTable', tableId: id });
    return true;
  } catch (e) {
    return fail(e);
  }
}

/** Fill every open seat of a table with bots, then ready the host. Returns false on error. */
export async function fillWithBots(table: TableSummary, readyHost = true): Promise<boolean> {
  try {
    for (let i = table.players.length; i < table.maxPlayers; i++) await conn.request({ t: 'addBot', tableId: table.id });
    if (readyHost) await conn.request({ t: 'ready', tableId: table.id, ready: true });
    return true;
  } catch (e) {
    return fail(e);
  }
}

export async function joinQueue(deck: DeckList, podSize = 4, bracket: 1 | 2 | 3 | 4 | 5 | null = null): Promise<boolean> {
  try {
    await conn.request({ t: 'queue', format: 'commander', podSize, bracket, deck });
    return true;
  } catch (e) {
    return fail(e);
  }
}

export async function openTable(deck: DeckList, title?: string, unlisted = false): Promise<boolean> {
  try {
    await conn.request({ t: 'createTable', format: 'commander', title, maxPlayers: 4, bracket: null, rated: false, deck, unlisted });
    return true;
  } catch (e) {
    return fail(e);
  }
}

/** Make a saved deck the lobby's deck (from the Decks page "Play this deck"). */
export function rememberLobbyDeck(id: string): void {
  setItem(LOBBY_DECK_KEY, id);
  setItem('commandery.lobbyPickKind', 'saved');
}

/** "What happens at 60 s" copy for the queue panel (kept in one place so the lobby and tests agree). */
export function queueExplain(elapsedSec: number, bracket: number | null, widenSec = 60): string {
  if (bracket === null) return 'Any bracket: you will be matched with the first players who fit your pod size.';
  if (elapsedSec >= widenSec) return `Widened: matching bracket ${Math.max(1, bracket - 1)}-${Math.min(5, bracket + 1)} now.`;
  return `Matching bracket ${bracket} first. After ${widenSec}s the search widens to neighbouring brackets (${Math.max(1, bracket - 1)}-${Math.min(5, bracket + 1)}). ${widenSec - elapsedSec}s to go.`;
}

/** Variant names and one-line rules for chips, tags and the host form. */
export const VARIANT_INFO: Record<GameVariant, { name: string; blurb: string }> = {
  planechase: { name: 'Planechase', blurb: 'A shared plane changes the rules. On your turn, roll the planar die for chaos or to planeswalk.' },
  archenemy: { name: 'Archenemy', blurb: 'The host is the archenemy: 60 life, first turn, and a scheme each turn. Everyone else wins together.' },
};
