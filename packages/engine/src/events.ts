import { stepMatches } from './phases.js';
import type { PlayerId } from '@commandery/shared';
import { filterCtxFor, matchesFilter } from './filters.js';
// Event bus: `emit` finds triggered abilities (T: lines) and delayed triggers matching an event and queues them as
// pending triggers. They are put on the stack the next time a player would receive priority (CR 603.3).
import type { ScriptAbility } from '@commandery/shared';
import type { G } from './core.js';
import type { GameEvent, GameObject, LKI, PendingTrigger } from './state.js';
import { chars } from './characteristics.js';
import { getTrigger, type TrigCtx } from './registry.js';
import { svarAbility } from './abilities.js';
import { conditionOk, ctxForSource, evalNum, UnsupportedValue } from './values.js';
import { extraTriggerSources, staticAmount } from './statics.js';

const otherZoneCache = new Map<string, boolean>();
function usesOtherZones(g: G, o: GameObject): boolean {
  if (!o.cardId) return false;
  let r = otherZoneCache.get(o.cardId);
  if (r === undefined) {
    const d = g.def(o);
    r = !!d?.faces.some((f) => f.triggers.some((t) => t.params.TriggerZones && t.params.TriggerZones !== 'Battlefield') || f.keywords.some((k) => /^(Suspend|Madness|Recover|Haunt)\b/.test(k)));
    otherZoneCache.set(o.cardId, r);
  }
  return r;
}

/** "Whenever you discard one or more cards" (DiscardedAll): one event for a batch of discards by one player. */
export function emitDiscardedAll(g: G, player: PlayerId, ids: (string | undefined)[]): void {
  const cards = ids.filter((x): x is string => !!x);
  if (cards.length) emit(g, { type: 'DiscardedAll', player, amount: cards.length, card: cards[0], extra: { cards } });
}

/** Add to one of this turn's running counts. */
function bump(s: G['s'], key: string, n = 1): void {
  const t = (s.turnInfo.tally ??= {});
  t[key] = (t[key] ?? 0) + n;
}

