// "You control enchanted creature" (Control Magic, Mind Control's static cousins, In Bolas's Clutches): a Continuous static
// with GainControl$ (layer 2). Checked with the state-based actions: an affected permanent's controller becomes the static's
// controller; when the static stops applying (aura gone, condition off) it goes back to whoever controlled it before.
import type { G } from '../core.js';
import type { GameObject } from '../state.js';
import { activeStatics } from '../statics.js';
import { matchesFilter, filterCtxFor } from '../filters.js';
import { resolveDefined } from '../defined.js';
import { ctxForSource } from '../values.js';

export function applyControlStatics(g: G): boolean {
  const want = new Map<string, { ctrl: string; ts: number }>();
  let statics;
  try { statics = activeStatics(g, 'Continuous'); } catch { return false; }
  for (const sc of statics) {
    const p = sc.st.params;
    if (!p.GainControl) continue;
    const src = sc.source;
    let ctrl = sc.controller;
    if (p.GainControl !== 'You' && p.GainControl !== 'True') {
      try { ctrl = resolveDefined(ctxForSource(g, src, sc.svars), p.GainControl).players[0] ?? ctrl; } catch { /* keep You */ }
    }
    const fc = filterCtxFor(g, sc.controller, src, sc.svars);
    let objs: GameObject[];
    const d = p.AffectedDefined;
    if (d === 'Enchanted' || d === 'Equipped' || d === 'AttachedBy Self') objs = src.attachedTo && g.s.objects[src.attachedTo] ? [g.s.objects[src.attachedTo]] : [];
    else if (d === 'Self') objs = [src];
    else if (d) continue;
    else objs = g.inZone('battlefield').filter((o) => p.Affected && matchesFilter(fc, p.Affected, o));
    if (d && p.Affected) objs = objs.filter((o) => matchesFilter(fc, p.Affected, o));
    const ts = src.ctrlTs ?? 0;
    for (const o of objs) {
      if (o.zone !== 'battlefield') continue;
      const cur = want.get(o.id);
      if (!cur || ts >= cur.ts) want.set(o.id, { ctrl, ts });
    }
  }
  let changed = false;
  for (const id of g.s.battlefield) {
    const o = g.s.objects[id];
    if (!o) continue;
    const w = want.get(id);
    const was = o.special?.ctrlBeforeStatic;
    // whoever had it before may have left the game since: it then goes to its owner (800.4a)
    const base = typeof was === 'string' && !g.s.players.some((pl) => pl.id === was && pl.status === 'playing') ? o.owner : was;
    // 613.7: control effects apply in timestamp order, so a later one (Act of Treason, Homeward Path) beats an older static
    const later = g.s.effects.filter((e) => e.mods.control !== undefined && e.objs?.includes(id) && e.ts > (w?.ts ?? Infinity));
    if (w && later.length) continue;
    if (!w && typeof base === 'string') {
      // the static ended underneath a one-shot effect: that effect now falls back to the original controller
      const over = g.s.effects.filter((e) => e.mods.control !== undefined && e.objs?.includes(id) && e.mods.control === o.controller);
      if (over.length) {
        for (const e of over) if (e.mods.prevControl) e.mods.prevControl[id] = base;
        delete o.special!.ctrlBeforeStatic;
        changed = true;
        continue;
      }
    }
    if (w) {
      if (o.controller !== w.ctrl) {
        if (typeof base !== 'string') (o.special ??= {}).ctrlBeforeStatic = o.controller;
        o.controller = w.ctrl;
        o.ctrlTs = g.ts();
        g.log(`${g.pn(w.ctrl)} gains control of ${g.r(o)}.`);
        changed = true;
      }
    } else if (typeof base === 'string') {
      delete o.special!.ctrlBeforeStatic;
      if (o.controller !== base) {
        o.controller = base;
        o.ctrlTs = g.ts();
        g.log(`${g.pn(base)} regains control of ${g.r(o)}.`);
        changed = true;
      }
    }
  }
  if (changed) g.touch();
  return changed;
}
