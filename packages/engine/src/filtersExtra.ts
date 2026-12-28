import { queryStatic } from './statics.js';
// Additional Forge filter props (WS-C1). Each prop here has real semantics; unknown ones stay unregistered so cards report them.
import { registerFilterProp, registerFilterPropPrefix } from './registry.js';
import { matchesFilter, definedSetHas, DEFINED_WORDS, definedSet, isPlayerCand, charsOf, asObject as obj, type FilterCtx } from './filters.js';
import type { GameObject } from './state.js';
import type { G } from './core.js';
import { chars } from './characteristics.js';
import type { PlayerId } from '@commandery/shared';

import { goaders } from './combat.js';
import { baseChars, isCreatureSubtype } from './characteristics.js';
import { auraLegal } from './sba.js';
import { hasProtectionFrom } from './ops.js';
import { canTargetObject } from './targeting.js';
import { parseCosts } from './costs.js';
const r = registerFilterProp;
const ZONES = ['Battlefield', 'Graveyard', 'Hand', 'Stack', 'Exile', 'Library', 'Command'];
for (const z of ZONES) r('inZone' + z, (_fc, c) => !!obj(c) && obj(c)!.zone === z.toLowerCase());
for (const z of ZONES) r('inRealZone' + z, (_fc, c) => !!obj(c) && obj(c)!.zone === z.toLowerCase());

const linked = (fc: FilterCtx, o: GameObject) => !!fc.source?.linked?.includes(o.id);
r('ExiledWithSource', (fc, c) => { const o = obj(c); return !!o && o.zone === 'exile' && linked(fc, o); });
r('ExiledWithSourceLKI', (fc, c) => { const o = obj(c); return !!o && o.zone === 'exile' && linked(fc, o); });

// cast information (lands are played, never cast)
const castInfo = (fc: FilterCtx, o: GameObject) => (o.cast && !charsOf(fc, o).types.includes('land') && (o.zone === 'stack' || o.zone === 'battlefield') ? o.cast : undefined);
const caster = (o: GameObject) => o.controller;
r('wasCast', (fc, c) => { const o = obj(c); return !!o && !!castInfo(fc, o); });
r('wasCastByYou', (fc, c) => { const o = obj(c); return !!o && !!castInfo(fc, o) && caster(o) === fc.controller; });
r('kicked', (fc, c) => { const o = obj(c); return !!o && (castInfo(fc, o)?.kicked ?? 0) > 0; });
const castFrom = (zone: string, own: 'you' | 'their' | 'any', byYou: boolean) => (fc: FilterCtx, c: GameObject | PlayerId) => {
  const o = obj(c);
  const ci = o && castInfo(fc, o);
  if (!o || !ci || ci.from !== zone) return false;
  if (byYou && caster(o) !== fc.controller) return false;
  if (own === 'you' && o.owner !== fc.controller) return false;
  if (own === 'their' && o.owner !== caster(o)) return false;
  return true;
};
r('wasCastFromHand', castFrom('hand', 'any', false));
r('wasCastFromYourHand', castFrom('hand', 'you', false));
r('wasCastFromYourHandByYou', castFrom('hand', 'you', true));
r('wasCastFromTheirHand', castFrom('hand', 'their', false));
r('wasCastFromExile', castFrom('exile', 'any', false));
r('wasCastFromLibrary', castFrom('library', 'any', false));
r('wasCastFromYourLibrary', castFrom('library', 'you', false));
// "if it was kicked with its {W} kicker" (two-kicker cards: Kicker:W:2 B)
for (const n of [1, 2]) r(`kicked ${n}`, (fc, c) => { const o = obj(c); return !!o && !!castInfo(fc, o)?.paid?.[`kicker${n}`]; });
r('madness', (fc, c) => { const o = obj(c); return !!o && castInfo(fc, o)?.alt === 'madness'; });
r('prowled', (fc, c) => { const o = obj(c); return !!o && castInfo(fc, o)?.alt === 'prowl'; });
r('AllColors', (fc, c) => { const o = obj(c); return !!o && charsOf(fc, o).colors.length >= 5; });
// "creature an opponent controls ... controlled by the defending player" (the source's defending player in combat)
r('DefendingPlayerCtrl', (fc, c) => {
  const o = obj(c); const src = fc.source; const cb = fc.g.s.combat;
  if (!o || !src || !cb) return false;
  const a = cb.attackers.find((x) => x.id === src.id);
  return a ? o.controller === a.defender : cb.attackers.some((x) => x.defender === o.controller);
});
r('wasCastFromGraveyard', castFrom('graveyard', 'any', false));
r('wasCastFromYourGraveyard', castFrom('graveyard', 'you', false));
r('wasCastFromYourGraveyardByYou', castFrom('graveyard', 'you', true));
registerFilterPropPrefix('ManaSpent ', (fc, c, arg) => {
  const o = obj(c); const ci = o && castInfo(fc, o);
  const m = /^(GE|LE|EQ|NE|GT|LT)(\w+)$/.exec(arg.trim());
  if (!ci || !m) return false;
  const n = /^\d+$/.test(m[2]) ? parseInt(m[2], 10) : fc.svars[m[2]] && /^\d+$/.test(fc.svars[m[2]]) ? parseInt(fc.svars[m[2]], 10) : NaN;
  if (Number.isNaN(n)) return false;
  const l = ci.manaSpent;
  return m[1] === 'GE' ? l >= n : m[1] === 'LE' ? l <= n : m[1] === 'EQ' ? l === n : m[1] === 'NE' ? l !== n : m[1] === 'GT' ? l > n : l < n;
});

