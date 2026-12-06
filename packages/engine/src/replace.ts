// Replacement effects (CR 614). Handlers are registered with registerReplacement(event, handler).
import type { G } from './core.js';
import type { GameEvent, GameObject } from './state.js';
import type { Gen } from './util.js';
import { chars } from './characteristics.js';
import { getReplacement } from './registry.js';
import { conditionOk, ctxForSource } from './values.js';

export interface ReplOutcome {
  ev: GameEvent;
  prevented: boolean;
}

export function* applyReplacements(g: G, ev0: GameEvent): Gen<ReplOutcome> {
  let ev = ev0;
  const used = new Set<string>();
  for (let round = 0; round < 12; round++) {
    // collect candidates
    const cands: GameObject[] = [];
    const seen = new Set<string>();
    const add = (o: GameObject | undefined) => {
      if (o && !seen.has(o.id)) { seen.add(o.id); cands.push(o); }
    };
    if (ev.card) add(g.obj(ev.card));
    for (const id of g.s.battlefield) add(g.obj(id));
    for (const p of g.s.seatOrder) for (const id of g.s.lists[p].command) add(g.obj(id));
    if (ev.source) add(g.obj(ev.source));
    // self-replacements first, then by timestamp
    cands.sort((a, b) => (a.id === ev.card ? -1 : 0) - (b.id === ev.card ? -1 : 0) || a.ts - b.ts);
    let applied = false;
    for (const o of cands) {
      const c = chars(g, o);
      for (let i = 0; i < c.replacements.length; i++) {
        const r = c.replacements[i];
        if (r.api !== ev.type) continue;
        const key = `${o.id}#${i}`;
        if (used.has(key)) continue;
        const h = getReplacement(r.api);
        if (!h) continue;
        const zone = r.params.ActiveZones ?? r.params.EffectZone;
        if (zone && !zone.toLowerCase().split(',').includes(o.zone) && !(o.id === ev.card)) continue;
        if (!zone && o.zone !== 'battlefield' && o.zone !== 'command' && o.id !== ev.card) continue;
        const rc = { g, source: o, controller: o.controller, repl: r, svars: c.svars };
        if (!conditionOk(ctxForSource(g, o, c.svars), r.params)) continue;
        if (!h.applies(rc, ev)) continue;
        used.add(key);
        const res = yield* h.apply(rc, ev);
        if (res.prevented) return { ev: res.ev, prevented: true };
        ev = res.ev;
        applied = true;
        break;
      }
      if (applied) break;
    }
    if (!applied) break;
  }
  return { ev, prevented: false };
}
