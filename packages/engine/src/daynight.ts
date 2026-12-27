// Day and night (726) and daybound / nightbound (702.145). Daybound permanents are transforming double-faced cards whose back face is
// nightbound: while it's night they show their nightbound face, while it's day their daybound face. If a daybound permanent is on the
// battlefield while it's neither day nor night, it becomes day (726.2, checked with state-based actions here).
import type { G } from './core.js';
import type { GameObject } from './state.js';
import { emit } from './events.js';
import { queryStatic } from './statics.js';
import { keywordName } from './registry.js';

function faceHas(g: G, o: GameObject, idx: number, kw: string): boolean {
  const f = g.def(o)?.faces[idx];
  return !!f && f.keywords.some((k) => keywordName(k) === kw);
}
function isDayNightCard(g: G, o: GameObject): boolean {
  if (o.faceDown || o.token || o.copyFace) return false;
  return faceHas(g, o, 0, 'Daybound') || faceHas(g, o, 1, 'Nightbound') || faceHas(g, o, 0, 'Nightbound');
}

export function setDayNight(g: G, v: 'day' | 'night'): void {
  const was = g.s.dayNight;
  if (was === v || queryStatic(g, 'CantChangeDayTime', null, { to: v })) return;
  g.s.dayNight = v;
  g.log(`It becomes ${v}.`, { kind: 'game' });
  g.touch();
  syncDayNight(g);
  if (was) emit(g, { type: 'DayTimeChanges', extra: { to: v } });
}

/** Daybound/nightbound permanents show the face that matches day/night (they transform as it changes). Returns true if anything changed. */
export function syncDayNight(g: G): boolean {
  let changed = false;
  const s = g.s;
  for (const id of s.battlefield) {
    const o = s.objects[id];
    if (!o || o.phasedOut || !isDayNightCard(g, o)) continue;
    if (!s.dayNight) { s.dayNight = 'day'; g.log('It becomes day.', { kind: 'game' }); changed = true; }
    const want = s.dayNight === 'night' ? 1 : 0;
    if (g.def(o)!.faces.length < 2 || o.faceIndex === want || queryStatic(g, 'CantTransform', o)) continue;
    if (want === 1 && !faceHas(g, o, 0, 'Daybound')) continue;
    if (want === 0 && !faceHas(g, o, 1, 'Nightbound')) continue;
    o.faceIndex = want;
    changed = true;
    g.log(`${g.r(o)} transforms.`);
    emit(g, { type: 'Transformed', card: o.id, player: o.controller });
  }
  if (changed) g.touch();
  return changed;
}
