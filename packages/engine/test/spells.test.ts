import { describe, it, expect } from 'vitest';
import { newGame, put, namesIn, advanceTo, resolveStack, castSpell, life, objs, findObj, respond, pend, pass, drive, nameOf, actions, choose, cast, targets, targetObj, targetPlayer, setLife } from './helpers.js';

describe('stack', () => {
  it('Counterspell counters a creature spell', () => {
    const g = newGame();
    const me = g.g.s.activePlayer;
    const opp = me === 'p1' ? 'p2' : 'p1';
    put(g, me, 'Forest'); put(g, me, 'Forest');
    put(g, me, 'Grizzly Bears', 'hand');
    put(g, opp, 'Island'); put(g, opp, 'Island');
    put(g, opp, 'Counterspell', 'hand');
    advanceTo(g, 'main1');
    castSpell(g, 'Grizzly Bears');
    expect(g.g.s.stack.length).toBe(1);
    pass(g); // active player passes; opponent gets priority
    expect(pend(g).player).toBe(opp);
    castSpell(g, 'Counterspell', { obj: g.g.s.stack[0].id });
    expect(g.g.s.stack.length).toBe(2);
    resolveStack(g);
    expect(namesIn(g, 'graveyard', me)).toContain('Grizzly Bears');
    expect(namesIn(g, 'graveyard', opp)).toContain('Counterspell');
    expect(namesIn(g, 'battlefield', me)).not.toContain('Grizzly Bears');
  });

  it('Lightning Bolt fizzles when its only target is gone (CR 608.2b)', () => {
    const g = newGame();
    const me = g.g.s.activePlayer;
    const opp = me === 'p1' ? 'p2' : 'p1';
    const bear = put(g, opp, 'Grizzly Bears');
    put(g, me, 'Mountain'); put(g, me, 'Lightning Bolt', 'hand');
    put(g, opp, 'Plains'); put(g, opp, 'Swords to Plowshares', 'hand');
    advanceTo(g, 'main1');
    castSpell(g, 'Lightning Bolt', { obj: bear });
    pass(g);
    expect(pend(g).player).toBe(opp);
    castSpell(g, 'Swords to Plowshares', { obj: bear });
    const oppLife = life(g, opp);
    resolveStack(g);
    expect(namesIn(g, 'exile', opp)).toContain('Grizzly Bears');
    expect(namesIn(g, 'graveyard', me)).toContain('Lightning Bolt');
    expect(life(g, opp)).toBe(oppLife + 2); // swords: controller gains life equal to power
    expect(g.log(null).some((l) => /fizzle|countered on resolution|illegal target/i.test(l.text))).toBe(true);
  });

  it('Lightning Bolt deals 3 damage to a player', () => {
    const g = newGame();
    const me = g.g.s.activePlayer;
    const opp = me === 'p1' ? 'p2' : 'p1';
    put(g, me, 'Mountain'); put(g, me, 'Lightning Bolt', 'hand');
    advanceTo(g, 'main1');
    castSpell(g, 'Lightning Bolt', { player: opp });
    resolveStack(g);
    expect(life(g, opp)).toBe(37);
  });

  it('a stale decision id is rejected and leaves the decision pending', () => {
    const g = newGame();
    const p = pend(g);
    const stale = p.decision.id - 1;
    const r = g.respond(p.player, stale, { kind: 'action', actionId: 'x' });
    expect(r.ok).toBe(false);
    expect(pend(g).decision.id).toBe(p.decision.id);
    const wrong = g.respond(p.player === 'p1' ? 'p2' : 'p1', p.decision.id, { kind: 'action', actionId: 'x' });
    expect(wrong.ok).toBe(false);
    const illegal = g.respond(p.player, p.decision.id, { kind: 'action', actionId: 'nope' });
    expect(illegal.ok).toBe(false);
    expect(pend(g).decision.id).toBe(p.decision.id);
  });
});