export function emit(g: G, ev: GameEvent, lookback?: LKI[]): void {
  const s = g.s;
  // per-turn records for PlayerCount…$SacrificedThisTurn / CardsDiscardedThisTurn
  if ((ev.type === 'Sacrificed' || ev.type === 'Discarded') && ev.player) {
    const t = (s.turnInfo.tally ??= {});
    const k = `${ev.type === 'Sacrificed' ? 'sac' : 'disc'}:${ev.player}`;
    t[k] = (t[k] ?? 0) + 1;
    if (ev.type === 'Sacrificed' && (ev.oldId || ev.card)) (s.turnInfo.sacrificedIds ??= []).push({ by: ev.player, id: (ev.oldId ?? ev.card)! });
  }
  // a permanent entering under a non-owner's control starts out controlled by them (sba.ts ChangesController tracking)
  if (ev.type === 'ChangesZone' && ev.to === 'battlefield' && ev.card) { const o = s.objects[ev.card]; if (o && o.controller !== o.owner) (o.special ??= {}).lastCtrl = o.controller; }
  // counts read later in the turn (Count$ScryThisTurn, CountersAddedThisTurn, damage received, DamageThisTurn)
  if (ev.type === 'Foretold' && ev.player) bump(s, `foretell:${ev.player}`);
  if (ev.type === 'Scry' && ev.player) bump(s, `scry:${ev.player}`);
  if (ev.type === 'CounterAdded' && ev.card && ev.extra?.placer) bump(s, `ctr:${ev.extra.counter}:${ev.extra.placer}:${ev.card}`, ev.amount ?? 0);
  // "the first time counters have been put on that creature this turn" (Stalwart Successor)
  if (ev.type === 'CounterAdded' && ev.card) { ev.extra = { ...ev.extra, firstThisTurn: !s.turnInfo.tally?.[`ctrobj:${ev.card}`] }; bump(s, `ctrobj:${ev.card}`); }
  if (ev.type === 'DamageDone' && ev.target?.kind === 'object') bump(s, `dmgto:${ev.target.id}`, ev.amount ?? 0);
  if (ev.type === 'DamageDone' && ev.target?.kind === 'player' && ev.source) bump(s, `dmgpl:${ev.source}>${ev.target.id}`, ev.amount ?? 0);
  // Gravestorm: permanents put into a graveyard from the battlefield this turn
  if (ev.type === 'ChangesZone' && ev.from === 'battlefield' && ev.to === 'graveyard') { const t = (s.turnInfo.tally ??= {}); t.bf2gy = (t.bf2gy ?? 0) + 1; }
  const seen = new Set<string>();
  const cands: { obj: GameObject; lki?: LKI }[] = [];
  const add = (o: GameObject | undefined, lki?: LKI) => {
    if (o && !seen.has(o.id)) { seen.add(o.id); cands.push({ obj: o, lki }); }
  };
  for (const id of s.battlefield) add(s.objects[id]);
  for (const p of s.seatOrder) for (const id of s.lists[p].command) add(s.objects[id]);
  if (ev.card) add(s.objects[ev.card]);
  if (ev.type === 'ChangesZone' && ev.from === 'battlefield' && ev.cardLki && ev.oldId) add(ev.cardLki.obj, ev.cardLki);
  // "when you sacrifice CARDNAME" looks back too (Foul Emissary)
  if (ev.type === 'Sacrificed' && ev.cardLki && ev.oldId) add(ev.cardLki.obj, ev.cardLki);
  // permanents that left the battlefield at the same time as this one still "see" it (leaves-the-battlefield abilities look back in time, 603.10a)
  if (lookback && ((ev.type === 'ChangesZone' && ev.from === 'battlefield') || ev.type === 'Sacrificed')) for (const l of lookback) add(l.obj, l);
  if (ev.type === 'ChangesZone' || ev.type === 'SpellCast' || ev.type === 'Drawn' || ev.type === 'Phase' || ev.type === 'Discarded') {
    for (const p of s.seatOrder) for (const z of ['hand', 'graveyard', 'exile'] as const) for (const id of s.lists[p][z]) {
      const o = s.objects[id];
      if (o && usesOtherZones(g, o)) add(o);
    }
  }
  // "When this is put into your graveyard from your library / from anywhere" (Narcomoeba, a milled Serra Avatar): the card sees its own arrival
  const arrived = ev.type === 'ChangesZone' && ev.from !== 'battlefield' && (ev.to === 'graveyard' || ev.to === 'exile') ? ev.card : undefined;
  if (arrived) add(s.objects[arrived]);
  for (const { obj, lki } of cands) {
    if (obj.phasedOut) continue;
    const ch = lki ? lki.chars : chars(g, obj);
    const zoneNow = lki ? 'battlefield' : obj.zone;
    for (let ti = 0; ti < ch.triggers.length; ti++) {
      const trig = ch.triggers[ti];
      const handler = getTrigger(trig.api);
      if (!handler) continue;
      const zones = (trig.params.TriggerZones ?? (obj.variant ? 'Command' : 'Battlefield')).toLowerCase().split(',').map((z) => z.trim());
      // "When you cast this spell" (Ulamog, Old Stickfingers): a self SpellCast trigger works from the stack
      const selfCast = ev.type === 'SpellCast' && obj.id === ev.card && zoneNow === 'stack' && !trig.params.TriggerZones && /^SpellCast/.test(trig.api);
      // "When you cycle / discard this card": it is no longer in your hand, let alone on the battlefield, when that happens
      const selfGone = (ev.type === 'Cycled' || ev.type === 'Discarded') && obj.id === ev.card && !trig.params.TriggerZones && /\bCard\.Self\b/.test(trig.params.ValidCard ?? '');
      const selfArrived = !!arrived && obj.id === arrived && !trig.params.TriggerZones && /^ChangesZone/.test(trig.api) && /\bCard\.Self\b/.test(trig.params.ValidCard ?? '');
      if (!selfCast && !selfGone && !selfArrived && !zones.includes(zoneNow) && !zones.includes('all')) continue;
      // 603.6c: "put into a graveyard from anywhere" is not a leaves-the-battlefield ability, so a source that left with the card (or is
      // the card) is already gone (Sefris of the Hidden Ways). The ones about the card itself name no zone and still see their own arrival.
      if (lki && trig.params.TriggerZones && /^ChangesZone/.test(trig.api) && trig.params.Origin === 'Any' && trig.params.Destination === 'Graveyard') continue;
      let controller = lki ? lki.obj.controller : obj.controller;
      // "TriggerController$": someone other than the source's controller controls the trigger (Junji: "its owner"... the player who
      // controlled it as it died; Jenny: the damage source's controller; Khârn: the player who controlled it before)
      const tcw = trig.params.TriggerController;
      if (tcw) {
        const look = (id?: string) => (id ? s.objects[id] ?? s.lki[id]?.obj : undefined);
        const c = tcw === 'TriggeredCardController' ? look(ev.card ?? ev.oldId)?.controller ?? ev.cardLki?.obj.controller
          : tcw === 'TriggeredSourceController' ? look(ev.source)?.controller ?? ev.sourceLki?.obj.controller
            : tcw === 'TriggeredOriginalController' ? (ev.extra?.from as string | undefined) : undefined;
        if (c && s.players.some((p) => p.id === c)) controller = c;
      }
      const tc: TrigCtx = { g, source: obj, lki, controller, trig, svars: ch.svars };
      if (!matchesEvent(handler, tc, ev)) continue;
      if (!commonTriggerChecks(g, tc, ev)) continue;
      // Torpor Orb-likes: this event doesn't cause abilities to trigger
      if (trig.params.Static !== 'True' && staticAmount(g, 'DisableTriggers', lki ? lki.obj : obj, { event: ev, trigger: trig }) > 0) continue;
      if (trig.api === 'Always') { const k = alwaysKey(s.turn, obj.id, trig); s.abilityUses[k] = (s.abilityUses[k] ?? 0) + 1; }
      let exec = svarAbility(ch.svars, trig.params.Execute);
      if (!exec) continue;
      // a trigger granted by another card may name it (Grothama's "you may have it fight OriginalHost")
      if (trig.params.OriginalHostId) {
        const host = s.objects[trig.params.OriginalHostId];
        const text = exec.params.SpellDescription;
        exec = { ...exec, params: { ...exec.params, OriginalHostId: trig.params.OriginalHostId, ...(host && text ? { SpellDescription: text.replace(/ORIGINALHOST/g, g.face(host).name) } : {}) } };
      }
      // "the first time each turn" (FirstTime$, valiant): only the first matching event this turn triggers it
      if (trig.params.FirstTime === 'True' || trig.params.Valiant === 'True' || trig.params.FirstTimeCrewed === 'True') {
        const key = `first:${obj.id}:${ti}@${s.turn}`;
        const seen = s.abilityUses[key] ?? 0;
        s.abilityUses[key] = seen + 1;
        if (seen > 0) continue;
      }
      // "This ability triggers only once each turn" (ActivationLimit$ / ResolvedLimit$)
      const lim = trig.params.ActivationLimit ?? trig.params.ResolvedLimit;
      if (lim) {
        const key = `trig:${obj.id}:${ti}@${s.turn}`;
        const n = s.abilityUses[key] ?? 0;
        if (n >= parseInt(lim, 10)) continue;
        s.abilityUses[key] = n + 1;
      }
      queueTrigger(g, obj, lki, controller, trig, exec, ch.svars, tc.event ?? ev);
      // Panharmonicon-style statics: the trigger triggers an additional time (603.2d)
      if (trig.params.Static !== 'True') {
        for (const from of extraTriggerSources(g, lki ? lki.obj : obj, { event: ev, trigger: trig })) queueTrigger(g, obj, lki, controller, trig, exec, ch.svars, tc.event ?? ev, from);
      }
    }
  }
  // delayed triggers
  if (s.delayed.length) {
    for (const d of [...s.delayed]) {
      const handler = getTrigger(d.mode);
      if (!handler) continue;
      // NextTurn$ True: "at the beginning of the next turn's upkeep" never fires in the turn it was created
      if (d.params.NextTurn === 'True' && s.turn <= d.turn) continue;
      const srcObj = d.source ? s.objects[d.source] ?? d.lki?.obj ?? s.lki[d.source]?.obj : undefined;
      const fake = srcObj ?? firstObj(g);
      if (!fake) continue;
      const trig: ScriptAbility = { kind: 'T', api: d.mode, params: d.params, raw: '' };
      const tc: TrigCtx = { g, source: fake, lki: d.lki, controller: d.controller, trig, svars: d.svars, remembered: d.remembered };
      if (!matchesEvent(handler, tc, ev)) continue;
      s.pending.push({
        id: ++s.nextMisc, source: d.source ?? fake.id, lki: d.lki, controller: d.controller, ability: d.execute, trigger: trig, svars: d.svars, event: ev,
        isDelayed: true, remembered: [...d.remembered], desc: d.params.TriggerDescription ?? d.params.SpellDescription,
      });
      if (d.oneShot) s.delayed = s.delayed.filter((x) => x.id !== d.id);
    }
  }
}

