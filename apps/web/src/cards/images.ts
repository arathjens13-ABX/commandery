// Card pictures. The card data says where nearly every picture is (`pic`), so the browser goes straight to Scryfall's picture host.
// Only what it does not know is looked up, which some networks block. The lookup: batches {set, collector_number} identifiers into POST /cards/collection
// (<=75 per request, <2 requests/s, Scryfall's limit for that endpoint), caches card -> image urls in memory + IndexedDB.
// Never runs when "Text-only cards" is on.
import { useEffect, useMemo, useState } from 'react';
import { pictureUrl, type CardPicture } from '@commandery/shared';
import { idbGet, idbSet } from './idb';
import { create } from 'zustand';
import { useSettings } from '../lib/settings';
import { useToasts } from '../net/stores';

/** Card-art health: `failed` once the image service could not be reached repeatedly; `epoch` bumps on retry so hooks refetch;
 *  `broken` holds the addresses of pictures that did not load although the lookup worked (some networks block only the picture host);
 *  `silent` means the picture host does not answer at all, so no picture ever loads or fails. */
export const useImageHealth = create<{ failed: boolean; epoch: number; broken: ReadonlySet<string>; silent: boolean }>(() => ({ failed: false, epoch: 0, broken: new Set(), silent: false }));
/** This many pictures failing means the host is blocked or down, not that one picture is missing. */
const BROKEN_NOTICE = 3;
const NOT_LOADING = 'Card pictures are not loading, so cards are shown as text. A VPN, work network or ad blocker can cause this.';
const fileOf = (url: string) => url.replace(/^.*\/|\?.*$/g, '');
/** Whether enough pictures fail to say so. The sizes of one picture count once: a card tries them all. */
export function picturesBlocked(broken: ReadonlySet<string>): boolean {
  return broken.size >= BROKEN_NOTICE && new Set([...broken].map(fileOf)).size >= BROKEN_NOTICE;
}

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
  /** Other printings, tried in order when this one has no picture. */
  alts?: { scryfallSet: string; collectorNumber: string }[];
  /** Where the picture is, when the card data knows: no lookup needed. */
  pic?: CardPicture;
  /** Card name: the last resort when no listed printing has a picture. */
  name?: string;
  /** The picture is of something similar: show only the painting. */
  borrowed?: boolean;
}

/** A lookup by name has no set. */
const keyOf = (r: ImageRef) => !r.scryfallSet ? `name:${(r.name ?? '').toLowerCase()}` : `${r.scryfallSet.toLowerCase()}/${r.collectorNumber.toLowerCase()}`;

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

/** Pictures shown from the card data, by file name, for when one of them turns out to be gone. */
const fromData = new Map<string, ImageRef>();

/** A blocked network can leave pictures loading for ever, which would leave cards empty. So the first one is timed. */
const SILENT_AFTER = 8_000;
const SILENT_RETRY = 60_000;
let timed: HTMLImageElement | null = null;
let waiting: ReturnType<typeof setTimeout> | undefined;
/** The picture host answered. */
function answered(): void {
  clearTimeout(waiting);
  if (useImageHealth.getState().silent) useImageHealth.setState({ silent: false });
}
/** The same picture under an address of its own: browsers join a request for an address that is still hanging. */
const anew = (url: string) => `${url.replace(/\?.*$/, '')}?again=${Date.now()}`;
function timeFirstPicture(url: string): void {
  if (timed || typeof Image === 'undefined') return;
  const img = (timed = new Image());
  img.onload = answered;
  img.onerror = () => timed === img && answered(); // refused is an answer: onPictureError deals with the pictures on screen
  waiting = setTimeout(() => {
    if (timed !== img) return;
    if (textOnly()) {
      timed = null;
      return;
    }
    if (!useImageHealth.getState().silent) {
      useImageHealth.setState({ silent: true });
      useToasts.getState().push(NOT_LOADING, 'info');
    }
    // a late answer still counts; without one, ask again
    waiting = setTimeout(() => {
      if (timed !== img) return;
      timed = null;
      img.src = '';
      if (!textOnly()) timeFirstPicture(anew(url));
    }, SILENT_RETRY);
  }, SILENT_AFTER);
  img.src = url;
}

