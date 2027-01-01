import type { PlayerId } from '@commandery/shared';
import type { G } from './core.js';
import type { GameObject } from './state.js';
import { chars } from './characteristics.js';
import { getStatic, type StaticCtx } from './registry.js';
import { conditionOk, ctxForSource, UnsupportedValue } from './values.js';
import { UnsupportedDefined } from './defined.js';

export function activeStatics(g: G, mode: string, also?: GameObject): StaticCtx[] {
  const out: StaticCtx[] = [];
  const scan = (o: GameObject) => {
    if (o.phasedOut) return;
    const c = chars(g, o);
    for (const st of c.statics) {
      // Forge allows comma lists
      const modes = st.api.split(',');
      if (!modes.includes(mode)) continue;
      // Lost in Thought, Volrath's Curse
      if (st.params.IgnoreEffectCost && g.s.turnInfo.ignored?.includes(o.id)) continue;
      const zone = (st.params.EffectZone ?? 'Battlefield').toLowerCase();
      if (zone !== 'all' && !zone.split(',').includes(o.zone)) continue;
      try { if (!conditionOk(ctxForSource(g, o, c.svars), st.params)) continue; } catch (e) { if (e instanceof UnsupportedValue || e instanceof UnsupportedDefined) continue; throw e; }
      out.push({ g, source: o, controller: o.controller, st, svars: c.svars });
    }
  };
  for (const id of g.s.battlefield) { const o = g.s.objects[id]; if (o) scan(o); }
  for (const p of g.s.seatOrder) for (const id of g.s.lists[p].command) { const o = g.s.objects[id]; if (o) scan(o); }
  for (const it of g.s.stack) if (it.kind === 'spell') { const o = g.s.objects[it.sourceId]; if (o && o.zone === 'stack') scan(o); }
  // CR 601.2f: a commander being cast has left the command zone
  if (also && !g.s.battlefield.includes(also.id) && also.zone !== 'stack' && !(also.zone === 'command' && g.s.lists[also.owner].command.includes(also.id))) scan(also);
  for (const e of g.s.effects) {
    if (!e.st || !e.st.line.api.split(',').includes(mode)) continue;
    if (e.onlyTurnOf && (g.s.activePlayer !== e.onlyTurnOf || g.s.turn <= e.turn)) continue;
    const src = (e.source ? g.s.objects[e.source] ?? g.s.lki[e.source]?.obj : undefined) ?? g.s.objects[g.s.battlefield[0]] ?? Object.values(g.s.objects)[0];
    if (!src) continue;
    try { if (!conditionOk(ctxForSource(g, src, e.st.svars), e.st.line.params)) continue; } catch { continue; }
    out.push({ g, source: src, controller: e.controller, st: e.st.line, svars: e.st.svars, remembered: e.st.remembered, from: e.from ?? '' });
  }
  return out;
}

export function queryStatic(g: G, mode: string, subject: GameObject | PlayerId | null, extra?: Record<string, unknown>): boolean {
  const own = mode === 'CastWithFlash' && subject && typeof subject !== 'string' ? subject : undefined;
  for (const sc of activeStatics(g, mode, own)) {
    const h = getStatic(mode);
    if (h?.applies && h.applies(sc, subject, extra)) return true;
  }
  return false;
}
export function extraTriggerSources(g: G, subject: GameObject, extra: Record<string, unknown>): string[] {
  const h = getStatic('Panharmonicon');
  return activeStatics(g, 'Panharmonicon').flatMap((sc) => {
    const n = h?.amount?.(sc, subject, extra) ?? 0;
    return Array<string>(Math.max(0, n)).fill(sc.from ?? `[[${sc.source.id}]]`);
  });
}
export function staticAmount(g: G, mode: string, subject: GameObject | PlayerId | null, extra?: Record<string, unknown>): number {
  let t = 0;
  const own = (mode === 'ReduceCost' || mode === 'RaiseCost') && subject && typeof subject !== 'string' ? (subject as GameObject) : undefined;
  for (const sc of activeStatics(g, mode, own)) {
    const h = getStatic(mode);
    if (h?.amount) { try { t += h.amount(sc, subject, extra); } catch (e) { if (own && (e instanceof UnsupportedValue || e instanceof UnsupportedDefined)) continue; throw e; } }
  }
  return t;
}
