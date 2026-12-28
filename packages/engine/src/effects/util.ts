// Shared helpers for effect handlers.
import { chars, hasKeyword, keywordGivers } from '../characteristics.js';
import { fitPicks, mostPicks, type PickRule, type PlayerId, type ScriptAbility } from '@commandery/shared';
import type { GameObject } from '../state.js';
import type { Ctx } from '../registry.js';
import type { G } from '../core.js';
import type { Gen } from '../util.js';
import { resolveDefined } from '../defined.js';
import { evalNum } from '../values.js';
import { chainOf } from '../abilities.js';
import { EngineUnsupported } from '../resolve.js';
import { filterCtxOf, matchesFilter } from '../filters.js';

/** Which of `objs` are indestructible, and the log lines that say so and why. Ask before anything is destroyed: what makes them
 * indestructible may be destroyed at the same time (Call the Spirit Dragons under Nevinyrral's Disk). */
export function indestructibleAmong(g: G, objs: GameObject[]): { ids: Set<string>; tell: () => void } {
  const ids = new Set<string>();
  const why = new Map<string, Map<string, { ref: string; n: number }>>();
  for (const o of objs) {
    if (!hasKeyword(chars(g, o), 'Indestructible')) continue;
    ids.add(o.id);
    const from = keywordGivers(g, o, 'Indestructible').map((id) => g.r(id)).join(' and ');
    const group = why.get(from) ?? new Map<string, { ref: string; n: number }>();
    why.set(from, group);
    // equal tokens are counted; anything face down stays on its own, so that nobody learns which ones are alike
    const key = o.token && !o.faceDown ? `token:${g.nameOf(o)}` : o.id;
    const same = group.get(key);
    if (same) same.n++; else group.set(key, { ref: g.r(o), n: 1 });
  }
  return { ids, tell: () => { for (const [from, group] of why) g.log(`Survived, indestructible${from && ` from ${from}`}: ${[...group.values()].map((x) => (x.n > 1 ? `${x.ref} ×${x.n}` : x.ref)).join(', ')}.`); } };
}

/** Objects and players an effect applies to: targets when the ability targets, else `Defined$` (default given). */
export function subjects(ctx: Ctx, ab: ScriptAbility, defaultDef?: string): { objects: GameObject[]; players: PlayerId[] } {
  const p = ab.params;
  // as in Forge, a Defined$ naming someone else wins over the targets: "you gain 2 life for each creature target player controls", "for each creature target player controls, create a copy"
  if (p.ValidTgts !== undefined && p.Defined === 'You') return { objects: [], players: [ctx.controller] };
  if (p.ValidTgts !== undefined && p.Defined?.startsWith('Valid ')) return { objects: resolveDefined(ctx, p.Defined).objects, players: [] };
  if (p.ValidTgts !== undefined) {
    const objects: GameObject[] = [];
    const players: PlayerId[] = [];
    for (const t of ctx.targets) {
      if (t.kind === 'player') players.push(t.id);
      else { const o = ctx.g.obj(t.id); if (o) objects.push(o); }
    }
    // "Defined$ Targeted.ChosenType": the target only counts if it also passes the narrowing filter
    if (p.Defined && /^Targeted\./.test(p.Defined)) {
      const keep = new Set(resolveDefined(ctx, p.Defined).objects.map((o) => o.id));
      for (let i = objects.length - 1; i >= 0; i--) if (!keep.has(objects[i].id)) objects.splice(i, 1);
    }
    if (p.Defined === 'TargetedAndYou' && !players.includes(ctx.controller)) players.unshift(ctx.controller);
    // ThisDefinedAndTgts$ Self: "return CARDNAME and target creature you control" (the source is affected too, untargeted)
    const andTargets = p.ThisDefinedAndTgts ?? (p.Defined === 'Self & Targeted' ? 'Self' : undefined);
    if (andTargets) for (const o of resolveDefined(ctx, andTargets).objects) if (ctx.g.obj(o.id) && !objects.some((x) => x.id === o.id)) objects.unshift(ctx.g.obj(o.id)!);
    // Radiance (Cleansing Beam, Bathe in Light): "target creature and each other creature that shares a color with it"
    if (p.Radiance === 'True') for (const t of [...objects]) {
      const cols = chars(ctx.g, t).colors;
      if (!cols.length) continue;
      for (const o of ctx.g.inZone('battlefield')) if (!objects.includes(o) && chars(ctx.g, o).types.includes('creature') && chars(ctx.g, o).colors.some((c) => cols.includes(c))) objects.push(o);
    }
    return { objects, players };
  }
  const def = p.Defined ?? defaultDef;
  if (!def) return { objects: [], players: [] };
  const r = resolveDefined(ctx, def);
  return { objects: r.objects.filter((o) => ctx.g.obj(o.id) === o || ctx.g.obj(o.id)), players: r.players };
}

