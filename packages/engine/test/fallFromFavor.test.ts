import { describe, expect, it } from 'vitest';
import { Play } from './play.js';
import { becomeMonarch } from '../src/ops.js';
import { queryStatic } from '../src/statics.js';
import { filterCtxFor, matchesFilter } from '../src/filters.js';

const held = (p: Play, name: string, card: string) => p.zone('exile', p.opp).concat(p.zone('exile')).includes(card) && !!p.find(name).linked?.length;

describe('Fall from Favor', () => {
  it('lets the creature untap while its controller is the monarch', () => {
    const p = new Play({ mine: ['Grizzly Bears'], hand: ['Fall from Favor'] });
    p.cast('Fall from Favor', { targets: ['Grizzly Bears'] });
    expect(p.game.g.s.monarch).toBe(p.me);
    expect(p.find('Grizzly Bears').tapped).toBe(true);
    p.toMyNextTurn();
    expect(p.find('Grizzly Bears').tapped).toBe(false);
  });

  it('keeps it tapped while someone else is the monarch', () => {
    const p = new Play({ mine: ['Grizzly Bears'], hand: ['Fall from Favor'] });
    p.cast('Fall from Favor', { targets: ['Grizzly Bears'] });
    becomeMonarch(p.game.g, p.opp);
    p.toMyNextTurn();
    expect(p.find('Grizzly Bears').tapped).toBe(true);
  });

  it("keeps an opponent's creature tapped until they are the monarch", () => {
    const p = new Play({ theirs: ['Grizzly Bears'], hand: ['Fall from Favor'] });
    p.cast('Fall from Favor', { targets: ['Grizzly Bears'] });
    p.toOpponentsTurn();
    expect(p.find('Grizzly Bears', p.opp).tapped).toBe(true);
    becomeMonarch(p.game.g, p.opp);
    p.toMyNextTurn().toOpponentsTurn();
    expect(p.find('Grizzly Bears', p.opp).tapped).toBe(false);
  });
});

it('Prahv only stops attacks after you cast a spell', () => {
  const p = new Play({ mine: ['Grizzly Bears'], hand: ['Shock'] });
  const g = p.game.g;
  const stopped = () => matchesFilter(filterCtxFor(g, p.me, p.find('Plains')), 'Creature.ControlledBy You.castSpellThisTurn', p.find('Grizzly Bears'));
  expect(stopped()).toBe(false);
  p.cast('Shock', { targets: ['opp'] });
  expect(stopped()).toBe(true);
});

describe('cards that look at what they exiled', () => {
  it('Godsend stops opponents casting the exiled name', () => {
    const p = new Play({ mine: ['Godsend'], theirHand: ['Shock', 'Shock', 'Lightning Bolt'] });
    const g = p.game.g, lists = g.s.lists[p.opp];
    const [gone, shock, bolt] = lists.hand.map((id) => g.obj(id)!);
    const stopped = (o: typeof gone) => !!queryStatic(g, 'CantBeCast', o, { player: p.opp });
    expect(stopped(shock)).toBe(false);
    lists.hand = lists.hand.filter((id) => id !== gone.id);
    lists.exile.push(gone.id);
    gone.zone = 'exile';
    Object.assign(p.find('Godsend'), { linked: [gone.id], remembered: [gone.id] });
    g.touch();
    expect(stopped(shock)).toBe(true);
    expect(stopped(bolt)).toBe(false);
  });

  it('Cemetery Protector makes a Human for a spell of the exiled type', () => {
    const p = new Play({ graveyard: ['Shock'], hand: ['Cemetery Protector', 'Shock', 'Grizzly Bears'] });
    p.cast('Cemetery Protector', { cards: ['Shock'] });
    expect(held(p, 'Cemetery Protector', 'Shock')).toBe(true);
    p.cast('Grizzly Bears');
    expect(p.all('Human Token')).toHaveLength(0);
    p.cast('Shock', { targets: ['opp'] });
    expect(p.all('Human Token')).toHaveLength(1);
  });

  it('Thought Prison hits whoever casts a spell of that color', () => {
    const p = new Play({ hand: ['Thought Prison', 'Shock', 'Grizzly Bears'], theirHand: ['Lightning Bolt'] });
    p.cast('Thought Prison', { targets: ['opp'], cards: ['Lightning Bolt'] });
    expect(held(p, 'Thought Prison', 'Lightning Bolt')).toBe(true);
    const life = p.life();
    p.cast('Grizzly Bears');
    expect(p.life()).toBe(life);
    p.cast('Shock', { targets: ['opp'] });
    expect(p.life()).toBe(life - 2);
  });
});
