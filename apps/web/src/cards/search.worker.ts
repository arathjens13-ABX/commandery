// Web Worker: loads cards.client.json (IndexedDB-cached by cardDbVersion), builds the search index, answers queries.
import type { ClientCard, SupportLevel } from '@commandery/shared';
import { CardIndex, type SearchQuery } from './search';
import { idbGet, idbSet } from './idb';
import { fetchJson, NoDataFile } from './fetchData';

const index = new CardIndex();
let ready: Promise<{ count: number; source: string }> | null = null;

async function init(): Promise<{ count: number; source: string }> {
  let version = 'unknown';
  try {
    const meta = await fetchJson<{ builtAt?: string; cardCount?: number; forgeCommit?: string }>('/data/meta.json');
    version = `${meta.builtAt ?? ''}:${meta.cardCount ?? ''}:${meta.forgeCommit ?? ''}`;
  } catch {
    /* offline or not generated yet */
  }
  let cards: ClientCard[] | undefined;
  let source = 'network';
  if (version !== 'unknown') {
    const cached = await idbGet<{ version: string; cards: ClientCard[] }>('cards', 'client');
    if (cached && cached.version === version && Array.isArray(cached.cards)) {
      cards = cached.cards;
      source = 'cache';
    }
  }
  if (!cards) {
    try {
      cards = await fetchJson<ClientCard[]>('/data/cards.client.json', [1000, 3000, 6000]);
      if (version !== 'unknown') void idbSet('cards', 'client', { version, cards });
    } catch (e) {
      if (!(e instanceof NoDataFile)) throw e;
      const mod = await import('../dev/sampleCards');
      cards = mod.SAMPLE_CARDS;
      source = 'sample';
    }
  }
  if (source !== 'sample') {
    try {
      const sup = await fetchJson<Record<string, unknown>>('/data/support.json');
      const map = (sup && typeof sup === 'object' && 'cards' in sup ? (sup as any).cards : sup) as Record<string, unknown>;
      if (map && !Array.isArray(map)) {
        for (const c of cards) {
          const v = map[c.id];
          const lvl = typeof v === 'string' ? v : v && typeof v === 'object' ? (v as any).level : undefined;
          if (!c.support && (lvl === 'full' || lvl === 'partial' || lvl === 'manual')) c.support = lvl as SupportLevel;
        }
      }
    } catch {
      /* optional */
    }
  }
  index.load(cards);
  return { count: cards.length, source };
}

/** One load for every request; a failed one is tried again by the next request. */
function load() {
  ready ??= init().catch((e) => {
    ready = null;
    throw e;
  });
  return ready;
}

const ctx = self as unknown as { postMessage(m: unknown): void; onmessage: ((ev: MessageEvent) => void) | null };

ctx.onmessage = async (ev: MessageEvent<{ rid: number; op: string; arg?: unknown }>) => {
  const { rid, op, arg } = ev.data;
  try {
    if (op === 'init') {
      ctx.postMessage({ rid, ok: true, data: await load() });
      return;
    }
    await load();
    let data: unknown;
    if (op === 'search') data = index.search(arg as Partial<SearchQuery>);
    else if (op === 'byNames') data = (arg as string[]).map((n) => index.getByName(n) ?? null);
    else if (op === 'suggest') {
      const a = arg as { names: string[]; limit?: number };
      data = a.names.map((n) => index.suggest(n, a.limit ?? 3, false));
    } else if (op === 'byIds') data = (arg as string[]).map((n) => index.get(n) ?? null);
    else throw new Error('unknown op ' + op);
    ctx.postMessage({ rid, ok: true, data });
  } catch (e) {
    ctx.postMessage({ rid, ok: false, error: String((e as Error)?.message ?? e) });
  }
};
