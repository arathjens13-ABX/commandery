// Lands that give back or cost another land when they enter: a bot must not play one with nothing to offer. AGR's report of
// 2026-12-26: a bot played Dimir Aqueduct onto an empty table every turn, returned it to its own hand, and never cast a card.
import { describe, it, expect } from 'vitest';
import { BOT_LEVELS, type BotLevel, type PlayerId } from '@commandery/shared';
import type { GameImpl } from '../src/game.js';
import { botRespond } from '../src/bot.js';
import { mulliganBottom, openingLands } from '../src/botSense.js';
import { createCardObject } from '../src/ops.js';
import { drive } from './helpers.js';
import { c, setup } from './boardSetup.js';

const lands = (game: GameImpl, me: PlayerId) => game.g.battlefieldOf(me).map((o) => game.g.nameOf(o)).filter((n) => c(n).faces[0].types.cardTypes.some((t) => t.toLowerCase() === 'land')).sort();
/** Bots play until `turns` more of my turns have ended. My hand is exactly `hand` and my library has no lands. */
function play(mine: string[], hand: string[], level: BotLevel, turns = 1) {
  const { game, me } = setup(mine, hand);
  const held = game.g.s.lists[me].hand;
  for (const id of held.splice(0, held.length - hand.length)) delete game.g.s.objects[id]; // the dealt opening hand
  game.g.s.lists[me].library.length = 0;
  for (let i = 0; i < 20; i++) createCardObject(game.g, c('Craw Wurm').id, me, 'library');
  game.g.touch(); game.refreshPending();
  const end = game.g.s.turn + 2 * turns - 1;
  drive(game, (p, gm) => (gm.g.s.turn >= end ? 'stop' : (botRespond(gm, p.player as PlayerId, level) as never)));
  return { game, me };
}

describe.each(BOT_LEVELS)('%s bot', (level) => {
  it('gets going with a bounce land and a basic in hand', () => {
    const { game, me } = play([], ['Dimir Aqueduct', 'Swamp', 'Forest'], level, 4);
    expect(lands(game, me)).toEqual(['Dimir Aqueduct', 'Forest', 'Swamp']);
  });
  it('does not swap two bounce lands back and forth', () => {
    const { game, me } = play(['Dimir Aqueduct'], ['Golgari Rot Farm', 'Swamp'], level, 4);
    expect(lands(game, me)).toEqual(['Dimir Aqueduct', 'Golgari Rot Farm', 'Swamp']);
  });
  it.each([
    [[], 'Karoo', false], [['Forest'], 'Karoo', false], [['Plains'], 'Karoo', true],
    [[], "Crosis's Catacombs", false], [['Forest'], "Crosis's Catacombs", true],
    [['Forest'], 'Lotus Field', false], [['Forest', 'Forest'], 'Lotus Field', true],
    [['Forest'], 'Lotus Vale', false], [['Forest', 'Forest'], 'Lotus Vale', true],
    [['Forest'], 'Kjeldoran Outpost', false], [['Plains'], 'Kjeldoran Outpost', true],
    [[], 'Rupture Spire', false], [['Forest'], 'Rupture Spire', true],
    [[], 'Command Bridge', false], [['Forest'], 'Command Bridge', true],
    [[], 'Evolving Wilds', true], [[], 'Command Tower', true],
  ] as [string[], string, boolean][])('with %j in play: %s is played and stays = %s', (mine, land, good) => {
    const { game, me } = play(mine, [land], level);
    const hand = game.g.s.lists[me].hand.map((id) => game.g.nameOf(game.g.s.objects[id]));
    if (!good) { expect(hand).toContain(land); expect(lands(game, me)).toEqual([...mine].sort()); }
    else { expect(hand).not.toContain(land); if (land !== 'Evolving Wilds') expect(lands(game, me)).toContain(land); }
  });
});

describe('opening hands', () => {
  const hand = (names: string[]) => { const { game, me } = setup([], []); return { g: game.g, me, ids: names.map((n) => createCardObject(game.g, c(n).id, me, 'hand').id) }; };
  it('counts no lands when all of them need another one first', () => {
    const a = hand(['Dimir Aqueduct', 'Golgari Rot Farm', 'Grizzly Bears']);
    expect(openingLands(a.g, a.me, a.ids)).toBe(0);
    const b = hand(['Dimir Aqueduct', 'Swamp', 'Grizzly Bears']);
    expect(openingLands(b.g, b.me, b.ids)).toBe(2);
  });
  it('a mulligan puts expensive spells on the bottom, not the only lands', () => {
    const a = hand(['Swamp', 'Forest', 'Craw Wurm', 'Grizzly Bears', 'Gigantosaurus', 'Hill Giant', 'Lightning Bolt']);
    expect(mulliganBottom(a.g, a.me, a.ids, 2).map((id) => a.g.nameOf(a.g.s.objects[id])).sort()).toEqual(['Craw Wurm', 'Gigantosaurus']);
  });
});
