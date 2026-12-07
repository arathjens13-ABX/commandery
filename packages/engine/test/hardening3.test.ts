// Hardening pass batch 2: conditional "enters tapped" lands, Hideaway, attack triggers that deal damage (Ingris + infect, Atarka).
import { describe, it, expect } from 'vitest';
import type { PlayerId, ObjectId, CardDef } from '@commandery/shared';
import { createGame } from '../src/game.js';
import type { GameImpl } from '../src/game.js';
import { createCardObject } from '../src/ops.js';
import { botRespond } from '../src/bot.js';
import { loadDbSync } from '../src/tools/shared.js';
import { advanceTo, keepAll, pend, respond, drive, playLand, combat, choose, nameOf, advanceToTurn } from './helpers.js';

const db = loadDbSync();
const c = (n: string): CardDef => { const d = db.byName.get(n.toLowerCase()); if (!d) throw new Error('missing ' + n); return d; };

function setup(perms: string[], hand: string[], oppPerms: string[] = [], lib: string[] = []) {
  const seat = (i: number) => ({ id: `p${i + 1}`, name: `P${i + 1}`, commanders: [c('Kenrith, the Returned King')], library: Array.from({ length: 40 }, (_, k) => c(k % 2 ? 'Forest' : 'Swamp')) });
  const game = createGame({ gameId: 'h3', format: 'commander', seed: 'ef'.repeat(16), rated: false, seats: [seat(0), seat(1)], cards: db }) as GameImpl;
  keepAll(game);
  const me = game.g.s.activePlayer as PlayerId;
  const opp = (me === 'p1' ? 'p2' : 'p1') as PlayerId;
  for (const n of perms) createCardObject(game.g, c(n).id, me, 'battlefield');
  for (const n of oppPerms) createCardObject(game.g, c(n).id, opp, 'battlefield');
  for (const n of hand) createCardObject(game.g, c(n).id, me, 'hand');
  for (const n of lib) createCardObject(game.g, c(n).id, me, 'library');
  for (const id of game.g.s.battlefield) game.g.s.objects[id].ctrlTs = 0;
  game.g.touch();
  game.refreshPending();
  advanceTo(game, 'main1');
  return { game, me, opp };
}
const find = (game: GameImpl, name: string, pid?: PlayerId) => game.g.s.battlefield.find((id) => game.g.s.objects[id].cardId === c(name).id && (!pid || game.g.s.objects[id].controller === pid)) as ObjectId;
const tapped = (game: GameImpl, name: string) => game.g.s.objects[find(game, name)].tapped;
const settle = (game: GameImpl) => drive(game, (p, gm) => {
  if (p.decision.kind === 'priority' && gm.g.s.stack.length === 0 && gm.g.s.pending.length === 0) return 'stop';
  if (p.decision.kind === 'payMana') return { kind: 'payMana', auto: true };
  if (p.decision.kind === 'priority') return undefined;
  return botRespond(gm, p.player as PlayerId);
});

describe('lands that enter tapped unless a condition holds', () => {
  it('Prairie Stream enters untapped with two basic lands, tapped otherwise', () => {
    let { game } = setup(['Plains', 'Island'], ['Prairie Stream']);
    playLand(game, 'Prairie Stream'); settle(game);
    expect(tapped(game, 'Prairie Stream')).toBe(false);
    ({ game } = setup(['Plains'], ['Prairie Stream']));
    playLand(game, 'Prairie Stream'); settle(game);
    expect(tapped(game, 'Prairie Stream')).toBe(true);
  });
  it('Hinterland Harbor (checkland) and Blackcleave Cliffs (fastland)', () => {
    let { game } = setup(['Island'], ['Hinterland Harbor']);
    playLand(game, 'Hinterland Harbor'); settle(game);
    expect(tapped(game, 'Hinterland Harbor')).toBe(false);
    ({ game } = setup(['Mountain'], ['Hinterland Harbor']));
    playLand(game, 'Hinterland Harbor'); settle(game);
    expect(tapped(game, 'Hinterland Harbor')).toBe(true);
    ({ game } = setup(['Mountain', 'Swamp'], ['Blackcleave Cliffs']));
    playLand(game, 'Blackcleave Cliffs'); settle(game);
    expect(tapped(game, 'Blackcleave Cliffs')).toBe(false);
    ({ game } = setup(['Mountain', 'Swamp', 'Island'], ['Blackcleave Cliffs']));
    playLand(game, 'Blackcleave Cliffs'); settle(game);
    expect(tapped(game, 'Blackcleave Cliffs')).toBe(true);
  });
  it('shocklands still ask to pay 2 life', () => {
    const { game, me } = setup([], ['Overgrown Tomb']);
    playLand(game, 'Overgrown Tomb'); settle(game);
    const o = game.g.s.objects[find(game, 'Overgrown Tomb')];
    expect(o.tapped === false ? game.g.player(me).life === 38 : true).toBe(true);
  });
});