/** The picture the card data knows about. */
function knownImage(ref: ImageRef): ImageSet | null {
  const { pic } = ref;
  if (!pic) return null;
  const size = (s: 'small' | 'normal' | 'large') => [pictureUrl(pic, s), ...(pic.back ? [pictureUrl(pic, s, 'back')] : [])];
  const set: ImageSet = { normal: size('normal'), small: size('small'), large: size('large'), artist: pic.artist, frame: pic.frame ?? 'none' };
  mem.set(keyOf(ref), set);
  fromData.set(fileOf(set.normal[0]!), ref);
  timeFirstPicture(set.normal[0]!);
  return set;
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
  name?: string;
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
      body: JSON.stringify({ identifiers: batch.map((b) => (b.scryfallSet ? { set: b.scryfallSet.toLowerCase(), collector_number: b.collectorNumber } : { name: b.name })) }),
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
        const set = toImageSet(c);
        settle(k, set, true);
        for (const n of c.name ? [c.name, ...c.name.split(' // ')] : []) {
          const nk = `name:${n.toLowerCase()}`;
          if (got.has(nk) || !batch.some((b) => keyOf(b) === nk)) continue;
          got.add(nk);
          settle(nk, set, true);
        }
      }
      for (const b of batch) if (!got.has(keyOf(b))) settle(keyOf(b), null, true);
    }
  } catch {
    failures++;
    if (failures >= 4) {
      if (!useImageHealth.getState().failed) {
        useImageHealth.setState({ failed: true });
        useToasts.getState().push('Some card pictures could not be looked up, so those cards are shown as text. It will keep trying. A VPN or ad blocker can cause this.', 'info');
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
  for (const r of refs) if (!r.pic) mem.delete(keyOf(r));
  for (const r of refs) void (r.pic ? lookUp(r, true) : resolveImage(r));
  useImageHealth.setState({ epoch: useImageHealth.getState().epoch + 1 });
}

/** Resolve an image set: the printing asked for, else another printing, else any printing by name. Null when unavailable or text-only. */
export async function resolveImage(ref: ImageRef | undefined | null): Promise<ImageSet | null> {
  if (!ref) return null;
  const first = await resolveOne(ref);
  if (first) return first;
  const others: ImageRef[] = [...(ref.alts ?? []), ...(ref.name ? [{ scryfallSet: '', collectorNumber: '', name: ref.name }] : [])];
  for (const o of others) {
    if (textOnly() || useImageHealth.getState().failed) return null; // unreachable, not missing: the retry asks again
    const found = await resolveOne(o);
    if (!found) continue;
    mem.set(keyOf(ref), found);
    return found;
  }
  return null;
}

function resolveOne(ref: ImageRef | undefined | null): Promise<ImageSet | null> {
  if (!ref || textOnly() || typeof window === 'undefined') return Promise.resolve(null);
  const k = keyOf(ref);
  if (mem.has(k)) return Promise.resolve(mem.get(k) ?? null);
  const known = knownImage(ref);
  if (known) return Promise.resolve(known);
  return lookUp(ref);
}

/** Ask Scryfall. `fresh` skips the address saved by an earlier visit. */
function lookUp(ref: ImageRef, fresh = false): Promise<ImageSet | null> {
  const k = keyOf(ref);
  return new Promise((resolve) => {
    const list = waiters.get(k) ?? [];
    list.push(resolve);
    waiters.set(k, list);
    if (queued.has(k)) return;
    queued.add(k);
    const ask = () => {
      queued.add(k);
      queue.push(ref);
      if (!timer) timer = setTimeout(flush, 60); // small debounce so one render pass batches together
    };
    if (fresh) return ask();
    void idbGet<ImageSet | null>('images', k).then((cached) => {
      if (cached) settle(k, cached, false);
      // sets saved before the artist and the frame were kept are shown as they are and looked up again
      if (cached?.artist === undefined || cached.frame === undefined) ask();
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
  const first = timed?.src;
  clearTimeout(waiting);
  timed = null;
  useImageHealth.setState({ failed: false, epoch: useImageHealth.getState().epoch + 1, broken: new Set(), silent: false });
  if (first && !textOnly()) timeFirstPicture(anew(first));
}

/** A picture that failed may only have hit a hiccup: look again a few times, and bring it back once it loads. */
const PROBE_AFTER = [4_000, 20_000, 90_000, 300_000];
function probe(url: string, n = 0): void {
  if (n >= PROBE_AFTER.length) return;
  setTimeout(() => {
    if (!useImageHealth.getState().broken.has(url)) return;
    const img = new Image();
    img.onload = () => {
      const broken = new Set(useImageHealth.getState().broken);
      if (broken.delete(url)) useImageHealth.setState({ broken });
    };
    img.onerror = () => probe(url, n + 1);
    img.src = url;
  }, PROBE_AFTER[n]);
}

/** Scryfall sometimes replaces a printing's entry, and its old picture goes away. One missing picture is looked up; many mean the host is blocked. */
const GONE_AFTER = 3_000;
async function findAgain(file: string, ref: ImageRef): Promise<void> {
  const { broken } = useImageHealth.getState();
  const old = mem.get(keyOf(ref));
  if (!old || withoutBroken(old, broken) || picturesBlocked(broken) || !fromData.delete(file)) return;
  const now = (await lookUp(ref, true)) ?? (await resolveImage(ref));
  if (now && now !== old) useImageHealth.setState({ epoch: useImageHealth.getState().epoch + 1 });
}

function onPictureError(e: Event): void {
  const img = e.target;
  if (!(img instanceof HTMLImageElement) || !/^https:\/\/cards\.scryfall\.io\//.test(img.src)) return;
  const { broken } = useImageHealth.getState();
  if (broken.has(img.src)) return;
  useImageHealth.setState({ broken: new Set(broken).add(img.src) });
  probe(img.src);
  const file = fileOf(img.src);
  const ref = fromData.get(file);
  if (ref) setTimeout(() => void findAgain(file, ref), GONE_AFTER);
  if (!picturesBlocked(broken) && picturesBlocked(useImageHealth.getState().broken)) useToasts.getState().push(NOT_LOADING, 'info');
}
if (typeof document !== 'undefined') {
  document.addEventListener('error', onPictureError, true); // picture errors do not bubble
  document.addEventListener('load', (e) => {
    if (e.target instanceof HTMLImageElement && /^https:\/\/cards\.scryfall\.io\//.test(e.target.src)) answered();
  }, true);
  window.addEventListener('online', retryImages);
}

/** One size of a picture failing must not cost the card its art: use another size of the same face. Null when nothing is left. */
export function withoutBroken(set: ImageSet, broken: ReadonlySet<string>): ImageSet | null {
  const sizes = [set.normal, set.large ?? [], set.small];
  const mend = (urls: string[]) => urls.map((u, i) => [u, ...sizes.map((s) => s[i])].find((x) => x && !broken.has(x)) ?? '');
  const normal = mend(set.normal);
  return normal.some(Boolean) ? { ...set, normal, small: mend(set.small), large: set.large && mend(set.large) } : null;
}

export function cachedImage(ref: ImageRef | undefined | null): ImageSet | null | undefined {
  if (!ref) return null;
  const k = keyOf(ref);
  return mem.has(k) ? mem.get(k) : knownImage(ref) ?? undefined;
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
    if (c) setSet(c);
    else void resolveImage(ref).then((v) => live && setSet(v));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [k, off, epoch]);
  const broken = useImageHealth((s) => (set && [...set.normal, ...set.small, ...(set.large ?? [])].some((u) => s.broken.has(u)) ? s.broken : null));
  const silent = useImageHealth((s) => s.silent);
  return useMemo(() => (off || silent || !set ? null : broken ? withoutBroken(set, broken) : set), [off, silent, set, broken]);
}
