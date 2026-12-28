const mem = new Map<string, string>();

function ls(): Storage | null {
  try {
    if (typeof localStorage !== 'undefined') return localStorage;
  } catch {
    /* ignore */
  }
  return null;
}

export function getItem(key: string): string | null {
  const s = ls();
  try {
    if (s) return s.getItem(key);
  } catch {
    /* ignore */
  }
  return mem.has(key) ? mem.get(key)! : null;
}

export function setItem(key: string, value: string): void {
  const s = ls();
  try {
    if (s) {
      s.setItem(key, value);
      return;
    }
  } catch {
  }
  mem.set(key, value);
}

export function removeItem(key: string): void {
  const s = ls();
  try {
    s?.removeItem(key);
  } catch {
    /* ignore */
  }
  mem.delete(key);
}

export function loadJSON<T>(key: string, fallback: T): T {
  const raw = getItem(key);
  if (raw == null) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function saveJSON(key: string, value: unknown): void {
  setItem(key, JSON.stringify(value));
}

let reloading = false;
export const fromOtherTab = (): boolean => reloading;
export function onOtherTab(key: string, reload: () => void): void {
  if (typeof window === 'undefined' || !window.addEventListener) return;
  window.addEventListener('storage', (e) => {
    if (e.key !== key && e.key !== null) return;
    reloading = true;
    try {
      reload();
    } finally {
      reloading = false;
    }
  });
}
