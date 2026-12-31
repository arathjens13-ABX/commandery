import { describe, expect, it } from 'vitest';
import { Play } from './play.js';
import { botRespond } from '../src/bot.js';
import { drive, addMana } from './helpers.js';
import { createCardObject } from '../src/ops.js';
import { c } from './boardSetup.js';
import type { PlayerId } from '@commandery/shared';

const lib = Array(14).fill('Forest');
const logs = (p: Play) => p.log().join(' ');

/** `by` attacks with everything and `blockers` block the first attacker they can. */
function fight(p: Play, by: PlayerId, attackers: string[] | 'all', blockers: boolean) {
  let done = false;
  drive(p.game, (q, gm) => {
    const d = q.decision;
    if (d.kind === 'declareAttackers') {
      const go = gm.g.s.activePlayer === by && !done; done ||= go;
      return { kind: 'attackers', attacks: go ? d.attackers.filter((a) => attackers === 'all' || attackers.includes(gm.g.nameOf(gm.g.obj(a.id)!))).map((a) => ({ attacker: a.id, target: a.canAttack[0] })) : [] };
    }
    if (d.kind === 'declareBlockers') return { kind: 'blockers', blocks: blockers ? d.blockers.map((b) => ({ blocker: b.id, attacker: b.canBlock[0] })) : [] };
    if (done && gm.g.s.step === 'main2') return 'stop';
    if (d.kind === 'priority') return undefined;
    return botRespond(gm, q.player as PlayerId);
  });
}

// Punishing Fire, Interceptor, Shadow's Hound
describe('abilities that work from the graveyard', () => {
  it('hears an opponent gaining life', () => {
    const p = new Play({ graveyard: ['Punishing Fire'], hand: ['Swords to Plowshares'], theirs: ['Grizzly Bears'] });
    p.cast('Swords to Plowshares', { targets: ['Grizzly Bears'] });
    expect(p.zone('hand')).toContain('Punishing Fire');
  });
  it('hears an attack', () => {
    const p = new Play({ mine: ['Isamaru, Hound of Konda'], graveyard: ["Interceptor, Shadow's Hound"], library: lib });
    p.attack(['Isamaru, Hound of Konda']);
    expect(p.all("Interceptor, Shadow's Hound")).toHaveLength(1);
  });
});

// Death Tyrant, Thijarian Witness
describe('a creature that dies in combat was attacking or blocking', () => {
  it('counts for "whenever an attacking creature dies"', () => {
    const p = new Play({ mine: ['Death Tyrant', 'Grizzly Bears'], theirs: ['Serra Angel'], library: lib });
    fight(p, p.me, ['Grizzly Bears'], true);
    expect(p.all('Zombie Token')).toHaveLength(1);
  });
});

// Verrak, Warped Sengir
describe('an ability paid for with life', () => {
  it('can be copied', () => {
    const p = new Play({ mine: ['Verrak, Warped Sengir', 'Arid Mesa'], library: ['Plains', 'Mountain', 'Plains'] });
    p.activate('Arid Mesa');
    expect(logs(p)).toContain('Verrak, Warped Sengir triggers');
    expect(p.life()).toBe(38);
  });
});

// Avalanche of Sector 7
it('an opponent tapping an artifact for mana takes 1 damage', () => {
  const p = new Play({ mine: ['Avalanche of Sector 7'], theirs: ['Sol Ring'], library: lib, theirLibrary: lib });
  p.toOpponentsTurn();
  let used = false;
  drive(p.game, (q, gm) => {
    const d = q.decision;
    if (d.kind !== 'priority') return botRespond(gm, q.player as PlayerId);
    const tap = !used && q.player === p.opp ? d.actions.find((a) => 'card' in a && !!a.card && gm.g.nameOf(gm.g.obj(a.card)!) === 'Sol Ring') : undefined;
    if (tap) { used = true; return { kind: 'action', actionId: tap.id }; }
    return used && !gm.g.s.stack.length && !gm.g.s.pending.length ? 'stop' : undefined;
  });
  expect(p.life(p.opp)).toBe(39);
});

// Wakka, Devoted Guardian
it('sees that a counter was put on it this turn', () => {
  const p = new Play({ mine: ['Wakka, Devoted Guardian', 'Grizzly Bears'], hand: ['Battlegrowth'], library: lib });
  p.cast('Battlegrowth', { targets: ['Wakka, Devoted Guardian'] }).toOpponentsTurn();
  expect(logs(p)).toContain('Wakka, Devoted Guardian triggers');
});

// Righteous Authority
it('draws for the enchanted creature\'s controller in their draw step', () => {
  const p = new Play({ mine: ['Grizzly Bears'], hand: ['Righteous Authority'], library: lib });
  p.cast('Righteous Authority', { targets: ['Grizzly Bears'] }).toMyNextTurn();
  expect(logs(p)).toContain('Righteous Authority triggers');
});

