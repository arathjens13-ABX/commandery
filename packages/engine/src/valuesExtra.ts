// Additional Count$ / <Defined>$ / PlayerCount* values (WS-C1).
import { registerValue, getFilterProp } from './registry.js';
import type { Ctx } from './registry.js';
import type { GameObject } from './state.js';
import type { PlayerId } from '@commandery/shared';
import { matchesFilter } from './filters.js';
import { filterCtxOf } from './filters.js';
import { resolveDefined, objOrLki, UnsupportedDefined, votedOpponents } from './defined.js';
import { chars } from './characteristics.js';
import { evalNum, evalValue, counterKey, UnsupportedValue } from './values.js';

function numColors(ctx: Ctx, o: GameObject): number {
  const lki = ctx.g.s.lki[o.id];
  return (lki ? lki.chars : chars(ctx.g, o)).colors.length;
}
function charsFor(ctx: Ctx, o: GameObject) {
  const lki = ctx.g.s.lki[o.id];
  return lki ? lki.chars : chars(ctx.g, o);
}

/** <Defined>$<Property>: sums a property over the objects/players the Defined string refers to. */
function definedNs(ns: string, def: string): void {
  registerValue(`${ns}$*`, (ctx, arg, full) => {
    const rest = full.slice(full.indexOf('$') + 1);
    const sp = rest.indexOf(' ');
    const key = sp < 0 ? rest : rest.slice(0, sp);
    const farg = sp < 0 ? '' : rest.slice(sp + 1).trim();
    let r;
    try { r = resolveDefined(ctx, def); } catch (e) { if (e instanceof UnsupportedDefined) throw new UnsupportedValue(full); throw e; }
    const objs = r.objects.map((o) => objOrLki(ctx, o.id) ?? o);
    const sum = (f: (o: GameObject) => number) => objs.reduce((a, o) => a + f(o), 0);
    const psum = (f: (p: PlayerId) => number) => r.players.reduce((a, p) => a + f(p), 0);
    const g = ctx.g;
    void arg;
    switch (key) {
      case 'CardPower': return sum((o) => charsFor(ctx, o).power ?? 0);
      case 'GreatestCardPower': return Math.max(0, ...objs.map((o) => charsFor(ctx, o).power ?? 0));
      case 'CardToughness': return sum((o) => charsFor(ctx, o).toughness ?? 0);
      case 'CardManaCost': case 'CardManaCostLKI': return sum((o) => charsFor(ctx, o).cmc);
      case 'CardNumColors': return sum((o) => numColors(ctx, o));
      case 'DifferentCardManaCost': return new Set(objs.map((o) => charsFor(ctx, o).cmc)).size;
      case 'DifferentCardNames': return new Set(objs.map((o) => charsFor(ctx, o).name)).size;
      case 'Colors': return new Set(objs.flatMap((o) => charsFor(ctx, o).colors)).size;
      case 'CastTotalManaSpent': return sum((o) => o.cast?.manaSpent ?? 0);
      case 'Amount': return objs.length + r.players.length;
      case 'LifeTotal': return psum((p) => g.player(p).life);
      case 'CardsInHand': return psum((p) => g.s.lists[p].hand.length);
      case 'CardsInLibrary': return psum((p) => g.s.lists[p].library.length);
      case 'CardsInGraveyard': return psum((p) => g.s.lists[p].graveyard.length);
      case 'CreaturesInPlay': return psum((p) => g.battlefieldOf(p).filter((o) => chars(g, o).types.includes('creature')).length);
      case 'Valid': {
        const fc = filterCtxOf(ctx);
        // a player namespace counts what that player controls ("TriggeredTarget$Valid Land.YouCtrl": lands that player controls)
        if (!objs.length && r.players.length) return psum((p) => { const pf = filterCtxOf(ctx); pf.controller = p; return g.inZone('battlefield').filter((o) => matchesFilter(pf, farg, o)).length; });
        return objs.filter((o) => matchesFilter(fc, farg, o)).length + r.players.filter((p) => matchesFilter(fc, farg, p)).length;
      }
      default:
        if (key.startsWith('CardCounters.')) {
          const t = key.slice('CardCounters.'.length);
          return sum((o) => (t === 'ALL' ? Object.values(o.counters).reduce((a, b) => a + b, 0) : o.counters[counterKey(t)] ?? 0));
        }
        throw new UnsupportedValue(full);
    }
  });
}
const DEFS: Record<string, string> = {
  ParentTargeted: 'ParentTarget', TriggeredCard: 'TriggeredCard', Triggered: 'TriggeredCard', RememberedLKI: 'Remembered', TriggerRemembered: 'Remembered',
  TriggeredAttacker: 'TriggeredAttacker', Enchanted: 'Enchanted', Equipped: 'Equipped', Imprinted: 'Imprinted', Exiled: 'Exiled', Sacrificed: 'Sacrificed', Discarded: 'Discarded',
  TriggeredTarget: 'TriggeredTarget', TargetedPlayer: 'TargetedPlayer', TargetedController: 'TargetedController', TriggeredPlayer: 'TriggeredPlayer', Targeted: 'Targeted',
  TriggerObjectsAttackers: 'TriggeredAttackers', TriggeredObject: 'TriggeredCard', TriggeredDefendingPlayer: 'TriggeredDefendingPlayer',
  Remembered: 'Remembered', Self: 'Self', TriggeredSource: 'TriggeredSource', TriggeredSpellAbility: 'TriggeredCard', ExiledWith: 'ExiledWith',
};
for (const [ns, def] of Object.entries(DEFS)) definedNs(ns, def);

