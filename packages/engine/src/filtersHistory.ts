// Filter words about what has happened (combat, damage, how a spell was cast) and relations between cards.
// Each was silently matching nothing: the card resolved and did nothing.
import { registerFilterProp, registerFilterPropPrefix } from './registry.js';
import { matchesFilter, charsOf, asObject as obj, isPlayerCand, type FilterCtx } from './filters.js';
import type { GameObject } from './state.js';
import { SHARES } from './filtersExtra.js';
import { auraLegal } from './sba.js';

const r = registerFilterProp;
const rp = registerFilterPropPrefix;
type Pred = (fc: FilterCtx, o: GameObject) => boolean;
const on = (name: string, fn: Pred) => r(name, (fc, c) => { const o = obj(c); return !!o && fn(fc, o); });
const onArg = (prefix: string, fn: (fc: FilterCtx, o: GameObject, arg: string) => boolean) => rp(prefix, (fc, c, arg) => { const o = obj(c); return !!o && fn(fc, o, arg); });

const byId = (fc: FilterCtx, id: string) => fc.g.s.objects[id] ?? fc.g.s.lki[id]?.obj;
const tallyKeys = (fc: FilterCtx) => Object.keys(fc.g.s.turnInfo.tally ?? {});
/** Ids of what `blocker` blocked this turn / of what blocked `attacker` this turn. */
const blockedBy = (fc: FilterCtx, blocker: string) => tallyKeys(fc).filter((k) => k.startsWith(`blk:${blocker}>`)).map((k) => k.slice(k.indexOf('>') + 1));
const blockersOf = (fc: FilterCtx, attacker: string) => tallyKeys(fc).filter((k) => k.startsWith('blk:') && k.endsWith(`>${attacker}`)).map((k) => k.slice(4, k.indexOf('>')));
const matchesId = (fc: FilterCtx, id: string, spec: string) => { const o = byId(fc, id); return !!o && matchesFilter(fc, spec, o); };
const remembers = (fc: FilterCtx, id: string) => !!(fc.remembered ?? fc.source?.remembered)?.includes(id);

// ---- combat ----
const combatAttacker = (fc: FilterCtx, id: string) => fc.g.s.combat?.attackers.find((a) => a.id === id);
on('attackedThisCombat', (fc, o) => !!combatAttacker(fc, o.id));
on('blockedThisCombat', (fc, o) => !!fc.g.s.combat?.blocks[o.id]?.length);
on('blockedThisTurn', (fc, o) => blockedBy(fc, o.id).length > 0);
on('gotBlockedThisTurn', (fc, o) => blockersOf(fc, o.id).length > 0);
on('attackingAlone', (fc, o) => !!combatAttacker(fc, o.id) && fc.g.s.combat!.attackers.length === 1);
on('blockingAlone', (fc, o) => !!fc.g.s.combat?.blocks[o.id]?.length && Object.keys(fc.g.s.combat.blocks).length === 1);
on('blockingSelf', (fc, o) => !!fc.source && !!fc.g.s.combat?.blocks[o.id]?.includes(fc.source.id));
on('blockingEnchanted', (fc, o) => typeof fc.source?.attachedTo === 'string' && !!fc.g.s.combat?.blocks[o.id]?.includes(fc.source.attachedTo));
on('blockingCreatureYouCtrl', (fc, o) => !!fc.g.s.combat?.blocks[o.id]?.some((a) => fc.g.s.objects[a]?.controller === fc.controller));
on('blockingTriggeredAttacker', (fc, o) => {
  const id = fc.event?.card;
  return !!id && !!fc.g.s.combat?.blocks[o.id]?.includes(id);
});
onArg('blockingValid ', (fc, o, spec) => !!fc.g.s.combat?.blocks[o.id]?.some((a) => matchesId(fc, a, spec)));
on('blockingRemembered', (fc, o) => !!fc.g.s.combat?.blocks[o.id]?.some((a) => remembers(fc, a)));
on('blockedRemembered', (fc, o) => blockedBy(fc, o.id).some((a) => remembers(fc, a)));
on('blockedByRemembered', (fc, o) => blockersOf(fc, o.id).some((b) => remembers(fc, b)));
on('isBlockedByRemembered', (fc, o) => blockersOf(fc, o.id).some((b) => remembers(fc, b)));
on('blockedByThisTurn', (fc, o) => !!fc.source && blockersOf(fc, o.id).includes(fc.source.id));
on('blockedBySourceThisTurn', (fc, o) => !!fc.source && blockersOf(fc, o.id).includes(fc.source.id));
on('blockedBySourceLKI', (fc, o) => !!fc.source && blockersOf(fc, o.id).includes(fc.source.id));
onArg('blockedValidThisTurn ', (fc, o, spec) => blockedBy(fc, o.id).some((a) => matchesId(fc, a, spec)));
onArg('blockedByValidThisTurn ', (fc, o, spec) => blockersOf(fc, o.id).some((b) => matchesId(fc, b, spec)));
on('attackedLastTurn', (fc, o) => {
  const t = o.special?.lastAttackTurn as number | undefined;
  return t !== undefined && t < fc.g.s.turn && fc.g.s.turn - t <= fc.g.alivePlayers().length;
});
on('attackedBattleThisTurn', (fc, o) => tallyKeys(fc).some((k) => k.startsWith(`atkby:${o.id}>`) && byId(fc, k.slice(k.indexOf('>') + 1)) !== undefined));

