// Keeps this browser's decks and settings in step with the account.
// The browser's own copy stays the one the site reads and writes, so everything works offline and for guests. For a signed-in
// player this file notices what changed (by comparing hashes, so no page has to report its edits), sends it, and puts in what
// other devices changed. Item by item, the newest edit wins. The server's half is apps/server/src/saves.ts.
import { create } from 'zustand';
import { BOT_LEVELS, SAVE_ITEM_MAX, SAVE_KEY_RE, type BotLevel, type SaveItem, type ServerMsg, type UserInfo } from '@commandery/shared';
import { confirmDialog } from '../components/Dialogs';
import { readDeck, sameDeck, uniqueDeckName, type SavedDeck } from '../decks/deckOps';
import { applySavedDecks, deckRemoved, useDecks } from '../decks/deckStore';
import { applySavedSettings, DEVICE_SETTINGS, useSettings, type SettingsData } from '../lib/settings';
import { fromOtherTab, getItem, loadJSON, removeItem, saveJSON, setItem } from '../lib/storage';
import { plural } from '../lib/util';
import { botLevel, setBotLevel, useBotLevelStore } from '../lobby/botLevel';
import { mapPicks, PICK_FIELDS, NO_CHOICE, readFormat, readPick, setDeckChoice, useDeckChoice } from '../lobby/deckChoice';
import { setPins, usePins } from '../lobby/pins';
import { conn, type OutMsg } from '../net/socket';
import { useLobby, useSession, useToasts } from '../net/stores';

const KEY = 'commandery.account.v1';
const HINT_KEY = 'commandery.recoveryHint';
const SAVE_DELAY = 800;
/** A message may be 64 KB. */
const BATCH_BYTES = SAVE_ITEM_MAX;
const BATCH_ITEMS = 100;

/** What this browser knows about one item: when it was last edited, and a hash of it ('' = deleted). */
interface Mark {
  at: number;
  h: string;
  /** The account does not have this edit yet. */
  dirty?: true;
  /** Why the account refused it. */
  bad?: string;
}
/** The account this browser's decks belong to. Stays after the player was signed out, so signing in again picks up where it was. */
interface Link {
  user: string;
  /** Everything up to here has arrived. */
  rev: number;
  /** Server clock minus ours. */
  skew: number;
  /** Still joining: what is in the browser has not been compared with the account yet. */
  fresh?: true;
  items: Record<string, Mark>;
}
type Synced = Extract<ServerMsg, { t: 'synced' }>;

/** off: guest. waiting: there are edits the account does not have, and it cannot be reached right now. */
export const useSync = create<{ state: 'off' | 'saving' | 'saved' | 'waiting'; /** Why some items could not be saved. */ problem: string | null }>(() => ({ state: 'off', problem: null }));

/** Replaced in tests. */
export const link = { request: (m: OutMsg): Promise<ServerMsg> => conn.request(m) };

// Always read from storage: the tabs of a browser share it.
const load = (): Link | null => {
  const l = loadJSON<Link | null>(KEY, null);
  return l && typeof l.user === 'string' && l.items && typeof l.items === 'object' ? l : null;
};
const store = (l: Link) => saveJSON(KEY, l);

// -------------------------------------------------------------- the items ----
interface Item {
  data: unknown;
  h: string;
  /** Last edit as far as the item itself knows. */
  at: number;
}