r('HasCounters', (_fc, c) => { const o = obj(c); return !!o && Object.values(o.counters).some((n) => n > 0); });
// a player who is remembered, or controls something that is (Cut a Deal)
r('IsRememberedOrController', (fc, c) => !!fc.remembered?.some((id) => (isPlayerCand(c) ? id === 'p:' + c || fc.g.obj(id)?.controller === c : id === c.id)));
r('IsTriggerRemembered', (fc, c) => !!fc.remembered?.includes(isPlayerCand(c) ? 'p:' + c : c.id));
r('sameName', (fc, c) => { const o = obj(c); return !!o && !!fc.source && charsOf(fc, o).name === charsOf(fc, fc.source).name; });
r('attackedThisTurn', (fc, c) => { const o = obj(c); return !!o && fc.g.s.turnInfo.attacked.includes(o.id); });
registerFilterPropPrefix('ThisTurnEnteredFrom_', (fc, c, arg) => { const o = obj(c); return !!o && fc.g.s.turnInfo.entered.some((e) => e.id === o.id && e.from === arg.toLowerCase()); });
registerFilterProp('ManaFromTreasure', (fc, c) => { const o = obj(c); return (o?.cast?.kinds?.Treasure ?? 0) > 0; });
r('hasABasicLandType', (fc, c) => { const o = obj(c); return !!o && charsOf(fc, o).subtypes.some((s) => ['Plains', 'Island', 'Swamp', 'Mountain', 'Forest'].includes(s)); });
r('cmcEven', (fc, c) => { const o = obj(c); return !!o && charsOf(fc, o).cmc % 2 === 0; });
r('cmcOdd', (fc, c) => { const o = obj(c); return !!o && charsOf(fc, o).cmc % 2 === 1; });
r('equalPT', (fc, c) => { const o = obj(c); if (!o) return false; const ch = charsOf(fc, o); return ch.power !== null && ch.power === ch.toughness; });
r('hasManaAbility', (fc, c) => { const o = obj(c); return !!o && charsOf(fc, o).abilities.some((a) => a.api === 'Mana' || a.api === 'ManaReflected'); });
r('modified', (fc, c) => {
  const o = obj(c);
  if (!o) return false;
  if (Object.values(o.counters).some((n) => n > 0)) return true;
  return fc.g.inZone('battlefield').some((x) => x.attachedTo === o.id && x.controller === o.controller && (charsOf(fc, x).subtypes.includes('Equipment') || charsOf(fc, x).subtypes.includes('Aura')));
});
// damage
r('TappedLandForManaThisTurn', (fc, c) => isPlayerCand(c) && !!fc.g.s.turnInfo.tally?.[`tapland:${c}`]);
r('wasDealtDamageThisTurn', (fc, c) => (isPlayerCand(c) ? (fc.g.s.turnInfo.damageDealtToPlayers[c] ?? 0) > 0 || !!fc.g.s.turnInfo.tally?.[`cdmg:${c}`] || !!fc.g.s.turnInfo.tally?.[`ncdmg:${c}`] : (fc.g.s.turnInfo.damageTo?.[c.id]?.length ?? 0) > 0));
r('DamagedBy', (fc, c) => { const o = obj(c); return !!o && !!fc.source && !!fc.g.s.turnInfo.damageTo?.[o.id]?.includes(fc.source.id); });
r('dealtDamageThisTurn', (_fc, c) => !!obj(c)?.flags['dealtDamage']);
r('dealtDamageToYouThisTurn', (fc, c) => { const o = obj(c); return !!o && !!fc.g.s.turnInfo.damageTo?.[fc.controller]?.includes(o.id); });
// combat relations
r('blockingSource', (fc, c) => { const o = obj(c); return !!o && !!fc.source && !!fc.g.s.combat?.blocks[o.id]?.includes(fc.source.id); });
r('blockedBySource', (fc, c) => { const o = obj(c); return !!o && !!fc.source && !!fc.g.s.combat?.attackers.find((a) => a.id === o.id)?.blockedBy.includes(fc.source.id); });
// controller / owner relations
// "Activator$ Player.Owner" (Personal Incarnation): the player who owns the source card
r('Owner', (fc, c) => !obj(c) && fc.source?.owner === c);
r('EnchantedController', (fc, c) => { const o = obj(c); const a = fc.source?.attachedTo ? fc.g.obj(fc.source.attachedTo) : undefined; return !!o && !!a && o.controller === a.controller; });
r('ChosenCtrl', (fc, c) => { const o = obj(c); return !!o && !!fc.source?.chosen.player && o.controller === fc.source.chosen.player; });
r('TargetedPlayerCtrl', (fc, c) => { const o = obj(c); return !!o && !!fc.targets?.some((t) => t.kind === 'player' && t.id === o.controller); });
r('TargetedPlayerOwn', (fc, c) => { const o = obj(c); return !!o && !!fc.targets?.some((t) => t.kind === 'player' && t.id === o.owner); });
r('RememberedPlayerCtrl', (fc, c) => { const o = obj(c); return !!o && !!fc.remembered?.includes('p:' + o.controller); });
r('RememberedPlayerOwn', (fc, c) => { const o = obj(c); return !!o && !!fc.remembered?.includes('p:' + o.owner); });

// "ControlledBy <Defined>" / "OwnedBy <Defined>": only well-understood Defined words are registered.
const playersOfDefined = (fc: FilterCtx, word: string): PlayerId[] => {
  const w = word.toLowerCase();
  const out: PlayerId[] = [];
  const ev = fc.event;
  const lookup = (id?: string) => (id ? fc.g.s.objects[id] ?? fc.g.s.lki[id]?.obj : undefined);
  switch (w) {
    case 'triggeredtarget': { const t = ev?.target; if (t) { if (t.kind === 'player') out.push(t.id); else { const o = lookup(t.id); if (o) out.push(o.controller); } } break; }
    case 'triggereddefendingplayer': { const d = ev?.defender; if (d) { if (d.kind === 'player') out.push(d.id); else { const o = lookup(d.id); if (o) out.push(o.controller); } } break; }
    case 'triggeredplayer': if (ev?.player) out.push(ev.player); break;
    case 'triggeredcardcontroller': { const o = lookup(ev?.card ?? ev?.oldId); if (o) out.push(o.controller); break; }
    case 'targetedorcontroller': { const t = fc.targets?.[0]; if (t) { if (t.kind === 'player') out.push(t.id); else { const o = lookup(t.id); if (o) out.push(o.controller); } } else out.push(fc.controller); break; }
    case 'targetedcontroller': for (const t of fc.targets ?? []) if (t.kind === 'object') { const o = lookup(t.id); if (o) out.push(o.controller); } break;
    case 'parenttarget': for (const t of fc.targets ?? []) { if (t.kind === 'player') out.push(t.id); else { const o = lookup(t.id); if (o) out.push(o.controller); } } break;
    case 'delaytriggerremembered': for (const x of fc.remembered ?? []) if (x.startsWith('p:')) out.push(x.slice(2)); else { const o = lookup(x); if (o) out.push(o.controller); } break;
    case 'cardcontroller': if (fc.source) out.push(fc.source.controller); break;
    case 'player': for (const p of fc.g.alivePlayers()) out.push(p.id); break;
    case 'opponent': out.push(...fc.g.opponents(fc.controller)); break;
    case 'you': out.push(fc.controller); break;
    case 'remembered': case 'rememberedcontroller': for (const x of fc.remembered ?? []) if (x.startsWith('p:')) out.push(x.slice(2)); else { const o = lookup(x); if (o) out.push(o.controller); } break;
    case 'targeted': case 'targetedplayer': case 'thistargetedplayer': case 'parenttargetedcontroller':
      for (const t of fc.targets ?? []) { if (t.kind === 'player') out.push(t.id); else { const o = lookup(t.id); if (o) out.push(o.controller); } } break;
    case 'chosenplayer': if (fc.source?.chosen.player) out.push(fc.source.chosen.player); break;
    // the opponent who made this spell's choice (Misfortune), else the player chosen for the permanent
    case 'choosingplayer': { const id = (fc.scratch?.choosingPlayer as PlayerId | undefined) ?? fc.source?.chosen.player; if (id) out.push(id); break; }
    case 'activeplayer': out.push(fc.g.s.activePlayer); break;
    case 'triggeredtargetcontroller': { const t = ev?.target; if (t) { if (t.kind === 'player') out.push(t.id); else { const o = lookup(t.id); if (o) out.push(o.controller); } } break; }
    case 'triggeredactivator': if (ev?.player) out.push(ev.player); break;
    case 'triggeredattackingplayer': case 'attackingplayer': {
      const a = fc.g.s.combat?.attackers[0];
      out.push(a ? lookup(a.id)?.controller ?? fc.g.s.activePlayer : fc.g.s.activePlayer);
      break;
    }
    // the player on the left is the next one in turn order
    case 'nextopponenttoyourleft': case 'nextplayertoyourleft': out.push(fc.g.nextPlayer(fc.controller)); break;
    // "the enchanted creature's owner" (Become the Pilot)
    case 'enchantedcontroller': { const a = fc.source?.attachedTo; const o = typeof a === 'string' ? lookup(a) : undefined; if (o) out.push(o.controller); break; }
    case 'enchantedowner': { const a = fc.source?.attachedTo; const o = typeof a === 'string' ? lookup(a) : undefined; if (o) out.push(o.owner); break; }
    // "that player" = the controller of the spell or ability that triggered this (Black Bolt)
    case 'triggeredsourcesacontroller': { const o = lookup(ev?.source ?? ev?.card); if (o) out.push(o.controller); else if (ev?.player) out.push(ev.player); break; }
  }
  return out;
};
for (const w of ['TriggeredTarget', 'TriggeredDefendingPlayer', 'TriggeredPlayer', 'TriggeredCardController', 'TargetedOrController', 'TargetedController', 'ParentTarget', 'DelayTriggerRemembered', 'Player', 'Opponent', 'You', 'EnchantedOwner', 'EnchantedController', 'TriggeredSourceSAController', 'CardController',
  'Remembered', 'RememberedController', 'Targeted', 'TargetedPlayer', 'ThisTargetedPlayer', 'ParentTargetedController', 'ChosenPlayer', 'ChoosingPlayer', 'ActivePlayer',
  'TriggeredTargetController', 'TriggeredActivator', 'TriggeredAttackingPlayer', 'AttackingPlayer', 'NextOpponentToYourLeft', 'NextPlayerToYourLeft']) {
  r('ControlledBy ' + w, (fc, c) => { const o = obj(c); return !!o && playersOfDefined(fc, w).includes(o.controller); });
  r('OwnedBy ' + w, (fc, c) => { const o = obj(c); return !!o && playersOfDefined(fc, w).includes(o.owner); });
}
r('OwnedBy TriggeredDefendingPlayer', (fc, c) => { const o = obj(c); return !!o && playersOfDefined(fc, 'TriggeredDefendingPlayer').includes(o.owner); });

