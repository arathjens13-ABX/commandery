import { describe, expect, it } from 'vitest';
import { Play } from './play.js';
import { addMana, drive, pend, respond } from './helpers.js';
import { botRespond } from '../src/bot.js';
import { chars } from '../src/characteristics.js';
import { filterCtxFor, matchesFilter } from '../src/filters.js';

describe('overnight finds', () => {
  it('Dust counts creatures with -1/-1 counters', () => {
    const p = new Play({ mine: ['Grizzly Bears'] });
    p.counters('Grizzly Bears', { M1M1: 1 });
    const b = p.find('Grizzly Bears');
    expect(matchesFilter(filterCtxFor(p.game.g, p.me, b), 'Creature.counters_GE_M1M1', b)).toBe(true);
  });

  it('a card\'s own power applies in the graveyard', () => {
    const p = new Play({ graveyard: ['Dodgy Jalopy'], mine: ['Hill Giant'] });
    const id = p.game.g.s.lists[p.me].graveyard[0];
    expect(chars(p.game.g, p.game.g.s.objects[id]).power).toBe(4);
    p.activate('Dodgy Jalopy', /./, { targets: ['Hill Giant'] });
    expect(p.size('Hill Giant')).toBe('7/7');
  });

  it('Tawnos\'s Coffin gives the creature back', () => {
    const p = new Play({ mine: ['Tawnos\'s Coffin'], theirs: ['Grizzly Bears'] });
    p.activate('Tawnos\'s Coffin', /./, { targets: ['Grizzly Bears'] });
    expect(p.zone('exile', p.opp)).toEqual(['Grizzly Bears']);
    p.toMyNextTurn();
    expect(p.all('Grizzly Bears', p.opp)).toHaveLength(1);
  });

  it('Jadeheart Attendant gains life for the card used to craft it', () => {
    const p = new Play({ mine: ['Jade Seedstones', 'Hill Giant'] });
    p.activate('Jade Seedstones', /./, { cards: ['Hill Giant'] });
    expect(p.life()).toBe(44);
  });

  it('Sisters of Stone Death gets back an opponent\'s creature', () => {
    const p = new Play({ mine: ['Sisters of Stone Death'], theirs: ['Memnite'] });
    const all = ['upkeep', 'main1', 'beginCombat', 'declareAttackers', 'declareBlockers', 'main2', 'end'];
    p.game.setStops(p.me, { myTurn: all as never, opponentsTurn: [] as never, autoPassNoActions: false } as never);
    let done = false;
    drive(p.game, (pn, gm) => {
      const d = pn.decision as any;
      if (d.kind === 'declareAttackers') return { kind: 'attackers', attacks: d.attackers.map((a: any) => ({ attacker: a.id, target: a.canAttack[0] })) } as never;
      if (d.kind === 'declareBlockers') return { kind: 'blockers', blocks: d.blockers.filter((b: any) => b.canBlock.length).map((b: any) => ({ blocker: b.id, attacker: b.canBlock[0] })) } as never;
      if (d.kind !== 'priority') return botRespond(gm, pn.player as never) as never;
      if (gm.g.s.step === 'main2' || (done && !gm.g.s.stack.length)) return 'stop';
      if (done || pn.player !== p.me || gm.g.s.step !== 'declareBlockers') return undefined;
      addMana(gm as never, p.me, { B: 1, G: 1 });
      gm.refreshPending();
      const nd = gm.pending()!.decision as any;
      done = true;
      return { kind: 'action', actionId: nd.actions.find((x: any) => /blocking or blocked/.test(x.label)).id } as never;
    });
    expect(p.zone('exile', p.opp)).toEqual(['Memnite']);
    p.activate('Sisters of Stone Death', /Put a creature card/);
    expect(p.all('Memnite')).toHaveLength(1);
  });

  it('Ertai\'s Meddling puts the spell back after its delay counters', () => {
    const p = new Play({ hand: ['Ertai\'s Meddling', 'Shock'] });
    addMana(p.game, p.me, { R: 1, U: 3 });
    p.game.refreshPending();
    respond(p.game, { kind: 'action', actionId: (pend(p.game).decision as any).actions.find((a: any) => a.label === 'Cast Shock').id });
    let cast = false;
    drive(p.game, (pn, gm) => {
      const d = pn.decision as any;
      if (d.kind === 'chooseTargets') return { kind: 'targets', targets: Object.fromEntries(d.specs.map((s: any) => [s.id, [s.legal.find((t: any) => t.kind !== 'player' || t.id === p.opp)]])) } as never;
      if (d.kind === 'chooseNumber') return { kind: 'number', value: 2 } as never;
      if (d.kind !== 'priority') return botRespond(gm, pn.player as never) as never;
      const a = !cast && pn.player === p.me ? d.actions.find((x: any) => /Meddling/.test(x.label)) : undefined;
      if (a) { cast = true; return { kind: 'action', actionId: a.id } as never; }
      return gm.g.s.stack.length ? undefined : 'stop';
    });
    expect(p.zone('exile')).toEqual(['Shock']);
    p.toMyNextTurn();
    expect(p.life(p.opp)).toBe(40);
    p.toMyNextTurn();
    expect(p.life(p.opp)).toBe(38);
    p.toMyNextTurn();
    expect(p.life(p.opp)).toBe(38);
  });
});
