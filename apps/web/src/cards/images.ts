// Scryfall image resolver: batches {set, collector_number} identifiers into POST /cards/collection
// (<=75 per request, <2 requests/s, Scryfall's limit for that endpoint), caches card -> image urls in memory + IndexedDB.
// Never runs when "Text-only cards" is on.
import { useEffect, useState } from 'react';
import { idbGet, idbSet } from './idb';
import { create } from 'zustand';
import { useSettings } from '../lib/settings';
import { useToasts } from '../net/stores';

/** Card-art health: `failed` once the image service could not be reached repeatedly; `epoch` bumps on retry so hooks refetch;
 *  `broken` holds the addresses of pictures that did not load although the lookup worked (some networks block only the picture host). */
export const useImageHealth = create<{ failed: boolean; epoch: number; broken: ReadonlySet<string> }>(() => ({ failed: false, epoch: 0, broken: new Set() }));
/** This many pictures failing means the host is blocked or down, not that one picture is missing. */
export const BROKEN_NOTICE = 3;

export interface ImageSet {
  /** Per face (index 0 = front). */
  normal: string[];
  small: string[];
  large?: string[];
  /** Who painted the front face. Shown wherever the art appears without its card frame. */
  artist?: string;
  /** Edges of the card frame that still show in the art-only picture: planeswalkers have rounded corners, borderless showcase cards a curved bar along the top. */
  frame?: 'none' | 'walker' | 'showcase';
}
export interface ImageRef {
  scryfallSet: string;
  collectorNumber: string;
}

const keyOf = (r: ImageRef) => `${r.scryfallSet.toLowerCase()}/${r.collectorNumber.toLowerCase()}`;

const mem = new Map<string, ImageSet | null>();
const waiters = new Map<string, ((v: ImageSet | null) => void)[]>();
const queue: ImageRef[] = [];
const queued = new Set<string>();
let timer: ReturnType<typeof setTimeout> | null = null;
let lastRequest = 0;
let failures = 0;
let blockedUntil = 0;
const MIN_GAP = 550; // ms -> < 2 req/s, Scryfall's limit for /cards/collection
const LOCKOUT = 30_000; // how long Scryfall turns requests away after a 429
const RETRY_FIRST = 30_000;
const RETRY_MAX = 300_000;
/** Lookups given up on while the service was unreachable; retried automatically. */
const gaveUp = new Map<string, ImageRef>();
let retryTimer: ReturnType<typeof setTimeout> | null = null;
let retryDelay = RETRY_FIRST;
const MAX_BATCH = 75;
let persistTimer: ReturnType<typeof setTimeout> | null = null;
const dirty = new Map<string, ImageSet | null>();

/** The illustration on its own (no card frame), from the URL of the full card image. Null for an address that has no such version. */
export function artCropUrl(url: string | undefined): string | null {
  return url && /^https:\/\/cards\.scryfall\.io\/(small|normal|large)\//.test(url) ? url.replace(/\.io\/(small|normal|large)\//, '.io/art_crop/') : null;
}

export function textOnly(): boolean {
  return useSettings.getState().textOnly;
}

function schedulePersist() {
  if (persistTimer) return;
  persistTimer = setTimeout(() => {
    persistTimer = null;
    const batch = [...dirty.entries()];
    dirty.clear();
    for (const [k, v] of batch) void idbSet('images', k, v);
  }, 1500);
}

function settle(k: string, v: ImageSet | null, persist: boolean) {
  if (!v && !persist) v = mem.get(k) ?? null; // a failed refresh keeps what we had
  mem.set(k, v);
  if (persist) {
    dirty.set(k, v);
    schedulePersist();
  }
  const ws = waiters.get(k);
  waiters.delete(k);
  queued.delete(k);
  ws?.forEach((w) => w(v));
}

interface ScryCard {
  set: string;
  collector_number: string;
  artist?: string;
  type_line?: string;
  frame_effects?: string[];
  image_uris?: Record<string, string>;
  card_faces?: { image_uris?: Record<string, string> }[];
}

function toImageSet(c: ScryCard): ImageSet | null {
  const faces = c.card_faces?.some((f) => f.image_uris) ? c.card_faces!.map((f) => f.image_uris) : [c.image_uris];
  const pick = (k: string) => faces.map((u) => u?.[k] ?? '').filter(Boolean) as string[];
  const normal = pick('normal');
  if (!normal.length) return null;
  const small = pick('small');
  return { normal, small: small.length ? small : normal, large: pick('large'), artist: c.artist ?? '', frame: /Planeswalker/.test(c.type_line ?? '') ? 'walker' : c.frame_effects?.includes('inverted') ? 'showcase' : 'none' };
}

