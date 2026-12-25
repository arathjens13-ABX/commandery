// Batch 268: found by playing every card automatically.
import { describe, expect, it } from 'vitest';
import { Play } from './play.js';
import { drive } from './helpers.js';
import { botRespond } from '../src/bot.js';

/** Play on with the bot answering everything, to my next main phase. */
function botTurns(p: Play): void {
  const turn = p.game.g.s.turn;
  drive(p.game, (x, gm) => {
    if (x.decision.kind === 'priority') return gm.g.s.turn > turn && gm.g.s.activePlayer === p.me && gm.g.s.step === 'main1' && !gm.g.s.stack.length ? 'stop' : undefined;
    return botRespond(gm, x.player as never) as never;
  });
}

describe('Gideon Jura', () => {
  it('makes the opponent\'s creatures attack Gideon', () => {
    const p = new Play({ hand: ['Gideon Jura'], theirs: ['Hill Giant', 'Serra Angel'] });
    p.cast('Gideon Jura').activate('Gideon Jura', /target opponent/);
    botTurns(p);
    expect(p.log().some((l) => l.startsWith('P2 attacks Gideon Jura'))).toBe(true);
    expect(p.life()).toBe(40);
  });
});

describe('Face to Face', () => {
  it('finishes when the bot plays both sides', () => {
    const p = new Play({ hand: ['Face to Face'] });
    let asked = 0;
    const respond = p.game.respond.bind(p.game);
    p.game.respond = (who, id, r) => { if (r.kind === 'options') asked++; return respond(who, id, r); };
    p.cast('Face to Face', { targets: ['opp'] });
    expect(p.zone('graveyard')).toContain('Face to Face');
    expect(asked).toBeLessThan(40);
  });
});

describe('Niv-Mizzet, Guildpact', () => {
  it('counts the two-colour pairs among my permanents', () => {
    const p = new Play({ mine: ['Niv-Mizzet, Guildpact', 'Watchwolf', 'Boros Recruit'], theirs: [], library: ['Memnite', 'Memnite', 'Memnite', 'Memnite'] });
    p.attack(['Niv-Mizzet, Guildpact']);
    expect(p.log().some((l) => /manual/i.test(l))).toBe(false);
    expect(p.log().some((l) => /Niv-Mizzet, Guildpact deals 2 damage/.test(l))).toBe(true);
  });
});

describe('Vesuva', () => {
  it('enters tapped as a copy', () => {
    const p = new Play({ mine: ['Ancient Tomb'], hand: ['Vesuva'] });
    drive(p.game, (x, gm) => {
      const d = x.decision;
      if (d.kind === 'priority') {
        if (gm.g.s.lists[p.me].hand.length === 0 && !gm.g.s.stack.length) return 'stop';
        return { kind: 'action', actionId: d.actions.find((a) => a.type === 'playLand')!.id };
      }
      return botRespond(gm, x.player as never) as never;
    });
    const copy = p.game.g.s.battlefield.map((id) => p.game.g.s.objects[id]).find((o) => o.cardId === 'vesuva')!;
    expect(copy.copyFace).toBeDefined();
    expect(copy.tapped).toBe(true);
  });
});

describe('one-time effect triggers', () => {
  it('Horn of Plenty draws the paid-for card once, not at every end step', () => {
    const p = new Play({ mine: ['Horn of Plenty'], hand: ['Memnite'], library: Array(10).fill('Memnite'), theirLibrary: Array(10).fill('Memnite') });
    p.cast('Memnite');
    p.toOpponentsTurn({ option: /^(yes|pay)/i });
    const once = p.log().filter((l) => /^P1 draws/.test(l)).length;
    p.toMyNextTurn({ option: /^no$/i }).toOpponentsTurn({ option: /^no$/i });
    const later = p.log().filter((l) => /^P1 draws/.test(l)).length;
    expect([once, later]).toEqual([1, 1]);
  });
});