/** cyrb53: small, fast, and good enough to tell two versions of a deck apart. */
function hash(s: string): string {
  let a = 0xdeadbeef;
  let b = 0x41c6ce57;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    a = Math.imul(a ^ c, 2654435761);
    b = Math.imul(b ^ c, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
}

const deckHashes = new WeakMap<SavedDeck, string>();
/** Leaves out the validation result and the edit time: neither is an edit. */
function deckHash(d: SavedDeck): string {
  let h = deckHashes.get(d);
  if (!h) deckHashes.set(d, (h = hash(JSON.stringify([d.name, d.format, d.commanders, d.cards, d.categories, d.folder, d.source, d.skipped, d.companion]))));
  return h;
}

const isDeck = (key: string) => key.startsWith('deck:');

function snapshot(): Map<string, Item> {
  const out = new Map<string, Item>();
  for (const d of useDecks.getState().decks) {
    const { id, ...data } = d;
    out.set(`deck:${id}`, { data, h: deckHash(d), at: d.updatedAt || 1 });
  }
  // `at` 1: older than any real edit, so a value nobody chose never replaces one somebody did
  const put = (key: string, data: unknown) => out.set(key, { data, h: hash(JSON.stringify(data)), at: 1 });
  const { set: _set, ...settings } = useSettings.getState();
  for (const [k, v] of Object.entries(settings)) if (!DEVICE_SETTINGS.includes(k as keyof SettingsData)) put(`set:${k}`, v);
  put('pins', usePins.getState().pins);
  const { kind, savedId, preconId, format, duel, ...others } = useDeckChoice.getState();
  // the other formats only once they are used, so nothing looks edited for everyone else
  put('choice', { kind, savedId, preconId, ...(format !== 'commander' || duel.kind ? { format, duel } : {}), ...Object.fromEntries(Object.entries(others).filter(([, p]) => p.kind)) });
  put('bots', botLevel());
  return out;
}

// ------------------------------------------------------ noticing local edits ----
/** True while items from the account are being put in. */
let applying = false;

/** Our time in the server's terms, and always after the version being edited, so a slow clock cannot lose edits. */
const stamp = (l: Link, prev?: Mark): number => Math.max(Date.now() + l.skew, (prev?.at ?? 0) + 1);

/** Compares everything with its mark. Returns whether anything is new. */
function mark(l: Link, snap = snapshot()): boolean {
  let changed = false;
  for (const [key, it] of snap) {
    const m = l.items[key];
    if (m?.h === it.h) continue;
    l.items[key] = { at: m ? stamp(l, m) : isDeck(key) && !l.fresh ? stamp(l) : it.at, h: it.h, dirty: true };
    changed = true;
  }
  for (const [key, m] of Object.entries(l.items)) {
    if (!isDeck(key) || !m.h || snap.has(key)) continue;
    // Gone, but nobody deleted it (that goes through deckRemoved): the browser lost it. Fetch it again.
    delete l.items[key];
    l.rev = 0;
    pull = true;
    changed = true;
  }
  return changed;
}

function retryRefused(l: Link): void {
  for (const m of Object.values(l.items)) if (m.bad) [m.dirty, m.bad] = [true, undefined];
}

function touch(): void {
  if (applying) return;
  if (fromOtherTab()) return schedule(SAVE_DELAY); // that tab has marked it
  const l = load();
  if (!l || !mark(l)) return;
  store(l);
  schedule(SAVE_DELAY);
}

function onDeckRemoved(id: string): void {
  const l = load();
  if (!l) return;
  const key = `deck:${id}`;
  l.items[key] = { at: stamp(l, l.items[key]), h: '', dirty: true };
  retryRefused(l); // there may be room now
  store(l);
  schedule(SAVE_DELAY);
}

// ------------------------------------------------------------- talking ----
let timer: ReturnType<typeof setTimeout> | undefined;
let running: Promise<void> | null = null;
let again = false;
/** Ask the account for news, even with nothing to send. */
let pull = false;
let failures = 0;

const reachable = (l: Link | null): l is Link => {
  const s = useSession.getState();
  return !!l && s.conn === 'open' && !!s.user?.registered && s.user.id === l.user;
};
const unsaved = (l: Link | null) => !!l && (!!l.fresh || Object.values(l.items).some((m) => m.dirty));

function show(): void {
  const l = load();
  if (!l || !useSession.getState().user?.registered) return useSync.setState({ state: 'off', problem: null });
  const problem = Object.values(l.items).find((m) => m.bad)?.bad ?? null;
  useSync.setState({ state: !unsaved(l) ? 'saved' : reachable(l) && !failures ? 'saving' : 'waiting', problem });
}

function schedule(ms: number): void {
  clearTimeout(timer);
  timer = setTimeout(() => void syncNow(), ms);
  show();
}

export function syncNow(): Promise<void> {
  clearTimeout(timer);
  again = true;
  return (running ??= talk().finally(() => {
    running = null;
    show();
  }));
}

async function talk(): Promise<void> {
  while (again) {
    again = false;
    for (;;) {
      const l = load();
      if (!reachable(l)) return;
      const changes = l.fresh ? [] : nextBatch(l);
      if (!changes.length && !pull && !l.fresh) break;
      pull = false;
      let res: Synced;
      try {
        res = (await link.request({ t: 'sync', since: l.rev, changes })) as Synced;
      } catch (e) {
        pull = true;
        failures++;
        // offline: the next welcome starts over
        if (useSession.getState().conn === 'open') timer = setTimeout(() => void syncNow(), Math.max((e as { retryAfterMs?: number }).retryAfterMs ?? 0, Math.min(60_000, 2000 * 2 ** failures)));
        return;
      }
      failures = 0;
      const now = load(); // edits go on while we wait
      if (now?.user !== l.user || useSession.getState().user?.id !== l.user) return;
      receive(now, changes, res);
    }
  }
}

function nextBatch(l: Link): SaveItem[] {
  const snap = snapshot();
  const out: SaveItem[] = [];
  let bytes = 0;
  let refused = false;
  for (const [key, m] of Object.entries(l.items)) {
    if (!m.dirty) continue;
    const it = snap.get(key);
    if (m.h && !it) continue;
    const item = { key, at: m.at, data: m.h ? it!.data : null };
    const size = new TextEncoder().encode(JSON.stringify(item.data)).length;
    if (size > SAVE_ITEM_MAX) {
      l.items[key] = { at: m.at, h: m.h, bad: isDeck(key) ? `“${(item.data as SavedDeck).name}” is too large to save to your account.` : 'Some settings are too large to save to your account.' };
      refused = true;
      continue;
    }
    if (out.length && (bytes + size > BATCH_BYTES || out.length >= BATCH_ITEMS)) break;
    out.push(item);
    bytes += size;
  }
  if (refused) store(l);
  return out;
}

function receive(l: Link, sent: SaveItem[], res: Synced): void {
  l.skew = res.now - Date.now();
  const refused = new Map((res.rejected ?? []).map((r) => [r.key, r.message]));
  const incoming = new Map(res.items.filter((i) => SAVE_KEY_RE.test(i.key)).map((i) => [i.key, i]));
  if (res.reset) for (const m of Object.values(l.items)) if (!m.bad) m.dirty = true;
  for (const s of sent) {
    const m = l.items[s.key];
    if (!m || m.at !== s.at || incoming.has(s.key)) continue; // edited again meanwhile, or the account has a newer one
    delete m.dirty;
    if (refused.has(s.key)) m.bad = refused.get(s.key);
  }
  for (const [key, i] of incoming) {
    const m = l.items[key];
    if (m?.dirty && m.at > i.at) incoming.delete(key); // ours is newer and on its way
  }
  l.rev = res.rev;
  if (res.more) pull = true;
  putIn(l, incoming);
  if (l.fresh && !res.more) {
    const mine = useDecks.getState().decks.filter((d) => l.items[`deck:${d.id}`]?.dirty);
    delete l.fresh;
    const names = useDecks.getState().decks.filter((d) => !mine.includes(d)).map((d) => d.name);
    const clash = mine.filter((d) => names.some((n) => n.toLowerCase() === d.name.toLowerCase())).map((d) => ({ ...d, name: uniqueDeckName([...names, ...mine.map((x) => x.name)], d.name) }));
    if (clash.length) {
      quietly(() => applySavedDecks(clash, new Set()));
      mark(l);
    }
    if (mine.length) useToasts.getState().push(`${plural(mine.length, 'deck')} from this browser ${mine.length === 1 ? 'is' : 'are'} now saved to your account.`, 'good');
  }
  store(l);
}

function quietly(f: () => void): void {
  applying = true;
  try {
    f();
  } finally {
    applying = false;
  }
}

const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);

