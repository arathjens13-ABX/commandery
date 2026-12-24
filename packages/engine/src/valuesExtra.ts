import { FORMATS } from '@commandery/shared';
// Additional Count$ / <Defined>$ / PlayerCount* values (WS-C1).
import { registerValue, getFilterProp } from './registry.js';
import { registerBoolValue } from './values.js';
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
    // "for each +1/+1 counter on it" / "its power" after it left the battlefield: read the card as it last existed there
    const from = def === 'TriggeredCard' && ctx.event?.from === 'battlefield' && ctx.event.to !== 'battlefield' ? 'TriggeredCardLKICopy' : def;
    try { r = resolveDefined(ctx, from); } catch (e) { if (e instanceof UnsupportedDefined) throw new UnsupportedValue(full); throw e; }
    const objs = r.objects.map((o) => objOrLki(ctx, o.id) ?? o);
    const sum = (f: (o: GameObject) => number) => objs.reduce((a, o) => a + f(o), 0);
    const psum = (f: (p: PlayerId) => number) => r.players.reduce((a, p) => a + f(p), 0);
    const g = ctx.g;
    void arg;
    switch (key) {
      case 'TotalDamageThisTurn': return damageReceived(ctx, objs.map((o) => o.id), farg);
      case 'CommanderCastFromCommandZone': return sum((o) => (o.commanderKey ? g.player(o.owner).cmdrCasts[o.commanderKey] ?? 0 : 0));
      case 'CardPower': return sum((o) => charsFor(ctx, o).power ?? 0);
      case 'GreatestCardPower': return Math.max(0, ...objs.map((o) => charsFor(ctx, o).power ?? 0));
      case 'CardToughness': return sum((o) => charsFor(ctx, o).toughness ?? 0);
      case 'CardManaCost': case 'CardManaCostLKI': return sum((o) => charsFor(ctx, o).cmc);
      case 'CardNumColors': return sum((o) => numColors(ctx, o));
      // "for each supertype, card type, and subtype it has" (Embiggen)
      case 'AllTypes': return sum((o) => { const c = charsFor(ctx, o); return c.supertypes.length + c.types.length + c.subtypes.length; });
      case 'DifferentCardManaCost': return new Set(objs.map((o) => charsFor(ctx, o).cmc)).size;
      case 'DifferentCardNames': return new Set(objs.map((o) => charsFor(ctx, o).name)).size;
      case 'Colors': return new Set(objs.flatMap((o) => charsFor(ctx, o).colors)).size;
      case 'CardNumNotedTypes': return sum((o) => o.chosen.noted?.length ?? 0);
      case 'CastTotalManaSpent': return sum((o) => (arg.trim() ? o.cast?.kinds?.[arg.trim()] ?? 0 : o.cast?.manaSpent ?? 0));
      case 'Converge': return sum((o) => o.cast?.colorsSpent.length ?? 0);
      case 'Amount': return objs.length + r.players.length;
      case 'LifeTotal': return psum((p) => g.player(p).life);
      case 'CardsInHand': return psum((p) => g.s.lists[p].hand.length);
      case 'CardsInLibrary': return psum((p) => g.s.lists[p].library.length);
      case 'CardsInGraveyard': return psum((p) => g.s.lists[p].graveyard.length);
      case 'CreaturesInPlay': return psum((p) => g.battlefieldOf(p).filter((o) => chars(g, o).types.includes('creature')).length);
      case 'GreatestCardManaCost': return Math.max(0, ...objs.map((o) => charsFor(ctx, o).cmc));
      case 'CardTypes': return new Set(objs.flatMap((o) => charsFor(ctx, o).types)).size;
      case 'DamageToOppsThisTurn': return psum((p) => damageToOpponents(ctx, p));
      // "the number of opponents you attacked this turn" (Militant Angel)
      case 'OpponentsAttackedThisTurn': return psum((p) => new Set(Object.keys(g.s.turnInfo.tally ?? {}).flatMap((k) => { const mm = /^attacked:(.+)>(.+)$/.exec(k); return mm && mm[1] === p && g.s.players.some((x) => x.id === mm[2]) ? [mm[2]] : []; })).size);
      case 'NumPowerSurgeLands': return psum((p) => g.s.turnInfo.tally?.[`surge:${p}`] ?? 0);
      case 'LifeLostThisTurn': return psum((p) => g.player(p).lifeLost);
      case 'TotalDamageReceivedThisTurn': return sum((o) => g.s.turnInfo.tally?.[`dmgto:${o.id}`] ?? 0);
      case 'ValidGraveyard': {
        const fc = filterCtxOf(ctx);
        return psum((p) => g.inZone('graveyard', p).filter((o) => matchesFilter(fc, farg.replace(/\.YouOwn/g, '') || 'Card', o)).length);
      }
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
        // "for each {G} in its mana cost" (Phosphorescent Feast)
        if (key.startsWith('ChromaSource.')) {
          const sym = ({ White: 'W', Blue: 'U', Black: 'B', Red: 'R', Green: 'G' } as Record<string, string>)[key.slice('ChromaSource.'.length)];
          if (sym) return sum((o) => [...(charsFor(ctx, o).manaCost ?? '').matchAll(/\{([^}]+)\}/g)].filter((m) => m[1].includes(sym)).length);
        }
        if (key.startsWith('Counters.')) { const t = counterKey(key.slice('Counters.'.length)); return psum((p) => (t === 'POISON' ? g.player(p).poison : g.player(p).counters[t] ?? 0)); }
        throw new UnsupportedValue(full);
    }
  });
}
const damageToOpponents = (ctx: Ctx, p: PlayerId): number => ctx.g.opponents(p).reduce((a, o) => a + (ctx.g.s.turnInfo.damageDealtToPlayers[o] ?? 0), 0);
const DEFS: Record<string, string> = {
  ParentTargeted: 'ParentTarget', TriggeredCard: 'TriggeredCard', Triggered: 'TriggeredCard', RememberedLKI: 'Remembered', TriggerRemembered: 'Remembered',
  TriggeredAttacker: 'TriggeredAttacker', TriggeredBlocker: 'TriggeredBlocker', Enchanted: 'Enchanted', Equipped: 'Equipped', Imprinted: 'Imprinted', Exiled: 'Exiled', Sacrificed: 'Sacrificed', Discarded: 'Discarded',
  TriggeredTarget: 'TriggeredTarget', TriggeredCardController: 'TriggeredCardController', ChosenCard: 'ChosenCard', RevealedCards: 'RevealedCards', TargetedPlayer: 'TargetedPlayer', TargetedController: 'TargetedController', TriggeredPlayer: 'TriggeredPlayer', Targeted: 'Targeted',
  TriggerObjectsAttackers: 'TriggeredAttackers', TriggeredObject: 'TriggeredCard', TriggeredDefendingPlayer: 'TriggeredDefendingPlayer',
  Remembered: 'Remembered', Self: 'Self', TriggeredSource: 'TriggeredSource', TriggeredSpellAbility: 'TriggeredCard', ExiledWith: 'ExiledWith', TriggeredCardLKI: 'TriggeredCardLKI', ReplacedSource: 'ReplacedSource',
};
for (const [ns, def] of Object.entries(DEFS)) {
  definedNs(ns, def);
  // "Spawner>TriggeredCard$CardPower" (Halana): the same word, read from the ability that set up this reflexive or delayed trigger
  definedNs(`Spawner>${ns}`, `Spawner>${def}`);
}