registerValue('SVar$*', (ctx, _arg, full) => {
  const name = full.slice(full.indexOf('$') + 1).trim();
  if (ctx.svars[name] === undefined) throw new UnsupportedValue(full);
  return evalValue(ctx, ctx.svars[name]);
});

// "the number of opponents dealt damage this way" (DamageAll triggers: Malcolm, Hordewing Skaab). DamageAll fires once per damaged player
// here, so each trigger counts the one player it saw.
registerValue('TriggeredPlayersOpponentVotedSame$Amount', (ctx) => votedOpponents(ctx, true).length);
registerValue('TriggeredPlayersOpponentVotedDiff$Amount', (ctx) => votedOpponents(ctx, false).length);
// "ThisTargetedPlayer$<Quality>": the player this ability targets (Biomantic Mastery, Sting, Bilbo's Sword, Tasha's Hideous Laughter...)
registerValue('ThisTargetedPlayer$*', (ctx, _a, full) => evalValue(ctx, 'PlayerCount' + full));
// "for each target beyond the first" (Fireball's cost): how many targets the spell / ability has chosen so far
registerValue('TargetedObjects$Amount', (ctx) => { const all = Object.values(ctx.allTargets ?? {}).flat(); return all.length || ctx.targets.length; });
registerValue('TriggeredPlayersTargets$Amount', (ctx) => (ctx.event?.target?.kind === 'player' ? 1 : 0));
// "two or more players have lost the game" (Hot Pursuit, Rampant Frogantua)
registerValue('PlayerCountHasLost$Amount', (ctx) => ctx.g.s.players.filter((p) => p.status === 'lost').length);
// PlayerCount<Who>$<Quality>[ filter]
const WHO: Record<string, string> = { Opponents: 'Opponent', Players: 'Player', PropertyYou: 'You', Remembered: 'Remembered', RegisteredOpponents: 'Opponent', RememberedController: 'RememberedController', RememberedPlayer: 'Remembered', DefinedNonTriggeredTarget: 'NonTriggeredTarget', ThisTargetedPlayer: 'TargetedPlayer', '': 'Player' };
for (const [who, def] of Object.entries(WHO)) {
  registerValue(`PlayerCount${who}$*`, (ctx, _a, full) => {
    const g = ctx.g;
    const rest = full.slice(full.indexOf('$') + 1);
    const sp = rest.indexOf(' ');
    const key = sp < 0 ? rest : rest.slice(0, sp);
    const farg = sp < 0 ? '' : rest.slice(sp + 1).trim();
    let players: PlayerId[];
    try {
      if (def === 'NonTriggeredTarget') { const t = new Set(resolveDefined(ctx, 'TriggeredTarget').players); players = g.s.players.map((p) => p.id).filter((p) => !t.has(p)); }
      else if (def === 'RememberedController') players = [...new Set(resolveDefined(ctx, 'Remembered').objects.map((o) => o.controller))];
      else players = resolveDefined(ctx, def).players;
    } catch (e) { if (e instanceof UnsupportedDefined) throw new UnsupportedValue(full); throw e; }
    if (who === 'RegisteredOpponents') players = g.s.players.filter((p) => p.id !== ctx.controller).map((p) => p.id);
    else players = [...new Set(players)].filter((p) => g.s.players.some((x) => x.id === p && x.status === 'playing'));
    const m = /^(Highest|Lowest)?(.*)$/.exec(key)!;
    const agg = (vals: number[]) => (m[1] === 'Highest' ? Math.max(0, ...vals) : m[1] === 'Lowest' ? (vals.length ? Math.min(...vals) : 0) : vals.reduce((a, b) => a + b, 0));
    const per = (f: (p: PlayerId) => number) => agg(players.map(f));
    const zoneCount = (zone: 'battlefield' | 'graveyard' | 'hand' | 'library' | 'exile') => (p: PlayerId) => {
      const fc = filterCtxOf(ctx);
      fc.controller = p;
      const cands = zone === 'battlefield' ? g.battlefieldOf(p) : g.inZone(zone, p);
      return cands.filter((o) => matchesFilter(fc, farg || 'Card', o)).length;
    };
    switch (m[2]) {
      case 'Amount': return players.length;
      case 'LifeTotal': return per((p) => g.player(p).life);
      case 'CardsInHand': return per((p) => g.s.lists[p].hand.length);
      case 'CardsInLibrary': return per((p) => g.s.lists[p].library.length);
      case 'CardsInGraveyard': return per((p) => g.s.lists[p].graveyard.length);
      case 'CardsDrawn': return per((p) => g.player(p).cardsDrawn);
      case 'LifeLostThisTurn': return per((p) => g.player(p).lifeLost);
      case 'LandsPlayed': if (farg) throw new UnsupportedValue(full); return per((p) => g.player(p).landsPlayed);
      case 'Valid': return key === 'Valid' && !m[1] && who !== 'ThisTargetedPlayer' ? matchCount(ctx, farg) : per(zoneCount('battlefield'));
      case 'ValidGraveyard': return per(zoneCount('graveyard'));
      case 'ValidHand': return per(zoneCount('hand'));
      case 'ValidLibrary': return per(zoneCount('library'));
      case 'ValidExile': return per(zoneCount('exile'));
      case 'AttackersDeclared': return g.s.combat?.attackers.length ?? 0;
      case 'SpellsCastThisTurn': return per((p) => (g.s.turnInfo.cast[p] ?? []).length);
      case 'CardsDiscardedThisTurn': return per((p) => g.s.turnInfo.tally?.[`disc:${p}`] ?? 0);
      case 'SacrificedThisTurn': {
        const fc = filterCtxOf(ctx);
        return per((p) => (g.s.turnInfo.sacrificedIds ?? []).filter((x) => x.by === p && (() => { const o = objOrLki(ctx, x.id); return !!o && matchesFilter(fc, farg || 'Permanent', o); })()).length);
      }
      case 'OpponentsAttackedThisTurn': case 'OpponentsAttackedThisCombat': {
        // players attacked by the counted player's creatures (this combat: the current combat only)
        const attackedBy = (p: PlayerId) => {
          const set = new Set<string>();
          if (m[2] === 'OpponentsAttackedThisCombat') { for (const a of g.s.combat?.attackers ?? []) if (g.obj(a.id)?.controller === p) set.add(a.defender); }
          else for (const k of Object.keys(g.s.turnInfo.tally ?? {})) { const mm = /^attacked:(.+)>(.+)$/.exec(k); if (mm && mm[1] === p) set.add(mm[2]); }
          return set.size;
        };
        return per(attackedBy);
      }
      default:
        // "two or more opponents drew ...": ConditionGE2 <quality> counts the players whose own <quality> passes
        if (m[2].startsWith('Condition')) {
          const cm = /^Condition(GE|LE|EQ|NE|GT|LT)(\w+)$/.exec(m[2]);
          if (!cm || !farg) throw new UnsupportedValue(full);
          const want = Number(evalValue(ctx, cm[2]));
          return players.filter((p) => {
            const sub = { ...ctx, remembered: ['p:' + p] };
            const v = evalNum(sub, `PlayerCountRemembered$${farg}`);
            return cmpNum(cm[1], v, want);
          }).length;
        }
        if (m[2].startsWith('ThisTurnEntered_')) {
          // ThisTurnEntered_Battlefield_Land.YouCtrl: objects that entered that zone this turn, "You" = the counted player
          const em = /^ThisTurnEntered_([A-Za-z]+)_(.+)$/.exec(m[2] + (farg ? ' ' + farg : ''));
          if (!em) throw new UnsupportedValue(full);
          const zone = em[1].toLowerCase();
          return per((p) => {
            const fc = filterCtxOf(ctx);
            fc.controller = p;
            return g.s.turnInfo.entered.filter((e) => e.to === zone && (() => { const o = objOrLki(ctx, e.id); return !!o && matchesFilter(fc, em[2], o); })()).length;
          });
        }
        if (m[2].startsWith('HasProperty')) {
          const prop = m[2].slice('HasProperty'.length) + (farg ? ' ' + farg : '');
          const found = getFilterProp(prop);
          if (!found) throw new UnsupportedValue(full);
          const fc = filterCtxOf(ctx);
          return players.filter((p) => found.pred(fc, p, found.arg)).length;
        }
        if (m[2].startsWith('Counters.')) { const t = counterKey(m[2].slice(9)); return per((p) => (t === 'POISON' ? g.player(p).poison : g.player(p).counters[t] ?? 0)); }
        throw new UnsupportedValue(full);
    }
  });
}
function cmpNum(op: string, a: number, b: number): boolean {
  switch (op) { case 'GE': return a >= b; case 'LE': return a <= b; case 'EQ': return a === b; case 'NE': return a !== b; case 'GT': return a > b; default: return a < b; }
}
function matchCount(ctx: Ctx, spec: string): number {
  const fc = filterCtxOf(ctx);
  return ctx.g.inZone('battlefield').filter((o) => matchesFilter(fc, spec || 'Card', o)).length;
}
void evalNum;

