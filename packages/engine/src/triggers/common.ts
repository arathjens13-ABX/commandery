// Helpers shared by trigger matchers.
import type { PlayerId } from '@commandery/shared';
import type { TrigCtx } from '../registry.js';
import type { GameEvent, GameObject } from '../state.js';
import { matchesFilter, filterCtxFor, type FilterCtx } from '../filters.js';

/** FilterCtx for evaluating ValidX params of a trigger line relative to the trigger's source. */
export function trigFc(tc: TrigCtx, ev?: GameEvent): FilterCtx {
  const src = tc.lki ? tc.lki.obj : tc.source;
  const fc = filterCtxFor(tc.g, tc.controller, src, tc.svars);
  fc.selfIds = [tc.source.id];
  if (tc.lki) fc.selfIds.push(tc.lki.obj.id);
  // a card that moved is "the same" as the trigger source if the event links its old id and new id
  if (ev?.card === tc.source.id && ev.oldId) fc.selfIds.push(ev.oldId);
  if (ev?.cardLki && ev.oldId) {
    fc.lki = new Map([[ev.oldId, { obj: ev.cardLki.obj, chars: ev.cardLki.chars }]]);
  }
  fc.eventPlayer = ev?.player;
  fc.activator = ev?.player;
  if (tc.remembered?.length) fc.remembered = [...(fc.remembered ?? []), ...tc.remembered];
  // "Card.IsRemembered" / "IsImprinted" on a trigger line mean what the card itself remembers (Sower of Discord's chosen players)
  if (src?.remembered?.length) fc.remembered = [...(fc.remembered ?? []), ...src.remembered];
  if (src?.imprinted?.length) fc.imprinted = src.imprinted;
  return fc;
}

/** The object an event is "about" (for ChangesZone leaving the battlefield: its last-known copy). */
export function eventCard(tc: TrigCtx, ev: GameEvent): GameObject | undefined {
  if (ev.from === 'battlefield' && ev.cardLki && ev.type === 'ChangesZone') return ev.cardLki.obj;
  if (ev.card) return tc.g.obj(ev.card) ?? (ev.cardLki?.obj);
  return ev.cardLki?.obj;
}

/** Evaluate `ValidCard$`-style param on the event card; absent param = true. */
export function validCard(tc: TrigCtx, ev: GameEvent, key = 'ValidCard', obj?: GameObject): boolean {
  const spec = tc.trig.params[key];
  if (spec === undefined) return true;
  const o = obj ?? eventCard(tc, ev);
  if (!o) return false;
  return matchesFilter(trigFc(tc, ev), spec, o);
}

export function validPlayer(tc: TrigCtx, ev: GameEvent, key: string, player: PlayerId | undefined): boolean {
  const spec = tc.trig.params[key];
  if (spec === undefined) return true;
  if (!player) return false;
  return matchesFilter(trigFc(tc, ev), spec, player);
}

export function zoneMatch(spec: string | undefined, zone: string | undefined): boolean {
  if (spec === undefined || spec === 'Any') return true;
  if (!zone) return false;
  return spec.split(',').map((s) => s.trim().toLowerCase()).includes(zone);
}