// Defined-set identity props: "Card.TriggeredNewCard", "Creature.!TriggeredCard", "Permanent.Targeted"
for (const w of DEFINED_WORDS) {
  const name = w === 'triggeredcard' ? 'TriggeredCard' : w === 'triggerednewcard' ? 'TriggeredNewCard' : w === 'triggeredcards' ? 'TriggeredCards' : w === 'triggered' ? 'Triggered' : w === 'triggeredtarget' ? 'TriggeredTarget' : w === 'triggeredsource' ? 'TriggeredSource' : w === 'parenttarget' ? 'ParentTarget' : w === 'targetedcard' ? 'TargetedCard' : w === 'chosencard' ? 'ChosenCard2' : w[0].toUpperCase() + w.slice(1);
  if (['Remembered', 'Imprinted', 'Targeted'].includes(name) || name.startsWith('Triggered') || name === 'ParentTarget' || name === 'TargetedCard') r(name, (fc, c) => definedSetHas(fc, w, c, false) === true);
}

// "sacrifice one of them" (Descendants' Fury): the creatures that dealt the damage
r('TriggeredSources', (fc, c) => { const o = obj(c); const ids = (fc.event?.extra?.sources as string[] | undefined) ?? (fc.event?.source ? [fc.event.source] : []); return !!o && ids.includes(o.id); });

// "Creature.!TriggeredAttacker+attacking Opponent" (Martial Impetus): the attacking creature of the Attacks event
r('TriggeredAttacker', (fc, c) => definedSetHas(fc, 'triggeredcard', c, false) === true);

// "sharesXWith <Defined>": only registered for well-understood Defined words.
type Shares = (fc: FilterCtx, a: GameObject, b: GameObject) => boolean;
export const SHARES: Record<string, Shares> = {
  sharesNameWith: (fc, a, b) => charsOf(fc, a).name === charsOf(fc, b).name,
  // creature types only (a shared "Forest" doesn't count); Changeling / Maskwood Nexus are every creature type
  sharesCreatureTypeWith: (fc, a, b) => {
    const x = charsOf(fc, a); const y = charsOf(fc, b);
    if (!x.types.includes('creature')) return false;
    const types = (c: typeof x) => c.subtypes.filter((t) => isCreatureSubtype(t, c));
    if (x.allCreatureTypes) return y.allCreatureTypes || types(y).length > 0;
    if (y.allCreatureTypes) return types(x).length > 0;
    const xs = types(x);
    return types(y).some((t) => xs.includes(t));
  },
  sharesColorWith: (fc, a, b) => { const x = charsOf(fc, a).colors; return charsOf(fc, b).colors.some((t) => x.includes(t)); },
  sharesCardTypeWith: (fc, a, b) => { const x = charsOf(fc, a).types; return charsOf(fc, b).types.some((t) => x.includes(t)); },
  sharesPermanentTypeWith: (fc, a, b) => { const x = charsOf(fc, a).types; return charsOf(fc, b).types.some((t) => t !== 'instant' && t !== 'sorcery' && x.includes(t)); },
  sharesLandTypeWith: (fc, a, b) => { const basic = ['Plains', 'Island', 'Swamp', 'Mountain', 'Forest']; const x = charsOf(fc, a).subtypes; return charsOf(fc, b).subtypes.some((t) => basic.includes(t) && x.includes(t)); },
  SharesCMCWith: (fc, a, b) => charsOf(fc, a).cmc === charsOf(fc, b).cmc,
  sharesControllerWith: (_fc, a, b) => a.controller === b.controller,
  sharesOwnerWith: (_fc, a, b) => a.owner === b.owner,
};
SHARES.SharesColorWith = SHARES.sharesColorWith;

/** The cards a "shares … with <what>" phrase compares against. */
function sharedWith(fc: FilterCtx, what: string): GameObject[] {
  const s = fc.g.s;
  const get = (id?: string) => (id ? s.objects[id] ?? s.lki[id]?.obj : undefined);
  const list = (ids: (string | undefined)[]) => ids.map(get).filter((x): x is GameObject => !!x);
  switch (what) {
    case 'Equipped': case 'Enchanted': return typeof fc.source?.attachedTo === 'string' ? list([fc.source.attachedTo]) : [];
    case 'AttachedBy Targeted': return list((fc.targets ?? []).map((t) => (t.kind === 'object' ? (get(t.id)?.attachedTo as string | undefined) : undefined)));
    case 'ParentTarget': return list((fc.targets ?? []).map((t) => (t.kind === 'object' ? t.id : undefined)));
    case 'ExiledWith': case 'Exiled': return list(fc.source?.linked ?? []);
    case 'Discarded': return list(s.turnInfo.entered.filter((e) => e.cause === 'discard').slice(-1).map((e) => e.id));
    case 'RememberedLKI': return list(fc.remembered ?? []);
    case 'Convoked': return list(String(fc.source?.cast?.paid?.convoked ?? '').split(','));
    case 'ReplacedSource': case 'TriggeredAttackerLKICopy': return list([fc.event?.source ?? fc.event?.card]);
    case 'TopOfLibrary': return list([s.lists[fc.controller].library.at(-1)]);
    case 'EachTopLibrary': return list(fc.g.alivePlayers().map((p) => s.lists[p.id].library.at(-1)));
    case 'YourGraveyard': return fc.g.inZone('graveyard', fc.controller);
    case 'Battlefield': return fc.g.inZone('battlefield');
    case 'LastCastThisTurn': case 'ThisTurnCast': {
      const casts = Object.values(s.turnInfo.cast).flat();
      return list((what === 'ThisTurnCast' ? casts : casts.slice(-2, -1)).map((c) => c.id));
    }
    case 'NonToken': return fc.g.inZone('battlefield').filter((o) => !o.isToken);
  }
  // "Valid Creature", "ValidExile Card", "ValidGraveyard Creature", "ValidLibrary Creature": every card there that matches
  const m = /^Valid(Battlefield|Exile|Graveyard|Hand|Library)? (.+)$/.exec(what);
  if (!m) return [];
  const zone = (m[1] ?? 'Battlefield').toLowerCase() as GameObject['zone'];
  const mine = zone === 'graveyard' || zone === 'hand' || zone === 'library';
  return (mine ? fc.g.inZone(zone, fc.controller) : fc.g.inZone(zone)).filter((o) => matchesFilter(fc, m[2], o));
}
for (const [name, fn] of Object.entries(SHARES)) {
  r(name, (fc, c) => { const o = obj(c); return !!o && !!fc.source && fn(fc, o, fc.source); });
  for (const w of ['Remembered', 'Imprinted', 'Targeted', 'TriggeredCard', 'TriggeredNewCard', 'TriggeredAttacker', 'TriggeredCardLKICopy', 'RememberedCard', 'ChosenCard', 'Sacrificed']) {
    const key = w === 'TriggeredAttacker' || w === 'TriggeredCardLKICopy' ? 'triggeredcard' : w === 'RememberedCard' ? 'remembered' : w.toLowerCase();
    r(`${name} ${w}`, (fc, c) => {
      const o = obj(c);
      if (!o) return false;
      let objs = w === 'ChosenCard' || w === 'Sacrificed' ? [] : definedSet(fc, key).objs;
      if (w === 'ChosenCard') objs = [fc.source?.chosen.card, ...(fc.source?.chosen.cards ?? [])].filter((id): id is string => !!id).map((id) => fc.g.s.objects[id]).filter((x): x is GameObject => !!x);
      if (w === 'Sacrificed') objs = (fc.g.s.turnInfo.sacrificedIds ?? []).slice(-1).map((x) => fc.g.s.objects[x.id] ?? fc.g.s.lki[x.id]?.obj).filter((x): x is GameObject => !!x);
      if (w === 'TriggeredAttacker') objs = (fc.event?.type === 'Attacks' && fc.event.card ? [fc.event.card] : fc.event?.attackers ?? []).map((id) => fc.g.s.objects[id] ?? fc.g.s.lki[id]?.obj).filter((x): x is GameObject => !!x);
      return objs.some((b) => fn(fc, o, b));
    });
  }
  // every other wording is read by sharedWith; a card never counts as sharing with itself
  registerFilterPropPrefix(`${name} `, (fc, c, arg) => { const o = obj(c); return !!o && sharedWith(fc, arg).some((b) => b.id !== o.id && fn(fc, o, b)); });
  registerFilterPropPrefix(`doesNotShare${name.slice(6)} `, (fc, c, arg) => { const o = obj(c); return !!o && !sharedWith(fc, arg).some((b) => b.id !== o.id && fn(fc, o, b)); });
  // "shares a creature type with your commander" (Path of Ancestry, Herald's Horn-likes): wherever the commander is
  r(`${name} Commander`, (fc, c) => {
    const o = obj(c);
    if (!o) return false;
    return Object.values(fc.g.s.objects).some((b) => !!b.commanderKey && b.owner === fc.controller && b.id !== o.id && fn(fc, o, b));
  });
}
// "As CARDNAME enters, choose Khans or Dragons" (GenericChoice SetChosenMode$ True stores the pick on the object)
registerFilterPropPrefix('ChosenMode', (_fc, c, arg) => { const o = obj(c); return !!o && o.chosen?.mode === arg; });

