import { describe, expect, it } from 'vitest';
import { fateButton, fateTitle, type Decision } from '@commandery/shared';
import type { GameImpl } from '../src/game.js';
import { defaultResponse } from '../src/defaults.js';
import { CARD_FATES, CARD_SAYS, cardFate } from '../src/cardFates.js';
import { setup } from './boardSetup.js';
import { actions, nameOf, pend, respond } from './helpers.js';

const LANDS = ['Island', 'Forest', 'Swamp', 'Mountain', 'Plains'].flatMap((n) => Array<string>(5).fill(n));
type Cards = Extract<Decision, { kind: 'chooseCards' }>;
type Targets = Extract<Decision, { kind: 'chooseTargets' }>;

function asks(game: GameImpl, label: RegExp, answer: (d: Decision) => string[] | undefined = () => undefined): Decision[] {
  const a = actions(game).find((x) => label.test(x.label));
  if (!a) throw new Error(`no ${label} in ${actions(game).map((x) => x.label).join(', ')}`);
  respond(game, { kind: 'action', actionId: a.id });
  const seen: Decision[] = [];
  for (let i = 0; i < 30; i++) {
    const d = pend(game).decision;
    if (d.kind === 'priority') {
      if (!game.g.s.stack.length) break;
      respond(game, { kind: 'action', actionId: actions(game).find((x) => /^Pass/.test(x.label))!.id });
      continue;
    }
    seen.push(structuredClone(d));
    const want = answer(d);
    if (d.kind === 'chooseCards' && want) respond(game, { kind: 'cards', cards: want.map((n) => d.from.find((id) => nameOf(game, id) === n)!) });
    else if (d.kind === 'chooseTargets' && want) respond(game, { kind: 'targets', targets: { [d.specs[0]!.id]: [d.specs[0]!.legal.find((r) => r.kind === 'object' && nameOf(game, r.id) === want[0])!] } });
    else respond(game, defaultResponse(d, game.pendingAux()));
  }
  return seen;
}
const cardAsks = (list: Decision[]) => list.filter((d): d is Cards => d.kind === 'chooseCards');
const titles = (list: Decision[]) => cardAsks(list).map((d) => fateTitle(d.prompt, d.pick?.does));
const zone = (game: GameImpl, n: string) => Object.values(game.g.s.objects).filter((o) => nameOf(game, o.id) === n).map((o) => o.zone);