registerValue('SVar$*', (ctx, _arg, full) => {
  const name = full.slice(full.indexOf('$') + 1).trim();
  if (ctx.svars[name] === undefined) throw new UnsupportedValue(full);
  return evalValue(ctx, ctx.svars[name]);
});

// "the number of opponents dealt damage this way" (DamageAll triggers: Malcolm, Hordewing Skaab). DamageAll fires once per damaged player
// here, so each trigger counts the one player it saw.
// "where X is the number of players being attacked" (Commander Liara Portyr)
registerValue('TriggeredPlayersAttackedTarget$Amount', (ctx) => new Set((ctx.g.s.combat?.attackers ?? []).filter((a) => a.target.kind === 'player').map((a) => a.target.id)).size);
registerValue('TriggeredPlayersOpponentVotedSame$Amount', (ctx) => votedOpponents(ctx, true).length);
registerValue('TriggeredPlayersOpponentVotedDiff$Amount', (ctx) => votedOpponents(ctx, false).length);
// "ThisTargetedPlayer$<Quality>": the player this ability targets (Biomantic Mastery, Sting, Bilbo's Sword, Tasha's Hideous Laughter...)
registerValue('ThisTargetedPlayer$*', (ctx, _a, full) => evalValue(ctx, 'PlayerCount' + full));
// "for each target beyond the first" (Fireball's cost): how many targets the spell / ability has chosen so far
// "for each target they have": a card targeted twice is one target (Hinata, Dawn-Crowned)
registerValue('TargetedObjectsDistinct$Amount', (ctx) => { const all = Object.values(ctx.allTargets ?? {}).flat(); return new Set((all.length ? all : ctx.targets).map((t) => t.id)).size; });
registerValue('TargetedObjects$Amount', (ctx) => { const all = Object.values(ctx.allTargets ?? {}).flat(); return all.length || ctx.targets.length; });
registerValue('TriggeredPlayersTargets$Amount', (ctx) => (ctx.event?.target?.kind === 'player' ? 1 : 0));
// "two or more players have lost the game" (Hot Pursuit, Rampant Frogantua)
registerValue('PlayerCountHasLost$Amount', (ctx) => ctx.g.s.players.filter((p) => p.status === 'lost').length);
// PlayerCount<Who>$<Quality>[ filter]
const WHO: Record<string, string> = { Opponents: 'Opponent', Players: 'Player', PropertyYou: 'You', Remembered: 'Remembered', RegisteredOpponents: 'Opponent', RememberedController: 'RememberedController', RememberedPlayer: 'Remembered', DefinedNonTriggeredTarget: 'NonTriggeredTarget', DefinedNonTargetedController: 'NonTargetedController', DefinedRegistered: 'Player', 'DefinedRegistered.Other': 'Opponent', DefinedTriggeredAttackedTarget: 'TriggeredAttackedTarget', RememberedOwner: 'RememberedOwner', ThisTargetedPlayer: 'TargetedPlayer', TargetedPlayer: 'TargetedPlayer', Other: 'Opponent', '': 'Player' };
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
      else if (def === 'RememberedOwner') players = resolveDefined(ctx, 'Remembered').objects.map((o) => o.owner);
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
      // the amount each remembered player chose (Plague of Vermin's StoreSVar AdditiveForEach)
      case 'SVarAmount': return per((p) => (ctx.scratch.eachPlayer as Record<string, number> | undefined)?.[p] ?? 0);
      case 'LifeTotal': return per((p) => g.player(p).life);
      case 'TiedForHighestLife': { const top = Math.max(...players.map((p) => g.player(p).life)); return players.filter((p) => g.player(p).life === top).length; }
      case 'StartingLife': return per(() => FORMATS[g.s.format].startingLife);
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
      case 'DamageToOppsThisTurn': return per((p) => damageToOpponents(ctx, p));
      case 'DamageThisTurn': return per((p) => g.s.turnInfo.damageDealtToPlayers[p] ?? 0);
      case 'HasPropertywasDealtCombatDamageThisTurnBy': {
        // "for each opponent who was dealt combat damage this turn by ~ or a Dragon": sources that hit them, matching the spec
        const [spec, need] = farg.split(/\s+/);
        const n = /^GE(\d+)$/.exec(need ?? '');
        const fc = filterCtxOf(ctx);
        return players.filter((p) => Object.keys(g.s.turnInfo.tally ?? {}).filter((k) => {
          if (!k.startsWith('cdmgby:') || !k.endsWith(`:${p}`)) return false;
          const o = objOrLki(ctx, k.slice(7, -(p.length + 1)));
          return !!o && matchesFilter(fc, spec, o);
        }).length >= (n ? Number(n[1]) : 1)).length;
      }
      case 'RingTemptedYou': return per((p) => g.player(p).ringTempted ?? 0);
      case 'DomainPlayer': return per((p) => new Set(g.battlefieldOf(p).flatMap((o) => chars(g, o).subtypes.filter((st) => ['Plains', 'Island', 'Swamp', 'Mountain', 'Forest'].includes(st)))).size);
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
        if (m[2] === 'Speed') return per((p) => g.player(p).speed ?? 0);
        if (m[2] === 'ExploredThisTurn') return per((p) => g.s.turnInfo.tally?.[`explore:${p}`] ?? 0);
        if (m[2] === 'StartingLibrarySize') return per((p) => g.cfg.seats.find((x) => x.id === p)?.library.length ?? 0);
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
    const wantEquip = parts.includes('Equip'), wantLoyalty = parts.includes('Loyalty'), wantExhaust = parts.includes('Exhaust'), mine = parts.includes('YouCtrl');
    const rest = parts.filter((x) => x !== 'Equip' && x !== 'Loyalty' && x !== 'Exhaust' && x !== 'YouCtrl' && x !== 'inZoneBattlefield');
    const fc = filterCtxOf(ctx);
    return (ctx.g.s.turnInfo.activatedLog ?? []).filter((e) => {
      if (wantEquip && !e.equip) return false;
      if (wantLoyalty && !e.loyalty) return false;
      if (wantExhaust && !e.exhaust) return false;
      // "you've activated": who activated it, even if the permanent is gone or changed hands
      if (mine && e.controller !== ctx.controller) return false;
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
for (const n of [1, 2, 3]) registerValue(`PlayerCountPropertywithAtLeast${n}MoreLandsThanYou$Amount`, (ctx) => {
  const lands = (p: PlayerId) => ctx.g.battlefieldOf(p).filter((o) => chars(ctx.g, o).types.includes('land')).length;
  const mine = lands(ctx.controller);
  return ctx.g.alivePlayers().filter((p) => p.id !== ctx.controller && lands(p.id) >= mine + n).length;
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

// ---- turn records and "what did this have" counts found by the nightly games ----
const tallyOf = (ctx: Ctx, key: string) => ctx.g.s.turnInfo.tally?.[key] ?? 0;
const sourceObj = (ctx: Ctx) => ctx.source ?? ctx.sourceLki?.obj;
registerValue('Count$CardNumColors', (ctx) => { const o = sourceObj(ctx); return o ? numColors(ctx, o) : 0; });
registerValue('Count$CardBasePower', (ctx) => { const o = sourceObj(ctx); return o ? parseInt(ctx.g.face(o).power ?? '0', 10) || 0 : 0; });
registerValue('Count$ManaPool:All', (ctx) => Object.values(ctx.g.player(ctx.controller).mana).reduce((a, b) => a + b, 0));
registerValue('Count$ManaColorsPaid', (ctx) => (ctx.item?.manaSpent?.colors ?? ctx.source?.cast?.colorsSpent ?? []).length);
registerValue('Count$TotalOppPoisonCounters', (ctx) => ctx.g.opponents(ctx.controller).reduce((a, p) => a + ctx.g.player(p).poison, 0));
// "sacrificed this way": the X paid as the spell was cast (Plumb the Forbidden's copies)
registerValue('CastSA>Count$xPaid', (ctx) => sourceObj(ctx)?.cast?.x ?? 0);
// the dying creature's power as it last was, after the replacement has exiled it instead (Ravenous Slime)
registerValue('ReplacedCardLKI$CardPower', (ctx) => {
  const o = (ctx.scratch.replacedOld ?? ctx.scratch.replacedCard) as GameObject | undefined;
  return o ? Math.max(0, ctx.g.s.lki[o.id]?.chars.power ?? chars(ctx.g, o).power ?? 0) : 0;
});
registerValue('Count$YouFaceDilemmaThisTurn', (ctx) => tallyOf(ctx, `dilemma:${ctx.controller}`));
registerValue('Count$YouScryThisTurn', (ctx) => tallyOf(ctx, `scry:${ctx.controller}`));
registerValue('Count$RegeneratedThisTurn', (ctx) => { const o = sourceObj(ctx); return o ? tallyOf(ctx, `regen:${o.id}`) : 0; });
registerValue('Count$CrewSize', (ctx) => { const o = sourceObj(ctx); return o ? tallyOf(ctx, `crew:${o.id}`) : 0; });
registerValue('Count$FinishedEndOfTurnsThisTurn', (ctx) => tallyOf(ctx, 'endsteps'));
registerValue('Count$YouDescendedThisTurn', (ctx) => ctx.g.s.turnInfo.entered.filter((e) => e.to === 'graveyard' && e.owner === ctx.controller && e.cardId && e.types.some((t) => ['artifact', 'creature', 'enchantment', 'land', 'planeswalker', 'battle'].includes(t))).length);
// Bloodthirst X: the damage your opponents have been dealt this turn
registerValue('Count$BloodthirstAmount', (ctx) => ctx.g.opponents(ctx.controller).reduce((a, p) => a + (ctx.g.s.turnInfo.damageDealtToPlayers[p] ?? 0), 0));
registerValue('Count$YouCastThisGame', (ctx) => ctx.g.player(ctx.controller).spellsCastGame ?? 0);
// "if you revealed a Dragon card from your hand or controlled a Dragon as you cast this spell": revealing costs nothing, so holding one counts
registerBoolValue('Count$Presence_Dragon', (ctx) => [...ctx.g.battlefieldOf(ctx.controller), ...ctx.g.inZone('hand', ctx.controller)].some((o) => chars(ctx.g, o).subtypes.includes('Dragon')));
registerValue('Count$CreaturesAttackedThisTurn', (ctx, arg) => {
  const fc = filterCtxOf(ctx);
  return ctx.g.s.turnInfo.attacked.filter((id) => { const o = objOrLki(ctx, id); return !!o && matchesFilter(fc, arg.trim() || 'Creature', o); }).length;
});
// "for each +1/+1 counter you've put on creatures under your control this turn"
registerValue('Count$CountersAddedThisTurn', (ctx, arg) => {
  const [type, , spec] = arg.split(' ');
  const fc = filterCtxOf(ctx);
  const prefix = `ctr:${counterKey(type)}:${ctx.controller}:`;
  return Object.entries(ctx.g.s.turnInfo.tally ?? {}).reduce((a, [k, n]) => {
    if (!k.startsWith(prefix)) return a;
    const o = objOrLki(ctx, k.slice(prefix.length));
    return o && matchesFilter(fc, spec ?? 'Card', o) ? a + n : a;
  }, 0);
});
// "damage dealt to you this turn by artifacts" (Reverse Polarity)
registerValue('Count$DamageThisTurn', (ctx, arg) => {
  const [type] = arg.split(' ');
  return Object.entries(ctx.g.s.turnInfo.tally ?? {}).reduce((a, [k, n]) => {
    const m = /^dmgpl:(.+)>(.+)$/.exec(k);
    if (!m || m[2] !== ctx.controller) return a;
    const o = objOrLki(ctx, m[1]);
    return o && charsFor(ctx, o).types.includes(type.toLowerCase()) ? a + n : a;
  }, 0);
});
// "a Blood token for each of flying, first strike, ... among creatures you control" (Odric)
registerValue('Count$AbilityYouCtrl', (ctx, arg) => {
  const have = new Set(ctx.g.battlefieldOf(ctx.controller).map((o) => chars(ctx.g, o)).filter((c) => c.types.includes('creature')).flatMap((c) => c.keywords.map((k) => k.toLowerCase())));
  return arg.split(',').filter((k) => have.has(k.trim().toLowerCase())).length;
});
// "if it targets a commander you control" (Bane's Contingency): the targets of the targeted spell
registerValue('TargetedByTarget$Valid', (ctx, arg) => {
  const fc = filterCtxOf(ctx);
  const inner = ctx.targets.flatMap((t) => (t.kind === 'object' ? Object.values(ctx.g.s.stack.find((i) => i.id === t.id)?.targets ?? {}).flat() : []));
  return inner.filter((t) => { if (t.kind !== 'object') return false; const o = objOrLki(ctx, t.id); return !!o && matchesFilter(fc, arg, o); }).length;
});
// "half their starting life total" (Torgaar)
registerValue('TargetedPlayer$StartingLife', (ctx) => FORMATS[ctx.g.s.format].startingLife);

registerBoolValue('Count$CommittedCrimeThisTurn', (ctx) => !!tallyOf(ctx, `crime:${ctx.controller}`));
registerValue('Count$ImprintedSize', (ctx) => ctx.imprinted?.length ?? 0);
// "no more than the amount of {B} spent on X" (Soul Burn)
registerValue('Count$xColorPaid', (ctx, arg) => {
  const by = ctx.source?.cast?.byColor ?? {};
  const spent = arg.trim().split(/\s+/).reduce((a, c) => a + (by[c as keyof typeof by] ?? 0), 0);
  return Math.min(spent, ctx.source?.cast?.x ?? ctx.x ?? 0);
});
registerBoolValue('Count$MaxSpeed', (ctx) => (ctx.g.player(ctx.controller).speed ?? 0) >= 4);
registerValue('Count$YouRollThisTurn', (ctx) => tallyOf(ctx, `roll:${ctx.controller}`));
// "Merfolk spells you've cast this turn" (Current Curriculum); the card types have their own entries
// "cast before it this turn" (Thousand-Year Storm, Sentinel Tower): the matching spells up to and including the triggering one
registerValue('TriggerObjectsCurrentCastSpells$Valid', (ctx, arg) => {
  const card = ctx.event?.card;
  const casts = ctx.g.s.turnInfo.cast;
  const mine = Object.values(casts).find((l) => l.some((c) => c.id === card)) ?? [];
  const at = mine.findIndex((c) => c.id === card);
  // the types as cast, so a spell that has left the stack still counts
  const kinds = (arg ?? 'Card').split('/')[0].split(',').map((k) => k.trim().split('.')[0].toLowerCase());
  const others = /\.YouCtrl/.test(arg ?? '') ? [] : Object.values(casts).filter((l) => l !== mine).flat();
  return [...mine.slice(0, at + 1), ...others].filter((c) => kinds.includes('card') || c.types.some((t) => kinds.includes(t.toLowerCase()))).length;
});

registerValue('Count$ThisTurnCast_Merfolk', (ctx) => {
  const fc = filterCtxOf(ctx);
  return (ctx.g.s.turnInfo.cast[ctx.controller] ?? []).filter((c) => { const o = objOrLki(ctx, c.id); return !!o && matchesFilter(fc, 'Card.Merfolk', o); }).length;
});
// how many nontoken permanents that player has of their second most common color (Call to Arms)
registerValue('Count$SecondMostProminentColor', (ctx, arg) => {
  const fc = filterCtxOf(ctx);
  const spec = arg.trim() || 'Permanent';
  const objs = ctx.g.inZone('battlefield').filter((o) => matchesFilter(fc, spec, o));
  return ['W', 'U', 'B', 'R', 'G'].map((c) => objs.filter((o) => (chars(ctx.g, o).colors as string[]).includes(c)).length).sort((a, b) => b - a)[1];
});
registerValue('TargetedController$Speed', (ctx) => {
  const t = ctx.targets.find((x) => x.kind === 'object');
  const c = t ? ctx.g.obj(t.id)?.controller ?? ctx.g.s.lki[t.id]?.obj.controller : undefined;
  return c ? ctx.g.player(c).speed ?? 0 : 0;
});
registerValue('TriggerCount$ScryNum', (ctx) => ctx.event?.amount ?? 0);

// ---- damage received this turn, by source (the sources are read as they are or as they last were) ----
function damageReceived(ctx: Ctx, ids: (string | undefined)[], filter: string): number {
  const want = new Set(ids.filter(Boolean));
  const fc = filterCtxOf(ctx);
  return (ctx.g.s.turnInfo.damageRecv ?? []).filter((r) => {
    if (!want.has(r.to)) return false;
    if (!filter) return true;
    const src = objOrLki(ctx, r.src);
    return !!src && matchesFilter(fc, filter, src);
  }).reduce((a, r) => a + r.amt, 0);
}
/** The source and, for a "when this dies" ability, the permanent it was. */
const selfIds = (ctx: Ctx) => [ctx.source?.id, ctx.event?.from === 'battlefield' ? ctx.event.oldId : undefined];
registerValue('Count$TotalDamageReceivedThisTurn', (ctx) => damageReceived(ctx, selfIds(ctx), ''));
registerValue('Count$TotalDamageThisTurn', (ctx, arg) => damageReceived(ctx, selfIds(ctx), arg.trim()));
registerValue('Count$YouSurveilThisTurn', (ctx) => tallyOf(ctx, `surveil:${ctx.controller}`));
registerValue('Count$YourExtraTurns', (ctx) => ctx.g.player(ctx.controller).extraTurnsTaken ?? 0);
// "eight or more different names among unlocked doors of Rooms you control" (Central Elevator)
registerValue('Count$DistinctUnlockedDoors', (ctx) => new Set(ctx.g.battlefieldOf(ctx.controller).filter((o) => chars(ctx.g, o).subtypes.includes('Room')).flatMap((o) => {
  const doors = String(o.special?.doors ?? '');
  return (doors ? doors.split(',').map((x) => parseInt(x, 10)) : [o.faceIndex]).map((i) => ctx.g.def(o)?.faces[i]?.name);
}).filter(Boolean)).size);
// "for each {B} or {R} spent on it this way" (Balduvian Fallen's cumulative upkeep)
registerValue('Count$TriggeredPayingMana.B.R', (ctx) => {
  const paid = (ctx.event?.extra?.byColor ?? {}) as Record<string, number>;
  return (paid.B ?? 0) + (paid.R ?? 0);
});
registerValue('Spawner>TriggerCount$LifeAmount', (ctx) => evalNum(ctx, 'TriggerCount$LifeAmount'));
// how many things the triggering spell targets (Voracious Bibliophile)
registerValue('TriggeredSpellAbility>TargetedObjects$Amount', (ctx) => new Set(Object.values(ctx.g.s.stack.find((i) => i.id === ctx.event?.card)?.targets ?? {}).flat().map((t) => t.id)).size);

// "for each Assassin that crewed it this turn" (Adrestia)
registerValue('Crewed$Valid', (ctx, arg) => {
  const src = ctx.source?.id;
  const fc = filterCtxOf(ctx);
  return ctx.g.inZone('battlefield').filter((o) => ctx.g.s.turnInfo.tally?.[`crewedby:${src}:${o.id}`] && matchesFilter(fc, arg ?? 'Card', o)).length;
});
// "if you've completed Tomb of Annihilation" (Acererak)
registerValue('DungeonsCompleted$Valid', (ctx, arg) => {
  const want = /named(.+)$/.exec(arg ?? '')?.[1];
  return (ctx.g.player(ctx.controller).dungeonsCompleted ?? []).filter((n) => !want || n === want).length;
});

// "if all cards exiled with this Saga share a card type" (All Good Things): the most of them any one card type covers, which
// equals how many there are exactly when they all share it
registerValue('ExiledWith$SharesCardTypes', (ctx) => {
  const n: Record<string, number> = {};
  for (const o of resolveDefined(ctx, 'ExiledWith').objects) for (const t of chars(ctx.g, o).types) n[t] = (n[t] ?? 0) + 1;
  return Math.max(0, ...Object.values(n));
});
// "for each card they own in exile with a hit counter" (Ravenloft Adventurer): "YouOwn" means the defending player here
registerValue('TriggeredDefendingPlayer$ValidExile', (ctx, arg) => {
  const who = resolveDefined(ctx, 'TriggeredDefendingPlayer').players[0];
  if (!who) return 0;
  const fc = filterCtxOf(ctx);
  fc.controller = who;
  return ctx.g.inZone('exile', who).filter((o) => matchesFilter(fc, String(arg || 'Card'), o)).length;
});
// "for each creature you controlled that dealt combat damage to a player this turn" (Excess)
registerValue('Count$NumCombatDamageThisTurn', (ctx, arg) => {
  const spec = String(arg || 'Creature').split(' ')[0];
  const fc = filterCtxOf(ctx);
  return Object.keys(ctx.g.s.turnInfo.tally ?? {}).filter((k) => {
    if (!k.startsWith('cdmp:')) return false;
    const o = ctx.g.obj(k.slice(5)) ?? ctx.g.s.lki[k.slice(5)]?.obj;
    return !!o && matchesFilter(fc, spec, o);
  }).length;
});
