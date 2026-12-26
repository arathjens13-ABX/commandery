import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SaveItem, UserInfo } from '@commandery/shared';

// The account, as the server keeps it (apps/server/src/saves.ts has its own tests).
let rows: Map<string, SaveItem & { rev: number }>;
let rev = 0;
let pageSize = 1000;
let down = false;
let full = false;
let sentKeys: string[][] = [];
beforeEach(() => {
  rows = new Map();
  rev = 0;
  pageSize = 1000;
  down = full = false;
  sentKeys = [];
  vi.useFakeTimers({ now: 1_800_000_000_000 });
});
function serve(msg: unknown): any {
  const m = JSON.parse(JSON.stringify(msg)); // as over the wire
  if (down) throw new Error('request timed out');
  if (m.t !== 'sync') return { t: 'welcome' };
  sentKeys.push(m.changes.map((c: SaveItem) => c.key));
  const reset = m.since > rev;
  const accepted = new Set<string>();
  const items = new Map<string, SaveItem>();
  const rejected: { key: string; message: string }[] = [];
  for (const c of m.changes as SaveItem[]) {
    const cur = rows.get(c.key);
    if (full && c.key.startsWith('deck:')) rejected.push({ key: c.key, message: 'Your account is full.' });
    else if (cur && c.at <= cur.at) items.set(c.key, cur);
    else {
      rows.set(c.key, structuredClone({ ...c, rev: ++rev }));
      accepted.add(c.key);
    }
  }
  const after = [...rows.values()].filter((r) => r.rev > (reset ? 0 : m.since)).sort((a, b) => a.rev - b.rev);
  const page = after.slice(0, pageSize);
  for (const r of page) if (!accepted.has(r.key)) items.set(r.key, r);
  const more = after.length > page.length;
  return structuredClone({ t: 'synced', rev: more ? page.at(-1)!.rev : rev, now: Date.now(), items: [...items.values()].map(({ key, at, data }) => ({ key, at, data })), more, rejected, reset });
}

/** A browser of its own: every module, and the storage they fall back to in tests, loaded afresh. */
async function device(skew = 0) {
  vi.resetModules();
  const sync = await import('./sync');
  const { useDecks } = await import('../decks/deckStore');
  const { useSettings } = await import('../lib/settings');
  const { usePins, togglePin } = await import('../lobby/pins');
  const { useDeckChoice, chooseSaved } = await import('../lobby/deckChoice');
  const { useSession, useToasts } = await import('../net/stores');
  const storage = await import('../lib/storage');
  sync.link.request = async (m) => serve(m);
  sync.startSync();
  const user = (id: string, registered = true): UserInfo => ({ id, name: id, registered, ratings: {} });
  const on = async <T>(f: () => T): Promise<T> => {
    const real = Date.now();
    vi.setSystemTime(real + skew);
    const r = await f();
    vi.setSystemTime(real);
    return r;
  };
  return {
    sync, storage, useSettings, usePins, togglePin, useDeckChoice, chooseSaved, useToasts, on,
    decks: () => useDecks.getState(),
    names: () => useDecks.getState().decks.map((d) => d.name).sort(),
    welcome: async (id: string, registered = true) => { useSession.setState({ conn: 'open', hasRecoveryCode: true, user: user(id, registered) }); await settle(); },
    offline: () => useSession.setState({ conn: 'closed' }),
    state: () => sync.useSync.getState(),
  };
}
const settle = async () => { await vi.advanceTimersByTimeAsync(3000); };
const stored = () => [...rows.values()].filter((r) => r.key.startsWith('deck:') && r.data).map((r) => (r.data as { name: string }).name).sort();