/** Current (live) version of an object, following the object through zone changes only via its id. */
export function live(ctx: Ctx, o: GameObject): GameObject | undefined {
  return ctx.g.obj(o.id);
}

export function playersOf(ctx: Ctx, ab: ScriptAbility, defaultDef = 'You', key = 'Defined'): PlayerId[] {
  const p = ab.params;
  if (p.ValidTgts !== undefined && p[key] === 'You') return [ctx.controller];
  if (p.ValidTgts !== undefined) {
    const ts = ctx.targets.filter((t) => t.kind === 'player').map((t) => t.id);
    // Defined$ TargetedAndYou: the targeted player(s) and you (Princess Irulan: "You and target opponent each draw two cards")
    if (p[key] === 'TargetedAndYou' && !ts.includes(ctx.controller)) ts.unshift(ctx.controller);
    return ts;
  }
  const def = p[key] ?? defaultDef;
  return [...new Set(resolveDefined(ctx, def).players)].filter((x) => ctx.g.s.players.some((pl) => pl.id === x && pl.status === 'playing'));
}

export function num(ctx: Ctx, ab: ScriptAbility, key: string, dflt: number): number {
  const v = ab.params[key];
  if (v === undefined) return dflt;
  return evalNum(ctx, v);
}

/** Ask `player` to choose between min and max cards of `from` (auto when forced). */
export function* chooseCards(ctx: Ctx, player: PlayerId, from: GameObject[], min: number, max: number, prompt: string, purpose: 'other' | 'additionalCost' = 'other', rule?: PickRule, take = false): Gen<GameObject[]> {
  const g = ctx.g;
  min = Math.min(min, from.length);
  max = Math.min(max, from.length);
  if (rule) { max = Math.min(max, mostPicks(rule, from.map((o) => o.id))); min = Math.min(min, max); }
  if (max <= 0 || from.length === 0) return [];
  if (min === max && from.length === min) return [...from];
  const resp = yield { kind: 'chooseCards', purpose, player, prompt, sourceId: ctx.source?.id, from: from.map((o) => o.id), min, max, cancellable: false, ...(rule ? { rule } : {}), ...(take && from.length === 1 ? { suggested: [from[0].id] } : {}) };
  const ids = resp.kind === 'cards' ? resp.cards : fitPicks(rule, from.map((o) => o.id), min);
  return ids.map((id) => g.mustObj(id));
}

// ---- rules for picking several cards in one go (shared/pickRule.ts) ----
const byId = <T>(from: GameObject[], f: (o: GameObject) => T): Record<string, T> => Object.fromEntries(from.map((o) => [o.id, f(o)]));

export function distinctRule(g: G, from: GameObject[], what: 'name' | 'power' | 'mana value'): PickRule {
  const key = byId(from, (o) => (what === 'name' ? g.nameOf(o) : String((what === 'power' ? chars(g, o).power : chars(g, o).cmc) ?? 0)));
  return { text: `Each card must have a different ${what}`, distinct: { what, key } };
}

export function totalRule(g: G, from: GameObject[], what: 'power' | 'mana value', max: number): PickRule {
  return { text: `Total ${what} ${max} or less`, total: { what, max, value: byId(from, (o) => (what === 'power' ? chars(g, o).power : chars(g, o).cmc) ?? 0) } };
}

/** One card for each kind; `fits` says whether a card is of that kind. */
export function slotsRule(from: GameObject[], labels: string[], fits: (o: GameObject, slot: number) => boolean, text = `One of each: ${labels.join(', ')}`, cover = false): PickRule {
  return { text, slots: { labels, of: byId(from, (o) => labels.flatMap((_, s) => (fits(o, s) ? [s] : []))), ...(cover ? { cover } : {}) } };
}