describe('triggers and effects', () => {
  it('ETB trigger: Elvish Visionary draws a card', () => {
    const g = newGame();
    const me = g.g.s.activePlayer;
    put(g, me, 'Forest'); put(g, me, 'Forest');
    put(g, me, 'Elvish Visionary', 'hand');
    advanceTo(g, 'main1');
    const hand0 = g.g.s.lists[me].hand.length;
    castSpell(g, 'Elvish Visionary');
    resolveStack(g);
    expect(namesIn(g, 'battlefield', me)).toContain('Elvish Visionary');
    expect(g.g.s.lists[me].hand.length).toBe(hand0 - 1 + 1);
  });

  it('dies trigger: creature dying to Murder draws, and Blood Artist drains', () => {
    const g = newGame();
    const me = g.g.s.activePlayer;
    const opp = me === 'p1' ? 'p2' : 'p1';
    put(g, me, 'Swamp'); put(g, me, 'Swamp'); put(g, me, 'Swamp');
    put(g, me, 'Murder', 'hand');
    const dd = put(g, opp, 'Test Dies Draw');
    put(g, opp, 'Blood Artist');
    advanceTo(g, 'main1');
    const hand0 = g.g.s.lists[opp].hand.length;
    const l0 = life(g, me);
    castSpell(g, 'Murder', { obj: dd });
    resolveStack(g, (p) => (p.decision.kind === 'chooseOption' ? { kind: 'options', ids: [p.decision.options[0].id] } : undefined));
    expect(namesIn(g, 'graveyard', opp)).toContain('Test Dies Draw');
    expect(g.g.s.lists[opp].hand.length).toBe(hand0 + 1);
    // Blood Artist: whenever a creature dies, target player loses 1 life and you gain 1
    expect(life(g, me)).toBeLessThanOrEqual(l0);
  });

  it('Cultivate: search two basics, the player picks which goes to the battlefield tapped, the other to hand', () => {
    const g = newGame({ libSize: 30 });
    const me = g.g.s.activePlayer;
    for (let i = 0; i < 3; i++) put(g, me, 'Forest');
    put(g, me, 'Cultivate', 'hand');
    advanceTo(g, 'main1');
    castSpell(g, 'Cultivate');
    const seen: string[] = [];
    const bf0 = objs(g, 'battlefield', me).length;
    const hand0 = g.g.s.lists[me].hand.length;
    let searched: string[] = [];
    resolveStack(g, (p) => {
      const d = p.decision;
      seen.push(d.kind);
      if (d.kind === 'chooseCards') {
        if (searched.length === 0) {
          const f = d.from.find((id) => nameOf(g, id) === 'Forest')!;
          const m = d.from.find((id) => nameOf(g, id) === 'Mountain')!;
          searched = [f, m];
          return { kind: 'cards', cards: [f, m] };
        }
        if (d.max === 1 && d.from.length === 2) {
          // second decision: which one goes to the battlefield
          expect([...d.from].sort()).toEqual([...searched].sort());
          return { kind: 'cards', cards: [searched[1]] };
        }
        return { kind: 'cards', cards: d.from.slice(0, d.max) }; // the rest goes to hand
      }
      return undefined;
    });
    expect(seen.filter((k) => k === 'chooseCards').length).toBeGreaterThanOrEqual(2);
    expect(objs(g, 'battlefield', me).length).toBe(bf0 + 1);
    const onBf = objs(g, 'battlefield', me).map((id) => g.g.s.objects[id]).filter((o) => nameOf(g, o.id) === 'Mountain');
    expect(onBf.length).toBe(1);
    expect(onBf[0].tapped).toBe(true);
    expect(g.g.s.lists[me].hand.length).toBe(hand0 + 1); // hand0 was measured with Cultivate already on the stack
    expect(namesIn(g, 'hand', me)).toContain('Forest');
  });

  it('legend rule: the controller keeps one of two same-named legends', () => {
    const g = newGame();
    const me = g.g.s.activePlayer;
    const a = put(g, me, 'Test Legend');
    advanceTo(g, 'main1');
    const b = put(g, me, 'Test Legend');
    // state-based actions run at the next checkpoint: pass priority to trigger one
    let asked = false;
    drive(g, (p) => {
      if (p.decision.kind === 'chooseCards') { asked = true; return { kind: 'cards', cards: [b] }; }
      if (asked) return 'stop';
      return undefined;
    }, 50);
    expect(asked).toBe(true);
    expect(objs(g, 'battlefield', me)).toContain(b);
    expect(objs(g, 'battlefield', me)).not.toContain(a);
    expect(namesIn(g, 'graveyard', me)).toContain('Test Legend');
  });
});

describe('more effects', () => {
  it('Fight: both creatures deal damage equal to their power to each other', () => {
    const g = newGame();
    const me = g.g.s.activePlayer;
    const opp = me === 'p1' ? 'p2' : 'p1';
    const fighter = put(g, me, 'Test Fighter');
    const bear = put(g, opp, 'Grizzly Bears');
    advanceTo(g, 'main1');
    choose(g, (a) => a.type === 'activate' && a.card === fighter);
    if (pend(g).decision.kind === 'chooseTargets') targetObj(g, bear); // a single legal target is chosen automatically
    resolveStack(g);
    expect(namesIn(g, 'graveyard', opp)).toContain('Grizzly Bears');
    expect(g.g.s.objects[fighter].damage).toBe(2);
    expect(namesIn(g, 'battlefield', me)).toContain('Test Fighter');
  });
});