// Count$ThisTurnEntered_<Zone>[_from_<Zone>]_<filter>: cards that entered a zone this turn (Idol of Oblivion, Bennie Bracks)
registerValue('Count$*', (ctx, arg) => {
  // Count$ThisTurnActivated_Activated.<props>: abilities activated this turn whose source matches (Equip / Loyalty are ability kinds)
  const act = /^ThisTurnActivated_Activated\.(.+)$/.exec(arg.split(' ')[0]);
  if (act) {
    const parts = act[1].split('+');
    const wantEquip = parts.includes('Equip'), wantLoyalty = parts.includes('Loyalty');
    const rest = parts.filter((x) => x !== 'Equip' && x !== 'Loyalty' && x !== 'inZoneBattlefield');
    const fc = filterCtxOf(ctx);
    return (ctx.g.s.turnInfo.activatedLog ?? []).filter((e) => {
      if (wantEquip && !e.equip) return false;
      if (wantLoyalty && !e.loyalty) return false;
      const o = objOrLki(ctx, e.id);
      if (!o) return false;
      const TYPES = ['Card', 'Permanent', 'Artifact', 'Creature', 'Enchantment', 'Land', 'Planeswalker', 'Battle'];
      const spec = !rest.length ? 'Card' : TYPES.includes(rest[0]) ? (rest.length > 1 ? `${rest[0]}.${rest.slice(1).join('+')}` : rest[0]) : `Card.${rest.join('+')}`;
      return matchesFilter(fc, spec, o);
    }).length;
  }
  // "for each different kind of counter among creatures you control" (Hundred-Battle Veteran)
  const kindsOf = /^DifferentCounterKinds_(\S+)/.exec(arg);
  if (kindsOf) {
    const fc = filterCtxOf(ctx);
    const kinds = new Set<string>();
    for (const o of ctx.g.inZone('battlefield')) if (matchesFilter(fc, kindsOf[1], o)) for (const [k, n] of Object.entries(o.counters)) if ((n ?? 0) > 0) kinds.add(k);
    return kinds.size;
  }
  const m = /^ThisTurnEntered_([A-Za-z]+)(?:_from_([A-Za-z]+))?_(.+)$/.exec(arg);
  if (!m) throw new UnsupportedValue(`Count$${arg}`);
  const to = m[1].toLowerCase(), from = m[2]?.toLowerCase();
  const fc = filterCtxOf(ctx);
  return ctx.g.s.turnInfo.entered.filter((e) => e.to === to && (!from || e.from === from) && (() => { const o = objOrLki(ctx, e.id) ?? objOrLki(ctx, e.oldId ?? ''); return !!o && matchesFilter(fc, m[3], o); })()).length;
});

