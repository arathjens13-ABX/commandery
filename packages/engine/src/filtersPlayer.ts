import { registerFilterProp, registerFilterPropPrefix } from './registry.js';
import { isPlayerCand, matchesFilter, cmp, numArg, charsOf, type FilterCtx } from './filters.js';
import type { GameObject } from './state.js';
import type { PlayerId } from '@commandery/shared';

const r = (name: string, pred: (fc: FilterCtx, p: PlayerId, arg: string) => boolean) =>
  registerFilterProp(name, (fc, c, arg) => isPlayerCand(c) && pred(fc, c, arg ?? ''));
const rp = (prefix: string, pred: (fc: FilterCtx, p: PlayerId, arg: string) => boolean) =>
  registerFilterPropPrefix(prefix, (fc, c, arg) => isPlayerCand(c) && pred(fc, c, arg));
  registerFilterPropPrefix('PlayerUID_', (_fc, c, arg) => isPlayerCand(c) && c === arg);

rp('HasCardsInCommand_Effect_named', (fc, p, arg) => {
  const bare = (x: string) => x.replace(/[;,]/g, '');
  const name = bare(arg.replace(/_GE1$/, ''));
  return fc.g.s.effects.some((e) => !!e.name && bare(e.name) === name && e.controller === p);
});
const countType = (fc: FilterCtx, p: PlayerId, type: string) => fc.g.battlefieldOf(p).filter((o) => charsOf(fc, o).types.includes(type)).length;
const tally = (fc: FilterCtx, key: string) => fc.g.s.turnInfo.tally?.[key] ?? 0;

r('MaxSpeed', (fc, p) => (fc.g.player(p).speed ?? 0) >= 4);

rp('castSpellThisTurn', (fc, p) => (fc.g.s.turnInfo.cast[p] ?? []).length > 0);
rp('NotedFor', (fc, p, arg) => (fc.g.player(p).notes?.[arg] ?? []).length > 0);
r('VenturedThisTurn', (fc, p) => !!fc.g.s.turnInfo.tally?.[`venture:${p}`]);
// Faramir, Prince of Ithilien
r('attackedYouTheirCurrentTurn', (fc, p) => !!fc.g.s.turnInfo.tally?.[`attacked:${p}>${fc.controller}`]);
r('isMonarch', (fc, p) => fc.g.s.monarch === p);
r('hasInitiative', (fc, p) => fc.g.s.initiative === p);
r('Active', (fc, p) => fc.g.s.activePlayer === p);
r('IsCorrupted', (fc, p) => fc.g.player(p).poison >= 3);
// Steel Hellkite
r('wasDealtCombatDamageThisTurnBySource', (fc, p) => !!fc.source && !!fc.g.s.turnInfo.tally?.[`cdmgby:${fc.source.id}:${p}`]);
// CR 700.11
r('descended', (fc, p) => fc.g.s.turnInfo.entered.some((e) => e.to === 'graveyard' && e.owner === p && !!e.cardId && e.types.some((t) => ['creature', 'artifact', 'enchantment', 'land', 'planeswalker', 'battle'].includes(t))));
// Scourge of the Throne, Reaper King
r('withMostLife', (fc, p) => { const l = fc.g.player(p).life; return fc.g.alivePlayers().every((x) => x.life <= l); });
r('withLeastLife', (fc, p) => { const l = fc.g.player(p).life; return fc.g.alivePlayers().every((x) => x.life >= l); });
// Loxodon Peacekeeper
r('withLowestLife', (fc, p) => { const l = fc.g.player(p).life; return fc.g.alivePlayers().every((x) => x.life >= l); });
// Bloodthirster, Port Razer
r('attackedBySourceThisTurn', (fc, p) => !!fc.source && !!fc.g.s.turnInfo.tally?.[`atkby:${fc.source.id}>${p}`]);
// Raphael, Tag Team Tough
rp('wasDealtCombatDamageThisTurnBySourceTimes', (fc, p, a) => { const m = /^\s*(GE|LE|EQ|NE|GT|LT)(\d+)$/.exec(a); return !!m && !!fc.source && cmp(m[1], fc.g.s.turnInfo.tally?.[`cdmgby:${fc.source.id}:${p}`] ?? 0, +m[2]); });
r('LostLifeThisTurn', (fc, p) => fc.g.player(p).lifeLost > 0);
rp('LostLifeThisTurn ', (fc, p, a) => { const m = /^(GE|LE|EQ|NE|GT|LT)(\d+)$/.exec(a); return !!m && cmp(m[1], fc.g.player(p).lifeLost, +m[2]); });
// The Lord of Pain
r('TriggeredActivator', (fc, p) => fc.event?.player === p);
r('wasDealtCombatDamageThisTurn', (fc, p) => tally(fc, `cdmg:${p}`) > 0);
r('wasDealtNonCombatDamageThisTurn', (fc, p) => tally(fc, `ncdmg:${p}`) > 0);
r('BeenAttackedThisCombat', (fc, p) => !!fc.g.s.combat?.attackers.some((a) => a.defender === p));
r('Defending', (fc, p) => !!fc.g.s.combat?.attackers.some((a) => a.defender === p || fc.g.obj(a.defender)?.controller === p));
r('withMoreLandsThanYou', (fc, p) => countType(fc, p, 'land') > countType(fc, fc.controller, 'land'));
r('withMoreCreaturesThanYou', (fc, p) => countType(fc, p, 'creature') > countType(fc, fc.controller, 'creature'));
r('IsPoisoned', (fc, p) => fc.g.player(p).poison > 0);
r('hasFewerLandsInPlayThanYou', (fc, p) => countType(fc, p, 'land') < countType(fc, fc.controller, 'land'));
r('hasFewerCreaturesInPlayThanYou', (fc, p) => countType(fc, p, 'creature') < countType(fc, fc.controller, 'creature'));
// lifeGE10, lifeLTX
for (const op of ['GE', 'LE', 'EQ', 'NE', 'GT', 'LT']) rp('life' + op, (fc, p, a) => cmp(op, fc.g.player(p).life, numArg(fc, a)));
for (const z of ['Hand', 'Graveyard', 'Library', 'Exile'] as const) {
  rp(`HasCardsIn${z}_`, (fc, p, a) => {
    const m = /^(.*)_(GE|LE|EQ|NE|GT|LT)(\w+)$/.exec(a);
    if (!m) return false;
    const pfc = { ...fc, controller: p };
    const n = fc.g.inZone(z.toLowerCase() as 'hand', p).filter((o: GameObject) => matchesFilter(pfc, m[1].replace('~', '.'), o)).length;
    return cmp(m[2], n, numArg(fc, m[3]));
  });
}
rp('controls', (fc, p, a) => {
  if (!a) return false;
  a = a.replace('~', '.');
  const pfc = { ...fc, controller: p };
  const m = /^(.*)_(GE|LE|EQ|NE|GT|LT)(\w+)$/.exec(a);
  const n = fc.g.battlefieldOf(p).filter((o) => matchesFilter(pfc, m ? m[1] : a!, o)).length;
  return m ? cmp(m[2], n, numArg(fc, m[3])) : n > 0;
});

