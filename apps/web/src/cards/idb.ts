// Minimal IndexedDB key/value helper usable from window and workers.
const DB_NAME = 'commandery';
const STORES = ['cards', 'images'] as const;
type StoreName = (typeof STORES)[number];

let dbp: Promise<IDBDatabase> | null = null;

function open(): Promise<IDBDatabase> {
  if (dbp) return dbp;
  dbp = new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') return reject(new Error('no indexedDB'));
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      for (const s of STORES) if (!req.result.objectStoreNames.contains(s)) req.result.createObjectStore(s);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  dbp.catch(() => {
    dbp = null;
  });
  return dbp;
}

export async function idbGet<T>(store: StoreName, key: string): Promise<T | undefined> {
  try {
    const db = await open();
    return await new Promise<T | undefined>((resolve, reject) => {
      const r = db.transaction(store).objectStore(store).get(key);
      r.onsuccess = () => resolve(r.result as T | undefined);
      r.onerror = () => reject(r.error);
    });
  } catch {
    return undefined;
  }
}

export async function idbSet(store: StoreName, key: string, value: unknown): Promise<void> {
  try {
    const db = await open();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(store, 'readwrite');
      tx.objectStore(store).put(value, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    /* cache is best-effort */
  }
}

export async function idbGetAll<T>(store: StoreName): Promise<[string, T][]> {
  try {
    const db = await open();
    return await new Promise((resolve, reject) => {
      const out: [string, T][] = [];
      const r = db.transaction(store).objectStore(store).openCursor();
      r.onsuccess = () => {
        const c = r.result;
        if (c) {
          out.push([String(c.key), c.value as T]);
          c.continue();
        } else resolve(out);
      };
      r.onerror = () => reject(r.error);
    });
  } catch {
    return [];
  }
}
