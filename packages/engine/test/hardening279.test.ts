// Card settings the game listed as handled but never read (found after Call the Spirit Dragons, 2026-12-26).
import { describe, it, expect } from 'vitest';
import { Play } from './play.js';
import { botRespond } from '../src/bot.js';
import { addMana, drive } from './helpers.js';

describe('settings that are read now', () => {
  it('Blaze of Glory makes the creature block every attacker', () => {
    const g = new Play({ mine: ['Grizzly Bears', 'Elite Vanguard'], theirs: ['Hill Giant'], hand: ['Blaze of Glory'] });
    const G = g.game.g;
    G.player(g.me).stops.myTurn.push('declareAttackers');
    let attacked = false, cast = false;
    const name = (id: string) => G.nameOf(G.s.objects[id]);
    addMana(g.game, g.me, { W: 3, C: 3 });
    drive(g.game, (p, gm) => {
      const d = p.decision;
      if (d.kind === 'declareAttackers') { attacked = true; return { kind: 'attackers', attacks: d.attackers.map((a) => ({ attacker: a.id, target: a.canAttack[0] })) }; }
      if (d.kind === 'chooseTargets') return { kind: 'targets', targets: Object.fromEntries(d.specs.map((s) => [s.id, s.legal.filter((t) => name(t.id) === 'Hill Giant')])) };
      if (d.kind === 'priority') {
        if (gm.g.s.step === 'main2') return 'stop';
        if (attacked && !cast && p.player === g.me) {
          addMana(g.game, g.me, { W: 3, C: 3 }); gm.refreshPending();
          const hit = d.actions.find((x) => x.type === 'cast' && !!x.card && name(x.card) === 'Blaze of Glory');
          if (hit) { cast = true; return { kind: 'action', actionId: hit.id }; }
        }
        return undefined;
      }
      return botRespond(gm, p.player as never) as never;
    });
    expect(g.zone('graveyard', g.opp)).toContain('Hill Giant');
    expect(g.log().filter((l) => l.includes('is blocked by Hill Giant'))).toHaveLength(2);
  });

  it('Knowledge Vault discards the hand and gives back what it exiled', () => {
    const g = new Play({ mine: ['Knowledge Vault'], hand: ['Shock'], library: ['Hill Giant'] }).activate('Knowledge Vault', /Exile the top/i);
    g.find('Knowledge Vault').tapped = false;
    g.activate('Knowledge Vault', /Sacrifice/i);
    expect(g.zone('hand')).toEqual(['Hill Giant']);
    expect(g.zone('graveyard').sort()).toEqual(['Knowledge Vault', 'Shock']);
  });

  it("Berserker's Frenzy drops the lower of its two dice", () => {
    const g = new Play({ hand: ["Berserker's Frenzy"] }).cast("Berserker's Frenzy");
    const line = g.log().find((l) => l.includes('rolls 2d20'))!;
    const m = /: (\d+) \(ignoring (\d+)\)/.exec(line)!;
    expect(Number(m[1])).toBeGreaterThanOrEqual(Number(m[2]));
  });

  it('Megatron converts when damage goes over', () => {
    const g = new Play({ mine: ['Megatron, Tyrant', 'Gilded Lotus'], theirs: ['Elite Vanguard'] })
      .attack(['Megatron, Tyrant'], undefined, { option: /^yes$/i })
      .toMyNextTurn()
      .attack(['Megatron, Destructive Force'], undefined, { cards: ['Gilded Lotus'], targets: ['Elite Vanguard'], option: /yes|pay|sacrifice/i });
    expect(g.log().join('\n')).toMatch(/excess damage/);
    expect(g.log().some((l) => l.includes('Megatron, Tyrant transforms'))).toBe(true);
  });
});
