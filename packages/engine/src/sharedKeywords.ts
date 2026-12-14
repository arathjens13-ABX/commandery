// "SharedKeywordsZone$ / SharedRestrictions$": of the listed keywords, only those some matching card in the zone has
// (Cairn Wanderer: creature cards in graveyards; Rayami / Soulflayer: exiled cards; Odric / Concerted Effort: creatures you control).
import type { G } from './core.js';
import type { GameObject } from './state.js';
import type { PlayerId } from '@commandery/shared';
import { chars } from './characteristics.js';
import { keywordName } from './registry.js';
import { matchesFilter, filterCtxFor } from './filters.js';

let busy = false;
export function sharedKeywords(g: G, controller: PlayerId, source: GameObject | undefined, svars: Record<string, string> | undefined, wanted: string[], zone: string, restriction: string): string[] {
  if (busy) return [];
  busy = true;
  try {
    const fc = filterCtxFor(g, controller, source, svars);
    const zones = zone.split(',').map((z) => z.trim().toLowerCase()) as GameObject['zone'][];
    const out: string[] = [];
    for (const o of zones.flatMap((z) => g.inZone(z))) {
      if (o.id === source?.id || !matchesFilter(fc, restriction, o)) continue;
      const kws = o.zone === 'battlefield' ? chars(g, o).keywords : g.face(o).keywords;
      for (const k of kws) {
        const n = keywordName(k).toLowerCase();
        const hit = wanted.some((w) => { const wl = w.toLowerCase(); return n === wl || (wl === 'landwalk' && /walk$/.test(n)) || (wl === 'protection' && n.startsWith('protection')); });
        if (hit && !out.includes(k)) out.push(k);
      }
    }
    return out;
  } finally { busy = false; }
}