// the Ring (701.54): this creature is its controller's Ring-bearer
r('IsRingbearer', (fc, c) => { const o = obj(c); return !!o && fc.g.s.players.some((p) => p.ringBearer === o.id); });

// ---- props that used to be read as subtypes (so matched nothing) ----
// "StrictlyOther"/"StrictlySelf": Other/Self that never look through copies (Deathbringer Regent, 221 cards).
r('StrictlyOther', (fc, c) => { const o = obj(c); return o ? !fc.selfIds.includes(o.id) : c !== fc.controller; });
r('StrictlySelf', (fc, c) => { const o = obj(c); return !!o && fc.selfIds.includes(o.id); });
// "AttachedBy": the permanent the source is attached to ("Whenever enchanted creature dies").
r('AttachedBy', (fc, c) => { const o = obj(c); const src = fc.source; return !!o && !!src && (src.attachedTo === o.id || (src.lastAttachedTo === o.id && !fc.g.s.objects[o.id])); });
r('YouDontOwn', (fc, c) => { const o = obj(c); return !!o && o.owner !== fc.controller; });
r('YourTeam', (fc, c) => { const o = obj(c); return o ? o.controller === fc.controller : c === fc.controller; });
r('YourTeamCtrl', (fc, c) => { const o = obj(c); return o ? o.controller === fc.controller : c === fc.controller; });
r('ActivePlayerCtrl', (fc, c) => { const o = obj(c); return o ? o.controller === fc.g.s.activePlayer : c === fc.g.s.activePlayer; });
// controlled by the player the source is attacking (or the triggering event's defender)
// "each creature that player controls", for the attacker being repeated over (Holga)
r('DefenderCtrlForRemembered', (fc, c) => {
  const o = obj(c);
  if (!o) return false;
  return (fc.remembered ?? []).some((id) => {
    const d = fc.g.s.combat?.attackers.find((a) => a.id === id)?.defender;
    if (!d) return false;
    return o.controller === (fc.g.s.lists[d as never] ? d : fc.g.obj(d)?.controller);
  });
});
r('DefenderCtrl', (fc, c) => {
  const o = obj(c); if (!o) return false;
  const ev = fc.event as { defender?: { kind: string; id: string } } | undefined;
  let def: string | undefined;
  if (ev?.defender) def = ev.defender.kind === 'player' ? ev.defender.id : fc.g.s.objects[ev.defender.id]?.controller;
  if (!def && fc.source) def = fc.g.s.combat?.attackers.find((a) => a.id === fc.source!.id)?.defender;
  return !!def && o.controller === def;
});
r('NotDefinedTargeted', (fc, c) => { const o = obj(c); return !!o && !(fc.targets ?? []).some((t) => t.kind === 'object' && t.id === o.id); });
r('IsGoaded', (fc, c) => { const o = obj(c); return !!o && goaders(fc.g, o).length > 0; });
// "Outlaw": Assassin, Mercenary, Pirate, Rogue or Warlock (OTJ)
r('Outlaw', (fc, c) => { const o = obj(c); return !!o && (charsOf(fc, o).allCreatureTypes || charsOf(fc, o).subtypes.some((t) => ['Assassin', 'Mercenary', 'Pirate', 'Rogue', 'Warlock'].includes(t))); });
// "AttachedTo Creature" / "AttachedTo Targeted": attached to an object matching the spec
registerFilterPropPrefix('AttachedTo ', (fc, c, arg) => {
  const o = obj(c); const to = o?.attachedTo; if (!to) return false;
  // a Curse is attached to a player (Curse of Thirst counts the Curses on the enchanted player)
  const host = fc.g.s.objects[to] ?? (fc.g.s.players.some((p) => p.id === to) ? (to as PlayerId) : undefined);
  return !!host && matchesFilter(fc, arg.replace(/LKICopy\b/, '').replace(/~/g, '.'), host);
});
// "ControlledBy Player.wasDealtCombatDamageThisTurnBySource": the controller matches a player filter (Steel Hellkite)
registerFilterPropPrefix('ControlledBy Player~', (fc, c, arg) => { const o = obj(c); return !!o && matchesFilter(fc, `Player.${arg}`, o.controller); });
registerFilterPropPrefix('ControlledBy Opponent~', (fc, c, arg) => { const o = obj(c); return !!o && matchesFilter(fc, `Opponent.${arg}`, o.controller); });
// "a card an opponent owns ... who isn't the active player" (Tataru Taru)
registerFilterPropPrefix('OwnedBy Opponent~', (fc, c, arg) => { const o = obj(c); return !!o && o.owner !== fc.controller && matchesFilter(fc, `Player.${arg}`, o.owner); });
registerFilterPropPrefix('OwnedBy Player~', (fc, c, arg) => { const o = obj(c); return !!o && matchesFilter(fc, `Player.${arg}`, o.owner); });

// "attacking Opponent" / "attacking Player~EnchantedBy" (curses): the creature attacks a player (or that player's permanent) matching the filter
registerFilterPropPrefix('attacking ', (fc, c, arg) => {
  if (typeof c === 'string') return false;
  const a = fc.g.s.combat?.attackers.find((x) => x.id === c.id);
  if (!a) return false;
  const spec = arg.replace(/~/g, '.');
  // "attacking Player": any player, not their planeswalkers
  if (spec === 'Player') return !!fc.g.s.lists[a.defender as never];
  // "the number of creatures attacking them" (Within Range), asked once per remembered opponent
  if (spec === 'RememberedPlayer') return !!fc.remembered?.includes('p:' + a.defender);
return matchesFilter(fc, spec.includes('.') ? spec : `Player.${spec}`, a.defender);
});