// Count$MostCardName <filter>: the greatest number of matching permanents that share one name (Mechanized Production)
registerValue('Count$MostCardName', (ctx, arg) => {
  const fc = filterCtxOf(ctx);
  const by = new Map<string, number>();
  for (const o of ctx.g.inZone('battlefield')) if (matchesFilter(fc, arg || 'Permanent', o)) { const n = chars(ctx.g, o).name; by.set(n, (by.get(n) ?? 0) + 1); }
  return Math.max(0, ...by.values());
});

// Count$HasNumChosenColors.<Defined>: how many of the source's chosen colors the defined card has (Tablet of the Guilds)
registerValue('Count$HasNumChosenColors', (ctx, arg) => {
  const src = ctx.source ?? ctx.sourceLki?.obj;
  const ch = src?.chosen.colors ?? (src?.chosen.color ? [src.chosen.color] : []);
  const def = arg.split(' ')[0] || 'Self';
  if (def === 'OriginalHost') return 0;
  const o = resolveDefined(ctx, def).objects[0];
  if (!o) return 0;
  const cols = chars(ctx.g, o).colors;
  return ch.filter((c) => cols.includes(c)).length;
});

// Oreskos Explorer: "for each player who controls more lands than you"
registerValue('PlayerCountPropertywithAtLeast1MoreLandsThanYou$Amount', (ctx) => {
  const lands = (p: PlayerId) => ctx.g.battlefieldOf(p).filter((o) => chars(ctx.g, o).types.includes('land')).length;
  const mine = lands(ctx.controller);
  return ctx.g.alivePlayers().filter((p) => p.id !== ctx.controller && lands(p.id) > mine).length;
});

