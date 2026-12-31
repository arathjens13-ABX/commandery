import { describe, expect, it } from 'vitest';
import { Play } from './play.js';
import { botRespond } from '../src/bot.js';
import { drive } from './helpers.js';
import type { PlayerId } from '@commandery/shared';

// Karazikar, the Eye Tyrant
describe('whenever you attack a player', () => {
  it('can target that player\'s creature', () => {
    const p = new Play({ mine: ['Karazikar, the Eye Tyrant'], theirs: ['Serra Angel'] });
    p.attack(['Karazikar, the Eye Tyrant']);
    expect(p.find('Serra Angel', p.opp).tapped).toBe(true);
    expect(p.log().join(' ')).toContain('goads');
  });

  it('triggers once for each player attacked', () => {
    const p = new Play({ mine: ['Karazikar, the Eye Tyrant', 'Grizzly Bears'], theirs: ['Serra Angel'], others: [['Air Elemental']] });
    const third = p.game.g.alivePlayers().map((x) => x.id).find((x) => x !== p.me && x !== p.opp)!;
    let declared = false;
    drive(p.game, (pend, gm) => {
      const d = pend.decision;
      if (d.kind === 'priority') return gm.g.s.step === 'main2' ? 'stop' : undefined;
      if (d.kind === 'declareAttackers') {
        if (declared) return { kind: 'attackers', attacks: [] };
        declared = true;
        const at = (i: number, who: PlayerId) => ({ attacker: d.attackers[i].id, target: d.attackers[i].canAttack.find((t) => t.kind === 'player' && t.id === who)! });
        return { kind: 'attackers', attacks: [at(0, p.opp), at(1, third)] };
      }
      if (d.kind === 'declareBlockers') return { kind: 'blockers', blocks: [] };
      return botRespond(gm, pend.player as PlayerId) as never;
    });
    expect(p.find('Serra Angel', p.opp).tapped).toBe(true);
    expect(p.find('Air Elemental', third as never).tapped).toBe(true);
  });
});

describe('targets and counters a later step reads', () => {
  // Volcanic Offering
  it('destroys the two chosen lands', () => {
    const p = new Play({ hand: ['Volcanic Offering'], theirs: ['Steam Vents', 'Breeding Pool', 'Serra Angel'] });
    p.cast('Volcanic Offering');
    expect(p.zone('graveyard', p.opp)).toContain('Steam Vents');
  });

  // Spectacular Showdown
  it('goads the creature that got the double strike counter', () => {
    const p = new Play({ hand: ['Spectacular Showdown'], theirs: ['Serra Angel'] });
    p.cast('Spectacular Showdown', { targets: ['Serra Angel'] });
    expect(p.log().join(' ')).toContain('goads Serra Angel');
  });
});

// CR 800.4a
describe('an attacker who leaves while blocks are declared', () => {
  it('is dropped from combat', () => {
    const p = new Play({ mine: ['Grizzly Bears'], theirs: ['Serra Angel'], others: [['Air Elemental']] });
    drive(p.game, (pend, gm) => {
      const d = pend.decision;
      if (d.kind === 'declareBlockers') return 'stop';
      if (d.kind === 'declareAttackers') return { kind: 'attackers', attacks: [{ attacker: d.attackers[0].id, target: d.attackers[0].canAttack.find((t) => t.kind === 'player' && t.id === p.opp)! }] };
      return d.kind === 'priority' ? undefined : botRespond(gm, pend.player as PlayerId) as never;
    });
    p.game.concede(p.me);
    const now = p.game.pending()!;
    if (now.decision.kind === 'declareBlockers') expect(p.game.respond(now.player, now.decision.id, { kind: 'blockers', blocks: [] }).ok).toBe(true);
    expect(p.life(p.opp)).toBe(40);
  });
});