async function flush() {
  timer = null;
  if (textOnly()) {
    for (const r of queue) queued.delete(keyOf(r)); // so they can be asked for again once art is back on
    queue.length = 0;
    return;
  }
  if (!queue.length) return;
  const now = Date.now();
  const wait = Math.max(lastRequest + MIN_GAP - now, blockedUntil - now, 0);
  if (wait > 0) {
    timer = setTimeout(flush, wait);
    return;
  }
  const batch = queue.splice(0, MAX_BATCH);
  lastRequest = Date.now();
  try {
    const res = await fetch('https://api.scryfall.com/cards/collection', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      signal: AbortSignal.timeout?.(15_000), // a blocked network can leave a request hanging instead of refusing it
      body: JSON.stringify({ identifiers: batch.map((b) => ({ set: b.scryfallSet.toLowerCase(), collector_number: b.collectorNumber })) }),
    });
    if (res.status === 429) {
      blockedUntil = Date.now() + Math.max((Number(res.headers.get('Retry-After')) || 0) * 1000, LOCKOUT);
      queue.unshift(...batch);
    } else if (!res.ok) {
      throw new Error(String(res.status));
    } else {
      failures = 0;
      retryDelay = RETRY_FIRST;
      if (useImageHealth.getState().failed) useImageHealth.setState({ failed: false });
      const json = (await res.json()) as { data?: ScryCard[]; not_found?: { set?: string; collector_number?: string }[] };
      const got = new Set<string>();
      for (const c of json.data ?? []) {
        const k = `${c.set.toLowerCase()}/${c.collector_number.toLowerCase()}`;
        got.add(k);
        settle(k, toImageSet(c), true);
      }
      for (const b of batch) if (!got.has(keyOf(b))) settle(keyOf(b), null, true);
    }
  } catch {
    failures++;
    if (failures >= 4) {
      if (!useImageHealth.getState().failed) {
        useImageHealth.setState({ failed: true });
        useToasts.getState().push('Card art could not be loaded, so cards are shown as text. It will keep trying. A VPN or ad blocker can cause this.', 'info');
      }
      // callers fall back to text frames until the automatic retry gets through
      for (const b of batch) {
        gaveUp.set(keyOf(b), b);
        settle(keyOf(b), null, false);
      }
      blockedUntil = Date.now() + retryDelay;
      scheduleRetry();
    } else {
      blockedUntil = Date.now() + 1000 * 2 ** failures;
      queue.unshift(...batch);
    }
  }
  if (queue.length && !timer) timer = setTimeout(flush, MIN_GAP);
}

function scheduleRetry() {
  if (retryTimer) return;
  retryTimer = setTimeout(retryGaveUp, retryDelay);
  retryDelay = Math.min(retryDelay * 2, RETRY_MAX);
}

/** Ask again for the lookups given up on. The notice stays up until one succeeds. */
function retryGaveUp() {
  retryTimer = null;
  if (!gaveUp.size) return;
  if (textOnly()) {
    scheduleRetry();
    return;
  }
  const refs = [...gaveUp.values()];
  gaveUp.clear();
  for (const r of refs) mem.delete(keyOf(r));
  for (const r of refs) void resolveImage(r);
  useImageHealth.setState({ epoch: useImageHealth.getState().epoch + 1 });
}

/** Resolve an image set. Resolves null when unavailable or text-only. */
export function resolveImage(ref: ImageRef | undefined | null): Promise<ImageSet | null> {
  if (!ref || textOnly() || typeof window === 'undefined') return Promise.resolve(null);
  const k = keyOf(ref);
  if (mem.has(k)) return Promise.resolve(mem.get(k) ?? null);
  return new Promise((resolve) => {
    const list = waiters.get(k) ?? [];
    list.push(resolve);
    waiters.set(k, list);
    if (queued.has(k)) return;
    queued.add(k);
    void idbGet<ImageSet | null>('images', k).then((cached) => {
      if (cached) settle(k, cached, false);
      // sets saved before the artist and the frame were kept are shown as they are and looked up again
      if (cached?.artist === undefined || cached.frame === undefined) {
        queued.add(k);
        queue.push(ref);
        if (!timer) timer = setTimeout(flush, 60); // small debounce so one render pass batches together
      }
    });
  });
}

/** Forget failed lookups and try the image service again. */
export function retryImages(): void {
  for (const [k, v] of [...mem.entries()]) if (v === null) mem.delete(k);
  gaveUp.clear();
  if (retryTimer) clearTimeout(retryTimer);
  retryTimer = null;
  retryDelay = RETRY_FIRST;
  failures = 0;
  blockedUntil = 0;
  useImageHealth.setState({ failed: false, epoch: useImageHealth.getState().epoch + 1, broken: new Set() });
}

function onPictureError(e: Event): void {
  const img = e.target;
  if (!(img instanceof HTMLImageElement) || !/^https:\/\/cards\.scryfall\.io\//.test(img.src)) return;
  const { broken } = useImageHealth.getState();
  if (broken.has(img.src)) return;
  useImageHealth.setState({ broken: new Set(broken).add(img.src) });
  if (broken.size + 1 === BROKEN_NOTICE) useToasts.getState().push('Card pictures are not loading, so cards are shown as text. A VPN, work network or ad blocker can cause this.', 'info');
}
if (typeof document !== 'undefined') {
  document.addEventListener('error', onPictureError, true); // picture errors do not bubble
  window.addEventListener('online', retryImages);
}

export function cachedImage(ref: ImageRef | undefined | null): ImageSet | null | undefined {
  return ref ? mem.get(keyOf(ref)) : null;
}

/** React hook: image set for a card printing, or null while loading / unavailable / text-only. */
export function useImageSet(ref: ImageRef | undefined | null): ImageSet | null {
  const off = useSettings((s) => s.textOnly);
  const epoch = useImageHealth((s) => s.epoch);
  const k = ref ? keyOf(ref) : '';
  const [set, setSet] = useState<ImageSet | null>(() => (ref && !off ? cachedImage(ref) ?? null : null));
  useEffect(() => {
    let live = true;
    if (!ref || off) {
      setSet(null);
      return;
    }
    const c = cachedImage(ref);
    if (c !== undefined) setSet(c);
    else void resolveImage(ref).then((v) => live && setSet(v));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [k, off, epoch]);
  const broken = useImageHealth((s) => !!set && [...set.normal, ...set.small, ...(set.large ?? [])].some((u) => s.broken.has(u)));
  return off || broken ? null : set;
}