// unlocked doors among the Rooms you control (Rampaging Soulrager)
registerValue('Count$UnlockedDoors', (ctx) => ctx.g.battlefieldOf(ctx.controller).filter((o) => chars(ctx.g, o).subtypes.includes('Room')).reduce((a, o) => a + String(o.special?.doors ?? '').split(',').filter(Boolean).length, 0));
// draft notes don't exist in Commander, so they are always 0 (Conspiracy draft cards)
registerValue('Count$DraftNotesHighest', () => 0);
const targetedPlayerId = (ctx: Ctx): PlayerId | undefined => ctx.targets.find((x) => x.kind === 'player')?.id as PlayerId | undefined;
registerValue('TargetedPlayer$Counters', (ctx, arg) => { const p = targetedPlayerId(ctx); return p ? ctx.g.player(p).counters?.[counterKey(arg.split(' ')[0])] ?? 0 : 0; });
registerValue('TargetedPlayer$ValidGraveyard', (ctx, arg) => {
  const p = targetedPlayerId(ctx);
  if (!p) return 0;
  const fc = filterCtxOf(ctx);
  // "Creature.YouOwn" means the targeted player's own graveyard
  const spec = arg.replace(/\.YouOwn/g, '');
  return ctx.g.s.lists[p].graveyard.filter((id) => { const o = ctx.g.obj(id); return !!o && matchesFilter(fc, spec, o); }).length;
});
registerValue('TargetedController$LandsInGraveyard', (ctx) => { const t = ctx.targets.find((x) => x.kind === 'object'); const c = t ? ctx.g.obj(t.id)?.controller ?? ctx.g.s.lki[t.id]?.obj.controller : undefined; return c ? ctx.g.s.lists[c].graveyard.filter((id) => { const o = ctx.g.obj(id); return !!o && chars(ctx.g, o).types.includes('land'); }).length : 0; });
// "if they share a card type": how many card types the remembered cards have in common, times two cards
registerValue('Remembered$SharesCardTypes', (ctx) => {
  const sets = ctx.remembered.map((id) => { const o = objOrLki(ctx, id); return o ? chars(ctx.g, o).types : []; });
  return sets.length > 1 && sets[0].some((t) => sets.every((s) => s.includes(t))) ? sets.length : 0;
});