// "Card.CastSa Spell.MayPlaySource": the spell was cast with the permission this object grants (Edgar, Jaya's emblem);
// other CastSa words are about how it was cast (alt cost name, mana spent).
registerFilterPropPrefix('CastSa ', (fc, c, arg) => {
  if (typeof c === 'string' || !c.cast) return false;
  const want = arg.replace(/^Spell~?/, '');
  if (!want) return true;
  switch (want) {
    case 'MayPlaySource': return !!fc.source && c.cast.via === fc.source.id;
    case 'ManaSpent': return c.cast.manaSpent > 0;
    case 'ManaFromTreasure': return (c.cast.kinds?.Treasure ?? 0) > 0;
    case 'OppCtrl': return c.controller !== fc.controller;
    case 'Mayhem': case 'Warp': return c.cast.alt?.toLowerCase() === want.toLowerCase();
    default: return false;
  }
});
// curses: "creatures enchanted player controls" (Curse of Conformity, Curse of the Nightly Hunt)
// "Card.suspended": an exiled card with suspend and a time counter (Clockspinning)
r('suspended', (fc, c) => { const o = obj(c); return !!o && o.zone === 'exile' && (o.counters.TIME ?? 0) > 0 && charsOf(fc, o).keywords.some((k) => k.startsWith('Suspend')); });
// "Creature.FortifiedBy" (C.A.M.P.): the land this Fortification is attached to
// "creature of the noted type" (Banescale Serpent, Favored Enemy): a type noted on the permanent asking
r('NotedType', (fc, c) => {
  const o = obj(c);
  const noted = fc.source?.chosen.noted ?? [];
  if (!o || !noted.length) return false;
  const ch = charsOf(fc, o);
  return ch.keywords.includes('Changeling') || noted.some((t) => ch.subtypes.includes(t));
});
r('CardOwner', (fc, c) => isPlayerCand(c) && !!fc.source && fc.source.owner === c);
r('EnchantedPlayerCtr', (fc, c) => { const o = obj(c); const at = fc.source?.attachedTo; return !!o && !!at && !fc.g.s.objects[at] && o.controller === at; });
r('EnchantedPlayerCtrl', (fc, c) => { const o = obj(c); const at = fc.source?.attachedTo; return !!o && !!at && !fc.g.s.objects[at] && o.controller === at; });

// "Aura.CanEnchantEquippedBy" (Holy Avenger, Mantle of the Ancients): an Aura / Equipment card that could be attached to
// the permanent this object is attached to.
registerFilterProp('CanEnchantEquippedBy', (fc, c) => {
  const o = obj(c);
  const src = fc.source;
  const hostId = src?.attachedTo ?? src?.lastAttachedTo;
  const host = typeof hostId === 'string' ? fc.g.s.objects[hostId] : undefined;
  if (!o || !host || host.zone !== 'battlefield') return false;
  if (charsOf(fc, o).subtypes.includes('Equipment')) return charsOf(fc, host).types.includes('creature') && !hasProtectionFrom(fc.g, host, o);
  return auraLegal(fc.g, o, host);
});

// "planeswalker that was activated this turn" (Cut Short): a loyalty or other ability of it was activated this turn
r('activated', (fc, c) => { const o = obj(c); return !!o && (fc.g.s.turnInfo.activatedLog ?? []).some((e) => e.id === o.id); });
// "a land enters under an opponent's control, if that player controls more lands than you" (Archaeomancer's Map)
r('ControllerControlsMoreLand', (fc, c) => {
  const o = obj(c);
  if (!o) return false;
  const lands = (p: PlayerId) => fc.g.battlefieldOf(p).filter((x) => charsOf(fc, x).types.includes('land')).length;
  return lands(o.controller) > lands(fc.controller);
});

// "the creature with the greatest power among creatures target opponent controls" (Consumed by Greed)
r('greatestPowerControlledByTargeted', (fc, c) => {
  const o = obj(c);
  if (!o) return false;
  const tp = (fc.targets ?? []).filter((t) => t.kind === 'player').map((t) => t.id);
  if (!tp.includes(o.controller)) return false;
  const pw = (x: GameObject) => charsOf(fc, x).power ?? 0;
  const mine = fc.g.battlefieldOf(o.controller).filter((x) => charsOf(fc, x).types.includes('creature'));
  return mine.every((x) => pw(x) <= pw(o));
});
// "if it enlisted a creature this combat" (Aradesh, the Founder)
r('enlistedThisCombat', (fc, c) => { const o = obj(c); return !!o && o.special?.enlistedTurn === fc.g.s.turn; });

// "a card discarded this turn" (Ghost of Ramirez DePietro) / "cards put into your graveyard by surveil this turn" (Eye of Duskmantle)
r('DiscardedThisTurn', (fc, c) => { const o = obj(c); return !!o && fc.g.s.turnInfo.entered.some((e) => e.id === o.id && e.cause === 'discard'); });
r('surveilledThisTurn', (fc, c) => { const o = obj(c); return !!o && fc.g.s.turnInfo.entered.some((e) => e.id === o.id && e.cause === 'surveil'); });
// "a creature whose power differs from its base power" (Jason Bright)
r('powerNOTbasePower', (fc, c) => { const o = obj(c); if (!o) return false; return (charsOf(fc, o).power ?? 0) !== (baseChars(fc.g, o).power ?? 0); });

// "if it doesn't have the same name as another creature you control or a creature card in your graveyard" (Guardian Project)
r('doesNotShareNameWith YourGraveyard', (fc, c) => { const o = obj(c); if (!o) return false; const n = charsOf(fc, o).name; return !fc.g.inZone('graveyard', fc.controller).some((x) => x.id !== o.id && charsOf(fc, x).types.includes('creature') && charsOf(fc, x).name === n); });
r('doesNotShareNameWith OtherYourBattlefield', (fc, c) => { const o = obj(c); if (!o) return false; const n = charsOf(fc, o).name; return !fc.g.battlefieldOf(fc.controller).some((x) => x.id !== o.id && charsOf(fc, x).types.includes('creature') && charsOf(fc, x).name === n); });
// "each creature with mana value of the chosen quality" (Extinction Event; zero is even)
r('cmcChosenEvenOdd', (fc, c) => { const o = obj(c); const q = fc.source?.special?.evenOdd; return !!o && !!q && (charsOf(fc, o).cmc % 2 === 0) === (q === 'Even'); });
r('cmcNotChosenEvenOdd', (fc, c) => { const o = obj(c); const q = fc.source?.special?.evenOdd; return !!o && !!q && (charsOf(fc, o).cmc % 2 === 0) !== (q === 'Even'); });
// "Equipment.Attached" / "Card.Equipment+Attached": attached to the source (the defined-set form "Targeted.Equipment+Attached" is handled in filters.ts matchesAlt)
r('Attached', (fc, c) => { const o = obj(c); return !!o && !!fc.source && o.attachedTo === fc.source.id; });

// --- batch 81: small numeric / relational props
r('powerLTtoughness', (fc, c) => { const o = obj(c); if (!o) return false; const x = charsOf(fc, o); return x.power !== null && x.toughness !== null && x.power < x.toughness; });
r('powerGTtoughness', (fc, c) => { const o = obj(c); if (!o) return false; const x = charsOf(fc, o); return x.power !== null && x.toughness !== null && x.power > x.toughness; });
r('powerEven', (fc, c) => { const o = obj(c); const p = o ? charsOf(fc, o).power : null; return p !== null && p !== undefined && Math.abs(p) % 2 === 0; });
r('powerOdd', (fc, c) => { const o = obj(c); const p = o ? charsOf(fc, o).power : null; return p !== null && p !== undefined && Math.abs(p) % 2 === 1; });
// "numTypesGE2": the card has at least N card types (Rendmaw: artifact creature, Dryad Arbor-like lands)
for (const op of ['GE', 'LE', 'EQ', 'GT', 'LT']) registerFilterPropPrefix('numTypes' + op, (fc, c, arg) => {
  const o = obj(c);
  if (!o) return false;
  const n = charsOf(fc, o).types.length;
  const k = parseInt(arg, 10);
  return op === 'GE' ? n >= k : op === 'LE' ? n <= k : op === 'EQ' ? n === k : op === 'GT' ? n > k : n < k;
});
// "blockingEquipped": a creature blocking an equipped creature (Plasma Caster)
r('blockingEquipped', (fc, c) => {
  const o = obj(c);
  const cb = fc.g.s.combat;
  if (!o || !cb) return false;
  return (cb.blocks[o.id] ?? []).some((aid) => fc.g.inZone('battlefield').some((e) => e.attachedTo === aid && charsOf(fc, e).subtypes.includes('Equipment')));
});
// "EnteredUnder You": entered the battlefield this turn under the filter controller's control (Shaile: Creature.ThisTurnEntered+EnteredUnder You)
registerFilterPropPrefix('EnteredUnder', (fc, c, arg) => {
  const o = obj(c);
  if (!o) return false;
  const who = arg.trim() === 'You' || arg.trim() === '' ? fc.controller : arg.trim();
  return fc.g.s.turnInfo.entered.some((e) => e.id === o.id && e.to === 'battlefield' && e.controller === who);
});