export function* yesNo(ctx: Ctx, player: PlayerId, prompt: string): Gen<boolean> {
  const resp = yield { kind: 'chooseOption', purpose: 'optional', player, prompt, sourceId: ctx.source?.id, options: [{ id: 'yes', label: 'Yes' }, { id: 'no', label: 'No' }], min: 1, max: 1, cancellable: false };
  return resp.kind === 'options' && resp.ids[0] === 'yes';
}

/** RememberAmount$ True / RememberCounteredCMC$ True: Forge remembers a number, read back by Count$RememberedNumber. */
export function rememberNumber(ctx: Ctx, ab: { params: Record<string, string | undefined> }, n: number, param = 'RememberAmount'): void {
  // RememberRemoved$ True ("for each counter removed this way": Noosegraf Mob, Coalition Relic): one entry per counter, read by Count$RememberedSize
  if (ab.params.RememberRemoved === 'True') for (let i = 0; i < Math.min(n, 5000); i++) ctx.remembered.push(`removed:${i}`);
  if (ab.params[param] !== 'True') return;
  ctx.scratch.rememberedNumber = (Number(ctx.scratch.rememberedNumber) || 0) + n;
}

export function remember(ctx: Ctx, ids: string[]): void {
  for (const id of ids) if (!ctx.remembered.includes(id)) ctx.remembered.push(id);
}

/** Abilities run from inside another effect (Branch, Repeat, GenericChoice...) cannot ask for targets mid-resolution: send them to manual. */
export function ensureUntargeted(ctx: Ctx, ab: ScriptAbility): void {
  for (const e of chainOf(ctx.svars, ab)) if (e.ab.params.ValidTgts !== undefined) throw new EngineUnsupported(`${e.ab.api} needs targets chosen during resolution`);
}

/** ReplaceDyingDefined$ X: "if it would die this turn, exile it instead" (ops.moveObject reads special.exileIfDiesTurn).
 *  "ThisTargetedCard.Creature" means the targets that are creatures. */
export function markExileIfDies(ctx: Ctx, spec: string | undefined): void {
  if (!spec) return;
  const g = ctx.g;
  let objs: GameObject[];
  const m = /^ThisTargetedCard(?:\.(.+))?$/.exec(spec);
  if (m) {
    const fc = filterCtxOf(ctx);
    objs = ctx.targets.filter((t) => t.kind === 'object').map((t) => g.obj(t.id)).filter((o): o is GameObject => !!o && (!m[1] || matchesFilter(fc, m[1], o)));
  } else objs = resolveDefined(ctx, spec).objects;
  for (const o of objs) { const cur = g.obj(o.id); if (cur && cur.zone === 'battlefield') (cur.special ??= {}).exileIfDiesTurn = g.s.turn; }
}

/** *All effects with `ValidTgts$ Player|Opponent` ("tap all creatures target player controls", Sleep; "destroy all nonland permanents target opponent controls"):
 * Forge restricts the affected cards to those the targeted player(s) control, even when ValidCards doesn't say TargetedPlayerCtrl. */
export function onlyTargetedPlayers<T extends GameObject>(ctx: Ctx, ab: ScriptAbility, objs: T[]): T[] {
  if (!ab.params.ValidTgts || /TargetedPlayer|TargetedControlledBy|TargetedOwnedBy/.test(ab.params.ValidCards ?? '')) return objs;
  const players = new Set<string>();
  for (const t of ctx.targets ?? []) if (t.kind === 'player') players.add(t.id);
  if (!players.size) return objs;
  return objs.filter((o) => players.has(o.zone === 'battlefield' ? o.controller : o.owner));
}

/** "All ..." effects that name whose permanents they mean (Controller$ TriggeredPlayer, Defined$ TargetedOrController): only those players' permanents. */
export function onlyOf<T extends GameObject>(ctx: Ctx, who: string | undefined, objs: T[]): T[] {
  if (who === undefined) return objs;
  const { players } = resolveDefined(ctx, who);
  return objs.filter((o) => players.includes(o.controller));
}

/** Chooser$ <Defined>: the player who makes the pick on an effect's line (otherwise its controller). */
export function chooserOf(ctx: Ctx, ab: { params: Record<string, string | undefined> }): PlayerId {
  return ab.params.Chooser ? resolveDefined(ctx, ab.params.Chooser).players[0] ?? ctx.controller : ctx.controller;
}