/** Puts items from the account into the browser and marks them as known. */
function putIn(l: Link, incoming: Map<string, SaveItem>): void {
  let union = false;
  quietly(() => {
    const decks: SavedDeck[] = [];
    const drop = new Set<string>();
    const local = useDecks.getState().decks;
    for (const [key, { data }] of incoming) {
      if (!isDeck(key)) continue;
      const id = key.slice(5);
      const d = data === null ? null : readDeck(data, id);
      if (!d) {
        if (data === null) drop.add(id);
        continue;
      }
      decks.push(d);
      if (!l.fresh || local.some((x) => x.id === id)) continue;
      // The same deck was saved on both devices before they shared an account: keep one.
      const twin = local.find((x) => !drop.has(x.id) && !incoming.has(`deck:${x.id}`) && l.items[`deck:${x.id}`]?.dirty && x.name.toLowerCase() === d.name.toLowerCase() && sameDeck(x, d));
      if (!twin) continue;
      drop.add(twin.id);
      delete l.items[`deck:${twin.id}`];
      setPins([...new Set(usePins.getState().pins.map((p) => (p === `saved:${twin.id}` ? `saved:${id}` : p)))]);
      const c = useDeckChoice.getState();
      if (c.savedId === twin.id || PICK_FIELDS.some((k) => c[k].savedId === twin.id)) setDeckChoice(mapPicks(c, (p) => (p.savedId === twin.id ? { ...p, savedId: id } : p)));
    }
    if (decks.length || drop.size) applySavedDecks(decks, drop);

    const settings = Object.fromEntries([...incoming].filter(([k]) => k.startsWith('set:') && !DEVICE_SETTINGS.includes(k.slice(4) as keyof SettingsData)).map(([k, i]) => [k.slice(4), i.data]));
    if (Object.keys(settings).length) applySavedSettings(settings);

    const pins = incoming.get('pins');
    if (pins) {
      const theirs = strings(pins.data);
      const all = l.fresh ? [...new Set([...theirs, ...usePins.getState().pins])] : theirs;
      union = all.length > theirs.length;
      setPins(all);
    }
    const c = incoming.get('choice')?.data as { format?: unknown; duel?: unknown; brawl?: unknown; oathbreaker?: unknown } | null | undefined;
    if (c) setDeckChoice({ ...readPick(c), format: readFormat(c.format), duel: readPick(c.duel), brawl: readPick(c.brawl), oathbreaker: readPick(c.oathbreaker) });
    const level = incoming.get('bots')?.data as BotLevel | undefined;
    if (level && BOT_LEVELS.includes(level)) setBotLevel(level);
  });
  const snap = snapshot();
  for (const [key, i] of incoming) l.items[key] = { at: i.at, h: snap.get(key)?.h ?? '' };
  if (union) l.items.pins!.h = '-'; // not what the account has: mark() sees an edit
  mark(l, snap);
}