// O-Kagachi, Vengeful Kami
it('remembers who attacked you during their last turn', () => {
  const p = new Play({ mine: ['O-Kagachi, Vengeful Kami'], theirs: ['Raging Goblin'], library: lib, theirLibrary: lib });
  p.toOpponentsTurn();
  fight(p, p.opp, 'all', false);
  drive(p.game, (q, gm) => {
    const d = q.decision;
    if (gm.g.s.activePlayer === p.me && gm.g.s.step === 'main1') return 'stop';
    return d.kind === 'priority' ? undefined : botRespond(gm, q.player as PlayerId);
  });
  p.attack(['O-Kagachi, Vengeful Kami']);
  expect(logs(p)).toContain('O-Kagachi, Vengeful Kami triggers');
});

// Spellpyre Phoenix
it('counts the cards you cycled this turn', () => {
  const p = new Play({ graveyard: ['Spellpyre Phoenix'], hand: ['Striped Riverwinder', 'Striped Riverwinder'], library: lib });
  p.activate('Striped Riverwinder', /cycl/i);
  p.activate('Striped Riverwinder', /cycl/i);
  p.toOpponentsTurn();
  expect(p.zone('hand')).toContain('Spellpyre Phoenix');
});

// Tamiyo, Upriser Crowned
it('the monarch is still you when their combat damage is dealt', () => {
  const p = new Play({ hand: ['Palace Sentinels'], theirs: ['Grizzly Bears'], library: lib, theirLibrary: lib });
  p.cast('Palace Sentinels');
  const t = createCardObject(p.game.g, c('Tamiyo, Upriser Crowned').id, p.me, 'battlefield');
  t.ctrlTs = 0;
  p.game.g.touch();
  p.toOpponentsTurn();
  fight(p, p.opp, 'all', false);
  expect(logs(p)).toContain('Tamiyo, Upriser Crowned triggers: Whenever one or more creatures');
});

// March of Otherworldly Light, Explosive Singularity
describe('giving something up for a cheaper spell', () => {
  const tapAllBut = (p: Play, keep: string) => {
    for (const o of p.game.g.s.battlefield.map((id) => p.game.g.s.objects[id])) if (o.controller === p.me && p.game.g.nameOf(o) !== keep) o.tapped = true;
    p.game.g.touch();
  };
  it('exiles white cards for March of Otherworldly Light', () => {
    const p = new Play({ hand: ['March of Otherworldly Light', 'Swords to Plowshares', 'Healing Salve'], theirs: ['Grizzly Bears'] });
    tapAllBut(p, '');
    p.cast('March of Otherworldly Light', { number: 2, targets: ['Grizzly Bears'] });
    expect(p.all('Grizzly Bears', p.opp)).toHaveLength(0);
    expect(p.zone('exile')).toEqual(expect.arrayContaining(['Swords to Plowshares', 'Healing Salve']));
  });
  it('taps creatures for Explosive Singularity', () => {
    const p = new Play({ mine: Array(8).fill('Grizzly Bears'), hand: ['Explosive Singularity'] });
    tapAllBut(p, 'Grizzly Bears');
    p.cast('Explosive Singularity', { number: 8, targets: ['opp'] });
    expect(p.life(p.opp)).toBe(30);
  });
});

// Destiny Spinner
it('creature spells protected by another permanent cannot be countered', () => {
  const p = new Play({ mine: ['Destiny Spinner'], hand: ['Grizzly Bears'], theirHand: ['Counterspell'], library: lib, theirLibrary: lib });
  let cast = false, countered = false;
  addMana(p.game, p.me, { G: 2 });
  p.game.refreshPending();
  drive(p.game, (q, gm) => {
    const d = q.decision;
    if (d.kind === 'payMana') return { kind: 'payMana', auto: true };
    if (d.kind !== 'priority') return botRespond(gm, q.player as PlayerId);
    const want = q.player === p.me && !cast ? 'Grizzly Bears' : q.player === p.opp && cast && !countered ? 'Counterspell' : undefined;
    if (want === 'Counterspell') { addMana(gm, p.opp, { U: 2 }); gm.refreshPending(); }
    const now = gm.pending()!.decision;
    const a = want && now.kind === 'priority' ? now.actions.find((x) => x.type === 'cast' && gm.g.nameOf(gm.g.obj(x.card)!) === want) : undefined;
    if (a) {
      if (want === 'Counterspell') countered = true; else cast = true;
      return { kind: 'action', actionId: a.id };
    }
    return !gm.g.s.stack.length && !gm.g.s.pending.length ? 'stop' : undefined;
  });
  expect(countered).toBe(true);
  expect(logs(p)).toContain("Grizzly Bears can't be countered");
  expect(p.all('Grizzly Bears')).toHaveLength(1);
});
