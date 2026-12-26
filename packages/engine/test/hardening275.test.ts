// Overnight "possibly does nothing" hints that turned out to be real bugs.
import { describe, it, expect } from 'vitest';
import { Play } from './play.js';
import { drive, nameOf, respond, pend } from './helpers.js';
import { botRespond } from '../src/bot.js';

describe('cards paid as a cost are "exiled with" the card', () => {
  it('Gorex gives back a creature it ate', () => {
    const g = new Play({ hand: ['Gorex, the Tombshell'], graveyard: ['Grizzly Bears'] }).cast('Gorex, the Tombshell', { number: 1, cards: ['Grizzly Bears'] });
    expect(g.zone('exile')).toEqual(['Grizzly Bears']);
    g.toMyNextTurn().attack(['Gorex, the Tombshell']);
    expect(g.zone('exile')).toEqual([]);
    expect(g.zone('hand')).toContain('Grizzly Bears');
  });
});

describe('words that matched nothing', () => {
  it("Joven's Ferrets taps and holds what blocked it", () => {
    const g = new Play({ mine: ["Joven's Ferrets"], theirs: ['Wall of Omens'] });
    let attacked = false;
    drive(g.game, (p, gm) => {
      const d = p.decision;
      if (d.kind === 'priority') return gm.g.s.step === 'main2' ? 'stop' : undefined;
      if (d.kind === 'declareAttackers') { const going = attacked ? [] : d.attackers.filter((x) => nameOf(gm, x.id) === "Joven's Ferrets"); attacked = true; return { kind: 'attackers', attacks: going.map((x) => ({ attacker: x.id, target: x.canAttack[0] })) }; }
      if (d.kind === 'declareBlockers') return { kind: 'blockers', blocks: d.blockers.filter((x) => nameOf(gm, x.id) === 'Wall of Omens').map((x) => ({ blocker: x.id, attacker: gm.g.s.combat!.attackers[0].id })) };
      return botRespond(gm, p.player as never) as never;
    });
    expect(g.find('Wall of Omens', g.opp).tapped).toBe(true);
  });

  it('Desolation takes a land from whoever tapped one for mana', () => {
    const g = new Play({ mine: ['Desolation'] });
    const d = pend(g.game).decision;
    const tap = d.kind === 'priority' ? d.actions.find((a) => a.label === 'Plains: Add {W}.') : undefined;
    respond(g.game, { kind: 'action', actionId: tap!.id });
    g.toOpponentsTurn();
    expect(g.zone('graveyard')).toHaveLength(1);
  });
});

describe('choosing an opponent as you cast', () => {
  it("Spoils of War counts that opponent's graveyard", () => {
    const g = new Play({ hand: ['Spoils of War', 'Lightning Bolt'], mine: ['Grizzly Bears'], theirs: ['Hill Giant'] });
    g.cast('Lightning Bolt', { targets: ['Hill Giant'] }).cast('Spoils of War', { targets: ['Grizzly Bears'] });
    expect(g.find('Grizzly Bears').counters.P1P1).toBe(1);
  });
});

describe('cards exiled "with counters on it"', () => {
  it('keeps the counters, as many as X says', () => {
    const g = new Play({ hand: ['Divination', "Ertai's Meddling"] });
    const cast = (name: string) => {
      const d = pend(g.game).decision;
      const a = d.kind === 'priority' ? d.actions.find((x) => x.type === 'cast' && x.label.includes(name)) : undefined;
      respond(g.game, { kind: 'action', actionId: a!.id });
    };
    const settle = (until: () => boolean, targets?: string) => drive(g.game, (p, gm) => {
      const d = p.decision;
      if (d.kind === 'priority') return until() ? 'stop' : undefined;
      if (d.kind === 'chooseNumber') return { kind: 'number', value: 2 };
      if (d.kind === 'payMana') return { kind: 'payMana', auto: true };
      if (d.kind === 'chooseTargets' && targets) return { kind: 'targets', targets: Object.fromEntries(d.specs.map((s) => [s.id, s.legal.filter((t) => t.kind === 'object' && nameOf(gm, t.id) === targets).slice(0, 1)])) };
      return botRespond(gm, p.player as never) as never;
    });
    const mana = () => { g.game.g.player(g.me).mana.U += 8; g.game.g.touch(); g.game.refreshPending(); };
    mana(); cast('Divination'); settle(() => true);
    mana(); cast("Ertai's Meddling"); settle(() => g.game.g.s.stack.length === 0, 'Divination');
    const gone = g.game.g.s.lists[g.me].exile.map((id) => g.game.g.s.objects[id]);
    expect(gone.map((o) => o.counters.DELAY)).toEqual([2]);
  });
});

describe('power/toughness counters other than +1/+1 and -1/-1', () => {
  it('change the size', () => {
    const g = new Play({ mine: ['Grizzly Bears'] });
    g.counters('Grizzly Bears', { P1P0: 2 });
    expect(g.size('Grizzly Bears')).toBe('4/2');
    g.counters('Grizzly Bears', { P1P0: 0, P0P1: 3 });
    expect(g.size('Grizzly Bears')).toBe('2/5');
    g.counters('Grizzly Bears', { P0P1: 0, M0M1: 1, P2P2: 1 });
    expect(g.size('Grizzly Bears')).toBe('4/3');
  });
});

describe('more words that matched nothing', () => {
  it('Within Range makes the attacked player lose life', () => {
    const g = new Play({ hand: ['Within Range'], mine: ['Grizzly Bears'] }).cast('Within Range').attack(['Grizzly Bears']);
    expect(g.life(g.opp)).toBe(37);
  });
});

describe('cards that exile and bring back', () => {
  it('Turn to Mist returns the creature at the end step', () => {
    const g = new Play({ hand: ['Turn to Mist'], theirs: ['Hill Giant'] }).cast('Turn to Mist', { targets: ['Hill Giant'] });
    expect(g.all('Hill Giant', g.opp)).toHaveLength(0);
    g.toOpponentsTurn();
    expect(g.all('Hill Giant', g.opp)).toHaveLength(1);
  });

  it('The Best of Both Worlds takes a creature on the table, then exiles and returns it', () => {
    const g = new Play({ hand: ['The Best of Both Worlds'], theirs: ['Hill Giant'] }).cast('The Best of Both Worlds', { targets: ['Hill Giant'] });
    expect(g.size('Hill Giant')).toBe('4/4');
    g.toMyNextTurn().toMyNextTurn();
    expect(g.all('Hill Giant', g.opp)).toHaveLength(1);
    expect(g.size('Hill Giant', g.opp)).toBe('3/3');
  });
});