// "Player.OpponentOf Remembered" (Palace Jailer), "OpponentOf TriggeredPlayer": a player who is an opponent of the named player(s)
registerFilterPropPrefix('OpponentOf ', (fc, c, arg) => {
  if (typeof c !== 'string') return false;
  let who: string[] = [];
  if (arg === 'Remembered') who = (fc.remembered ?? []).map((id) => (id.startsWith('p:') ? id.slice(2) : id)).filter((id) => fc.g.s.players.some((p) => p.id === id));
  else if (arg === 'TriggeredPlayer' || arg === 'ReplacedPlayer' || arg === 'TriggeredAttackingPlayer') who = fc.eventPlayer ? [fc.eventPlayer] : [];
  else return false;
  return who.length > 0 && who.every((p) => p !== c);
});

// "Spell.IsTargeting Valid Permanent" / "Spell.IsTargeting Player" (Shiko and Narset, Unified): the spell on the stack has a matching target
registerFilterPropPrefix('IsTargeting ', (fc, c, arg) => {
  const o = obj(c);
  if (!o) return false;
  const spec = arg.replace(/~/g, '.');
  const item = fc.g.s.stack.find((it) => it.id === o.id);
  // a resolving spell is already off the stack: its targets are kept while it resolves (damage prevention reads them)
  if (!item) return spec === 'Self' && fc.g.resolvingSource === o.id && !!fc.source && (fc.g.resolvingTargets ?? []).includes(fc.source.id);
  const tgts = Object.values((item as { targets?: Record<string, { kind: string; id: string }[]> }).targets ?? {}).flat();
  return tgts.some((t) => {
    if (spec === 'Self') return t.kind === 'object' && t.id === fc.source?.id;
    if (spec === 'Player') return t.kind === 'player';
    if (spec.startsWith('Valid ')) {
      if (t.kind !== 'object') return false;
      const to = fc.g.obj(t.id);
      return !!to && matchesFilter(fc, spec.slice(6), to);
    }
    return false;
  });
});

// "Creature.EnchantedBy Aura.YouCtrl" / "EnchantedBy Aura.Other": the permanent is enchanted by an Aura (with that property) other than the filter's own source when Other
registerFilterPropPrefix('EnchantedBy Aura', (fc, c, arg) => {
  const o = obj(c);
  if (!o) return false;
  const prop = arg.replace(/^~/, '');
  for (const a of fc.g.s.battlefield.map((id) => fc.g.s.objects[id])) {
    if (!a || a.attachedTo !== o.id || !charsOf(fc, a).subtypes.includes('Aura')) continue;
    if (prop === 'Other' && fc.source && a.id === fc.source.id) continue;
    if (prop === 'YouCtrl' && a.controller !== fc.controller) continue;
    return true;
  }
  return false;
});

// "Creature.HauntedBySource": the creature this (exiled) card haunts; a creature that just died is matched through its old id
registerFilterProp('HauntedBySource', (fc, c) => {
  const o = obj(c);
  const h = fc.source?.special?.haunting;
  if (!o || typeof h !== 'string') return false;
  return o.id === h || fc.g.s.turnInfo.entered.some((e) => e.id === o.id && e.oldId === h);
});

// "the creature with the greatest power / least toughness / lowest mana value", optionally among what one player controls
// ("greatestPowerControlledByRemembered", "greatestCMC_Artifact", "leastPowerControlledByTriggeredDefendingPlayer")
const EXTREMES = [
  'greatestPower', 'leastPower', 'leastToughness', 'lowestCMC', 'yardGreatestPower', 'greatestRememberedCMC', 'lowestRememberedCMC',
  'greatestPowerControlledByRemembered', 'greatestPowerControlledByYou', 'greatestPowerControlledByCardController',
  'leastToughnessControlledByOpponent', 'leastToughnessControlledByTriggeredPlayer', 'leastPowerControlledByTriggeredDefendingPlayer',
  'greatestCMC_Creature', 'greatestCMC_Artifact', 'greatestCMC_CreatureControlledByRemembered', 'greatestCMC_NonLandPermanentControlledByRemembered',
];
for (const name of EXTREMES) {
  const m = /^(yard)?(greatest|least|lowest|Greatest)(Remembered)?(Power|Toughness|CMC)(?:_([A-Za-z]+?))?(?:ControlledBy(\w+))?$/i.exec(name)!;
  const [, yard, way, ofRemembered, stat, type, who] = m;
  r(name, (fc, c) => {
    const o = obj(c);
    if (!o) return false;
    const read = (x: GameObject) => { const ch = charsOf(fc, x); return stat === 'Power' ? ch.power ?? 0 : stat === 'Toughness' ? ch.toughness ?? 0 : ch.cmc; };
    const fits = (x: GameObject) => {
      const types = charsOf(fc, x).types;
      if (type === 'NonLandPermanent') return !types.includes('land');
      if (type) return types.includes(type.toLowerCase());
      return stat === 'CMC' ? !types.includes('land') : types.includes('creature');
    };
    const remembered = fc.remembered ?? [];
    let players: (PlayerId | undefined)[] | undefined;
    if (who === 'You') players = [fc.controller];
    else if (who === 'CardController') players = [o.controller];
    else if (who === 'Opponent') players = fc.g.opponents(fc.controller);
    else if (who === 'Remembered') players = remembered.map((id) => (id.startsWith('p:') ? id.slice(2) as PlayerId : fc.g.obj(id)?.controller));
    else if (who === 'TriggeredPlayer') players = [fc.eventPlayer];
    else if (who === 'TriggeredDefendingPlayer') { const d = fc.event?.defender; players = [d?.kind === 'player' ? d.id : d ? fc.g.obj(d.id)?.controller : undefined]; }
    let pool: GameObject[];
    if (ofRemembered) pool = remembered.flatMap((id) => { const x = fc.g.obj(id); return x ? [x] : []; });
    else if (yard) pool = fc.g.inZone('graveyard', fc.controller);
    else if (o.zone === 'battlefield') pool = fc.g.inZone('battlefield');
    else pool = fc.g.inZone(o.zone, o.zoneOwner);
    if (players) pool = pool.filter((x) => players!.includes(x.controller));
    pool = pool.filter(fits);
    if (!pool.some((x) => x.id === o.id)) return false;
    return pool.every((x) => (/^greatest/i.test(way) ? read(x) <= read(o) : read(x) >= read(o)));
  });
}

// "the top creature card of your graveyard" (Shallow Grave, Bone Dancer). The top is the end of the list.
// "the top two cards of your graveyard" (Phyrexian Grimoire)
registerFilterProp('TopGraveyard2', (fc, c) => typeof c !== 'string' && c.zone === 'graveyard' && fc.g.s.lists[c.zoneOwner].graveyard.slice(-2).includes(c.id));