// Tectonic Hellion
rp('withMost', (fc, p, a) => {
  const m = /^(?:Type(\w+?)(Only)?|PermanentInPlay|CardsInHand)$/.exec(a);
  if (!m) return false;
  const count = (x: PlayerId) => a === 'CardsInHand' ? fc.g.s.lists[x].hand.length
    : fc.g.battlefieldOf(x).filter((o) => !m[1] || matchesFilter({ ...fc, controller: x }, m[1], o)).length;
  const mine = count(p);
  return fc.g.alivePlayers().every((x) => x.id === p || (m[2] ? mine > count(x.id) : mine >= count(x.id)));
});
for (const head of ['withMore', 'hasMore', 'hasFewer']) rp(head, (fc, p, a) => {
  const m = /^(Lands|Creatures|Artifacts|Enchantments|Life|CardsInHand|CreaturesInYard)Than(You|TriggeredPlayer)$/.exec(a);
  if (!m) return false;
  const other = m[2] === 'You' ? fc.controller : fc.event?.player ?? (fc.event?.target?.kind === 'player' ? fc.event.target.id : undefined);
  if (!other) return false;
  const count = (x: PlayerId) => m[1] === 'Life' ? fc.g.player(x).life : m[1] === 'CardsInHand' ? fc.g.s.lists[x].hand.length
    : m[1] === 'CreaturesInYard' ? fc.g.s.lists[x].graveyard.filter((id) => charsOf(fc, fc.g.mustObj(id)).types.includes('creature')).length
    : countType(fc, x, m[1].slice(0, -1).toLowerCase());
  return head === 'hasFewer' ? count(p) < count(other) : count(p) > count(other);
});

// Weathered Sentinels, O-Kagachi, Vengeful Kami
r('attackedYouTheirLastTurn', (fc, p) => !!fc.g.s.lastTurnAttacked?.[p]?.includes(fc.controller));

// Fire and Brimstone, Angelic Arbiter
r('attackedWithCreaturesThisTurn', (fc, p) => Object.keys(fc.g.s.turnInfo.tally ?? {}).some((k) => k.startsWith(`attacked:${p}>`)));
// Iron Mastiff, Wardscale Dragon
r('attackedBySourceThisCombat', (fc, p) => !!fc.source && !!fc.g.s.combat?.attackers.some((a) => a.id === fc.source!.id && a.defender === p));
r('hasMoreLifeThanYou', (fc, p) => fc.g.player(p).life > fc.g.player(fc.controller).life);
r('wasDealtDamageThisGameBy Self', (fc, p) => String(fc.source?.special?.['hitPlayers'] ?? '').split(',').includes(p));
r('wasDealtDamageThisTurnBySource', (fc, p) => !!fc.source && !!fc.g.s.turnInfo.tally?.[`dmgto:${fc.source.id}:${p}`]);
rp('wasDealtDamageThisTurnBySource ', (fc, p, a) => { const m = /^(GE|LE|EQ|NE|GT|LT)(\d+)$/.exec(a); return !!m && !!fc.source && cmp(m[1], fc.g.s.turnInfo.tally?.[`dmgto:${fc.source.id}:${p}`] ?? 0, +m[2]); });
rp('wasDealtCombatDamageThisTurnBy ', (fc, p, a) => {
  const m = /^(.*?)(?: GE(\d+))?$/.exec(a);
  if (!m) return false;
  let n = 0;
  for (const k of Object.keys(fc.g.s.turnInfo.tally ?? {})) {
    if (!k.startsWith('cdmgby:') || !k.endsWith(`:${p}`)) continue;
    const id = k.slice(7, k.lastIndexOf(':'));
    const o = fc.g.s.objects[id] ?? fc.g.s.lki[id]?.obj;
    if (o && matchesFilter(fc, m[1].replace('~', '.'), o)) n++;
  }
  return n >= Number(m[2] ?? 1);
});
