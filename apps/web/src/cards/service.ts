// CardService: talks to the search Web Worker (or an in-process index when Workers are unavailable).
import type { ClientCard } from '@commandery/shared';
import { CardIndex, type SearchQuery, type SearchResult } from './search';

export interface CardService {
  ready: Promise<{ count: number; source: string }>;
  search(q: Partial<SearchQuery>): Promise<SearchResult>;
  byNames(names: string[]): Promise<(ClientCard | null)[]>;
  byIds(ids: string[]): Promise<(ClientCard | null)[]>;
  /** "Did you mean" candidates for each (unknown) name. */
  suggest(names: string[], limit?: number): Promise<string[][]>;
}

type Req = { rid: number; op: 'search' | 'byNames' | 'byIds' | 'suggest' | 'init'; arg?: unknown };
type Res = { rid: number; ok: boolean; data?: unknown; error?: string };

class WorkerService implements CardService {
  private worker: Worker;
  private nextRid = 1;
  private pending = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void }>();
  ready: Promise<{ count: number; source: string }>;

  constructor() {
    this.worker = new Worker(new URL('./search.worker.ts', import.meta.url), { type: 'module' });
    this.worker.onmessage = (ev: MessageEvent<Res>) => {
      const p = this.pending.get(ev.data.rid);
      if (!p) return;
      this.pending.delete(ev.data.rid);
      if (ev.data.ok) p.resolve(ev.data.data);
      else p.reject(new Error(ev.data.error ?? 'worker error'));
    };
    this.worker.onerror = (e) => {
      for (const p of this.pending.values()) p.reject(new Error(String(e.message)));
      this.pending.clear();
    };
    this.ready = this.call('init');
    this.ready.then(
      () => (document.documentElement.dataset.cards = 'ready'), // the browser tests wait for this
      () => {}, // shown by useCardDb
    );
  }

  private call<T>(op: Req['op'], arg?: unknown): Promise<T> {
    const rid = this.nextRid++;
    return new Promise<T>((resolve, reject) => {
      this.pending.set(rid, { resolve, reject });
      this.worker.postMessage({ rid, op, arg } satisfies Req);
    });
  }
  search(q: Partial<SearchQuery>) {
    return this.call<SearchResult>('search', q);
  }
  byNames(names: string[]) {
    return this.call<(ClientCard | null)[]>('byNames', names);
  }
  byIds(ids: string[]) {
    return this.call<(ClientCard | null)[]>('byIds', ids);
  }
  suggest(names: string[], limit = 3) {
    return this.call<string[][]>('suggest', { names, limit });
  }
}

/** In-process service over a fixed card list (tests, no-Worker fallback, dev harness). */
export class LocalService implements CardService {
  index: CardIndex;
  ready: Promise<{ count: number; source: string }>;
  constructor(cards: ClientCard[], source = 'local') {
    this.index = new CardIndex(cards);
    this.ready = Promise.resolve({ count: cards.length, source });
  }
  async search(q: Partial<SearchQuery>) {
    return this.index.search(q);
  }
  async byNames(names: string[]) {
    return names.map((n) => this.index.getByName(n) ?? null);
  }
  async byIds(ids: string[]) {
    return ids.map((n) => this.index.get(n) ?? null);
  }
  async suggest(names: string[], limit = 3) {
    return names.map((n) => this.index.suggest(n, limit, false));
  }
}

let svc: CardService | null = null;
export function getCardService(): CardService {
  if (svc) return svc;
  if (typeof Worker !== 'undefined') {
    try {
      svc = new WorkerService();
      return svc;
    } catch {
      /* fall through */
    }
  }
  svc = new LocalService([], 'empty');
  return svc;
}

export function setCardService(s: CardService): void {
  svc = s;
}