// ------------------------------------------------- signing in and out ----
/** Registering: the decks in the browser go to the new account, whoever they belonged to. */
let registering = false;
/** Leaving on purpose: no "you were signed out". */
let leaving = false;
let toldSignedOut = false;

function onWelcome(user: UserInfo): void {
  let l = load();
  if (!user.registered) {
    if (l && !leaving && !toldSignedOut) {
      toldSignedOut = true;
      useToasts.getState().push('You are signed out. Sign in again to keep saving your decks to your account.', 'info', { label: 'Sign in', run: () => useSignIn.setState({ open: true }) });
    }
    return show();
  }
  toldSignedOut = false;
  failures = 0;
  if (l && l.user !== user.id) {
    if (!registering) {
      // Another player's decks: they are safe in that account. Edits that never reached it stay, rather than being lost.
      const safe = new Set(Object.entries(l.items).filter(([k, m]) => isDeck(k) && !m.dirty && !m.bad).map(([k]) => k.slice(5)));
      quietly(() => {
        applySavedDecks([], safe);
        setPins([]);
        setDeckChoice(NO_CHOICE);
      });
    }
    l = null;
  }
  if (!useSession.getState().hasRecoveryCode && getItem(HINT_KEY) !== user.id) {
    setItem(HINT_KEY, user.id);
    useToasts.getState().push('Your account has no recovery code yet. Make one in Settings, so a forgotten password can be reset.');
  }
  l ??= { user: user.id, rev: 0, skew: 0, fresh: true, items: {} };
  pull = true;
  retryRefused(l);
  mark(l);
  store(l);
  void syncNow();
  show();
}

/** The window for signing in, opened from anywhere. */
export const useSignIn = create<{ open: boolean }>(() => ({ open: false }));

export async function register(name: string, password: string): Promise<void> {
  registering = true;
  try {
    await conn.request({ t: 'register', name, password });
  } finally {
    registering = false;
  }
}

/** Runs a request that turns this connection into a new guest, then empties the browser of what belongs to the account. */
async function leave(msg: OutMsg, keepDecks: boolean): Promise<void> {
  leaving = true;
  try {
    await link.request(msg);
    removeItem(KEY);
    if (!keepDecks)
      quietly(() => {
        applySavedDecks([], new Set(useDecks.getState().decks.map((d) => d.id)));
        setPins([]);
        setDeckChoice(NO_CHOICE);
      });
    useLobby.setState({ pms: {}, unreadPm: {} });
  } finally {
    leaving = false;
    show();
  }
}

export async function signOut(): Promise<void> {
  touch();
  if (unsaved(load())) await Promise.race([syncNow(), new Promise((r) => setTimeout(r, 4000))]);
  const l = load();
  const lost = l && !l.fresh ? Object.entries(l.items).filter(([k, m]) => isDeck(k) && (m.dirty || m.bad)).length : useDecks.getState().decks.length;
  if (lost && !(await confirmDialog('Log out without saving?', `${plural(lost, 'deck')} could not be saved to your account yet. Logging out now loses those changes.`))) return;
  try {
    await leave({ t: 'logout' }, false);
    useToasts.getState().push('Logged out. Your decks are saved in your account.', 'good');
  } catch (e) {
    useToasts.getState().push(String((e as Error).message ?? e), 'error');
  }
}

export const deleteAccount = (password: string, keepDecks: boolean): Promise<void> => leave({ t: 'deleteAccount', password }, keepDecks);

export function startSync(): void {
  deckRemoved.add(onDeckRemoved);
  for (const s of [useDecks, useSettings, usePins, useDeckChoice, useBotLevelStore]) s.subscribe(touch);
  useSession.subscribe((s, prev) => {
    if (s.user && s.user !== prev.user) onWelcome(s.user);
    else if (s.conn !== prev.conn) show();
  });
  // about to be closed, or the player is picking up their other device
  if (typeof document !== 'undefined')
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden' && unsaved(load())) void syncNow();
    });
}