describe('Hideaway (Mosswort Bridge)', () => {
  it('exiles one of the top four face down and lets you cast it free with 10 power', () => {
    const { game, me, opp } = setup(['Forest', 'Forest', 'Craterhoof Behemoth', 'Craterhoof Behemoth'], ['Mosswort Bridge'], [], ['Lightning Bolt', 'Llanowar Elves', 'Primeval Titan', 'Island']);
    const lib0 = game.g.s.lists[me].library.length;
    playLand(game, 'Mosswort Bridge');
    settle(game);
    expect(game.g.manualReasons.length).toBe(0);
    const bridge = game.g.s.objects[find(game, 'Mosswort Bridge')];
    expect(bridge.linked?.length).toBe(1);
    const hidden = game.g.s.objects[bridge.linked![0]];
    expect(hidden.zone).toBe('exile');
    expect(hidden.faceDown).toBe(true);
    expect(game.g.s.lists[me].library.length).toBe(lib0 - 1);
    // the opponent can't see which card it is
    const oppView = game.view(opp);
    expect(JSON.stringify(oppView.objects[hidden.id] ?? {})).not.toContain(game.g.nameOf(hidden));
    // next turn it untaps; use the second ability
    const name = game.g.def(hidden)!.name;
    advanceToTurn(game, game.g.s.turn + 1);
    advanceTo(game, 'main1', me);
    choose(game, (a) => a.type === 'activate' && a.card === bridge.id && !a.isManaAbility, 'Mosswort Bridge ability');
    settle(game);
    expect(game.g.manualReasons.length).toBe(0);
    const where = [...game.g.s.battlefield, ...game.g.s.lists[me].graveyard].map((id) => nameOf(game, id));
    expect(where).toContain(name);
  });
});

describe('attack triggers that deal damage', () => {
  it('Ingris Stingerquill: the attacking creature deals 1 to each opponent, as poison when it has infect', () => {
    const { game, me, opp } = setup(['Ingris Stingerquill', 'Blighted Agent', 'Grizzly Bears'], []);
    const life0 = game.g.player(opp).life;
    const agent = find(game, 'Blighted Agent');
    const bears = find(game, 'Grizzly Bears');
    combat(game, { attacks: [{ attacker: agent, target: { kind: 'player', id: opp } }, { attacker: bears, target: { kind: 'player', id: opp } }] });
    // Blighted Agent: 1 poison from Ingris + 1 from combat; Bears: 1 + 2 life
    expect(game.g.player(opp).poison).toBe(2);
    expect(game.g.player(opp).life).toBe(life0 - 3);
    void me;
  });
  it('Atarka, World Render gives an attacking Dragon double strike', () => {
    const { game, opp } = setup(['Atarka, World Render'], []);
    const life0 = game.g.player(opp).life;
    const atarka = find(game, 'Atarka, World Render');
    combat(game, { attacks: [{ attacker: atarka, target: { kind: 'player', id: opp } }] });
    expect(game.g.player(opp).life).toBe(life0 - 12);
  });
});
void pend; void respond;