function firstObj(g: G): GameObject | undefined {
  const id = g.s.battlefield[0];
  return id ? g.s.objects[id] : Object.values(g.s.objects)[0];
}

function matchesEvent(handler: ReturnType<typeof getTrigger> & object, tc: TrigCtx, ev: GameEvent): boolean {
  const events = handler.events ?? [tc.trig.api];
  if (!events.includes(ev.type)) return false;
  try {
    return handler.matches(tc, ev);
  } catch {
    return false;
  }
}

function commonTriggerChecks(g: G, tc: TrigCtx, _ev: GameEvent): boolean {
  const p = tc.trig.params;
  const ctrl = tc.controller;
  // "Whenever you cast an instant during your main phase" (Dovin's Acuity): Phase$ narrows non-phase triggers
  if (p.Phase && (tc.trig.api.startsWith('SpellCast') || tc.trig.api === 'Crewed' || tc.trig.api === 'Saddled') && !stepMatches(p.Phase, g.s.step)) return false;
  // narrowing words on the trigger line that must never be skipped: without them the trigger fires far too often
  const defender = (_ev as { defender?: { kind: string; id: string } }).defender;
  // "if it wasn't put onto the battlefield with this ability" (Kodama of the East Tree)
  if (p.NotThisAbility === 'True' && _ev.extra?.bySource === tc.source.id) return false;
  // "if defending player is poisoned" (Septic Rats)
  if (p.DefendingPlayerPoisoned === 'True') { const d = defender ? (defender.kind === 'player' ? defender.id : g.obj(defender.id)?.controller) : undefined; if (!d || g.player(d as never).poison <= 0) return false; }
  // "if a player has more cards in hand than each other player" (Sokenzan Renegade)
  if (p.APlayerHasMostCardsInHand === 'True') { const n = g.alivePlayers().map((x) => g.s.lists[x.id].hand.length).sort((a, b) => b - a); if (n.length > 1 && n[0] === n[1]) return false; }
  // "Whenever Canal Courier and/or one or more other creatures attack different players" 
  if (p.AttackDifferentPlayers === 'True' && new Set((g.s.combat?.attackers ?? []).filter((a) => g.obj(a.id)?.controller === ctrl).map((a) => a.defender)).size < 2) return false;
  // "if no colored mana was spent to cast it" (Void Mirror)
  if (p.NoColoredMana === 'True') { const spell = _ev.card ? g.obj(_ev.card) : undefined; if (!spell || (spell.cast?.colorsSpent.length ?? 0) > 0) return false; }
  // "Whenever a spell or ability causes its controller to shuffle their library" (Psychogenic Probe, Widespread Panic)
  if (p.ShuffleFromEffect === 'True' && !g.resolvingCtrl) return false;
  if (p.ShuffleBySelfControlled === 'True' && g.resolvingCtrl !== _ev.player) return false;
  // "becomes attached to ... with mana value less than or equal to that Aura's" (Eriette)
  if (p.TargetRelativeToSource?.includes('cmcLEX')) {
    const aura = _ev.card ? g.obj(_ev.card) : undefined, to = _ev.target?.kind === 'object' ? g.obj(_ev.target.id) : undefined;
    if (!aura || !to || !matchesFilter(filterCtxFor(g, ctrl, tc.source, { X: String(chars(g, aura).cmc) }), p.TargetRelativeToSource, to)) return false;
  }
  // "Whenever a creature deals combat damage to its owner" (The Beast, Deathless Prince)
  if (p.TargetRelativeToSource === 'Player.CardOwner') { const src = _ev.source ? g.obj(_ev.source) ?? g.s.lki[_ev.source]?.obj : undefined; if (!src || _ev.target?.id !== src.owner) return false; }
  // "deals damage to the single creature it targets" (Imodane), "an ability that targets a creature or player" (Ertha Jo)
  if (p.TargetRelativeToCause === 'Creature.targetedBy') {
    // a resolving spell has already left the stack (Imodane never triggered)
    const item = g.s.stack.find((i) => i.id === _ev.source);
    const aimed = item ? Object.values(item.targets).flat().map((t) => t.id) : g.resolvingSource === _ev.source ? g.resolvingTargets : [];
    if (!aimed.includes(_ev.target?.id ?? '')) return false;
  }
  // cast triggers check this themselves; a plain "activate an ability that targets ..." (Ertha Jo) is checked here
  if (p.TargetsValid && tc.trig.api === 'AbilityCast') {
    const item = g.s.stack.find((i) => i.id === (_ev.extra?.stackId as string | undefined));
    const fc = filterCtxFor(g, ctrl, tc.source, tc.svars);
    if (!item || !Object.values(item.targets).flat().some((t) => { const o = t.kind === 'object' ? g.obj(t.id) : undefined; return matchesFilter(fc, p.TargetsValid!, o ?? (t.id as never)); })) return false;
  }
  // evolve: the creature that entered has greater power or toughness than this one
  if (p.Condition === 'Evolve') {
    const e = _ev.card ? g.s.objects[_ev.card] : undefined;
    if (!e || e.id === tc.source.id) return false;
    const a = chars(g, e), b = chars(g, tc.source);
    if ((a.power ?? 0) <= (b.power ?? 0) && (a.toughness ?? 0) <= (b.toughness ?? 0)) return false;
  }
  if (p.PlayerTurn === 'True' && g.s.activePlayer !== ctrl) return false;
  // "if a player has more life than each other player" (Ghazbán Ogre, Wild Dogs)
  if (p.APlayerHasMoreLifeThanEachOther === 'True') { const l = g.alivePlayers().map((x) => x.life).sort((a, b) => b - a); if (l.length > 1 && l[0] === l[1]) return false; }
  if (p.OpponentTurn === 'True' && g.s.activePlayer === ctrl) return false;
  // "if you have the city's blessing" (Twilight Prophet) / "if you were the monarch as the turn began" (Knights of the Black Rose)
  if (p.Blessing === 'True' && !g.player(ctrl).cityBlessing) return false;
  if (p.BeginTurn === 'You' && g.s.turnInfo.monarchAtStart !== ctrl) return false;
  // "sacrifice it unless {W} was spent to cast it" (ManaNotSpent$ W, Court Hussar): no trigger when that mana was spent
  if (p.ManaNotSpent) {
    const spent = tc.source.cast?.colorsSpent ?? [];
    if (tc.source.cast && p.ManaNotSpent.split(/\s+/).every((c) => spent.includes(c as never))) return false;
  }
  const ctx = ctxForSource(g, tc.source, tc.svars);
  ctx.controller = ctrl;
  // "if you control three or more artifacts" (Metalcraft$ / Threshold$ / Delirium$ / Hellbent$ on the trigger line: Inventors' Fair)
  for (const w of ['Metalcraft', 'Threshold', 'Delirium', 'Hellbent']) if (p[w] === 'True' && !conditionOk(ctx, { Condition: w })) return false;
  // intervening "if" words on the trigger line itself (603.4): these were ignored, so the trigger fired even when false
  // CheckDefinedPlayer$ Opponent.isMonarch / You.hasInitiative: "if an opponent is the monarch" (603.4)
  if (p.CheckDefinedPlayer) {
    try {
      const fc = filterCtxFor(g, ctrl, tc.source, tc.svars);
      // "TriggeredDefender.withMostLife" (Scourge of the Throne): the property is tested on the player that was attacked, not on any player
      const dm = /^(TriggeredDefender|TriggeredDefendingPlayer)\.(.+)$/.exec(p.CheckDefinedPlayer);
      if (dm) {
        const d = (_ev as { defender?: { kind: string; id: string } }).defender;
        const def = d ? (d.kind === 'player' ? d.id : g.obj(d.id)?.controller) : undefined;
        if (!def || !matchesFilter(fc, `Player.${dm[2]}`, def)) return false;
      } else if (!g.alivePlayers().some((pl) => matchesFilter(fc, p.CheckDefinedPlayer!, pl.id))) return false;
    } catch { /* unknown player property: fire anyway */ }
  }
  // "if {R} was spent to cast it" (Gruul Scrapper, the Shadowmoor hybrids)
  if (p.ManaSpent) for (const sym of new Set(p.ManaSpent.trim().split(/\s+/))) if ((tc.source.cast?.byColor?.[sym as 'W'] ?? 0) < p.ManaSpent.trim().split(/\s+/).filter((x) => x === sym).length) return false;
  if (p.Adamant && !(tc.source.cast?.byColor && Object.entries(tc.source.cast.byColor).some(([col, n]) => (n ?? 0) >= 3 && (p.Adamant === 'Any' || col === ({ White: 'W', Blue: 'U', Black: 'B', Red: 'R', Green: 'G' } as Record<string, string>)[p.Adamant])))) return false;
  if (p.Revolt === 'True' && !g.s.turnInfo.entered.some((e) => e.from === 'battlefield' && e.controller === ctrl)) return false;
  if (p.Delirium === 'True' && !conditionOk(ctx, { Condition: 'Delirium' })) return false;
  if (p.LifeAmount) {
    const who = p.LifeTotal ?? 'You';
    if (who !== 'You') return true; // other players' life totals: not evaluated (support reports it)
    if (!/^(EQ|GE|LE|GT|LT|NE)/.test(p.LifeAmount) || !conditionOk(ctx, { CheckSVar: 'Count$YourLifeTotal', SVarCompare: p.LifeAmount })) return false;
  }
  // CheckOnTriggeredCard$ X GE4: the SVar is evaluated as if the triggering card were the source ("if 4 or more damage was dealt to it")
  if (p.CheckOnTriggeredCard) {
    const [name, cmpText] = p.CheckOnTriggeredCard.split(/\s+/);
    const ref = (_ev as { card?: string; oldId?: string });
    const o = (ref.card && g.s.objects[ref.card]) || (ref.oldId && g.s.objects[ref.oldId]) || undefined;
    const expr = tc.svars?.[name];
    if (o && expr && cmpText) {
      try {
        const c2 = ctxForSource(g, o, tc.svars);
        c2.controller = o.controller;
        const v = evalNum(c2, expr);
        const m = /^(EQ|GE|LE|GT|LT|NE)(\d+)$/.exec(cmpText);
        if (m) {
          const n = Number(m[2]);
          const ok = m[1] === 'EQ' ? v === n : m[1] === 'GE' ? v >= n : m[1] === 'LE' ? v <= n : m[1] === 'GT' ? v > n : m[1] === 'LT' ? v < n : v !== n;
          if (!ok) return false;
        }
      } catch { /* unsupported value: fire anyway */ }
    }
  }
  try {
    if (p.IsPresent2 && !conditionOk(ctx, { IsPresent: p.IsPresent2, PresentCompare: p.PresentCompare2 ?? 'GE1', PresentZone: p.PresentZone2 ?? 'Battlefield', ...(p.PresentPlayer2 ? { PresentPlayer: p.PresentPlayer2 } : {}) })) return false;
    // "PresentDefined$ Self": the IsPresent filter applies to this object only ("if it's untapped", "if it has no counters")
    if (p.PresentDefined === 'Self' && p.IsPresent) {
      const rest = { ...p }; delete rest.IsPresent; delete rest.PresentCompare; delete rest.PresentZone; delete rest.PresentDefined;
      if (!conditionOk(ctx, { ConditionPresent: p.IsPresent, ConditionCompare: p.PresentCompare ?? 'GE1', ConditionDefined: 'Self' }, 'Condition')) return false;
      return conditionOk(ctx, rest);
    }
  } catch (e) { if (!(e instanceof UnsupportedValue)) throw e; }
  try { return conditionOk(ctx, p); } catch (e) {
    // CR 603.4 condition we cannot evaluate: fire the trigger anyway; its resolution falls back to manualResolve if needed.
    if (e instanceof UnsupportedValue) return true;
    throw e;
  }
}

function queueTrigger(g: G, source: GameObject, lki: LKI | undefined, controller: string, trigger: ScriptAbility, ability: ScriptAbility, svars: Record<string, string>, ev: GameEvent, extraFrom?: string): void {
  g.s.pending.push({
    id: ++g.s.nextMisc, source: source.id, lki: lki ?? (source.zone !== 'battlefield' ? undefined : undefined), controller, ability, trigger, svars, event: ev,
    desc: trigger.params.TriggerDescription, ...(extraFrom !== undefined ? { extraFrom } : {}),
  } as PendingTrigger);
}

/** Queue a keyword-generated or synthetic triggered ability directly. */
export function queueSyntheticTrigger(g: G, source: GameObject, ability: ScriptAbility, svars: Record<string, string>, ev: GameEvent, desc: string): void {
  g.s.pending.push({
    id: ++g.s.nextMisc, source: source.id, controller: source.controller, ability, trigger: { kind: 'T', api: 'Synthetic', params: {}, raw: '' }, svars, event: ev, desc,
  });
}

export function alwaysKey(turn: number, sourceId: string, trig: { raw: string; params: Record<string, string> }): string {
  return `always:${sourceId}:${trig.raw.length}:${trig.params.Execute ?? ''}@${turn}`;
}
