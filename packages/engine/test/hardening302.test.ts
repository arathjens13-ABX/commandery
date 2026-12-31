import { describe, expect, it } from 'vitest';
import { Play } from './play.js';
import { drive } from './helpers.js';
import { botRespond } from '../src/bot.js';

const lib = Array(14).fill('Forest');
const logs = (p: Play) => p.log().join(' ');

describe('casting cards with an X of their own', () => {
  it.each(['Tyvar the Bellicose', 'Velukan Dragon', 'Truth or Consequences', 'Volatile Chimera', 'Cogwork Grinder', 'Cardboard Carapace', 'Squirrel Squatters', 'Soul Swindler', 'Black Hole', 'Storybook Ride', 'Centaur of Attention'])('%s', (name) => {
    const p = new Play({ mine: ['Grizzly Bears'], hand: [name], theirs: ['Grizzly Bears', 'Sol Ring'], library: lib, theirLibrary: lib });
    p.cast(name);
    expect(logs(p)).toContain(`P1 casts ${name}`);
  });
});

// Blood Pet
it('an attacker sacrificed to pay an attack tax stops attacking', () => {
  const p = new Play({ mine: ['Blood Pet', 'Grizzly Bears', 'Forest'], theirs: ['Propaganda'], library: Array(14).fill('Forest') });
  let done = false;
  drive(p.game, (q: any, gm: any) => {
    const d = q.decision;
    if (d.kind === 'declareAttackers' && !done) { done = true; return { kind: 'attackers', attacks: d.attackers.filter((x: any) => ['Blood Pet', 'Grizzly Bears'].includes(gm.g.nameOf(gm.g.obj(x.id)))).map((x: any) => ({ attacker: x.id, target: x.canAttack[0] })) }; }
    if (d.kind === 'payMana') { const pet = d.sources.find((x: any) => gm.g.nameOf(gm.g.obj(x.id)) === 'Blood Pet'); const forest = d.sources.filter((x: any) => x.id !== pet.id).slice(0, 3); return { kind: 'payMana', auto: false, tap: [pet, ...forest].map((x: any) => ({ id: x.id, ability: x.ability, option: 0 })), usePool: {}, phyrexianLife: 0 }; }
    if (d.kind === 'priority') return done ? 'stop' : undefined;
    return botRespond(gm, q.player) as never;
  });
  expect(logs(p)).toContain('P1 attacks P2 with Grizzly Bears.');
  expect(p.zone('graveyard')).toContain('Blood Pet');
});

// Season of Gathering
it('the artifact-or-enchantment mode resolves by itself', () => {
  const p = new Play({ mine: ['Grizzly Bears'], hand: ['Season of Gathering'], theirs: ['Sol Ring'], library: lib, theirLibrary: lib });
  p.cast('Season of Gathering', { option: /Destroy all permanents|artifact/i });
  expect(logs(p)).not.toContain('by hand');
  expect(p.all('Sol Ring')).toHaveLength(0);
});

// Fishing Pole
it('the equipped creature can bait the pole', () => {
  const p = new Play({ mine: ['Fishing Pole', 'Grizzly Bears'], library: lib });
  const pole = p.find('Fishing Pole');
  pole.attachedTo = p.find('Grizzly Bears').id;
  p.game.g.touch();
  p.activate('Grizzly Bears', /bait/i);
  expect(p.find('Fishing Pole').counters.BAIT).toBe(1);
  expect(p.find('Fishing Pole').tapped).toBe(true);
});