describe('decks and settings across devices', () => {
  it('copies what a guest has to a new account, and to the next device', async () => {
    const a = await device();
    const id = a.decks().create('Mine');
    a.togglePin(`saved:${id}`);
    a.chooseSaved(id);
    a.useSettings.getState().set({ turnBanner: 'off', sound: true });
    expect(a.state().state).toBe('off');
    await a.welcome('ann');
    expect(stored()).toEqual(['Mine']);
    expect(a.state().state).toBe('saved');
    expect(rows.has('set:sound')).toBe(false); // stays on the device
    const b = await device();
    await b.welcome('ann');
    expect(b.names()).toEqual(['Mine']);
    expect(b.decks().currentId).toBe(id);
    expect(b.usePins.getState().pins).toEqual([`saved:${id}`]);
    expect(b.useDeckChoice.getState().savedId).toBe(id);
    expect(b.useSettings.getState()).toMatchObject({ turnBanner: 'off', sound: false });
    // nothing changed, so a visit sends nothing
    sentKeys = [];
    await b.welcome('ann');
    expect(sentKeys).toEqual([[]]);
  });

  it('carries the Duel Commander choice along, and leaves the stored choice of everyone else as it was', async () => {
    const a = await device();
    const id = a.decks().create('Mine');
    a.chooseSaved(id);
    await a.welcome('ann');
    expect(rows.get('choice')!.data).toEqual({ kind: 'saved', savedId: id, preconId: null });
    const duel = a.decks().create('Duel deck', 'duel-commander');
    a.chooseSaved(duel);
    await settle();
    const none = { kind: null, savedId: null, preconId: null };
    const b = await device();
    await b.welcome('ann');
    expect(b.useDeckChoice.getState()).toEqual({ kind: 'saved', savedId: id, preconId: null, format: 'duel-commander', duel: { kind: 'saved', savedId: duel, preconId: null }, brawl: none, oathbreaker: none });
    expect(b.decks().decks.find((d) => d.id === duel)?.format).toBe('duel-commander');
    // the newer formats come along the same way
    const oath = b.decks().create('Oath deck', 'oathbreaker');
    b.chooseSaved(oath);
    await settle();
    expect(rows.get('choice')!.data).toMatchObject({ savedId: id, format: 'oathbreaker', duel: { savedId: duel }, oathbreaker: { savedId: oath } });
    const c = await device();
    await c.welcome('ann');
    expect(c.useDeckChoice.getState()).toMatchObject({ format: 'oathbreaker', oathbreaker: { savedId: oath }, brawl: none });
    expect(c.decks().decks.find((d) => d.id === oath)?.format).toBe('oathbreaker');
  });

  it('the newest edit wins, also when it was made offline, and only for the deck it was made to', async () => {
    const a = await device();
    const one = a.decks().create('One');
    const two = a.decks().create('Two');
    await a.welcome('ann');
    const b = await device();
    await b.welcome('ann');
    b.offline();
    b.decks().rename(one, 'One offline, older');
    b.decks().rename(two, 'Two offline');
    expect(b.state().state).toBe('waiting');
    await settle();
    a.decks().rename(one, 'One newer');
    a.useSettings.getState().set({ pacingMs: 500 });
    await settle();
    await b.welcome('ann');
    expect(b.names()).toEqual(['One newer', 'Two offline']);
    expect(b.useSettings.getState().pacingMs).toBe(500);
    await a.welcome('ann');
    expect(a.names()).toEqual(['One newer', 'Two offline']);
  });

  it('folders and companions count as edits although they do not change "last edited"; the validation result does not', async () => {
    const a = await device();
    const id = a.decks().create('One');
    await a.welcome('ann');
    sentKeys = [];
    a.decks().setCheck(id, { ok: true, errors: 0, at: 1 });
    await settle();
    expect(sentKeys).toEqual([]);
    a.decks().setFolder(id, 'Dragons');
    a.decks().setCompanion(id, 'Lurrus of the Dream-Den');
    await settle();
    expect(rows.get(`deck:${id}`)!.data).toMatchObject({ folder: 'Dragons', companion: 'Lurrus of the Dream-Den', check: { ok: true } });
    a.decks().setFolder(id, '');
    await settle();
    expect(rows.get(`deck:${id}`)!.data).not.toHaveProperty('folder');
  });

  it('a deleted deck goes from every device, unless it was edited later elsewhere', async () => {
    const a = await device();
    const [x, y] = [a.decks().create('X'), a.decks().create('Y')];
    await a.welcome('ann');
    const b = await device();
    await b.welcome('ann');
    b.offline();
    a.decks().remove(x);
    a.decks().remove(y);
    await settle();
    b.decks().rename(y, 'Y kept');
    await b.welcome('ann');
    expect(b.names()).toEqual(['Y kept']);
    await a.welcome('ann');
    expect(a.names()).toEqual(['Y kept']);
  });

  it('decks the browser lost come back; they are not deleted from the account', async () => {
    const a = await device();
    a.decks().create('One');
    await a.welcome('ann');
    const { useDecks } = await import('../decks/deckStore');
    useDecks.setState({ decks: [], currentId: null });
    await settle();
    expect(a.names()).toEqual(['One']);
    expect(stored()).toEqual(['One']);
  });

  it('a device whose clock is slow still gets its edits saved', async () => {
    const a = await device();
    const id = a.decks().create('One');
    await a.welcome('ann');
    const b = await device(-3_600_000);
    await b.on(() => b.welcome('ann'));
    await b.on(async () => { b.decks().rename(id, 'From the slow one'); await settle(); });
    expect(stored()).toEqual(['From the slow one']);
  });
});