for (const [word, onlyCreature] of [['TopGraveyardCreature', true], ['TopGraveyard', false]] as const) {
  registerFilterProp(word, (fc, c) => {
    if (typeof c === 'string' || c.zone !== 'graveyard') return false;
    const pile = fc.g.s.lists[c.zoneOwner].graveyard;
    for (let i = pile.length - 1; i >= 0; i--) {
      const x = fc.g.s.objects[pile[i]];
      if (x && (!onlyCreature || chars(fc.g, x).types.includes('creature'))) return x.id === c.id;
    }
    return false;
  });
}

registerFilterProp('CrewedThisTurn', (fc, c) => {
  const v = typeof c === 'string' ? undefined : String(c.special?.crewed ?? '');
  return !!v && !!fc.source && v.startsWith(`${fc.g.s.turn}|`) && v.split('|').includes(fc.source.id);
});

registerFilterProp('Bargain', (_fc, c) => typeof c !== 'string' && !!c.cast?.paid?.bargain);
registerFilterProp('Blitz', (_fc, c) => typeof c !== 'string' && c.cast?.alt === 'blitz');

r('Transformed', (fc, c) => { const o = obj(c); return !!o && !o.faceDown && o.faceIndex === 1 && fc.g.def(o)?.layout === 'transform'; });
for (const land of ['Plains', 'Island', 'Swamp', 'Mountain', 'Forest']) r(`ControllerControls${land}`, (fc, c) => { const o = obj(c); return !!o && fc.g.battlefieldOf(o.controller).some((x) => chars(fc.g, x).subtypes.includes(land)); });

r('SaddledThisTurn', (fc, c) => { const o = obj(c); const s = String(o?.special?.crewed ?? ''); return !!fc.source && s.startsWith(`${fc.g.s.turn}|`) && s.includes(`|${fc.source.id}|`); });
r('BottomLibrary', (fc, c) => { const o = obj(c); return !!o && o.zone === 'library' && fc.g.s.lists[o.owner].library[0] === o.id; });
r('ChosenColorSource', (fc, c) => { const o = obj(c); const want = fc.source?.chosen.color; return !!o && !!want && chars(fc.g, o).colors.includes(want as never); });
r('NotDefinedTriggeredCard', (fc, c) => { const o = obj(c); const t = (fc as { event?: { card?: string; oldId?: string } }).event; return !!o && (!t || (o.id !== t.card && o.id !== t.oldId)); });

// "Time Lord" is one creature type with a space in it (TARDIS)
r('Time Lord', (fc, c) => { const o = obj(c); return !!o && (charsOf(fc, o).allCreatureTypes || charsOf(fc, o).subtypes.includes('Time Lord')); });
// "creature card in your graveyard" counted while this card is still entering (Dermotaxi, Ashiok): itself doesn't count
r('NotDefinedReplacedSimultaneousETB', (fc, c) => { const o = obj(c); return !!o && o.id !== fc.source?.id; });
// "sacrifice a permanent other than the triggered attacker" (Saw)
r('NotDefinedTriggeredAttacker', (fc, c) => { const o = obj(c); const ev = (fc as { event?: { card?: string; attackers?: string[] } }).event; return !!o && o.id !== (ev?.card ?? ev?.attackers?.[0]); });
r('NotDefinedTriggeredAttackers', (fc, c) => { const o = obj(c); const ev = (fc as { event?: { attackers?: string[] } }).event; return !!o && !(ev?.attackers ?? []).includes(o.id); });
// "destroy the creature the enchanted Equipment is attached to" (Artificer's Hex)
r('EquippedByEnchanted', (fc, c) => { const o = obj(c); const eq = fc.source?.attachedTo ? fc.g.s.objects[fc.source.attachedTo] : undefined; return !!o && eq?.attachedTo === o.id; });
// "any number of other creatures that spell could target" (Feather, Radiant Arbiter)
r('CanBeTargetedByTriggeredSpellAbility', (fc, c) => {
  const o = obj(c); if (!o) return false;
  const ev = (fc as { event?: { stackId?: string; card?: string } }).event;
  const item = fc.g.s.stack.find((i) => i.id === (ev?.stackId ?? ev?.card));
  if (!item) return false;
  const spell = fc.g.obj(item.sourceId);
  const valid = item.ability.params.ValidTgts;
  if (valid && !matchesFilter({ ...fc, controller: item.controller, source: spell, selfIds: [item.sourceId] }, valid, o)) return false;
  return canTargetObject(fc.g, o, item.controller, spell);
});

// "when CARDNAME phases out" (Ertai's Familiar)
r('phasedOutSelf', (fc, c) => !!fc.source && obj(c)?.id === fc.source.id);

// "if CARDNAME and at least two other creatures attacked this combat" (Kytheon: attackedThisCombat GE3)
registerFilterPropPrefix('attackedThisCombat ', (fc, c, arg) => {
  const o = obj(c); const atk = fc.g.s.combat?.attackers ?? [];
  const m = /^(GE|GT|EQ)(\d+)$/.exec(arg);
  if (!o || !m || !atk.some((a) => a.id === o.id)) return false;
  return m[1] === 'GE' ? atk.length >= +m[2] : m[1] === 'GT' ? atk.length > +m[2] : atk.length === +m[2];
});
r('notExertedThisTurn', (fc, c) => { const o = obj(c); return !!o && o.special?.['exerted'] !== fc.g.s.turn; });
r('equipping', (fc, c) => { const o = obj(c); const host = o?.attachedTo ? fc.g.s.objects[o.attachedTo] : undefined; return !!host && chars(fc.g, host).types.includes('creature'); });
r('startedTheTurnUntapped', (fc, c) => { const o = obj(c); return !!o && !!fc.g.s.turnInfo.tally?.[`untappedStart:${o.id}`]; });
r('dealtCombatDamagetoAny', (_fc, c) => !!obj(c)?.special?.['dealtCombatDamage']);
r('dealtCombatDamageThisTurn Creature', (fc, c) => { const o = obj(c); return !!o && !!fc.g.s.turnInfo.tally?.[`cdmcre:${o.id}`]; });
r('copiedSpell', (_fc, c) => { const o = obj(c); return !!o && !!o.isToken && !!o.cardId; });
r('HasDevoured', (_fc, c) => Number(obj(c)?.special?.['devoured'] ?? 0) > 0);
// "creatures that dealt damage to CARDNAME this turn" (Brine Hag, Giant Albatross)
r('Damaged', (fc, c) => { const o = obj(c); return !!o && !!fc.source && !!fc.g.s.turnInfo.damageTo?.[fc.source.id]?.includes(o.id); });
// "countersReceivedThisTurn_GE1_P1P1_You" (Kid Loki)
registerFilterPropPrefix('countersReceivedThisTurn_', (fc, c, arg) => {
  const o = obj(c); const m = /^GE(\d+)_(\w+?)_(You|Any)$/.exec(arg);
  if (!o || !m) return false;
  // "Any": counters of whatever kind, put by anyone (La Forge)
  const tally = fc.g.s.turnInfo.tally ?? {};
  const got = m[2] === 'Any' || m[3] === 'Any'
    ? Object.entries(tally).reduce((a, [k, v]) => { const [ns, id, type, who] = k.split(':'); return ns === 'ctrOn' && id === o.id && (m[2] === 'Any' || type === m[2]) && (m[3] === 'Any' || who === fc.controller) ? a + v : a; }, 0)
    : tally[`ctrOn:${o.id}:${m[2]}:${fc.controller}`] ?? 0;
  return got >= +m[1];
});