describe('every pick says what happens to it', () => {
  it('Expressive Iteration says each step, and does it', () => {
    const { game } = setup(LANDS, ['Expressive Iteration'], [], ['Chaos Warp', 'Serra Angel', 'Grizzly Bears']);
    const list = cardAsks(asks(game, /^Cast Expressive/, (d) => (d.kind === 'chooseCards' ? [d.from.length === 3 ? 'Chaos Warp' : 'Serra Angel'] : undefined)));
    expect(titles(list)).toEqual(['Choose a card to put into your hand', 'Choose a card to put on the bottom of your library']);
    expect(list[0]!.pick!.rest).toBe('The other 2 cards: 1 is put on the bottom of your library, then the last is exiled.');
    expect(list[1]!.pick!.rest).toBe('The other card is exiled.');
    expect([zone(game, 'Chaos Warp'), zone(game, 'Serra Angel'), zone(game, 'Grizzly Bears')]).toEqual([['hand'], ['library'], ['exile']]);
  });

  const one = (hand: string, me: string[] = [], opp: string[] = [], lib: string[] = []) => asks(setup([...LANDS, ...me], [hand], opp, lib).game, new RegExp(`^Cast ${hand}`));
  const target = (list: Decision[], i = 0) => { const s = (list.find((d) => d.kind === 'chooseTargets') as Targets).specs[i]!; return fateTitle(s.prompt, s.does); };

  it.each([
    ['Murder', 'to destroy'],
    ['Swords to Plowshares', 'to exile'],
    ['Lightning Bolt', 'to deal 3 damage to'],
    ['Unsummon', "to return to its owner's hand"],
    ['Giant Growth', 'to give +3/+3 to'],
    ['Cloudshift', 'to exile, then return to the battlefield'],
    ['Control Magic', 'to enchant with Control Magic'],
  ])('%s says what happens to the target', (card, says) => {
    expect(target(one(card, ['Grizzly Bears', 'Serra Angel'], ['Hill Giant', 'Air Elemental']))).toContain(says);
  });

  it('searches say where the card goes', () => {
    const t = cardAsks(one('Demonic Tutor'))[0]!;
    expect(fateTitle(t.prompt, t.pick?.does)).toBe('Choose a card to put into your hand');
    expect(fateButton(t.prompt, t.pick?.does)).toBe('Put into your hand');
    expect(titles(one('Rampant Growth'))[0]).toContain('to put onto the battlefield tapped');
    expect(titles(one('Vampiric Tutor'))[0]).toContain('to put on top of your library');
  });

  it('looking at the top cards says where the others go', () => {
    const d = cardAsks(one('Impulse'))[0]!;
    expect(fateTitle(d.prompt, d.pick?.does)).toContain('to put into your hand');
    expect(d.pick!.rest).toBe('The other 3 cards go on the bottom of your library.');
  });

  it('a pick you must make in full does not say "up to"', () => {
    expect(titles(one('Brainstorm'))[0]).toBe('Choose 2 cards to put on top of your library');
  });

  it('a pick that saves cards says keep', () => {
    const { game } = setup([...LANDS, 'Grizzly Bears', 'Serra Angel', 'Hill Giant'], ['Divine Reckoning'], ['Air Elemental', 'Grizzly Bears']);
    const d = cardAsks(asks(game, /^Cast Divine Reckoning/))[0]!;
    expect(d.pick).toEqual({ does: 'keep', rest: "What you don't pick is destroyed." });
  });

  it('picks made in a loop know the step after it', () => {
    const { game } = setup([...LANDS, 'Grizzly Bears', 'Serra Angel', 'Sol Ring', 'Mind Stone'], ['Tragic Arrogance'], ['Air Elemental', 'Hill Giant']);
    expect(cardAsks(asks(game, /^Cast Tragic Arrogance/))[0]!.pick).toEqual({ does: 'keep', rest: "What you don't pick is sacrificed." });
  });

  it('Echoing Truth returns the target too', () => {
    expect(target(one('Echoing Truth', [], ['Hill Giant', 'Air Elemental']))).toContain("to return to their owner's hand");
  });

  it('a yes or no question says what yes does', () => {
    const { game } = setup(LANDS, ['Path to Exile'], ['Hill Giant', 'Air Elemental']);
    const list = asks(game, /^Cast Path to Exile/, () => ['Hill Giant']);
    expect(list.find((d) => d.kind === 'chooseOption')?.prompt).toBe('Path to Exile: search your library for a basic land to put onto the battlefield tapped?');
  });

  it('every prompt joins into one sentence', () => {
    expect(fateTitle('Choose a card (creature)', 'put into your hand')).toBe('Choose a card (creature) to put into your hand');
    expect(fateTitle('Select a card in a graveyard', 'put into your graveyard')).toBe('Select a card in a graveyard to put into your graveyard');
    expect(fateTitle('Choose a creature card to return to the battlefield', 'return to the battlefield tapped')).toBe('Choose a creature card to return to the battlefield');
    expect(fateTitle('Attach Sword to which creature?', 'attach Sword to')).toBe('Attach Sword to which creature?');
    expect(fateButton('Choose 2 permanents to sacrifice')).toBe('Sacrifice');
    expect(fateButton('X', 'put a +1/+1 counter on', 2)).toBe('Put a +1/+1 counter on them');
  });

  it('cards the script does not spell out are worded by hand', () => {
    const { game } = setup(LANDS, ['Thunderwave', 'Soul Shatter'], []);
    expect(cardFate('Soul Shatter', '')).toEqual({ does: 'sacrifice' });
    expect(cardFate('The Mimeoplasm', 'Choose creature to copy')!.does).toBe('copy');
    expect(cardFate('Serra Angel', '')).toBeUndefined();
    for (const k of [...Object.keys(CARD_FATES), ...Object.keys(CARD_SAYS)]) {
      const name = k.split('|')[0]!;
      expect([...(game.g.db as unknown as { byId: Map<string, { faces: { name: string }[] }> }).byId.values()].some((c) => c.faces.some((f) => f.name === name)), name).toBe(true);
    }
  });
  it('a target without words of its own gets the sentence from the card', () => {
    const { game } = setup(['Adarkar Valkyrie', 'Grizzly Bears', 'Serra Angel'], [], []);
    const d = asks(game, /Adarkar Valkyrie/, (x) => (x.kind === 'chooseTargets' ? ['Grizzly Bears'] : undefined)).find((x): x is Targets => x.kind === 'chooseTargets')!;
    expect(d.specs[0]!.does).toBeUndefined();
    expect(d.specs[0]!.says).toMatch(/dies this turn, return that card to the battlefield under your control\.$/);
  });
  it('a card that only has a target does not ask again', () => {
    const { game } = setup([...LANDS, 'Cryptek', 'Ornithopter', 'Memnite', 'Grizzly Bears'], [], []);
    const list = asks(game, /Cryptek/, (x) => (x.kind === 'chooseTargets' ? ['Memnite'] : undefined));
    expect(list.filter((x) => x.kind === 'chooseTargets')).toHaveLength(1);
    expect(cardAsks(list)).toEqual([]);
  });
  it('votes and piles say what comes of them', () => {
    const vote = setup(LANDS, ["Council's Judgment"], ['Grizzly Bears', 'Serra Angel']);
    expect(cardAsks(asks(vote.game, /^Cast Council/))[0]!.pick!.rest).toBe('Exile each permanent with the most votes or tied for most votes.');
    const pile = setup(LANDS, ['Fact or Fiction'], [], ['Chaos Warp', 'Serra Angel', 'Grizzly Bears', 'Island', 'Forest']);
    expect(cardAsks(asks(pile.game, /^Cast Fact/))[0]!.pick!.rest).toBe('Put one pile into your hand and the other into your graveyard.');
  });
  it('a chosen type or color says what it is for', () => {
    const { game } = setup(LANDS, ['Door of Destinies'], []);
    const d = asks(game, /^Cast Door of Destinies/).find((x) => x.kind === 'chooseOption')!;
    expect(d.pick!.rest).toContain('of the chosen type');
  });
});