describe('joining an account that already has decks', () => {
  it('keeps one of a deck both have, renames a different deck of the same name, and takes the settings of the account', async () => {
    const a = await device();
    const same = a.decks().create('Precon');
    a.decks().addCard(same, 'Sol Ring');
    a.decks().create('Brew');
    a.useSettings.getState().set({ tableTheme: 'felt' });
    a.togglePin(`saved:${same}`);
    await a.welcome('ann');
    const b = await device();
    const own = b.decks().create('Precon');
    b.decks().addCard(own, 'Sol Ring');
    const brew = b.decks().create('Brew');
    b.decks().addCard(brew, 'Island');
    b.useSettings.getState().set({ tableTheme: 'stone' });
    b.togglePin(`saved:${own}`);
    b.togglePin(`saved:${brew}`);
    pageSize = 2;
    await b.welcome('ann');
    expect(b.names()).toEqual(['Brew', 'Brew (2)', 'Precon']);
    expect(stored()).toEqual(['Brew', 'Brew (2)', 'Precon']);
    expect(b.useSettings.getState().tableTheme).toBe('felt');
    expect(b.usePins.getState().pins).toEqual([`saved:${same}`, `saved:${brew}`]);
    expect(rows.get('pins')!.data).toEqual([`saved:${same}`, `saved:${brew}`]);
  });
});

describe('leaving', () => {
  it('logging out empties the browser, and the next player does not get the decks', async () => {
    const a = await device();
    a.decks().create('Mine');
    await a.welcome('ann');
    await a.sync.signOut();
    await a.welcome('guest', false);
    expect(a.names()).toEqual([]);
    expect(a.useToasts.getState().items.map((t) => t.text).join()).not.toMatch(/signed out/);
    rows = new Map(); rev = 0;
    await a.welcome('bob');
    expect(stored()).toEqual([]);
  });

  it('signed out from elsewhere: decks stay, edits wait, and another account gets only what was never saved', async () => {
    const a = await device();
    const id = a.decks().create('Saved');
    await a.welcome('ann');
    await a.welcome('guest', false);
    expect(a.useToasts.getState().items.at(-1)!.text).toMatch(/signed out/);
    expect(a.names()).toEqual(['Saved']);
    a.decks().create('Made meanwhile');
    const anns = rows;
    rows = new Map(); rev = 0;
    await a.welcome('bob');
    expect(a.names()).toEqual(['Made meanwhile']);
    expect(stored()).toEqual(['Made meanwhile']);
    expect(anns.get(`deck:${id}`)!.data).toBeTruthy();
  });

  it('deleting the account can keep the decks here, as a guest\'s', async () => {
    const a = await device();
    a.decks().create('Mine');
    await a.welcome('ann');
    await a.sync.deleteAccount('pw', true);
    await a.welcome('guest', false);
    expect(a.names()).toEqual(['Mine']);
    expect(a.storage.getItem('commandery.account.v1')).toBeNull();
    await a.welcome('ann2');
    await a.sync.deleteAccount('pw', false);
    expect(a.names()).toEqual([]);
  });
});

describe('when saving fails', () => {
  it('keeps trying, with longer waits, and says so', async () => {
    const a = await device();
    await a.welcome('ann');
    down = true;
    a.decks().create('One');
    await settle();
    expect(a.state().state).toBe('waiting');
    down = false;
    await vi.advanceTimersByTimeAsync(10_000);
    expect(stored()).toEqual(['One']);
    expect(a.state().state).toBe('saved');
  });

  it('a full account or an oversized deck is reported, without holding up the rest or asking forever', async () => {
    const a = await device();
    await a.welcome('ann');
    full = true;
    const id = a.decks().create('No room');
    a.useSettings.getState().set({ pacingMs: 1000 });
    await settle();
    expect(a.state().problem).toMatch(/full/);
    expect(rows.get('set:pacingMs')!.data).toBe(1000);
    sentKeys = [];
    await settle();
    expect(sentKeys).toEqual([]);
    full = false;
    a.decks().remove(a.decks().create('Another'));
    await settle();
    expect(stored()).toEqual(['No room']); // making room is enough
    a.decks().rename(id, 'Fits now');
    await settle();
    expect(a.state()).toEqual({ state: 'saved', problem: null });
    a.decks().setFolder(id, 'x'.repeat(50_000));
    await settle();
    expect(a.state().problem).toMatch(/Fits now.*too large/);
  });

  it('sends many decks in messages the server accepts', async () => {
    const a = await device();
    for (let i = 0; i < 40; i++) {
      const id = a.decks().create(`Deck ${i}`);
      a.decks().replace(id, { name: `Deck ${i}`, format: 'commander', commanders: ['A'], cards: Array.from({ length: 99 }, (_, j) => ({ name: `Some card with a long name ${j}`, count: 1 })) });
    }
    let largest = 0;
    const request = a.sync.link.request;
    a.sync.link.request = (m) => { largest = Math.max(largest, new TextEncoder().encode(JSON.stringify(m)).length); return request(m); };
    await a.welcome('ann');
    expect(stored()).toHaveLength(40);
    expect(largest).toBeLessThan(64 * 1024);
  });

  it('sends everything again when the account went back to a backup', async () => {
    const a = await device();
    a.decks().create('Old');
    await a.welcome('ann');
    const backup = structuredClone(rows); const at = rev;
    a.decks().create('New');
    await settle();
    rows = backup; rev = at;
    await a.welcome('ann');
    expect(stored()).toEqual(['New', 'Old']);
    expect(a.names()).toEqual(['New', 'Old']);
  });
});