// ---- damage ----
const damagers = (fc: FilterCtx, o: GameObject) => fc.g.s.turnInfo.damageTo?.[o.id] ?? [];
on('dealtDamagetoAny', (fc, o) => !!o.flags['dealtDamage'] || Object.values(fc.g.s.turnInfo.damageTo ?? {}).some((s) => s.includes(o.id)));
on('isDamaged', (_fc, o) => o.damage > 0);
on('DamagedByCard', (fc, o) => !!fc.source && damagers(fc, o).includes(fc.source.id));
on('DamagedByGiant', (fc, o) => damagers(fc, o).some((id) => matchesId(fc, id, 'Giant')));
on('DamagedBySpider', (fc, o) => damagers(fc, o).some((id) => matchesId(fc, id, 'Spider')));
onArg('DamagedByYour ', (fc, o, arg) => damagers(fc, o).some((id) => {
  const d = byId(fc, id);
  if (!d || d.controller !== fc.controller) return false;
  return arg.split('|').some((w) => (w === 'Spell' ? matchesFilter(fc, 'Instant,Sorcery', d) : matchesFilter(fc, w, d)));
}));
on('DamagedBy Enchanted', (fc, o) => typeof fc.source?.attachedTo === 'string' && damagers(fc, o).includes(fc.source.attachedTo));
on('DamagedBy Equipped', (fc, o) => typeof fc.source?.attachedTo === 'string' && damagers(fc, o).includes(fc.source.attachedTo));
on('DamagedBy Remembered', (fc, o) => damagers(fc, o).some((id) => remembers(fc, id)));
on('DamagedBy RememberedLKI', (fc, o) => damagers(fc, o).some((id) => remembers(fc, id)));

// ---- how it was cast ----
for (const [word, alt] of [['surged', 'surge'], ['spectacle', 'spectacle'], ['webSlinged', 'webslinging'], ['sneaked', 'sneak']]) on(word, (_fc, o) => o.cast?.alt === alt);
on('foretold', (_fc, o) => o.foretoldTurn !== undefined || o.cast?.alt === 'foretell');
on('wasCastFromCommand', (_fc, o) => o.cast?.from === 'command');
on('wasCastFromGraveyardByYou', (fc, o) => o.cast?.from === 'graveyard' && o.controller === fc.controller);
// "Card.!CastSaSource": spells other than the one this ability is on
on('CastSaSource', (fc, o) => fc.selfIds.includes(o.id));

// ---- state ----
on('harnessed', (_fc, o) => !!o.special?.harnessed);
on('prepared', (_fc, o) => !!o.special?.prepared || (o.zone === 'stack' && o.cast?.alt === 'prepared'));
on('IsUnearthed', (_fc, o) => !!o.unearthed);
on('noName', (fc, o) => !charsOf(fc, o).name);
on('isCastFaceDown', (_fc, o) => o.faceDown && o.zone === 'stack');
on('ExiledWithEffectSource', (fc, o) => o.zone === 'exile' && !!fc.source?.linked?.includes(o.id));
on('EnchantedControllerCtrl', (fc, o) => {
  const host = typeof fc.source?.attachedTo === 'string' ? fc.g.s.objects[fc.source.attachedTo] : undefined;
  return !!host && o.controller === host.controller;
});
const attachments = (fc: FilterCtx, o: GameObject) => fc.g.inZone('battlefield').filter((x) => x.attachedTo === o.id);
onArg('EquippedByValid ', (fc, o, spec) => attachments(fc, o).some((x) => matchesFilter(fc, spec, x)));
onArg('AttachedByValid ', (fc, o, spec) => attachments(fc, o).some((x) => matchesFilter(fc, spec, x)));
const abilitiesOf = (fc: FilterCtx, o: GameObject) => charsOf(fc, o).abilities.filter((a) => a.kind === 'AB');
const isMana = (api: string) => api === 'Mana' || api === 'ManaReflected';
on('hasAbility Activated', (fc, o) => abilitiesOf(fc, o).length > 0);
on('hasNonManaActivatedAbility', (fc, o) => abilitiesOf(fc, o).some((a) => !isMana(a.api)));
on('canProduceMana', (fc, o) => charsOf(fc, o).abilities.some((a) => isMana(a.api)));
const LETTER: Record<string, string> = { white: 'W', blue: 'U', black: 'B', red: 'R', green: 'G', colorless: 'C' };
onArg('canProduceManaColor ', (fc, o, color) => charsOf(fc, o).abilities.some((a) => {
  if (!isMana(a.api)) return false;
  const made = a.params.Produced ?? '';
  const l = LETTER[color.toLowerCase()];
  return made.split(/\s+/).includes(l) || (l !== 'C' && /\bAny\b|Chosen/.test(made)) || (made.startsWith('Combo') && made.includes(l));
}));

