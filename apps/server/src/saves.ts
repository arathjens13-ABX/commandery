// Decks and settings saved to an account. The browser keeps its own copy and works without us; this is the shared copy its
// devices meet at. Every item carries the time of its last edit and the newest edit wins, item by item.
import { SAVE_ITEM_MAX, SAVE_KEY_RE, type SaveItem } from '@commandery/shared';
import type { Db, SaveRow } from './db.js';

/** Per account. A deck is about 5 KB. */
export const SAVE_LIMITS = { items: 1000, bytes: 4 * 1024 * 1024, deleted: 1000 };
/** A device whose clock runs ahead must not win every later edit. */
const MAX_AHEAD_MS = 60_000;
const PAGE_ITEMS = 200;
const PAGE_BYTES = 512 * 1024;

export interface SyncResult { rev: number; items: SaveItem[]; more: boolean; rejected: { key: string; message: string }[]; reset: boolean }

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** The change as it will be stored, or why it is refused. Only shape and size: the items go back to their owner alone, and a deck is fully checked when it is played. */
function readChange(raw: unknown): { key: string; at: number; data: string | null } | string {
  if (!isObj(raw) || typeof raw.key !== 'string' || !SAVE_KEY_RE.test(raw.key)) return 'Unknown item.';
  if (typeof raw.at !== 'number' || !Number.isSafeInteger(raw.at) || raw.at < 0) return 'Bad edit time.';
  if (raw.data === null) return { key: raw.key, at: raw.at, data: null };
  if (raw.data === undefined) return 'No data.';
  if (raw.key.startsWith('deck:') && !(isObj(raw.data) && typeof raw.data.name === 'string' && Array.isArray(raw.data.commanders) && Array.isArray(raw.data.cards))) return 'Not a deck.';
  const data = JSON.stringify(raw.data);
  if (Buffer.byteLength(data) > SAVE_ITEM_MAX) return 'Too large to save to your account.';
  return { key: raw.key, at: raw.at, data };
}

export function syncSaves(db: Db, userId: string, since: number, changes: unknown[], now = Date.now()): SyncResult {
  return db.tx(() => {
    const totals = db.saveTotals(userId);
    // The client has seen more than we have: this database was restored from a backup.
    const reset = since > totals.rev;
    const from = reset ? 0 : since;
    const rejected: SyncResult['rejected'] = [];
    const accepted = new Set<string>();
    const newer = new Map<string, SaveRow>();
    let { rev, items, bytes, deleted } = totals;
    for (const raw of changes) {
      const c = readChange(raw);
      if (typeof c === 'string') {
        rejected.push({ key: isObj(raw) && typeof raw.key === 'string' ? raw.key.slice(0, 60) : '', message: c });
        continue;
      }
      const at = Math.min(c.at, now + MAX_AHEAD_MS);
      const cur = db.save(userId, c.key);
      if (cur && at <= cur.at) {
        newer.set(c.key, cur);
        continue;
      }
      const had = cur?.data?.length ?? 0;
      const size = c.data?.length ?? 0;
      if (size > had && (bytes + size - had > SAVE_LIMITS.bytes || (!cur?.data && items >= SAVE_LIMITS.items))) {
        rejected.push({ key: c.key, message: 'Your account is full. Delete some decks to make room.' });
        continue;
      }
      items += Number(c.data !== null) - Number(!!cur && cur.data !== null);
      deleted += Number(c.data === null) - Number(!!cur && cur.data === null);
      bytes += size - had;
      db.putSave(userId, { key: c.key, at, data: c.data, rev: ++rev });
      accepted.add(c.key);
    }
    if (deleted > SAVE_LIMITS.deleted) db.dropOldDeletions(userId, deleted - SAVE_LIMITS.deleted);

    const page: SaveRow[] = [];
    let size = 0;
    let more = false;
    for (const row of db.savesAfter(userId, from, PAGE_ITEMS + 1)) {
      if (page.length === PAGE_ITEMS || (page.length && size + (row.data?.length ?? 0) > PAGE_BYTES)) {
        more = true;
        break;
      }
      page.push(row);
      size += row.data?.length ?? 0;
    }
    const send = new Map([...newer, ...page.filter((r) => !accepted.has(r.key)).map((r) => [r.key, r] as const)]);
    return {
      rev: more ? page.at(-1)!.rev : rev, more, rejected, reset,
      items: [...send.values()].map((r) => ({ key: r.key, at: r.at, data: r.data === null ? null : (JSON.parse(r.data) as unknown) })),
    };
  });
}