r('FoughtThisTurn', (fc, c) => { const o = obj(c); return !!o && !!fc.g.s.turnInfo.tally?.[`fought:${o.id}`]; });
// "When a player other than CARDNAME's owner controls it" (Bronze Bombshell)
r('OwnerDoesntControl', (_fc, c) => { const o = obj(c); return !!o && o.controller !== o.owner; });
// "choose a creature it could enchant" (Takklemaggot, Infectious Rage): the source is the Aura
r('CanBeEnchantedBy', (fc, c) => { const o = obj(c); const aura = fc.source; return !!o && !!aura && o.zone === 'battlefield' && auraLegal(fc.g, aura, o); });
// Curse of Misfortunes: "a Curse card that doesn't have the same name as a Curse attached to enchanted player"
r('NameNotEnchantingEnchantedPlayer', (fc, c) => {
  const o = obj(c); const who = fc.source?.attachedTo;
  return !!o && !!who && !fc.g.inZone('battlefield').some((x) => x.attachedTo === who && fc.g.nameOf(x) === fc.g.nameOf(o));
});

// "with three or more creature cards above it" (Ashen Ghoul, Death Spark): later graveyard arrivals are above
const graveAt = (fc: { g: G }, id: string | undefined) => { const o = id ? fc.g.obj(id) : undefined; return o?.zone === 'graveyard' ? { o, i: fc.g.s.lists[o.owner].graveyard.indexOf(o.id) } : undefined; };
r('Above', (fc, c) => { const me = graveAt(fc, fc.source?.id), x = graveAt(fc, typeof c === 'string' ? c : c.id); return !!me && !!x && x.o.owner === me.o.owner && x.i > me.i; });
r('DirectlyAbove', (fc, c) => { const me = graveAt(fc, fc.source?.id), x = graveAt(fc, typeof c === 'string' ? c : c.id); return !!me && !!x && x.o.owner === me.o.owner && x.i === me.i + 1; });
r('ThisTurnCast', (fc, c) => { const o = typeof c === 'string' ? undefined : c; return !!o?.cast && fc.g.s.turnInfo.entered.some((e) => e.id === o.id); });
r('FortifiedBy', (fc, c) => { const o = typeof c === 'string' ? undefined : c; const src = fc.source; return !!o && !!src && (src.attachedTo === o.id || (src.lastAttachedTo === o.id && !fc.g.s.objects[o.id])); });

// excluded while targets are chosen (targeting.ts otherThanParent)
r('NotDefinedParentTarget', () => true);
// Staff Room: "turn it face up if it can be", "put a counter on it if it can have one"
r('canBeTurnedFaceUp', (fc, c) => { const o = obj(c); if (!o?.faceDown) return false; const f = fc.g.def(o)?.faces[0]; return !!f && ((f.types.cardTypes.includes('Creature') && !!f.manaCost) || f.keywords.some((k) => /^(Morph|Megamorph|Disguise)\b/.test(k))); });
registerFilterPropPrefix('canReceiveCounters ', (fc, c, arg) => { const o = obj(c); return !!o && o.zone === 'battlefield' && !queryStatic(fc.g, 'CantPutCounter', o, { counter: arg }); });

// "one or more other permanents phase out" (The War Doctor): read as the event happens, so only "other" is checked
registerFilterProp('phasedOutOther', (fc, c) => obj(c)?.id !== fc.source?.id);

// ValidSpell$ Static.Plotting (Doc Aurlock): matched by the plot ability itself in statics/costs.ts
registerFilterProp('Plotting', () => true);
registerFilterProp('Foretelling', () => true);
// the creature a Beam me up cost returns: "can't be beamed up" (Marooned, Scotty)
registerFilterProp('canBeBeamedUp', (fc, c) => typeof c !== 'string' && !queryStatic(fc.g, 'CantBeBeamedUp', c));
// "each battle they protect": a Siege is protected by an opponent of its controller, so these are the battles I control
registerFilterProp('OppProtect', (fc, c) => { const o = obj(c); return !!o && o.controller === fc.controller && chars(fc.g, o).types.includes('Battle'); });


// "Creatures that crewed it this turn" (Adrestia, Balthier and Fran)
registerFilterProp('CrewedBySourceThisTurn', (fc, c) => { const o = obj(c); return !!o && !!fc.source && !!fc.g.s.turnInfo.tally?.[`crewedby:${fc.source.id}:${o.id}`]; });
// "Permanents can't phase in" (Disciple of Caelus Nin): a phased-out permanent
registerFilterProp('phasedOutPermanent', (_fc, c) => !!obj(c)?.phasedOut);

// "creatures banded with CARDNAME" (Camel, Urza's Engine, Icatian Skirmishers): the others in the source's attacking band
registerFilterProp('attackersBandedWith', (fc, c) => {
  const o = obj(c);
  const atk = fc.g.s.combat?.attackers ?? [];
  const mine = atk.find((a) => a.id === fc.source?.id)?.band;
  return !!o && mine !== undefined && o.id !== fc.source?.id && atk.some((a) => a.id === o.id && a.band === mine);
});
// "blocking the same attacker as CARDNAME" (Wall of Caltrops)
registerFilterProp('sharesBlockingAssignmentWith', (fc, c) => {
  const o = obj(c);
  const blocks = fc.g.s.combat?.blocks ?? {};
  const mine = fc.source ? blocks[fc.source.id] ?? [] : [];
  return !!o && (blocks[o.id] ?? []).some((a) => mine.includes(a));
});

// "Activated.Cycling+nonLand" (Unpredictable Cyclone)
r('nonLand', (fc, c) => { const o = obj(c); return !!o && !charsOf(fc, o).types.includes('land'); });
// "with a name originally printed in the Antiquities expansion" (Golgothian Sylex, City in a Bottle, Apocalypse Chime)
for (const code of ['ATQ', 'ARN', 'HML']) r(`set${code}`, (fc, c) => { const o = obj(c); return !!o && fc.g.def(o)?.firstSet === code.toLowerCase(); });
r('DoubleFaced', (fc, c) => { const o = obj(c); return !!o && ['transform', 'modal_dfc', 'meld', 'reversible_card'].includes(fc.g.def(o)?.layout ?? ''); });
r('ColorlessSource', (fc, c) => { const o = obj(c); return !!o && charsOf(fc, o).colors.length === 0; });
// "if it's at least one of the chosen colors" (Tablet of the Guilds)
r('AnyChosenColor', (fc, c) => {
  const o = obj(c); const ch = fc.source?.chosen;
  const want = ch?.colors ?? (ch?.color ? [ch.color] : []);
  return !!o && charsOf(fc, o).colors.some((x) => want.includes(x));
});
r('BottomGraveyard', (fc, c) => { const o = obj(c); return !!o && o.zone === 'graveyard' && fc.g.s.lists[o.owner].graveyard[0] === o.id; });
// "the second spell cast this turn" (Second Guess): counted over all players, stamped as each spell is cast
r('SecondSpellCastThisTurn', (fc, c) => { const o = obj(c); return !!o && fc.g.s.turnInfo.tally?.[`nth:${o.id}`] === 2; });
// "target player other than that creature's controller" (Lucy MacLean)
r('TriggeredCardController', (fc, c) => playersOfDefined(fc, 'TriggeredCardController').includes(obj(c)?.controller ?? (c as PlayerId)));
// "creature that entered since your last turn ended" (Premature Burial)
r('EnteredSinceYourLastTurn', (fc, c) => { const o = obj(c); return !!o && o.zone === 'battlefield' && o.ts > (fc.g.s.turnEndTs?.[fc.controller] ?? 0); });
// "a creature that has an activated ability with {T} in its cost" (Magewright's Stone)
// (the parser splits "hasAbility Activated.hasTapCost" at the dot)
r('hasTapCost', (fc, c) => { const o = obj(c); return !!o && charsOf(fc, o).abilities.some((a) => a.kind === 'AB' && !!a.params.Cost && parseCosts(a.params.Cost).tap); });
// "an opponent who controls at least as many lands as you do" (Land Equilibrium)
r('ControllerControlsAtLeastAsManyLand', (fc, c) => {
  const o = obj(c);
  const lands = (p: PlayerId) => fc.g.battlefieldOf(p).filter((x) => charsOf(fc, x).types.includes('land')).length;
  return !!o && lands(o.controller) >= lands(fc.controller);
});