// ---- numbers ----
const compare = (op: string, a: number, b: number) => (op === 'GE' ? a >= b : op === 'LE' ? a <= b : op === 'EQ' ? a === b : op === 'NE' ? a !== b : op === 'GT' ? a > b : a < b);
for (const op of ['GE', 'LE', 'EQ']) {
  onArg('totalPT_' + op, (fc, o, n) => { const c = charsOf(fc, o); return compare(op, (c.power ?? 0) + (c.toughness ?? 0), n === 'X' ? fc.x ?? 0 : Number(n)); });
  onArg('numColors' + op, (fc, o, n) => compare(op, charsOf(fc, o).colors.length, n === 'X' ? fc.x ?? 0 : Number(n)));
}
on('cmcM20', (fc, o) => charsOf(fc, o).cmc % 2 === 0);
on('cmcM21', (fc, o) => charsOf(fc, o).cmc % 2 === 1);
// "as long as black is the most common color among permanents or is tied"
rp('MostProminentColor ', (fc, _c, color) => {
  const count: Record<string, number> = {};
  for (const o of fc.g.inZone('battlefield')) for (const c of charsOf(fc, o).colors) count[c] = (count[c] ?? 0) + 1;
  const max = Math.max(0, ...Object.values(count));
  return max > 0 && count[LETTER[color.toLowerCase()]] === max;
});

// ---- players ----
r('hasMoreLifeThanTriggeredPlayer', (fc, c) => isPlayerCand(c) && !!fc.eventPlayer && fc.g.player(c).life > fc.g.player(fc.eventPlayer).life);
r('hasMoreCardsInHandThanTriggeredPlayer', (fc, c) => isPlayerCand(c) && !!fc.eventPlayer && fc.g.s.lists[c].hand.length > fc.g.s.lists[fc.eventPlayer].hand.length);
r('hasFewerCreaturesInYardThanTriggeredPlayer', (fc, c) => {
  if (!isPlayerCand(c) || !fc.eventPlayer) return false;
  const n = (p: string) => fc.g.s.lists[p].graveyard.filter((id) => charsOf(fc, fc.g.s.objects[id]).types.includes('creature')).length;
  return n(c) < n(fc.eventPlayer);
});

on('EnchantedPlayerOwn', (fc, o) => typeof fc.source?.attachedTo === 'string' && !fc.g.s.objects[fc.source.attachedTo] && o.owner === fc.source.attachedTo);
on('attackedYouThisTurn', (fc, o) => !!fc.g.s.turnInfo.tally?.[`atkby:${o.id}>${fc.controller}`]);
on('attackingSame', (fc, o) => {
  const a = fc.source && combatAttacker(fc, fc.source.id);
  return !!a && combatAttacker(fc, o.id)?.target.id === a.target.id;
});
r('hasMoreLife', (fc, c) => isPlayerCand(c) && fc.g.player(c).life > fc.g.player(fc.controller).life);
r('TriggeredDefendingPlayer', (fc, c) => isPlayerCand(c) && fc.event?.defender?.kind === 'player' && fc.event.defender.id === c);
on('dealtDamageToOppThisTurn', (fc, o) => fc.g.opponents(o.controller).some((p) => fc.g.s.turnInfo.damageTo?.[p]?.includes(o.id)));
on('ExiledByYou', (fc, o) => o.zone === 'exile' && !!fc.source?.linked?.includes(o.id));

// "if it dealt combat damage to a player this turn", "... to you this turn"
const hitPlayers = (fc: FilterCtx, id: string) => tallyKeys(fc).filter((k) => k.startsWith(`cdmgby:${id}:`)).map((k) => k.slice(k.lastIndexOf(':') + 1));
on('dealtCombatDamageThisTurn Player', (fc, o) => hitPlayers(fc, o.id).length > 0);
on('dealtCombatDamageThisTurn You', (fc, o) => hitPlayers(fc, o.id).includes(fc.controller));
on('wasDealtExcessDamageThisTurn', (fc, o) => !!fc.g.s.turnInfo.tally?.[`excess:${o.id}`]);
// Urza's Saga: "an artifact card with mana cost {0} or {1}" (the printed cost, not the mana value)
for (const n of [0, 1]) on(`ManaCost${n}`, (fc, o) => (fc.g.face(o).manaCost ?? '').replace(/\s/g, '') === `{${n}}`);
on('phasedOutIsRemembered', (fc, o) => o.phasedOut && remembers(fc, o.id));
on('hasAbility Activated.hasTapCost', (fc, o) => abilitiesOf(fc, o).some((a) => /(^|\s)T(\s|$)/.test(a.params.Cost ?? '')));
on('hasAbility Activated.Exhaust', (fc, o) => abilitiesOf(fc, o).some((a) => a.params.Exhaust === 'True'));

// ---- one-card relations ----
on('wasDealtDamageByThisGame', (fc, o) => String(fc.source?.special?.['hitWalkers'] ?? '').split(',').includes(o.id)); // The Fallen
on('turnedFaceUpThisTurn', (fc, o) => !!fc.g.s.turnInfo.tally?.[`faceup:${o.id}`]); // Kaust
on('hadToAttackThisCombat', (fc, o) => !!combatAttacker(fc, o.id)?.forced); // Firkraag
on('hasAbility Activated~otherAbility', (fc, o) => abilitiesOf(fc, o).length > 1); // Tazri: another activated ability than the one Tazri grants
on('NotDefinedTriggeredTarget', (fc, o) => fc.event?.target?.id !== o.id && fc.event?.card !== o.id); // Pawpatch Recruit
on('CostsPhyrexianMana', (fc, o) => /\/P\}/.test(fc.g.face(o).manaCost ?? '')); // Rage Extractor
for (const [word, l] of Object.entries({ Blue: 'U', White: 'W', Black: 'B', Red: 'R', Green: 'G' })) on(`ManaCostPartial${word}`, (fc, o) => (fc.g.face(o).manaCost ?? '').includes(l)); // Namor
on('TriggeredCrew', (fc, o) => !!fc.source && !!fc.g.s.turnInfo.tally?.[`crewedby:${fc.source.id}:${o.id}`]); // Mindlink Mech
// "an Aura card that could enchant that creature" (Sovereigns of Lost Alara)
on('CanEnchantRemembered', (fc, o) => (fc.remembered ?? []).some((id) => { const host = fc.g.s.objects[id]; return !!host && auraLegal(fc.g, o, host); }));
// "as long as that player controls three or fewer lands" (Sheltering Prayers)
onArg('ControllerControlsLand_', (fc, o, a) => {
  const m = /^(GE|LE|EQ|NE|GT|LT)(\d+)$/.exec(a);
  return !!m && compare(m[1], fc.g.battlefieldOf(o.controller).filter((x) => charsOf(fc, x).types.includes('land')).length, +m[2]);
});
// "shares a creature type with each creature tapped this way" (Cryptic Gateway)
on('sharesCreatureTypeWithAll Tapped', (fc, o) => {
  const tapped = (fc.scratch?.tapped as GameObject[] | undefined) ?? [];
  return tapped.length > 0 && tapped.every((t) => SHARES.sharesCreatureTypeWith(fc, o, t));
});
// "all lands ... that could produce any type of mana that land could produce" (Mana Web)
const producible = (fc: FilterCtx, o: GameObject): Set<string> => {
  const out = new Set<string>();
  for (const a of charsOf(fc, o).abilities) {
    if (a.kind !== 'AB' || a.api !== 'Mana') continue;
    const made = a.params.Produced ?? '';
    if (/\bAny\b/.test(made)) for (const c of 'WUBRG') out.add(c);
    if (/Chosen/.test(made) && o.chosen.color) out.add(o.chosen.color);
    for (const s of made.split(/\s+/)) if (/^[WUBRGC]$/.test(s)) out.add(s);
  }
  return out;
};
on('canProduceSameManaTypeWithTriggered', (fc, o) => {
  const t = fc.event?.card ? byId(fc, fc.event.card) : undefined;
  if (!t) return false;
  const want = producible(fc, t);
  return [...producible(fc, o)].some((s) => want.has(s));
});
// "if they were attacked this turn by an Assassin you controlled" (Ramses)
rp('wasAttackedThisTurnBy ', (fc, c, arg) => isPlayerCand(c) && tallyKeys(fc).some((k) => k.startsWith('atkby:') && k.endsWith(`>${c}`) && matchesId(fc, k.slice(6, k.indexOf('>')), arg.replace(/~/g, '.'))));
